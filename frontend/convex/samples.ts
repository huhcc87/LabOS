import { query, mutation } from "./tenant";
import type { MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { hubGuard, assertWithinLimit } from "./authHelper";
import { customFieldArgs } from "./customFields";
// Students only reach this module if their PI allowed this hub.
const { requireAuth, requireRole } = hubGuard("Sample Hub");

export const list = query({
  args: {
    token: v.optional(v.string()),
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    paginationOpts: v.optional(
      v.object({
        numItems: v.number(),
        cursor: v.union(v.string(), v.null()),
      })
    ),
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token); // was readable without signing in
    const numItems = args.paginationOpts?.numItems ?? 20;
    const cursor = args.paginationOpts?.cursor ?? null;

    // Use search index when a search term is provided and no status filter
    if (args.search && !args.status) {
      const results = await ctx.db
        .query("samples")
        .withSearchIndex("search_name", (q) =>
          q.search("name", args.search!)
        )
        .take(numItems);
      return { page: results, isDone: true, continueCursor: null };
    }

    let dbQuery;
    if (args.status) {
      dbQuery = ctx.db
        .query("samples")
        .withIndex("by_status", (q) => q.eq("status", args.status!));
    } else {
      dbQuery = ctx.db.query("samples");
    }

    const result = await dbQuery.paginate({ numItems, cursor });

    if (args.search) {
      const term = args.search.toLowerCase();
      result.page = result.page.filter(
        (s) =>
          s.name.toLowerCase().includes(term) ||
          s.sample_id.toLowerCase().includes(term) ||
          (s.barcode ?? "").toLowerCase().includes(term)
      );
    }

    return result;
  },
});

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("samples") },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    return await ctx.db.get(args.id);
  },
});

export const create = mutation({
  args: {
    token: v.optional(v.string()),
    sample_id: v.string(),
    name: v.string(),
    type: v.optional(v.string()),
    status: v.string(),
    location: v.optional(v.string()),
    collected_at: v.optional(v.number()),
    collected_by: v.optional(v.id("users")),
    description: v.optional(v.string()),
    barcode: v.optional(v.string()),
    metadata: v.optional(v.string()),
    expires_at: v.optional(v.union(v.number(), v.null())),
    custom_fields: customFieldArgs,
  },
  handler: async (ctx, args) => {
    const uid = await requireAuth(ctx, args.token);
    await assertWithinLimit(ctx, (await ctx.db.get(uid))!, "samples");
    const { token: _, expires_at, ...fields } = args;
    fields.sample_id = fields.sample_id.trim();
    const clash = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", fields.sample_id)).first();
    if (clash) throw new Error(`Sample ID ${fields.sample_id} is already used.`);
    const now = Date.now();
    return await ctx.db.insert("samples", {
      ...fields,
      expires_at: expires_at ?? undefined,
      created_at: now,
      updated_at: now,
    });
  },
});

export const update = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("samples"),
    sample_id: v.optional(v.string()),
    name: v.optional(v.string()),
    type: v.optional(v.string()),
    status: v.optional(v.string()),
    location: v.optional(v.string()),
    collected_at: v.optional(v.number()),
    collected_by: v.optional(v.id("users")),
    description: v.optional(v.string()),
    barcode: v.optional(v.string()),
    metadata: v.optional(v.string()),
    expires_at: v.optional(v.union(v.number(), v.null())), // null clears it
    custom_fields: customFieldArgs,
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    const { id, token: _, ...fields } = args;
    if (fields.sample_id !== undefined) {
      fields.sample_id = fields.sample_id.trim();
      if (!fields.sample_id) throw new Error("Sample ID can't be empty.");
      const clash = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", fields.sample_id!)).first();
      if (clash && clash._id !== id) throw new Error(`Sample ID ${fields.sample_id} is already used.`);
    }
    const patch: Record<string, unknown> = { updated_at: Date.now() };
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) patch[key] = value ?? undefined;
    }
    const before = await ctx.db.get(id);
    await ctx.db.patch(id, patch);
    // A used-up or disposed sample no longer occupies a freezer position.
    const now = await ctx.db.get(id);
    // Renamed: freezer positions follow the new ID.
    if (before && now && before.sample_id !== now.sample_id) {
      const held = await ctx.db.query("freezer_slots").filter((q) => q.eq(q.field("sample_id"), before.sample_id)).collect();
      for (const s of held) await ctx.db.patch(s._id, { sample_id: now.sample_id });
    }
    if (now && ["disposed", "consumed"].includes(now.status.toLowerCase())) await freeFreezerSlots(ctx, now.sample_id);
    return now;
  },
});

