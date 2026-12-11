/**
 * Taking samples out of storage and bringing them back. The freezer position stays reserved while a sample is out.
 * A checkout is open while its row says "out" AND the sample's status is still "checked out": storing, moving, disposing
 * or editing the sample anywhere else in the app therefore ends it, without every screen having to know about checkouts.
 */
import { query, mutation } from "./tenant";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { hasRole, hubGuard, limitLeft } from "./authHelper";
import { describe } from "./freezer";
import { freeFreezerSlots } from "./samples";
const { requireAuth } = hubGuard("Sample Hub");

const OUT = "checked out";
const HOUR = 3_600_000;
const MAX_OUT = 30 * 24 * HOUR;
const MAX_ALIQUOTS = 96;
/** Samples in these states aren't in the lab to be taken. */
const GONE = ["not collected", "shipped", "consumed", "disposed"];
const token = v.optional(v.string());

type Ctx = QueryCtx | MutationCtx;
const parseMeta = (s?: string): Record<string, string> => { try { return JSON.parse(s || "{}"); } catch { return {}; } };
const trim = (n: number) => String(Math.round(n * 1e6) / 1e6); // 0.1 + 0.2 stays 0.3

const byCode = (ctx: Ctx, code: string) => ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", code.trim())).first();
const slotOf = (ctx: Ctx, code: string) => ctx.db.query("freezer_slots").filter((q) => q.eq(q.field("sample_id"), code)).first();
const openFor = (ctx: Ctx, id: Id<"samples">) => ctx.db.query("sample_checkouts").withIndex("by_sample", (q) => q.eq("sample_id", id).eq("status", "out")).first();
const nameOf = async (ctx: Ctx, id: Id<"users">) => (await ctx.db.get(id))?.full_name ?? "Someone";

function checkDue(due: number) {
  const now = Date.now();
  if (!Number.isFinite(due) || due <= now) throw new ConvexError("Choose a return time later than now.");
  if (due > now + MAX_OUT) throw new ConvexError("A sample can be out for 30 days at most.");
}
const logEvent = (ctx: MutationCtx, sample_id: Id<"samples">, performed_by: Id<"users">, event_type: string, description: string) =>
  ctx.db.insert("sample_events", { sample_id, event_type, description, performed_by, performed_at: Date.now() });

