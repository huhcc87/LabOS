/** One stock item in full, and what the lab used over a period. */
import { query } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hasRole, hubGuard } from "./authHelper";
import { filesOf } from "./attachedFiles";
import { historyOf, namer, sameProduct } from "./recordHistory";

const { requireAuth } = hubGuard("Resources");
const DAY = 86_400_000;

export const detail = query({
  args: { token: v.optional(v.string()), id: v.id("inventory") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const item = await ctx.db.get(id);
    if (!item) throw new ConvexError("Item not found.");
    const isManager = hasRole((await ctx.db.get(userId))!.role, "manager");
    const nameOf = namer(ctx);
    const history = await historyOf(ctx, "inventory", [id]);
    const orders = (await ctx.db.query("reagent_cart").collect()).filter((r) => sameProduct(r, item)).sort((a, b) => b.created_at - a.created_at);
    return {
      item: { ...item, added_by: item.created_by ? await nameOf(item.created_by) : null },
      lots: (await ctx.db.query("inventory_lots").withIndex("by_inventory", (q) => q.eq("inventory_id", id)).collect())
        .sort((a, b) => Number(b.quantity_remaining > 0) - Number(a.quantity_remaining > 0) || (a.expiry_date ?? Infinity) - (b.expiry_date ?? Infinity)),
      files: (await filesOf(ctx, "inventory", id)).map(({ added_by, ...f }) => ({ ...f, canRemove: isManager || added_by === userId })),
      history,
      used_90_days: history.filter((h) => h.action === "consume" && h.at > Date.now() - 90 * DAY).reduce((s, h) => s + (h.quantity ?? 0), 0),
      orders: orders.slice(0, 6).map((r) => ({ id: r._id, status: r.status, at: r.ordered_at ?? r.created_at, quantity: r.quantity, unit_price: r.unit_price ?? null, supplier: r.supplier ?? "", isOpenable: isManager || r.user_id === userId })),
    };
  },
});

/** Used and added per item between two dates. `include_all` also lists items nobody touched. */
export const useReport = query({
  args: { token: v.optional(v.string()), from: v.number(), to: v.number(), include_all: v.optional(v.boolean()) },
  handler: async (ctx, { token, from, to, include_all }) => {
    await requireAuth(ctx, token);
    const used = new Map<string, number>(), received = new Map<string, number>();
    const add = (m: Map<string, number>, id: string, n: unknown) => { if (typeof n === "number" && n > 0) m.set(id, (m.get(id) ?? 0) + n); };
    for (const action of ["consume", "receive", "update"]) {
      const logs = await ctx.db.query("audit_logs").withIndex("by_lab_action", (q) => q.eq("lab_id", ctx.labId!).eq("action", action).gte("created_at", from).lt("created_at", to)).collect();
      for (const log of logs) {
        if (log.entity_type !== "inventory" || !log.entity_id) continue;
        const d = JSON.parse(log.details ?? "{}") as { quantity?: number; changes?: { quantity?: { from?: number; to?: number } } };
        if (action === "consume") add(used, log.entity_id, d.quantity);
        else if (action === "receive") add(received, log.entity_id, d.quantity);
        else if (d.changes?.quantity) add(received, log.entity_id, (d.changes.quantity.to ?? 0) - (d.changes.quantity.from ?? 0)); // counted up by hand
      }
    }
    return (await ctx.db.query("inventory").collect())
      .filter((i) => include_all || used.has(i._id) || received.has(i._id))
      .map((i) => ({
        id: i._id, name: i.name, catalog: i.catalog_number ?? "", vendor: i.supplier ?? "", category: i.category ?? "", location: i.location ?? "", unit: i.unit ?? "",
        used: used.get(i._id) ?? 0, received: received.get(i._id) ?? 0, on_hand: i.quantity, unit_cost: i.cost_per_unit || null, cost_used: !i.cost_per_unit ? null : Math.round((used.get(i._id) ?? 0) * i.cost_per_unit * 100) / 100,
      }))
      .sort((a, b) => (b.cost_used ?? 0) - (a.cost_used ?? 0) || b.used - a.used || a.name.localeCompare(b.name));
  },
});
