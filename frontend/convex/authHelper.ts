/**
 * Auth helper for custom token-based auth.
 * Each protected function receives a `token` arg and calls requireAuth to get the userId.
 */
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { Doc } from "./_generated/dataModel";
import { DEFAULT_HUBS, type Hub } from "./hubs";
import { PLANS, effectivePlan, hubsForSubscription, isPlanId, seatLimit } from "./plans";
import { sha256Hex } from "./cryptoSecrets";

/**
 * Validates a session token and returns the user_id.
 * Throws "Unauthorized" if token is missing, invalid, or expired.
 */
export async function requireAuth(
  ctx: QueryCtx | MutationCtx,
  token: string | undefined | null
): Promise<Id<"users">> {
  if (!token) throw new ConvexError("Unauthorized");
  const hashed = await sha256Hex(token); // sessions store only the hash of the token
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_token", (q) => q.eq("token", hashed))
    .first();
  if (!session || session.expires_at < Date.now()) {
    throw new ConvexError("Unauthorized");
  }
  // A manager, PI or admin whose lab requires two-factor can't use anything until they set it up
  // (security.ts, which the setup screen uses, reads the session itself).
  const user = await ctx.db.get(session.user_id);
  // A deactivated account stops working at once, even with a session that has not expired yet.
  if (!user || user.is_active === false) throw new ConvexError("Unauthorized");
  if (await mustSetUp2fa(ctx, user)) throw new ConvexError("Two-factor sign-in is required. Set it up to continue.");
  return session.user_id;
}

export type UserRole = "superadmin" | "admin" | "pi" | "manager" | "staff" | "trainee";

const ROLE_ORDER: UserRole[] = ["trainee", "staff", "manager", "pi", "admin", "superadmin"];

export function hasRole(userRole: string, minRole: UserRole): boolean {
  // A PI has full access to everything except super-admin-only functions.
  if (userRole === "pi" && minRole !== "superadmin") return true;
  return ROLE_ORDER.indexOf(userRole as UserRole) >= ROLE_ORDER.indexOf(minRole);
}

/**
 * Validates a session token AND that the caller's role meets minRole.
 * Throws "Unauthorized" (no session) or "Forbidden" (insufficient role).
 */
export async function requireRole(
  ctx: QueryCtx | MutationCtx,
  token: string | undefined | null,
  minRole: UserRole
): Promise<Doc<"users">> {
  const userId = await requireAuth(ctx, token);
  const user = await ctx.db.get(userId);
  if (!user || !user.is_active) throw new ConvexError("Unauthorized");
  if (!hasRole(user.role, minRole)) {
    throw new ConvexError(`Forbidden: requires ${minRole} role or higher`);
  }
  return user;
}

// ── PI-controlled hub access ─────────────────────────────────────────────
// A student (any user with a PI who isn't themselves a PI/admin) may only use the hubs their PI allows.

const LEADER_ROLES = ["pi", "admin", "superadmin"];

export function assertHub(user: Pick<Doc<"users">, "pi_id" | "role" | "allowed_hubs">, hub: Hub) {
  if (!user.pi_id || LEADER_ROLES.includes(user.role)) return;
  const allowed = user.allowed_hubs ?? DEFAULT_HUBS;
  if (!allowed.includes(hub)) throw new ConvexError(`Forbidden: your PI hasn't given you access to ${hub}`);
}

/**
 * Drop-in replacements for requireAuth / requireRole that also check the student's hub access.
 * Usage at the top of a hub's module: `const { requireAuth, requireRole } = hubGuard("Sample Hub");`
 */
export function hubGuard(hub: Hub) {
  return {
    requireAuth: async (ctx: QueryCtx | MutationCtx, token: string | undefined | null): Promise<Id<"users">> => {
      const userId = await requireAuth(ctx, token);
      const user = await ctx.db.get(userId);
      if (!user || !user.is_active) throw new ConvexError("Unauthorized");
      assertHub(user, hub);
      await assertPlan(ctx, user, hub);
      return userId;
    },
    requireRole: async (ctx: QueryCtx | MutationCtx, token: string | undefined | null, minRole: UserRole) => {
      const user = await requireRole(ctx, token, minRole);
      assertHub(user, hub);
      await assertPlan(ctx, user, hub);
      return user;
    },
  };
}

/**
 * Adding (or re-activating) a person must fit the lab plan's seats. Super admins can go over (they manage plans);
 * a lab with no plan recorded, or an unlimited plan, has no limit.
 */