/** Take one or more samples out. All of them, or none if any can't be taken. */
export const checkOut = mutation({
  args: { token, ids: v.array(v.string()), due_at: v.number(), purpose: v.optional(v.string()) },
  handler: async (ctx, { token: t, ids, due_at, purpose }) => {
    const userId = await requireAuth(ctx, t);
    const codes = [...new Set(ids.map((i) => i.trim()).filter(Boolean))];
    if (!codes.length) throw new ConvexError("Scan or choose at least one sample.");
    if (codes.length > 100) throw new ConvexError("Check out 100 samples at most in one go.");
    checkDue(due_at);
    const why = purpose?.trim().slice(0, 300) || undefined;
    for (const code of codes) {
      const s = await byCode(ctx, code);
      if (!s) throw new ConvexError(`No sample called ${code}.`);
      if (GONE.includes(s.status.toLowerCase())) throw new ConvexError(`${code} is ${s.status}, so it can't be checked out.`);
      if (s.status.toLowerCase() === "quarantine" && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError(`${code} is in quarantine. Only a manager can take it out.`);
      const before = await openFor(ctx, s._id);
      if (before && s.status === OUT) throw new ConvexError(`${code} is already out with ${await nameOf(ctx, before.user_id)}.`);
      if (before) await ctx.db.patch(before._id, { status: "ended", returned_at: Date.now() });
      const slot = await slotOf(ctx, code);
      await ctx.db.insert("sample_checkouts", { sample_id: s._id, user_id: userId, taken_at: Date.now(), due_at, purpose: why, status: "out", was: s.status === OUT ? "processing" : s.status });
      await ctx.db.patch(s._id, { status: OUT, updated_at: Date.now() });
      await logEvent(ctx, s._id, userId, "Checked Out", `${slot ? `From ${await describe(ctx, slot)}` : "Checked out"}${why ? ` for ${why}` : ""}`);
    }
    return codes.length;
  },
});

async function mustBeOut(ctx: Ctx, code: string): Promise<{ s: Doc<"samples">; c: Doc<"sample_checkouts"> }> {
  const s = await byCode(ctx, code);
  const c = s && s.status === OUT ? await openFor(ctx, s._id) : null;
  if (!s || !c) throw new ConvexError(`${code} isn't checked out.`);
  return { s, c };
}

/** Bring a sample back (anyone in the lab may), or record that it was used up. */
export const putBack = mutation({
  args: { token, sample_id: v.string(), thawed: v.optional(v.boolean()), left: v.optional(v.string()), used_up: v.optional(v.boolean()) },
  handler: async (ctx, { token: t, sample_id, thawed, left, used_up }) => {
    const userId = await requireAuth(ctx, t);
    const { s, c } = await mustBeOut(ctx, sample_id);
    const now = Date.now();
    await ctx.db.patch(c._id, { status: used_up ? "used_up" : "returned", returned_at: now });
    if (used_up) {
      await freeFreezerSlots(ctx, s.sample_id);
      await ctx.db.patch(s._id, { status: "consumed", location: undefined, updated_at: now });
      await logEvent(ctx, s._id, userId, "Used Up", "Nothing left, so its freezer position was freed");
      return;
    }
    const slot = await slotOf(ctx, s.sample_id);
    const amount = left?.trim();
    const meta = parseMeta(s.metadata);
    await ctx.db.patch(s._id, {
      status: slot ? "stored" : c.was === "stored" ? "processing" : c.was,
      ...(slot ? { location: await describe(ctx, slot) } : {}),
      ...(thawed ? { freeze_thaws: (s.freeze_thaws ?? 0) + 1 } : {}),
      ...(amount ? { metadata: JSON.stringify({ ...meta, quantity: amount.slice(0, 40) }) } : {}),
      updated_at: now,
    });
    await logEvent(ctx, s._id, userId, "Returned", [slot ? `To ${await describe(ctx, slot)}` : "Returned", thawed && "thawed", amount && `${amount} ${meta.unit ?? ""} left`.trim().replace(/ +/g, " ")].filter(Boolean).join(", "));
  },
});

export const moreTime = mutation({
  args: { token, sample_id: v.string(), due_at: v.number() },
  handler: async (ctx, { token: t, sample_id, due_at }) => {
    const userId = await requireAuth(ctx, t);
    const { c } = await mustBeOut(ctx, sample_id);
    if (c.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only the person who has it, or a manager, can give it more time.");
    checkDue(due_at);
    await ctx.db.patch(c._id, { due_at, told_at: undefined, managers_told_at: undefined });
  },
});

/** Everything that is out now, latest due first at the top. */
export const listOut = query({
  args: { token },
  handler: async (ctx, { token: t }) => {
    const userId = await requireAuth(ctx, t);
    const now = Date.now();
    const rows = [];
    for (const c of await ctx.db.query("sample_checkouts").withIndex("by_status", (q) => q.eq("status", "out")).collect()) {
      const s = await ctx.db.get(c.sample_id);
      if (!s || s.status !== OUT) continue;
      const slot = await slotOf(ctx, s.sample_id);
      rows.push({
        _id: c._id, sample_id: s.sample_id, name: s.name, purpose: c.purpose, person: await nameOf(ctx, c.user_id), mine: c.user_id === userId,
        taken_at: c.taken_at, due_at: c.due_at, overdue: c.due_at <= now, place: slot ? await describe(ctx, slot) : null,
        quantity: parseMeta(s.metadata).quantity ?? "", unit: parseMeta(s.metadata).unit ?? "", thaws: s.freeze_thaws ?? 0,
      });
    }
    return rows.sort((a, b) => a.due_at - b.due_at);
  },
});

/** Divide a sample into numbered aliquots that keep it as their parent. With an amount, that much is taken from the parent. */
export const split = mutation({
  args: { token, sample_id: v.string(), count: v.number(), amount: v.optional(v.number()) },
  handler: async (ctx, { token: t, sample_id, count, amount }) => {
    const userId = await requireAuth(ctx, t);
    const s = await byCode(ctx, sample_id);
    if (!s) throw new ConvexError(`No sample called ${sample_id}.`);
    if (!Number.isInteger(count) || count < 1 || count > MAX_ALIQUOTS) throw new ConvexError(`Make 1 to ${MAX_ALIQUOTS} aliquots at a time.`);
    if (GONE.includes(s.status.toLowerCase())) throw new ConvexError(`${s.sample_id} is ${s.status}, so it can't be split.`);
    if (amount !== undefined && !(Number.isFinite(amount) && amount > 0)) throw new ConvexError("The amount in each aliquot must be more than 0.");
    const { left, message } = await limitLeft(ctx, (await ctx.db.get(userId))!, "samples");
    if (left !== null && left < count) throw new ConvexError(left > 0 ? `Your plan has room for ${left} more samples.` : message);
    const meta = parseMeta(s.metadata);
    const have = meta.quantity?.trim() ? Number(meta.quantity) : NaN;
    if (amount !== undefined && Number.isFinite(have) && amount * count > have + 1e-9) throw new ConvexError(`${s.sample_id} has only ${trim(have)} ${meta.unit ?? ""} left.`.replace(" .", "."));
    const now = Date.now();
    const made: string[] = [];
    for (let n = 1; made.length < count; n++) {
      const code = `${s.sample_id}-A${String(n).padStart(2, "0")}`;
      if (await byCode(ctx, code)) continue;
      const { parentSampleId: _p, freezeBy: _f, quantity: _q, ...keep } = meta;
      const id = await ctx.db.insert("samples", {
        sample_id: code, name: s.type ? `${s.type} ${code}` : code, type: s.type, status: "collected", collected_at: s.collected_at, expires_at: s.expires_at, custom_fields: s.custom_fields,
        freeze_thaws: s.freeze_thaws, metadata: JSON.stringify({ ...keep, parentSampleId: s.sample_id, ...(amount !== undefined ? { quantity: trim(amount) } : {}) }), created_at: now, updated_at: now,
      });
      await logEvent(ctx, id, userId, "Created", `Aliquot of ${s.sample_id}`);
      made.push(code);
    }
    if (amount !== undefined && Number.isFinite(have)) await ctx.db.patch(s._id, { metadata: JSON.stringify({ ...meta, quantity: trim(have - amount * count) }), updated_at: now });
    await logEvent(ctx, s._id, userId, "Aliquoted", `${made.length} made: ${made[0]}${made.length > 1 ? ` to ${made[made.length - 1]}` : ""}`);
    return made;
  },
});

/** Every 15 minutes: remind the person when a sample is due back, and the lab's managers if it is still out an hour later. */
export const chaseLate = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const c of await ctx.db.query("sample_checkouts").withIndex("by_status", (q) => q.eq("status", "out").lte("due_at", now)).collect()) {
      const s = await ctx.db.get(c.sample_id);
      if (!s || s.status !== OUT) { await ctx.db.patch(c._id, { status: "ended", returned_at: now }); continue; }
      const tell = (user_id: Id<"users">, title: string, message: string) =>
        ctx.db.insert("notifications", { lab_id: c.lab_id, user_id, channel: "in_app", is_read: false, entity_type: "sample", entity_id: s._id, title, message, created_at: now });
      if (!c.told_at) {
        await ctx.db.patch(c._id, { told_at: now });
        await tell(c.user_id, `Return ${s.sample_id}`, `${s.name} is due back now. Put it back, or give it more time under Samples.`);
      }
      if (c.managers_told_at || now < c.due_at + HOUR || !c.lab_id) continue;
      await ctx.db.patch(c._id, { managers_told_at: now });
      const who = await nameOf(ctx, c.user_id);
      const staff = await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", c.lab_id)).collect();
      for (const m of staff) if (m.is_active && m._id !== c.user_id && hasRole(m.role, "manager")) await tell(m._id, `${s.sample_id} is still out`, `${who} took ${s.name} and it was due back more than an hour ago.`);
    }
  },
});
