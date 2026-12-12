/** Repeat orders: a request comes back on its own every N days, weeks or months, through the usual approval. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { nextAfter } from "../../convex/repeatOrders";
import { labSetup } from "./labSetup";

const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 31, 9);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

test("next dates: days, weeks, and months that keep the day (or the month's last day)", () => {
  expect(nextAfter(T0, 10, "day")).toBe(T0 + 10 * DAY);
  expect(nextAfter(T0, 2, "week")).toBe(T0 + 14 * DAY);
  expect(new Date(nextAfter(T0, 1, "month")).toISOString().slice(0, 10)).toBe("2027-02-28");
  expect(new Date(nextAfter(Date.UTC(2027, 0, 15), 3, "month")).toISOString().slice(0, 10)).toBe("2027-04-15");
});

async function request() {
  const s = await labSetup();
  const id = await s.t.mutation(api.reagentCart.create, { token: "ann", name: "Pipette tips", quantity: 4, unit_price: 25, supplier: "VWR", catalog_number: "T-200" }) as Id<"reagent_cart">;
  return { ...s, id };
}

test("a custom repeat is checked, and only the requester or a manager sets it", async () => {
  const s = await request();
  expect(await s.t.mutation(api.repeatOrders.setRepeat, { token: "ann", id: s.id, every: 10, unit: "day" })).toBe(T0 + 10 * DAY);
  expect(await s.t.run((ctx) => ctx.db.get(s.id))).toMatchObject({ repeat_every: 10, repeat_unit: "day", next_reorder_at: T0 + 10 * DAY });
  for (const [every, unit] of [[0, "day"], [400, "day"], [3, "year"], [1.5, "week"]] as const)
    await expect(s.t.mutation(api.repeatOrders.setRepeat, { token: "ann", id: s.id, every, unit })).rejects.toThrow(/Choose 1 to|days, weeks or months/);
  await expect(s.t.mutation(api.repeatOrders.setRepeat, { token: "bob", id: s.id, every: 1, unit: "week" })).rejects.toThrow(/your own/);
  await s.t.mutation(api.repeatOrders.setRepeat, { token: "manager", id: s.id, every: 3, unit: "month" });
  await s.t.mutation(api.repeatOrders.setRepeat, { token: "ann", id: s.id });
  expect(await s.t.run((ctx) => ctx.db.get(s.id))).not.toHaveProperty("next_reorder_at");
});

test("when due, a copy is requested (waiting for approval), the requester is told, and the next date moves on", async () => {
  const s = await request();
  await s.t.mutation(api.repeatOrders.setRepeat, { token: "ann", id: s.id, every: 10, unit: "day" });
  vi.setSystemTime(T0 + 9 * DAY);
  await s.t.mutation(internal.repeatOrders.orderDue, {});
  expect(await s.t.run((ctx) => ctx.db.query("reagent_cart").collect())).toHaveLength(1);
  vi.setSystemTime(T0 + 10 * DAY + 3_600_000);
  await s.t.mutation(internal.repeatOrders.orderDue, {});
  await s.t.mutation(internal.repeatOrders.orderDue, {}); // twice the same day: still one copy
  const rows = await s.t.run((ctx) => ctx.db.query("reagent_cart").collect());
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({ name: "Pipette tips", quantity: 4, supplier: "VWR", unit_price: 25, user_id: s.ann, lab_id: s.labA, status: "pending", notes: "Repeat order (every 10 days)" });
  expect(rows[0].next_reorder_at).toBe(T0 + 20 * DAY);
  const notes = await s.t.run((ctx) => ctx.db.query("notifications").collect());
  expect(notes.some((n) => n.user_id === s.ann && n.title === "Repeat order added: Pipette tips")).toBe(true);
});

test("a cancelled request stops repeating", async () => {
  const s = await request();
  await s.t.mutation(api.repeatOrders.setRepeat, { token: "ann", id: s.id, every: 1, unit: "week" });
  await s.t.mutation(api.reagentCart.update, { token: "ann", id: s.id, status: "cancelled" });
  vi.setSystemTime(T0 + 8 * DAY);
  await s.t.mutation(internal.repeatOrders.orderDue, {});
  const rows = await s.t.run((ctx) => ctx.db.query("reagent_cart").collect());
  expect(rows).toMatchObject([{ status: "cancelled" }]);
  expect(rows[0]).not.toHaveProperty("next_reorder_at");
});
