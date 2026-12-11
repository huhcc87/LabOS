// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { vendorKey } from "../../convex/vendorNames";
import { labSetup } from "./labSetup";

const NOW = Date.UTC(2026, 11, 10, 15, 0);
const DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

type Lab = Awaited<ReturnType<typeof labSetup>>;
const stock = (s: Lab, more: object = {}) => s.t.mutation(api.inventory.create, { token: "ann", name: "Ethanol", quantity: 10, unit: "bottle", supplier: "Fisher", catalog_number: "E-1", cost_per_unit: 12, minimum_quantity: 4, ...more }) as Promise<Id<"inventory">>;

test("a stock item tells its whole story", async () => {
  const s = await labSetup();
  const id = await stock(s);
  await s.t.mutation(api.inventory.update, { token: "bob", id, quantity: 7 });
  await s.t.mutation(api.inventory.update, { token: "manager", id, cost_per_unit: 15, location: "Cabinet 2" });
  await s.t.mutation(api.receiving.receive, { token: "ann", inventory_id: id, lot_number: "L1", quantity: 5 });
  const d = await s.t.query(api.stockRecords.detail, { token: "ann", id });
  expect(d.item).toMatchObject({ quantity: 12, added_by: "Ann Staff" });
  expect(d.lots).toMatchObject([{ lot_number: "L1", quantity_remaining: 5 }]);
  expect(d.history.map((h) => [h.action, h.who])).toEqual([["receive", "Ann Staff"], ["update", "Max Manager"], ["consume", "Bob Staff"]]);
  expect(d.history[1].changes).toContainEqual({ field: "cost_per_unit", from: 12, to: 15 });
  expect(d.used_90_days).toBe(3);
  await expect(s.t.query(api.stockRecords.detail, { token: "other", id })).rejects.toThrow(/not found/i);
});

test("stock that falls to its minimum asks for more on its own, up to the most you keep", async () => {
  const s = await labSetup();
  const id = await stock(s, { maximum_quantity: 20, auto_reorder: true });
  await s.t.mutation(api.inventory.update, { token: "bob", id, quantity: 5 });
  expect(await s.t.run((ctx) => ctx.db.query("reagent_cart").collect())).toEqual([]);
  await s.t.mutation(api.inventory.update, { token: "bob", id, quantity: 3 });
  await s.t.mutation(api.inventory.update, { token: "bob", id, quantity: 2 });
  expect(await s.t.run((ctx) => ctx.db.query("reagent_cart").collect())).toMatchObject([{ name: "Ethanol", quantity: 17, status: "pending" }]);
  const quiet = await stock(s, { name: "Tips", catalog_number: "T-1" });
  await s.t.mutation(api.inventory.update, { token: "bob", id: quiet, quantity: 0 });
  expect(await s.t.run((ctx) => ctx.db.query("reagent_cart").collect())).toHaveLength(1);
  await expect(stock(s, { name: "Bad", maximum_quantity: 2 })).rejects.toThrow(/more than/i);
});

test("an expiry date can be cleared, a count can't go below zero, and empty fields are not called changes", async () => {
  const s = await labSetup();
  const id = await stock(s, { expiry_date: NOW + DAY, notes: undefined });
  await s.t.mutation(api.inventory.update, { token: "ann", id, notes: "", maximum_quantity: 0 });
  await s.t.mutation(api.inventory.update, { token: "ann", id, expiry_date: null });
  expect((await s.t.run((ctx) => ctx.db.get(id)))?.expiry_date).toBeUndefined();
  expect((await s.t.query(api.stockRecords.detail, { token: "ann", id })).history.map((h) => h.changes)).toEqual([[{ field: "expiry_date", from: NOW + DAY, to: null }]]);
  await expect(s.t.mutation(api.inventory.update, { token: "ann", id, quantity: -1 })).rejects.toThrow(/below 0/);
});

test("the use report adds up one period", async () => {
  const s = await labSetup();
  const id = await stock(s);
  vi.setSystemTime(NOW - 60 * DAY);
  await s.t.mutation(api.inventory.update, { token: "bob", id, quantity: 9 });
  vi.setSystemTime(NOW);
  await s.t.mutation(api.receiving.receive, { token: "ann", inventory_id: id, lot_number: "L1", quantity: 6 });
  await s.t.mutation(api.inventory.update, { token: "bob", id, quantity: 11 });
  await stock(s, { name: "Never touched", catalog_number: "N" });
  const r = await s.t.query(api.stockRecords.useReport, { token: "ann", from: NOW - DAY, to: NOW + DAY });
  expect(r).toMatchObject([{ name: "Ethanol", used: 4, received: 6, on_hand: 11, cost_used: 48 }]);
  expect(await s.t.query(api.stockRecords.useReport, { token: "ann", from: NOW - DAY, to: NOW + DAY, include_all: true })).toHaveLength(2);
  expect(await s.t.query(api.stockRecords.useReport, { token: "other", from: 0, to: NOW + DAY, include_all: true })).toEqual([]);
});

