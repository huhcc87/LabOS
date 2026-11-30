/**
 * Printed sample labels. A label is saved when it's printed (code + what's written on it).
 * Scanning its QR/barcode later finds it, and "store" puts the sample into a freezer position
 * with the same details.
 */
import { query, mutation } from "./tenant";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { hubGuard } from "./authHelper";
import { describe, logMove } from "./freezer";
// Students only reach this module if their PI allowed this hub.
const { requireAuth } = hubGuard("Sample Hub");

// Any QR code or barcode is accepted (LabOS labels, supplier tubes, other systems): a code is just text.
const MAX_CODE = 300;
const normalize = (code: string) => code.trim();
const cleanDetails = (d: Record<string, string>) =>
  Object.fromEntries(Object.entries(d).map(([k, val]) => [k, val.trim()]).filter(([, val]) => val)) as Record<string, string>;

function checkCode(raw: string): string {
  const code = normalize(raw);
  if (!code || code.length > MAX_CODE) throw new ConvexError("That code is empty or too long");
  return code;
}

/** Save labels at print time so the QR code can be matched to its details later. */
export const registerMany = mutation({
  args: {
    token: v.optional(v.string()),
    labels: v.array(v.object({ code: v.string(), details: v.record(v.string(), v.string()) })),
  },
  handler: async (ctx, { token, labels }) => {
    const userId = await requireAuth(ctx, token);
    if (labels.length > 500) throw new ConvexError("Print at most 500 labels at a time");
    for (const l of labels) {
      const code = checkCode(l.code);
      const details = cleanDetails(l.details);
      const existing = await ctx.db.query("sample_labels").withIndex("by_code", (q) => q.eq("code", code)).first();
      if (!existing) await ctx.db.insert("sample_labels", { code, details, created_by: userId, created_at: Date.now() });
      else if (!existing.slot_id) await ctx.db.patch(existing._id, { details }); // reprint before storing: keep the latest text
    }
    return labels.length;
  },
});

const parseMeta = (s?: string): Record<string, string> => { try { return JSON.parse(s || "{}"); } catch { return {}; } };

/** The Samples-page record behind a scan: status, collection and freezer-reminder details. */
async function sampleFor(ctx: QueryCtx, codes: (string | undefined)[]) {
  for (const c of codes) {
    const id = c?.trim();
    if (!id) continue;
    const s = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", id)).first();
    if (!s) continue;
    const m = parseMeta(s.metadata);
    return {
      sample_id: s.sample_id, status: s.status, location: s.location ?? "", collected_at: s.collected_at ?? s.created_at,
      method: m.method ?? "", freeze_by: m.freezeBy ?? "",
    };
  }
  return null;
}

/** A freezer position holding this sample even when no printed label was ever scanned for it. */
async function slotForSample(ctx: QueryCtx, sampleId: string) {
  return await ctx.db.query("freezer_slots").filter((q) => q.eq(q.field("sample_id"), sampleId)).first();
}

/** Find a label by code and say where it is stored (if anywhere). */
export const lookup = query({
  args: { token: v.optional(v.string()), code: v.string() },
  handler: async (ctx, { token, code: raw }) => {
    await requireAuth(ctx, token);
    const code = normalize(raw);
    const label = await ctx.db.query("sample_labels").withIndex("by_code", (q) => q.eq("code", code)).first();
    if (!label) {
      // Not printed from LabOS yet, but it may still be a sample on the Samples list (its ID is the label code).
      const s = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", code)).first();
      if (!s) return { code, known: false as const };
      const m = parseMeta(s.metadata);
      const details = cleanDetails({
        name: s.name, type: s.type ?? "", owner: m.owner ?? "", notes: m.notes ?? "",
        volume: m.quantity ? `${m.quantity} ${m.unit ?? ""}`.trim() : "",
      });
      const held = await slotForSample(ctx, s.sample_id);
      return {
        code, known: true as const, details, history: [], sample: await sampleFor(ctx, [code]),
        stored: held ? { path: await describe(ctx, held), slot: held } : null,
      };
    }
    let slot = label.slot_id ? await ctx.db.get(label.slot_id) : null;
    const sample = await sampleFor(ctx, [slot?.sample_id, code, label.details.name]);
    if (!slot && sample) slot = await slotForSample(ctx, sample.sample_id); // stored by hand on the Freezer page
    return await labelResult(ctx, code, label, slot, sample);
  },
});

