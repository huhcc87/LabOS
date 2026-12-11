import { query, mutation } from "./tenant";
import { v } from "convex/values";
import { requireAuth } from "./authHelper";
import { sha256Hex } from "./cryptoSecrets";

export const list = query({
  args: { token: v.optional(v.string()), search: v.optional(v.string()), paginationOpts: v.optional(v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) })) },
  handler: async (ctx, { token }) => {
    if (!token) return [];
    const hashed = await sha256Hex(token);
    const session = await ctx.db.query("sessions").withIndex("by_token", (q) => q.eq("token", hashed)).first();
    if (!session) return [];
    return ctx.db.query("notifications").withIndex("by_user", (q) => q.eq("user_id", session.user_id)).order("desc").collect();
  },
});

/** The signed-in person's unread messages, newest first, for the bell. */
export const mine = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    return await ctx.db.query("notifications").withIndex("by_user_read", (q) => q.eq("user_id", userId).eq("is_read", false)).order("desc").take(30);
  },
});

/** Marks one of your own messages read; with no id, all of them. */
export const markRead = mutation({
  args: { token: v.optional(v.string()), id: v.optional(v.id("notifications")) },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const rows = id ? [await ctx.db.get(id)] : await ctx.db.query("notifications").withIndex("by_user_read", (q) => q.eq("user_id", userId).eq("is_read", false)).take(500);
    for (const n of rows) if (n?.user_id === userId) await ctx.db.patch(n._id, { is_read: true });
  },
});
