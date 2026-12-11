/** Files kept with a purchase request (quotes, confirmations, packing slips) or a stock item (data sheets, certificates). */
import { mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hasRole, hubGuard } from "./authHelper";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { assertStorage } from "./planLimits";
import { openRequest } from "./requestRules";

const { requireAuth } = hubGuard("Resources");
const MAX_FILE = 20 * 1024 * 1024;
const kinds = v.union(v.literal("request"), v.literal("inventory"));
type Kind = "request" | "inventory";

/** Throws unless this person may open the record the file belongs to. */
async function assertOpen(ctx: QueryCtx, token: string | undefined, kind: Kind, id: string) {
  if (kind === "request") { await openRequest(ctx, token, id as Id<"reagent_cart">); return; }
  await requireAuth(ctx, token);
  if (!(await ctx.db.get(id as Id<"inventory">))) throw new ConvexError("Item not found.");
}

export const uploadUrl = mutation({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => { await requireAuth(ctx, token); return await ctx.storage.generateUploadUrl(); },
});

export const add = mutation({
  args: { token: v.optional(v.string()), entity_type: kinds, entity_id: v.string(), storage_id: v.id("_storage"), filename: v.string() },
  handler: async (ctx, { token, entity_type, entity_id, storage_id, filename }) => {
    const userId = await requireAuth(ctx, token);
    const meta = await ctx.db.system.get(storage_id);
    if (!meta) throw new ConvexError("The file did not upload. Try again.");
    // ponytail: a refused upload stays in storage with nothing pointing at it; sweep such files in a cron if they add up.
    await assertOpen(ctx, token, entity_type, entity_id);
    if (meta.size > MAX_FILE) throw new ConvexError("That file is too big (20 MB at most).");
    await assertStorage(ctx, (await ctx.db.get(userId))!, meta.size);
    return await ctx.db.insert("attachments", {
      entity_type, entity_id, storage_id, filename: filename.trim().slice(0, 200) || "file", file_size: meta.size, mime_type: meta.contentType, uploaded_by: userId, created_at: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("attachments") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const f = await ctx.db.get(id);
    if (!f || !["request", "inventory"].includes(f.entity_type)) throw new ConvexError("File not found.");
    await assertOpen(ctx, token, f.entity_type as Kind, f.entity_id);
    if (f.uploaded_by !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("You can only remove files you added.");
    if (f.storage_id) await ctx.storage.delete(f.storage_id);
    await ctx.db.delete(id);
  },
});

export async function filesOf(ctx: QueryCtx, kind: Kind, id: string) {
  const rows = await ctx.db.query("attachments").withIndex("by_entity", (q) => q.eq("entity_type", kind).eq("entity_id", id)).collect();
  return await Promise.all(rows.map(async (f) => ({
    id: f._id, filename: f.filename, size: f.file_size ?? 0, at: f.created_at, added_by: f.uploaded_by,
    by: (await ctx.db.get(f.uploaded_by))?.full_name ?? "Unknown", url: f.storage_id ? await ctx.storage.getUrl(f.storage_id) : (f.url ?? null),
  })));
}

/** Called when the record itself is deleted. */
export async function dropFiles(ctx: Pick<MutationCtx, "db" | "storage">, kind: Kind, id: string): Promise<void> {
  for (const f of await ctx.db.query("attachments").withIndex("by_entity", (q) => q.eq("entity_type", kind).eq("entity_id", id)).collect()) {
    if (f.storage_id) await ctx.storage.delete(f.storage_id);
    await ctx.db.delete(f._id);
  }
}
