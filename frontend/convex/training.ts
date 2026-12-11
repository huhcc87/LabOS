import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { hubGuard } from "./authHelper";
// Students only reach this module if their PI allowed this hub.
const { requireAuth, requireRole } = hubGuard("Safety & Quality");

/** "expired" is worked out from the date, so a record can never stay current by accident. */
export const trainingStatus = (r: Pick<Doc<"training">, "status" | "expires_at">, at = Date.now()) =>
  r.status === "completed" && r.expires_at !== undefined && r.expires_at <= at ? "expired" : r.status;

/** Is this person's training on the instrument complete and still valid at `at`? */
export async function isTrained(ctx: Pick<QueryCtx, "db">, userId: Id<"users">, instrumentId: Id<"instruments">, at: number) {
  const rows = await ctx.db.query("training").withIndex("by_user", (q) => q.eq("user_id", userId)).collect();
  return rows.some((r) => r.instrument_id === instrumentId && trainingStatus(r, at) === "completed");
}

async function retrainDate(ctx: Pick<QueryCtx, "db">, instrumentId: Id<"instruments"> | undefined, from: number) {
  const months = instrumentId && (await ctx.db.get(instrumentId))?.retrain_months;
  if (!months) return undefined;
  const d = new Date(from);
  d.setMonth(d.getMonth() + months);
  return d.getTime();
}

export const list = query({
  args: { token: v.optional(v.string()), search: v.optional(v.string()), status: v.optional(v.string()), paginationOpts: v.optional(v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) })) },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    let rows = (await ctx.db.query("training").order("desc").collect()).map((r) => ({ ...r, status: trainingStatus(r) }));
    if (args.status) rows = rows.filter((r) => r.status === args.status);
    if (args.search) { const t = args.search.toLowerCase(); rows = rows.filter((r) => r.training_name.toLowerCase().includes(t)); }
    return await Promise.all(rows.map(async (r) => ({
      ...r,
      user_name: (await ctx.db.get(r.user_id))?.full_name,
      verified_by_name: r.verified_by && (await ctx.db.get(r.verified_by))?.full_name,
      instrument_name: r.instrument_id && (await ctx.db.get(r.instrument_id))?.name,
    })));
  },
});

export const get = query({ args: { token: v.optional(v.string()), id: v.id("training") }, handler: async (ctx, { token, id }) => { await requireAuth(ctx, token); return ctx.db.get(id); } });

const fields = {
  training_name: v.optional(v.string()), instrument_id: v.optional(v.id("instruments")), category: v.optional(v.string()), status: v.optional(v.string()),
  due_at: v.optional(v.number()), completed_at: v.optional(v.number()), expires_at: v.optional(v.number()), score: v.optional(v.number()), notes: v.optional(v.string()),
};

// Only a manager, PI or admin records training, because it decides who may use an instrument.
export const create = mutation({
  args: { token: v.optional(v.string()), ...fields, user_id: v.id("users"), training_name: v.string() },
  handler: async (ctx, { token, ...data }) => {
    const me = await requireRole(ctx, token, "manager");
    if (!(await ctx.db.get(data.user_id))) throw new ConvexError("That person isn't in your lab.");
    if (data.instrument_id && !(await ctx.db.get(data.instrument_id))) throw new ConvexError("Instrument not found.");
    const status = data.status ?? "required";
    const done = status === "completed" ? { verified_by: me._id, completed_at: data.completed_at ?? Date.now() } : {};
    const expires_at = data.expires_at ?? (done.completed_at ? await retrainDate(ctx, data.instrument_id, done.completed_at) : undefined);
    return ctx.db.insert("training", { ...data, ...done, expires_at, status, created_at: Date.now() });
  },
});

export const update = mutation({
  args: { token: v.optional(v.string()), id: v.id("training"), ...fields },
  handler: async (ctx, { token, id, ...changes }) => {
    const me = await requireRole(ctx, token, "manager");
    const row = await ctx.db.get(id);
    if (!row) throw new ConvexError("Training record not found.");
    const patch: Partial<Doc<"training">> = Object.fromEntries(Object.entries(changes).filter(([, val]) => val !== undefined));
    if (patch.status === "completed" && trainingStatus(row) !== "completed") {
      patch.verified_by = me._id;
      patch.completed_at ??= Date.now();
      patch.expires_at ??= await retrainDate(ctx, patch.instrument_id ?? row.instrument_id, patch.completed_at);
    }
    await ctx.db.patch(id, patch);
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("training") },
  handler: async (ctx, { token, id }) => { await requireRole(ctx, token, "manager"); await ctx.db.delete(id); },
});
