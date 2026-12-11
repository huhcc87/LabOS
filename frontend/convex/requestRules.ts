/** How the lab's purchase requests are approved, and who hears about them. */
import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hasRole, hubGuard } from "./authHelper";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { lineTotal, matchingBudgets } from "./cartBudgets";

const { requireAuth, requireRole } = hubGuard("Resources");
type Request = Doc<"reagent_cart">;
type Budget = Doc<"procurement_budgets">;
type Person = Pick<Doc<"users">, "_id" | "role">;

const AUTO = "cart_auto_approve_limit", PI_OVER = "cart_pi_approval_over", REQUIRED = "cart_required_fields", NOTIFY = "cart_notify";
/** Details a lab can insist on, with the words people see. */
export const REQUIRABLE: Record<string, string> = {
  type: "type", grant: "grant", project: "project", budget_code: "budget code", unit_price: "price", supplier: "vendor", catalog_number: "catalog number",
};

export interface RequestRules { auto_approve_limit: number; pi_approval_over: number | null; required: string[]; notify: Id<"users">[] }

async function setting(ctx: { db: QueryCtx["db"] }, key: string) {
  return await ctx.db.query("settings").withIndex("by_key", (q) => q.eq("key", key)).first();
}

const listOf = (text?: string): string[] => {
  try { const x: unknown = JSON.parse(text ?? "[]"); return Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []; } catch { return []; }
};

/** `ctx.db` must be lab-scoped. */
export async function readRules(ctx: { db: QueryCtx["db"] }): Promise<RequestRules> {
  const [auto, pi, required, notify] = await Promise.all([AUTO, PI_OVER, REQUIRED, NOTIFY].map((k) => setting(ctx, k)));
  const limit = Number(auto?.value), over = Number(pi?.value);
  return {
    auto_approve_limit: Number.isFinite(limit) && limit > 0 ? limit : 0,
    pi_approval_over: pi?.value && Number.isFinite(over) ? over : null,
    required: listOf(required?.value).filter((k) => k in REQUIRABLE),
    notify: listOf(notify?.value) as Id<"users">[],
  };
}

export async function saveAutoLimit(ctx: { db: MutationCtx["db"] }, limit: number): Promise<void> {
  amount(limit);
  await write(ctx, AUTO, "Auto-approve requests up to", String(limit));
}

async function write(ctx: { db: MutationCtx["db"] }, key: string, label: string, value: string) {
  const now = Date.now(), row = await setting(ctx, key);
  if (row) await ctx.db.patch(row._id, { value, updated_at: now });
  else await ctx.db.insert("settings", { key, value, category: "procurement", label, created_at: now, updated_at: now });
}

export const get = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    const leaders = (await ctx.db.query("users").collect()).filter((u) => u.is_active && hasRole(u.role, "manager"));
    return { ...(await readRules(ctx)), leaders: leaders.map((u) => ({ id: u._id, name: u.full_name ?? u.email })) };
  },
});

/** Everyone in the lab, to choose who looks after a budget. */
export const people = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    return (await ctx.db.query("users").collect()).filter((u) => u.is_active).map((u) => ({ id: u._id, name: u.full_name ?? u.email })).sort((a, b) => a.name.localeCompare(b.name));
  },
});

function amount(n: number): void { if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new ConvexError("Enter an amount of 0 or more."); }

/** Changes only what is passed. Only the PI can change what needs the PI. */
export const save = mutation({
  args: {
    token: v.optional(v.string()), auto_approve_limit: v.optional(v.number()), pi_approval_over: v.optional(v.union(v.number(), v.null())),
    required: v.optional(v.array(v.string())), notify: v.optional(v.array(v.id("users"))),
  },
  handler: async (ctx, { token, auto_approve_limit, pi_approval_over, required, notify }) => {
    const me = await requireRole(ctx, token, "manager");
    const now = await readRules(ctx);
    if (pi_approval_over !== undefined && pi_approval_over !== now.pi_approval_over) {
      if (!hasRole(me.role, "pi")) throw new ConvexError("Only the PI can change what needs the PI's approval.");
      if (pi_approval_over !== null) amount(pi_approval_over);
      await write(ctx, PI_OVER, "PI approves requests over", pi_approval_over === null ? "" : String(pi_approval_over));
    }
    if (auto_approve_limit !== undefined) await saveAutoLimit(ctx, auto_approve_limit);
    if (required) {
      if (required.some((k) => !(k in REQUIRABLE))) throw new ConvexError("That detail can't be made required.");
      await write(ctx, REQUIRED, "Details every request needs", JSON.stringify([...new Set(required)]));
    }
    if (notify) {
      for (const id of notify) { const u = await ctx.db.get(id); if (!u || !hasRole(u.role, "manager")) throw new ConvexError("Choose managers of this lab."); }
      await write(ctx, NOTIFY, "Who hears about new requests", JSON.stringify([...new Set(notify)]));
    }
  },
});

