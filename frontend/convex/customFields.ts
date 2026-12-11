/** The lab's own extra fields on samples, stock items and purchase requests. Managers choose them; everyone fills them in. */
import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { requireAuth, requireRole } from "./authHelper";

export const customFieldArgs = v.optional(v.array(v.object({ label: v.string(), value: v.string() })));
const KINDS = ["text", "number", "date", "choice"];

export const list = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return await ctx.db.query("custom_field_defs").collect();
  },
});

export const create = mutation({
  args: { token: v.optional(v.string()), target: v.union(v.literal("samples"), v.literal("inventory"), v.literal("requests")), label: v.string(), kind: v.string(), options: v.optional(v.array(v.string())), required: v.boolean() },
  handler: async (ctx, { token, target, label, kind, options, required }) => {
    await requireRole(ctx, token, "manager");
    const name = label.trim().slice(0, 60);
    if (!name) throw new ConvexError("Give the field a name.");
    if (!KINDS.includes(kind)) throw new ConvexError("Choose what kind of field this is.");
    const choices = [...new Set((options ?? []).map((o) => o.trim()).filter(Boolean))];
    if (kind === "choice" && choices.length < 2) throw new ConvexError("Add at least two choices, separated by commas.");
    if ((await ctx.db.query("custom_field_defs").collect()).some((d) => d.target === target && d.label.toLowerCase() === name.toLowerCase())) throw new ConvexError(`${name} already exists.`);
    return await ctx.db.insert("custom_field_defs", { target, label: name, kind, options: kind === "choice" ? choices : undefined, required, created_at: Date.now() });
  },
});

/** Removes the field from the form. Values already filled in stay on their records. */
export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("custom_field_defs") },
  handler: async (ctx, { token, id }) => {
    await requireRole(ctx, token, "manager");
    await ctx.db.delete(id);
  },
});