/** Empty any freezer position holding this sample and detach its label, so the freezer map stays true. */
export async function freeFreezerSlots(ctx: MutationCtx, sampleCode: string) {
  const slots = await ctx.db.query("freezer_slots").filter((q) => q.eq(q.field("sample_id"), sampleCode)).collect();
  for (const slot of slots) {
    if (slot.label_code) {
      const code = slot.label_code;
      const label = await ctx.db.query("sample_labels").withIndex("by_code", (q) => q.eq("code", code)).first();
      if (label?.slot_id === slot._id) await ctx.db.patch(label._id, { slot_id: undefined });
    }
    await ctx.db.delete(slot._id);
  }
}

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("samples") },
  handler: async (ctx, args) => {
    await requireRole(ctx, args.token, "manager");
    const doomed = await ctx.db.get(args.id);
    if (doomed) await freeFreezerSlots(ctx, doomed.sample_id);
    const events = await ctx.db.query("sample_events").withIndex("by_sample", (q) => q.eq("sample_id", args.id)).collect();
    for (const e of events) await ctx.db.delete(e._id);
    await ctx.db.delete(args.id);
    return { success: true };
  },
});

export const listEvents = query({
  args: { token: v.optional(v.string()),
    sampleId: v.id("samples"),
    paginationOpts: v.optional(
      v.object({
        numItems: v.number(),
        cursor: v.union(v.string(), v.null()),
      })
    ),
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    const numItems = args.paginationOpts?.numItems ?? 50;
    const cursor = args.paginationOpts?.cursor ?? null;

    return await ctx.db
      .query("sample_events")
      .withIndex("by_sample", (q) => q.eq("sample_id", args.sampleId))
      .order("desc")
      .paginate({ numItems, cursor });
  },
});

export const createEvent = mutation({
  args: {
    token: v.optional(v.string()),
    sample_id: v.id("samples"),
    event_type: v.string(),
    description: v.optional(v.string()),
    performed_by: v.optional(v.id("users")),
    performed_at: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const me = await requireAuth(ctx, args.token);
    return await ctx.db.insert("sample_events", {
      sample_id: args.sample_id,
      event_type: args.event_type,
      description: args.description,
      performed_by: args.performed_by ?? me,
      performed_at: args.performed_at ?? Date.now(),
      notes: args.notes,
    });
  },
});

export const updateEvent = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("sample_events"),
    event_type: v.optional(v.string()),
    description: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, ...fields }) => {
    await requireAuth(ctx, token);
    const patch: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(fields)) {
      if (val !== undefined) patch[k] = val;
    }
    await ctx.db.patch(id, patch);
    return { success: true };
  },
});

export const deleteEvent = mutation({
  args: { token: v.optional(v.string()), id: v.id("sample_events") },
  handler: async (ctx, { token, id }) => {
    await requireAuth(ctx, token);
    await ctx.db.delete(id);
    return { success: true };
  },
});

/** The whole sample registry for the Samples page (newest first). */
export const listAll = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return await ctx.db.query("samples").order("desc").take(8000); // ponytail: one query, page on the server past this
  },
});

/** Chain-of-custody log for the Samples page (newest first), with sample code and who did it. */
export const listAllEvents = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    const rows = await ctx.db.query("sample_events").order("desc").take(2000);
    const names = new Map<string, string>();
    const codes = new Map<string, string>();
    return await Promise.all(rows.map(async (e) => {
      if (!codes.has(e.sample_id)) codes.set(e.sample_id, (await ctx.db.get(e.sample_id))?.sample_id ?? "(deleted)");
      if (e.performed_by && !names.has(e.performed_by)) names.set(e.performed_by, (await ctx.db.get(e.performed_by))?.full_name ?? "Unknown");
      return { ...e, sample_code: codes.get(e.sample_id)!, user_name: e.performed_by ? names.get(e.performed_by)! : "System" };
    }));
  },
});
