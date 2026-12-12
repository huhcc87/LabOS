/**
 * Repeat orders: a request can come back on its own every N days, weeks or months. When it is due, a copy is added
 * as a new request and goes through the same approval rules as one typed in by hand.
 */
import { mutation, scopeDb } from "./tenant";
import { internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { hubGuard, hasRole } from "./authHelper";
import { insertRequest } from "./reagentCart";
import { tellApprovers } from "./requestRules";

const { requireAuth } = hubGuard("Resources");
const DAY = 86_400_000;
export const REPEAT_UNITS = ["day", "week", "month"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];
const MAX_EVERY: Record<RepeatUnit, number> = { day: 365, week: 52, month: 24 };
const STOPPED = ["cancelled", "rejected"];

/** The next date after `from`, `every` days, weeks or months later (a month keeps the day, or the month's last day). */
export function nextAfter(from: number, every: number, unit: RepeatUnit): number {
  if (unit === "day") return from + every * DAY;
  if (unit === "week") return from + every * 7 * DAY;
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + every);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.getTime();
}

/** Repeat a request every `every` days/weeks/months, or stop repeating it (no `every`). The first copy comes one interval from now. */
export const setRepeat = mutation({
  args: { token: v.optional(v.string()), id: v.id("reagent_cart"), every: v.optional(v.number()), unit: v.optional(v.string()) },
  handler: async (ctx, { token, id, every, unit }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const item = await ctx.db.get(id);
    if (!item) throw new ConvexError("Request not found.");
    if (item.user_id !== userId && !hasRole(me.role, "manager")) throw new ConvexError("You can only change your own requests.");
    if (every === undefined) {
      await ctx.db.patch(id, { repeat_every: undefined, repeat_unit: undefined, next_reorder_at: undefined });
      return null;
    }
    if (!(REPEAT_UNITS as readonly string[]).includes(unit ?? "")) throw new ConvexError("Repeat every so many days, weeks or months.");
    const u = unit as RepeatUnit;
    if (!Number.isInteger(every) || every < 1 || every > MAX_EVERY[u]) throw new ConvexError(`Choose 1 to ${MAX_EVERY[u]} ${u}s.`);
    if (STOPPED.includes(item.status)) throw new ConvexError("This request was cancelled or rejected, so it can't repeat.");
    const next = nextAfter(Date.now(), every, u);
    await ctx.db.patch(id, { repeat_every: every, repeat_unit: u, next_reorder_at: next });
    return next;
  },
});

/** Cron: add the next copy of every repeat order that is due. */
export const orderDue = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db.query("reagent_cart").withIndex("by_next_reorder", (q) => q.gt("next_reorder_at", 0).lte("next_reorder_at", now)).take(200);
    for (const r of due) {
      const owner = await ctx.db.get(r.user_id);
      const unit = r.repeat_unit as RepeatUnit;
      if (STOPPED.includes(r.status) || !r.lab_id || !owner?.is_active || !r.repeat_every || !(REPEAT_UNITS as readonly string[]).includes(unit)) {
        await ctx.db.patch(r._id, { repeat_every: undefined, repeat_unit: undefined, next_reorder_at: undefined });
        continue;
      }
      const db = scopeDb(ctx.db, r.lab_id, r.user_id);
      const id = await insertRequest({ db }, r.user_id, {
        name: r.name, quantity: r.quantity, supplier: r.supplier, catalog_number: r.catalog_number, unit: r.unit, unit_price: r.unit_price,
        url: r.url, size: r.size, cas: r.cas, project: r.project, grant: r.grant, budget_code: r.budget_code, type: r.type, custom_fields: r.custom_fields,
        notes: `Repeat order (every ${r.repeat_every} ${unit}${r.repeat_every > 1 ? "s" : ""})`,
      });
      await tellApprovers({ db }, r.user_id, [id]);
      await db.insert("notifications", {
        user_id: r.user_id, channel: "in_app", is_read: false, entity_type: "request", entity_id: id, created_at: now,
        title: `Repeat order added: ${r.name}`, message: `${r.quantity} × ${r.name} was requested again, as set to repeat every ${r.repeat_every} ${unit}${r.repeat_every > 1 ? "s" : ""}.`,
      });
      let next = r.next_reorder_at!;
      while (next <= now) next = nextAfter(next, r.repeat_every, unit);
      await ctx.db.patch(r._id, { next_reorder_at: next });
    }
  },
});
