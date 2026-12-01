import { query, mutation } from "./tenant";
import { v } from "convex/values";
import { hubGuard } from "./authHelper";
const { requireAuth, requireRole } = hubGuard("Sample Hub");

export const list = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return await ctx.db.query("sample_projects").order("asc").take(500);
  },
});

export const create = mutation({
  args: { token: v.optional(v.string()), name: v.string(), description: v.optional(v.string()) },
  handler: async (ctx, { token, name, description }) => {
    await requireAuth(ctx, token);
    const clean = name.trim();
    if (!clean) throw new Error("Project name can't be empty.");
    const all = await ctx.db.query("sample_projects").take(500);
    if (all.some((p) => p.name.toLowerCase() === clean.toLowerCase())) throw new Error(`Project "${clean}" already exists.`);
    return await ctx.db.insert("sample_projects", { name: clean, description: description?.trim() || undefined, created_at: Date.now() });
  },
});

export const rename = mutation({
  args: { token: v.optional(v.string()), id: v.id("sample_projects"), name: v.string() },
  handler: async (ctx, { token, id, name }) => {
    await requireAuth(ctx, token);
    const clean = name.trim();
    if (!clean) throw new Error("Project name can't be empty.");
    const all = await ctx.db.query("sample_projects").take(500);
    if (all.some((p) => p._id !== id && p.name.toLowerCase() === clean.toLowerCase())) throw new Error(`Project "${clean}" already exists.`);
    await ctx.db.patch(id, { name: clean });
  },
});

/** Deleting a project keeps its samples; they just show as "No project". */
export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("sample_projects") },
  handler: async (ctx, { token, id }) => {
    await requireRole(ctx, token, "manager");
    await ctx.db.delete(id);
  },
});
