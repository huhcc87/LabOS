/** What one booking costs. Plain helper shared by the billing page, bills and tests. Prices are in dollars. */
import type { Doc } from "./_generated/dataModel";

const HOUR = 3_600_000;
const QUARTER = HOUR / 4;
export const cents = (n: number) => Math.round(n * 100) / 100;

export interface Charge { hours: number; rate: number; amount: number; what: "use" | "missed" }

/**
 * Null when there is nothing to charge (yet): cancelled, waiting for approval, not over, or no price set.
 * Use is charged per quarter hour started, to the booked end, or to when it was marked complete if that was earlier.
 */
export function chargeFor(
  b: Pick<Doc<"bookings">, "start_time" | "end_time" | "status" | "ended_at">,
  inst: Pick<Doc<"instruments">, "rate_per_hour" | "external_rate_per_hour" | "no_show_fee">,
  outside: boolean, now: number,
): Charge | null {
  if (b.status === "no_show") return inst.no_show_fee ? { hours: 0, rate: 0, amount: cents(inst.no_show_fee), what: "missed" } : null;
  if (!["confirmed", "completed"].includes(b.status) || (b.status !== "completed" && b.end_time > now)) return null;
  const rate = (outside ? inst.external_rate_per_hour : undefined) ?? inst.rate_per_hour;
  const ms = Math.min(b.ended_at ?? b.end_time, b.end_time) - b.start_time;
  if (!rate || ms <= 0) return null;
  const hours = Math.ceil(ms / QUARTER) / 4;
  return { hours, rate, amount: cents(hours * rate), what: "use" };
}
