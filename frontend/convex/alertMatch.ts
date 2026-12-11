/** What each kind of alert rule matches right now. Used by the live preview and the background check, so they always agree. Plain helpers. */
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

export const DAY = 86_400_000;
export interface Match { key: string; name: string; detail: string }
export type RuleLike = Pick<Doc<"alert_rules">, "kind" | "days" | "below" | "contains">;
type Db = Pick<QueryCtx, "db">;

const ON_HAND = (s: Doc<"samples">) => !["not collected", "shipped", "consumed", "disposed"].includes(s.status.toLowerCase());
/** "in 3 days", "today", "2 days ago" */
export const when = (at: number, now: number): string => {
  const d = Math.ceil((at - now) / DAY);
  return d < 0 ? `${-d} ${d === -1 ? "day" : "days"} ago` : d === 0 ? "today" : `in ${d} ${d === 1 ? "day" : "days"}`;
};
const mentions = (rule: RuleLike, ...fields: (string | undefined)[]) => {
  const want = rule.contains?.trim().toLowerCase();
  return !want || fields.some((f) => f?.toLowerCase().includes(want));
};
const expiry = (at: number, now: number) => `${at < now ? "expired" : "expires"} ${when(at, now)}`;

/** `ctx.db` must already be lab-scoped. */
export async function findMatches(ctx: Db, rule: RuleLike, now: number): Promise<Match[]> {
  const until = now + (rule.days ?? 30) * DAY;
  const out: Match[] = [];
  const add = (key: string, name: string, detail: string) => out.push({ key, name, detail });
  switch (rule.kind) {
    case "stock_low":
      for (const i of await ctx.db.query("inventory").collect()) {
        const floor = i.minimum_quantity ?? rule.below;
        if (floor === undefined || i.quantity > floor || !mentions(rule, i.name, i.category, i.supplier, i.catalog_number, i.location)) continue;
        add(i._id, i.name, `${i.quantity} left${i.unit ? ` (${i.unit})` : ""}, minimum ${floor}`);
      }
      break;
    case "stock_expiry": {
      const items = new Map((await ctx.db.query("inventory").collect()).map((i) => [i._id as string, i]));
      for (const i of items.values()) if (i.expiry_date !== undefined && i.expiry_date <= until && i.quantity > 0 && mentions(rule, i.name, i.category, i.supplier, i.catalog_number, i.location)) add(i._id, i.name, expiry(i.expiry_date, now));
      for (const l of await ctx.db.query("inventory_lots").collect()) {
        const i = items.get(l.inventory_id);
        if (!i || l.expiry_date === undefined || l.expiry_date > until || l.quantity_remaining <= 0 || l.expiry_date === i.expiry_date || !mentions(rule, i.name, i.category, i.supplier, i.catalog_number, l.location)) continue;
        add(l._id, `${i.name}, lot ${l.lot_number}`, expiry(l.expiry_date, now));
      }
      break;
    }
    case "sample_expiry":
      for (const s of await ctx.db.query("samples").collect()) if (s.expires_at !== undefined && s.expires_at <= until && ON_HAND(s) && mentions(rule, s.sample_id, s.name, s.type, s.location)) add(s._id, s.sample_id, expiry(s.expires_at, now));
      break;
    case "calibration":
      for (const i of await ctx.db.query("instruments").collect()) if (i.next_calibration !== undefined && i.next_calibration <= until && !["retired", "not_used"].includes(i.status) && mentions(rule, i.name, i.model, i.location)) add(i._id, i.name, `calibration due ${when(i.next_calibration, now)}`);
      break;
    case "freezer": {
      // Nothing to poll: the sensor reports when it happens. The preview shows what is being watched.
      const names = new Map((await ctx.db.query("freezers").collect()).map((f) => [f._id as string, f.name]));
      for (const s of await ctx.db.query("iot_sensors").collect()) {
        const freezer = s.freezer_id && names.get(s.freezer_id);
        if (s.is_active && mentions(rule, s.name, freezer, s.location)) add(s._id, freezer ?? s.name, freezer ? `watched by ${s.name}` : "not linked to a freezer, so samples at risk can't be listed");
      }
      break;
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