async function labelResult(ctx: QueryCtx, code: string, label: Doc<"sample_labels">, slot: Doc<"freezer_slots"> | null, sample: Awaited<ReturnType<typeof sampleFor>>) {
  const events = await ctx.db.query("label_events").withIndex("by_code", (q) => q.eq("code", code)).order("desc").take(20);
  const names = new Map<string, string>();
  const history = [];
  for (const e of events) {
    if (!names.has(e.performed_by)) names.set(e.performed_by, (await ctx.db.get(e.performed_by))?.full_name ?? "Unknown");
    history.push({ id: e._id, event: e.event_type, description: e.description, at: e.performed_at, user: names.get(e.performed_by)! });
  }
  return {
    code, known: true as const, details: label.details, sample,
    stored: slot ? { path: await describe(ctx, slot), slot } : null,
    history,
  };
}

/** Scanning a tube that was planned ("not collected") marks it collected now. */
export const markCollected = mutation({
  args: { token: v.optional(v.string()), code: v.string() },
  handler: async (ctx, { token, code: raw }) => {
    const userId = await requireAuth(ctx, token);
    const code = checkCode(raw);
    const label = await ctx.db.query("sample_labels").withIndex("by_code", (q) => q.eq("code", code)).first();
    const sid = label?.details.name || code;
    const s = (await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", code)).first())
      ?? (await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", sid)).first());
    if (!s) throw new ConvexError("No sample on the Samples list matches this label");
    const now = Date.now();
    await ctx.db.patch(s._id, { status: "collected", collected_at: now, updated_at: now });
    await ctx.db.insert("sample_events", { sample_id: s._id, event_type: "Status Changed", description: `${s.status} → collected (scanned)`, performed_by: userId, performed_at: now });
    await logLabel(ctx, userId, code, "Collected", "Marked collected by scan");
  },
});

async function logLabel(ctx: MutationCtx, userId: Id<"users">, code: string, event: string, description: string) {
  await ctx.db.insert("label_events", { code, event_type: event, description, performed_by: userId, performed_at: Date.now() });
}

async function freeUp(ctx: MutationCtx, code: string) {
  const old = await ctx.db.query("freezer_slots").withIndex("by_label", (q) => q.eq("label_code", code)).collect();
  await Promise.all(old.map((s) => ctx.db.delete(s._id)));
}

/** Put the labelled sample into a freezer position (moves it if it was stored elsewhere). */
export const store = mutation({
  args: {
    token: v.optional(v.string()),
    code: v.string(),
    box_id: v.id("freezer_boxes"),
    row: v.number(),
    col: v.number(),
    sample: v.object({
      sample_id: v.optional(v.string()), label: v.optional(v.string()), sample_type: v.optional(v.string()),
      owner: v.optional(v.string()), volume: v.optional(v.string()), expiry_date: v.optional(v.number()),
      notes: v.optional(v.string()), details: v.optional(v.record(v.string(), v.string())),
    }),
  },
  handler: async (ctx, { token, code: raw, box_id, row, col, sample }) => {
    const userId = await requireAuth(ctx, token);
    const code = checkCode(raw);
    const box = await ctx.db.get(box_id);
    if (!box) throw new ConvexError("Box not found");
    if (row < 0 || row >= box.rows || col < 0 || col >= box.cols) throw new ConvexError("That position isn't in this box");
    if (!sample.sample_id?.trim() && !sample.label?.trim()) throw new ConvexError("Enter a sample ID or a name");

    const taken = await ctx.db.query("freezer_slots").withIndex("by_box", (q) => q.eq("box_id", box_id).eq("row", row).eq("col", col)).first();
    if (taken && taken.label_code !== code) throw new ConvexError("That position is already used by another sample");

    const oldSlot = await ctx.db.query("freezer_slots").withIndex("by_label", (q) => q.eq("label_code", code)).first();
    const oldPath = oldSlot ? await describe(ctx, oldSlot) : null;
    await freeUp(ctx, code); // moving: remove from the old position first
    const details = cleanDetails(sample.details ?? {});
    const slotId = await ctx.db.insert("freezer_slots", {
      freezer_id: box.freezer_id, box_id, row, col, label_code: code, barcode: code,
      sample_id: sample.sample_id?.trim() || undefined, label: sample.label?.trim() || undefined,
      sample_type: sample.sample_type?.trim() || undefined, owner: sample.owner?.trim() || undefined,
      volume: sample.volume?.trim() || undefined, expiry_date: sample.expiry_date, notes: sample.notes?.trim() || undefined,
      details: Object.keys(details).length ? details : undefined, updated_at: Date.now(),
    });
    const label = await ctx.db.query("sample_labels").withIndex("by_code", (q) => q.eq("code", code)).first();
    if (label) await ctx.db.patch(label._id, { slot_id: slotId });
    else await ctx.db.insert("sample_labels", { code, details, slot_id: slotId, created_by: userId, created_at: Date.now() });
    // Keep the Samples list in step: one sample row per sample ID, pointing at where it is stored.
    const sid = sample.sample_id?.trim() || code;
    const srow = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", sid)).first();
    const where = (await describe(ctx, (await ctx.db.get(slotId))!));
    const now = Date.now();
    if (srow) await ctx.db.patch(srow._id, { location: where, status: "stored", barcode: code, updated_at: now });
    else await ctx.db.insert("samples", { sample_id: sid, name: sample.label?.trim() || sid, type: sample.sample_type?.trim() || undefined, status: "stored", location: where, barcode: code, collected_by: userId, created_at: now, updated_at: now });
    const newSlot = await ctx.db.get(slotId);
    if (newSlot) {
      const path = await describe(ctx, newSlot);
      // The log names the serial number and when the label was stamped, so each tube can be traced on its own.
      const sn = label?.details.serial ?? details.serial;
      const stamped = label?.details.stamped ?? details.stamped;
      const tag = `${sn ? ` · SN ${sn}` : ""}${stamped ? ` (labelled ${stamped})` : ""}`;
      const what = oldPath ? `Moved in freezer: ${oldPath} → ${path}${tag}` : `Transferred to freezer: ${path}${tag}`;
      await logMove(ctx, userId, sample.sample_id, oldPath ? "Moved" : "Stored", what, path);
      await logLabel(ctx, userId, code, oldPath ? "Moved" : "Stored", what);
    }
    return slotId;
  },
});

/** Take the sample out of storage (the label stays, so it can be stored again). */
export const unstore = mutation({
  args: { token: v.optional(v.string()), code: v.string(), reason: v.optional(v.union(v.literal("retrieved"), v.literal("used_up"), v.literal("discarded"))) },
  handler: async (ctx, { token, code: raw, reason = "retrieved" }) => {
    const userId = await requireAuth(ctx, token);
    const code = checkCode(raw);
    const oldSlot = await ctx.db.query("freezer_slots").withIndex("by_label", (q) => q.eq("label_code", code)).first();
    const oldPath = oldSlot ? await describe(ctx, oldSlot) : null;
    await freeUp(ctx, code);
    if (oldSlot && oldPath) {
      await logMove(ctx, userId, oldSlot.sample_id, "Retrieved", `Removed from ${oldPath}`);
      await logLabel(ctx, userId, code, "Retrieved", `Removed from ${oldPath}`);
    }
    // Samples list: retrieved goes back to "processing" (in use); used up and discarded close it.
    const sid = oldSlot?.sample_id?.trim() || code;
    const srow = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", sid)).first();
    if (srow) await ctx.db.patch(srow._id, { status: reason === "retrieved" ? "processing" : reason === "used_up" ? "consumed" : "disposed", location: undefined, updated_at: Date.now() });
    if (oldSlot && reason !== "retrieved") await logLabel(ctx, userId, code, reason === "used_up" ? "Used up" : "Discarded", "Marked " + (reason === "used_up" ? "used up" : "discarded"));
    const label = await ctx.db.query("sample_labels").withIndex("by_code", (q) => q.eq("code", code)).first();
    if (label?.slot_id) await ctx.db.patch(label._id, { slot_id: undefined });
  },
});
