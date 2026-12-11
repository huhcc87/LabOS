import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { requireAuth } from "./authHelper";
import { assertStorage } from "./planLimits";

export const list = query({
  args: {
    token: v.optional(v.string()),
    entity_type: v.string(),
    entity_id: v.string(),
  },
  handler: async (ctx, { token, entity_type, entity_id }) => {
    await requireAuth(ctx, token);
    return ctx.db
      .query("attachments")
      .withIndex("by_entity", (q) =>
        q.eq("entity_type", entity_type).eq("entity_id", entity_id)
      )
      .collect();
  },
});

export const upload = mutation({
  args: {
    token: v.optional(v.string()),
    entity_type: v.string(),
    entity_id: v.string(),
    filename: v.string(),
    file_size: v.optional(v.number()),
    mime_type: v.optional(v.string()),
    url: v.optional(v.string()),
  },
  handler: async (ctx, { token, entity_type, entity_id, filename, file_size, mime_type, url }) => {
    const userId = await requireAuth(ctx, token);
    const me = await ctx.db.get(userId);
    if (me) await assertStorage(ctx, me, file_size ?? 0);
    return ctx.db.insert("attachments", {
      entity_type,
      entity_id,
      filename,
      file_size,
      mime_type,
      url,
      uploaded_by: userId,
      created_at: Date.now(),
    });
  },
});

export const remove = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("attachments"),
  },
  handler: async (ctx, { token, id }) => {
    await requireAuth(ctx, token);
    const f = await ctx.db.get(id);
    // Files on requests and stock items have their own rules (attachedFiles.ts).
    if (f && ["request", "inventory"].includes(f.entity_type)) throw new ConvexError("Open the request or stock item to remove its files.");
    await ctx.db.delete(id);
    return { success: true };
  },
});

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("attachments") },
  handler: async (ctx, { token, id }) => {
    await requireAuth(ctx, token);
    return ctx.db.get(id);
  },
});
