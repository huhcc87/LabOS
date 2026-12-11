/**
 * Plan allowances that are counted rather than switched: AI requests per month and file storage.
 * Super admins and labs with no plan recorded are never limited (they are still counted, for the meters).
 */
import { internalMutation } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { PLANS, effectivePlan } from "./plans";
import { sha256Hex } from "./cryptoSecrets";

export const monthKey = (at = Date.now()) => { const d = new Date(at); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const GB = 1024 ** 3;

async function planFor(ctx: QueryCtx, labId: Id<"labs">) {
  const sub = await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
  if (!sub || sub.status === "canceled") return null;
  const id = effectivePlan(sub);
  return id ? PLANS[id] : null;
}

/** AI requests this lab used this month. */
export async function aiUsed(ctx: QueryCtx, labId: Id<"labs">) {
  const row = await ctx.db.query("ai_usage").withIndex("by_lab_month", (q) => q.eq("lab_id", labId).eq("month", monthKey())).first();
  return row?.used ?? 0;
}

/** Bytes stored by this lab: attachments, experiment files and meeting recordings. Reads by lab id. */
export async function storageUsed(ctx: QueryCtx, labId: Id<"labs">) {
  const [att, exp, rec] = await Promise.all([
    ctx.db.query("attachments").withIndex("by_lab", (q) => q.eq("lab_id", labId)).collect(),
    ctx.db.query("experiment_files").withIndex("by_lab", (q) => q.eq("lab_id", labId)).collect(),
    ctx.db.query("huddle_recordings").withIndex("by_lab", (q) => q.eq("lab_id", labId)).collect(),
  ]);
  return att.reduce((s, a) => s + (a.file_size ?? 0), 0) + exp.reduce((s, e) => s + (e.size ?? 0), 0) + rec.reduce((s, r) => s + (r.size ?? 0), 0);
}

/**
 * Called before an AI request. Counts it, and refuses once the lab's monthly AI requests are used up.
 * Takes the session token because the AI functions are actions (they reach this through runMutation).
 */
export const useAiCredit = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const hashed = await sha256Hex(token); // sessions store only the hash of the token
    const session = await ctx.db.query("sessions").withIndex("by_token", (q) => q.eq("token", hashed)).first();
    const user = session ? await ctx.db.get(session.user_id) : null;
    if (!user?.home_lab_id) return; // nothing to count against (auth is checked by the caller)
    const labId = user.home_lab_id;
    const plan = user.role === "superadmin" ? null : await planFor(ctx, labId);
    const limit = plan?.limits.aiCredits ?? null;
    const month = monthKey();
    const row = await ctx.db.query("ai_usage").withIndex("by_lab_month", (q) => q.eq("lab_id", labId).eq("month", month)).first();
    const used = row?.used ?? 0;
    if (limit !== null && used >= limit) {
      throw new ConvexError(`Your lab has used all ${limit} AI requests in its ${plan!.name} plan this month. They reset on the 1st, or ask your administrator to upgrade.`);
    }
    if (row) await ctx.db.patch(row._id, { used: used + 1 });
    else await ctx.db.insert("ai_usage", { lab_id: labId, month, used: 1 });
  },
});

/** Before saving a file: the lab's storage must have room for it. */
export async function assertStorage(ctx: MutationCtx, user: Pick<Doc<"users">, "role" | "home_lab_id">, addBytes: number) {
  if (user.role === "superadmin" || !user.home_lab_id) return;
  const plan = await planFor(ctx, user.home_lab_id);
  const limitGb = plan?.limits.storageGb ?? null;
  if (limitGb === null) return;
  const used = await storageUsed(ctx, user.home_lab_id);
  if (used + addBytes > limitGb * GB) {
    throw new ConvexError(`Your lab's ${plan!.name} plan includes ${limitGb} GB of files and this would go over (${(used / GB).toFixed(1)} GB used). Delete old files or ask your administrator to upgrade.`);
  }
}

/** Plan switches: meeting recording and API / extension keys. */
export async function assertPlanAllows(ctx: QueryCtx, user: Pick<Doc<"users">, "role" | "home_lab_id">, what: "recording" | "apiKeys") {
  if (user.role === "superadmin" || !user.home_lab_id) return;
  const plan = await planFor(ctx, user.home_lab_id);
  if (!plan || plan[what]) return;
  const label = what === "recording" ? "Meeting recording" : "Browser extension and API keys";
  throw new ConvexError(`${label} isn't included in your lab's ${plan.name} plan. Ask your administrator to upgrade.`);
}

/** How far back this lab can view its audit trail (null = all of it). */
export async function auditCutoff(ctx: QueryCtx, user: Pick<Doc<"users">, "role" | "home_lab_id">): Promise<number | null> {
  if (user.role === "superadmin" || !user.home_lab_id) return null;
  const plan = await planFor(ctx, user.home_lab_id);
  return plan?.auditDays ? Date.now() - plan.auditDays * 86_400_000 : null;
}