export async function assertSeatFree(ctx: QueryCtx | MutationCtx, labId: Id<"labs"> | undefined, callerRole: string) {
  if (callerRole === "superadmin" || !labId) return;
  const sub = await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
  const limit = seatLimit(sub);
  const eff = effectivePlan(sub);
  if (!sub || !eff || limit === null) return;
  const people = await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", labId)).collect();
  if (people.filter((u) => u.is_active).length >= limit) {
    throw new ConvexError(`Your lab's ${PLANS[eff].name} plan includes ${limit} active people and all are in use. Deactivate someone, add seats, or ask your administrator to upgrade.`);
  }
}

/**
 * Storing more samples or freezers than the plan allows is blocked with a clear message.
 * Super admins and labs with no plan recorded are never limited.
 */
export async function assertWithinLimit(ctx: QueryCtx | MutationCtx, user: Pick<Doc<"users">, "role" | "home_lab_id">, kind: "samples" | "freezers") {
  const { left, message } = await limitLeft(ctx, user, kind);
  if (left !== null && left <= 0) throw new ConvexError(message);
}

/** How many more samples or freezers the lab's plan allows. `left` is null when there is no limit. */
export async function limitLeft(ctx: QueryCtx | MutationCtx, user: Pick<Doc<"users">, "role" | "home_lab_id">, kind: "samples" | "freezers"): Promise<{ left: number | null; message: string }> {
  const none = { left: null, message: "" };
  if (user.role === "superadmin" || !user.home_lab_id) return none;
  const labId = user.home_lab_id;
  const sub = await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
  const eff = effectivePlan(sub);
  if (!sub || !eff || sub.status === "canceled") return none;
  const limit = PLANS[eff].limits[kind];
  if (limit === null) return none;
  const used = (await ctx.db.query(kind).take(limit)).length;
  return { left: limit - used, message: `Your lab's ${PLANS[eff].name} plan includes ${limit} ${kind} and all are used. Ask your administrator to upgrade.` };
}

/** The lab's subscription must include this hub. Super admins are never blocked; a lab with no plan recorded keeps every hub. */
export async function assertPlan(ctx: QueryCtx | MutationCtx, user: Pick<Doc<"users">, "role" | "home_lab_id">, hub: Hub) {
  if (user.role === "superadmin" || !user.home_lab_id) return;
  const labId = user.home_lab_id;
  const sub = await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
  if (hubsForSubscription(sub).includes(hub)) return;
  if (sub?.status === "canceled") throw new ConvexError("Your lab's LabOS subscription has ended. Ask your administrator to renew it.");
  const name = sub && isPlanId(sub.plan) ? PLANS[sub.plan].name : "current";
  throw new ConvexError(`Forbidden: ${hub} isn't included in your lab's ${name} plan. Ask your administrator to upgrade.`);
}

/** Strips password hash and TOTP secret before a user document crosses a function boundary. */
export function sanitizeUser<T extends { hashed_password?: unknown; totp_secret?: unknown; recovery_codes?: unknown }>(
  user: T
): Omit<T, "hashed_password" | "totp_secret" | "recovery_codes"> {
  const { hashed_password: _h, totp_secret: _t, recovery_codes: _r, ...safe } = user;
  return safe;
}

// ── Two-factor policy ────────────────────────────────────────────────────

export const REQUIRE_2FA_KEY = "require_2fa_privileged";
export const PRIVILEGED_ROLES = ["manager", "pi", "admin", "superadmin"];

/** Does this lab require two-factor for managers, PIs and admins? Stored as a per-lab setting. */
export async function twoFactorPolicyOn(ctx: QueryCtx | MutationCtx, labId: Id<"labs"> | undefined): Promise<boolean> {
  // A person with no lab has no lab policy. (The lab-scoped database refuses them, so don't ask it.)
  if (!labId) return false;
  const rows = await ctx.db.query("settings").withIndex("by_key", (q) => q.eq("key", REQUIRE_2FA_KEY)).collect();
  return rows.some((r) => r.lab_id === labId && r.value === "true");
}

/** True when this person must turn on two-factor before using anything else. */
export async function mustSetUp2fa(ctx: QueryCtx | MutationCtx, user: Doc<"users">): Promise<boolean> {
  return !user.totp_enabled && PRIVILEGED_ROLES.includes(user.role) && (await twoFactorPolicyOn(ctx, user.home_lab_id));
}