/** Stops a request that leaves out a detail this lab insists on. */
export function checkRequired(rules: RequestRules, fields: Record<string, unknown>): void {
  const missing = rules.required.filter((k) => fields[k] === undefined || String(fields[k]).trim() === "").map((k) => REQUIRABLE[k]);
  if (missing.length) throw new ConvexError(`Your lab needs these on every request: ${missing.join(", ")}.`);
}

export const needsPi = (rules: RequestRules, r: { unit_price?: number; quantity: number }): boolean => rules.pi_approval_over !== null && lineTotal(r) > rules.pi_approval_over;

/** Managers decide on everything. Whoever looks after a budget decides on requests that use it, except their own. */
export const mayDecide = (me: Person, r: Request, budgets: Budget[]): boolean =>
  hasRole(me.role, "manager") || (r.user_id !== me._id && matchingBudgets(budgets, r).some((b) => b.owner_id === me._id));

/** The request, if this person may see it: their own, one they decide on, or any for managers. Otherwise it does not exist for them. */
export async function openRequest(ctx: { db: QueryCtx["db"] }, token: string | undefined, id: Id<"reagent_cart">) {
  const userId = await requireAuth(ctx as QueryCtx, token);
  const me = (await ctx.db.get(userId))!;
  const request = await ctx.db.get(id);
  const isManager = hasRole(me.role, "manager");
  if (!request || !(isManager || request.user_id === userId || mayDecide(me, request, await ctx.db.query("procurement_budgets").collect()))) throw new ConvexError("Request not found.");
  return { me, request, isManager, isMine: request.user_id === userId };
}

/** Puts a message in the bell of each person once, leaving out whoever caused it. */
export async function tell(ctx: { db: MutationCtx["db"] }, people: (Id<"users"> | undefined)[], except: Id<"users"> | undefined, about: string, title: string, message: string): Promise<void> {
  for (const user_id of new Set(people)) {
    if (!user_id || user_id === except) continue;
    await ctx.db.insert("notifications", { user_id, title, message, channel: "in_app", is_read: false, entity_type: "request", entity_id: about, created_at: Date.now() });
  }
}

export const listing = (names: string[]): string => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** Tells whoever decides that requests are waiting. One message per person, however many items. */
export async function tellApprovers(ctx: { db: MutationCtx["db"] }, userId: Id<"users">, ids: Id<"reagent_cart">[]): Promise<void> {
  const rows = (await Promise.all(ids.map((id) => ctx.db.get(id)))).filter((r): r is Request => r?.status === "pending");
  if (!rows.length) return;
  const budgets = await ctx.db.query("procurement_budgets").collect();
  const rules = await readRules(ctx);
  const leaders = (await ctx.db.query("users").collect()).filter((u) => u.is_active && hasRole(u.role, "manager")).map((u) => u._id);
  const chosen = rules.notify.filter((id) => leaders.includes(id));
  const queue = new Map<Id<"users">, Request[]>();
  for (const r of rows) {
    const owners = matchingBudgets(budgets, r).flatMap((b) => (b.owner_id && b.owner_id !== r.user_id ? [b.owner_id] : []));
    for (const id of new Set(owners.length ? owners : chosen.length ? chosen : leaders)) queue.set(id, [...(queue.get(id) ?? []), r]);
  }
  const who = (await ctx.db.get(userId))?.full_name ?? "Someone";
  for (const [id, mine] of queue) {
    const urgent = mine.some((r) => r.urgency === "urgent") ? "Urgent: " : "";
    await tell(ctx, [id], userId, mine[0]._id, `${urgent}${mine.length === 1 ? "1 request" : `${mine.length} requests`} to approve`, `${who} asked for ${listing(mine.map((r) => r.name))}.`);
  }
}

/** The PIs of the lab, for requests that need them. */
export async function piIds(ctx: { db: QueryCtx["db"] }): Promise<Id<"users">[]> {
  return (await ctx.db.query("users").collect()).filter((u) => u.is_active && u.role === "pi").map((u) => u._id);
}