test("spellings of one vendor are found and joined", async () => {
  expect(vendorKey("abcam (ab290)")).toBe(vendorKey("Abcam, Inc."));
  expect(vendorKey("3M")).not.toBe(vendorKey("Abcam"));
  const s = await labSetup();
  await stock(s, { supplier: "abcam (ab290)" });
  const cart = await s.t.mutation(api.reagentCart.create, { token: "ann", name: "Antibody", quantity: 1, supplier: "Abcam" });
  await s.t.mutation(api.inventory.create, { token: "ann", name: "Lone", quantity: 1, supplier: "Zymo" });
  const before = await s.t.query(api.vendorNames.list, { token: "manager" });
  expect(before.groups.map((g) => g.map((v) => v.name).sort())).toEqual([["Abcam", "abcam (ab290)"]]);
  await expect(s.t.mutation(api.vendorNames.merge, { token: "ann", from: ["abcam (ab290)"], to: "Abcam" })).rejects.toThrow();
  expect(await s.t.mutation(api.vendorNames.merge, { token: "manager", from: ["abcam (ab290)"], to: "Abcam" })).toBe(1);
  const after = await s.t.query(api.vendorNames.list, { token: "manager" });
  expect(after.groups).toEqual([]);
  expect(after.vendors.find((v) => v.name === "Abcam")).toMatchObject({ items: 1, requests: 1 });
  expect((await s.t.run((ctx) => ctx.db.get(cart)))?.supplier).toBe("Abcam");
});

test("copies of the lab's records are made on time, kept to the newest, and only managers get them", async () => {
  const s = await labSetup();
  await stock(s, { name: "=cmd|evil" });
  await expect(s.t.mutation(api.backups.save, { token: "ann", plan: { inventory: "weekly", samples: "never", orders: "never" } })).rejects.toThrow();
  await s.t.mutation(api.backups.save, { token: "manager", plan: { inventory: "weekly", samples: "never", orders: "never" } });
  const round = async () => { await s.t.mutation(internal.backups.run, {}); await s.t.finishAllScheduledFunctions(vi.runAllTimers); };
  await round();
  await round(); // same day: nothing new
  let o = await s.t.query(api.backups.overview, { token: "manager" });
  expect(o.copies).toMatchObject([{ kind: "inventory", rows: 1 }]);
  const text = await s.t.run(async (ctx) => (await ctx.storage.get((await ctx.db.query("lab_backups").first())!.storage_id))!.text());
  expect(text).toContain("'=cmd|evil");
  expect(await s.t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => /copy/i.test(n.title)).length)).toBeGreaterThan(0);
  for (let i = 1; i <= 16; i++) { vi.setSystemTime(NOW + i * 8 * DAY); await round(); }
  await s.t.run(async (ctx) => { for (const x of await ctx.db.query("sessions").collect()) await ctx.db.patch(x._id, { expires_at: Date.now() + 1e9 }); });
  o = await s.t.query(api.backups.overview, { token: "manager" });
  expect(o.copies).toHaveLength(15);
  await expect(s.t.query(api.backups.overview, { token: "ann" })).rejects.toThrow();
  expect((await s.t.query(api.backups.overview, { token: "other" })).copies).toEqual([]);
  await s.t.mutation(api.backups.makeNow, { token: "manager", kind: "samples" });
  await s.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await s.t.query(api.backups.overview, { token: "manager" })).copies.some((c) => c.kind === "samples")).toBe(true);
});

test("the reorder forecast fills up to the most the lab keeps, or twice the minimum when that is not set", async () => {
  const s = await labSetup();
  await stock(s, { name: "Capped", quantity: 2, maximum_quantity: 9 });
  await stock(s, { name: "Uncapped", quantity: 2, maximum_quantity: 0 });
  const rows = await s.t.query(api.aiChat.inventoryPredictions, { token: "ann" });
  const list = (Array.isArray(rows) ? rows : (rows as { predictions: typeof rows }).predictions) as { item_name: string; recommended_order_quantity: number }[];
  expect(Object.fromEntries(list.map((r) => [r.item_name, r.recommended_order_quantity]))).toEqual({ Capped: 7, Uncapped: 6 });
});

test("deleting a stock item removes its lots too, so no lot points at nothing", async () => {
  const s = await labSetup();
  const id = await stock(s);
  await s.t.mutation(api.receiving.receive, { token: "ann", inventory_id: id, lot_number: "L9", quantity: 2 });
  await s.t.mutation(api.inventory.remove, { token: "manager", id });
  expect(await s.t.run((ctx) => ctx.db.query("inventory_lots").withIndex("by_inventory", (q) => q.eq("inventory_id", id)).collect())).toEqual([]);
});
