/**
 * Lab subscriptions: which plan each lab is on (Basic / Pro / Advanced), managed only by super admins.
 * (Plain builders on purpose: the super admin views look across every lab, so they check roles themselves.)
 */
import { query, mutation } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { requireAuth, requireRole } from "./authHelper";
import { PLANS, SUB_STATUSES, hubsForSubscription, isPlanId } from "./plans";

export async function subscriptionFor(ctx: QueryCtx, labId: Id<"labs"> | undefined) {
  if (!labId) return null;
  return await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
}

/** The caller's own lab plan, for the header badge and padlocks. `plan: null` = no plan recorded (everything open). */
export const mine = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const user = await ctx.db.get(userId);
    if (!user) return null;
    const sub = await subscriptionFor(ctx, user.home_lab_id);
    return {
      plan: sub && isPlanId(sub.plan) ? sub.plan : null,
      status: sub?.status ?? null,
      current_period_end: sub?.current_period_end ?? null,
      hubs: hubsForSubscription(sub) as string[],
    };
  },
});

/** Super admin: every lab with its plan, status and how many active people it has against the plan's seats. */
export const list = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    const [labs, users, subs] = await Promise.all([
      ctx.db.query("labs").collect(), ctx.db.query("users").collect(), ctx.db.query("lab_subscriptions").collect(),
    ]);
    return labs.map((l) => {
      const sub = subs.find((s) => s.lab_id === l._id) ?? null;
      const plan = sub && isPlanId(sub.plan) ? PLANS[sub.plan] : null;
      return {
        lab_id: l._id, lab_name: l.name,
        pi: l.pi_user_id ? users.find((u) => u._id === l.pi_user_id)?.full_name ?? null : null,
        people: users.filter((u) => u.home_lab_id === l._id && u.is_active).length,
        plan: plan?.id ?? null, status: sub?.status ?? null,
        seats: sub?.seats ?? plan?.seats ?? null,
        current_period_end: sub?.current_period_end ?? null, notes: sub?.notes ?? "",
        updated_at: sub?.updated_at ?? null,
      };
    });
  },
});

/** Super admin: put a lab on a plan (or change its status, seats, renewal date, notes). */
export const set = mutation({
  args: {
    token: v.optional(v.string()),
    lab_id: v.id("labs"),
    plan: v.string(),
    status: v.string(),
    seats: v.optional(v.union(v.number(), v.null())),
    current_period_end: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { token, lab_id, plan, status, seats, current_period_end, notes }) => {
    const me = await requireRole(ctx, token, "superadmin");
    if (!isPlanId(plan)) throw new ConvexError("Choose Basic, Pro or Advanced");
    if (!(SUB_STATUSES as readonly string[]).includes(status)) throw new ConvexError("Unknown status");
    if (seats !== undefined && seats !== null && (!Number.isInteger(seats) || seats < 1 || seats > 10000)) throw new ConvexError("Seats must be a whole number from 1 to 10000");
    if (!(await ctx.db.get(lab_id))) throw new ConvexError("Lab not found");
    const row = {
      plan, status, seats: seats ?? undefined, current_period_end: current_period_end ?? undefined,
      notes: notes?.trim().slice(0, 500) || undefined, updated_by: me._id, updated_at: Date.now(),
    };
    const existing = await subscriptionFor(ctx, lab_id);
    if (existing) await ctx.db.replace(existing._id, { lab_id, ...row });
    else await ctx.db.insert("lab_subscriptions", { lab_id, ...row });
  },
});

/** Super admin: take a lab off any plan (back to "no plan recorded", which keeps every hub open). */
export const clear = mutation({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    await requireRole(ctx, token, "superadmin");
    const existing = await subscriptionFor(ctx, lab_id);
    if (existing) await ctx.db.delete(existing._id);
  },
});
