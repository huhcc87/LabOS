import { query } from "./tenant";
import { v } from "convex/values";
import { requireAuth } from "./authHelper";

const DAY = 86_400_000;
const LOOK_BACK = 90 * DAY;

/**
 * Reorder forecast: how fast each item was really used over the last 90 days, and so when it runs out.
 * Lists items at or under their minimum and items that run out within 30 days. No use recorded means no date, never a guess.
 */
export const inventoryPredictions = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    const now = Date.now();
    const used = new Map<string, { total: number; first: number }>();
    if (ctx.labId) {
      for (const log of await ctx.db.query("audit_logs").withIndex("by_lab_action", (q) => q.eq("lab_id", ctx.labId!).eq("action", "consume").gte("created_at", now - LOOK_BACK)).collect()) {
        let n = 0;
        try { n = Number(JSON.parse(log.details ?? "{}").quantity); } catch { /* an older log without details */ }
        if (!log.entity_id || !(n > 0)) continue;
        const u = used.get(log.entity_id);
        used.set(log.entity_id, { total: (u?.total ?? 0) + n, first: Math.min(u?.first ?? Infinity, log.created_at) });
      }
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    const out = [];
    for (const i of await ctx.db.query("inventory").collect()) {
      const u = used.get(i._id);
      const days = u ? Math.max(1, Math.round((now - u.first) / DAY)) : 0;
      const perDay = u && days >= 7 ? u.total / days : 0; // less than a week says little
      const left = i.quantity <= 0 ? 0 : perDay ? Math.floor(i.quantity / perDay) : null;
      const low = i.quantity <= 0 || (i.minimum_quantity !== undefined && i.quantity <= i.minimum_quantity);
      if (!low && (left === null || left > 30)) continue;
      out.push({
        item_id: i._id, item_name: i.name, current_quantity: i.quantity, reorder_threshold: i.minimum_quantity ?? null, unit: i.unit ?? "",
        days_until_stockout: left,
        urgency: left !== null && left <= 3 ? "critical" : low || (left !== null && left <= 14) ? "high" : "medium",
        basis: perDay ? `${round(u!.total)} used in ${days} days` : null,
        // The lab's own "most we keep" decides; without one, enough for twice the minimum or 30 days of use.
        recommended_order_quantity: Math.ceil(Math.max(1, i.maximum_quantity ? i.maximum_quantity - i.quantity : Math.max((i.minimum_quantity ?? 0) * 2, perDay * 30) - i.quantity)),
      });
    }
    return out.sort((a, b) => (a.days_until_stockout ?? 9999) - (b.days_until_stockout ?? 9999) || a.item_name.localeCompare(b.item_name));
  },
});

export const history = query({
  args: { token: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { token, limit }) => {
    const userId = await requireAuth(ctx, token);
    return ctx.db
      .query("ai_chat_history")
      .withIndex("by_user", (q) => q.eq("user_id", userId))
      .order("desc")
      .take(limit ?? 50);
  },
});
