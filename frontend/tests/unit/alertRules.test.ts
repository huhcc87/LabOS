// @vitest-environment edge-runtime
/** Alert rules: preview shows what would match, each thing is told once, low stock drafts an order that still needs approval, and a warm freezer names its samples. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

const NOW = Date.UTC(2026, 11, 10, 15);
const DAY = 86_400_000, HOUR = 3_600_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function setup() {
  const s = await labSetup();
  const item = (name: string, quantity: number, more = {}, lab = s.labA) => s.t.run((ctx) => ctx.db.insert("inventory", { lab_id: lab, name, quantity, created_at: NOW, updated_at: NOW, ...more }));
  const inbox = (user: typeof s.ann) => s.t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.user_id === user));
  const run = () => s.t.mutation(internal.alertRules.runLab, { lab_id: s.labA });
  const rule = { name: "Low stock", kind: "stock_low" as const, email: "none" as const, user_ids: [s.ann], is_active: true };
  return { ...s, item, inbox, run, rule };
}

test("preview lists what would match now, in this lab only", async () => {
  const { t, item, rule, labB } = await setup();
  await item("Ethanol", 1, { minimum_quantity: 2, category: "Solvents" });
  await item("Tips", 1, { minimum_quantity: 2, category: "Plastics" });
  await item("Agar", 3);
  await item("Secret", 0, { minimum_quantity: 2 }, labB);
  const names = async (more = {}) => (await t.query(api.alertRules.preview, { token: "manager", rule: { ...rule, ...more } })).items.map((i) => i.name);
  expect(await names()).toEqual(["Ethanol", "Tips"]);
  expect(await names({ contains: "solv" })).toEqual(["Ethanol"]);
  expect(await names({ below: 5 })).toEqual(["Agar", "Ethanol", "Tips"]);
  await expect(t.query(api.alertRules.preview, { token: "ann", rule })).rejects.toThrow();
});

test("each thing is told once, and again only after it was fixed", async () => {
  const { t, item, rule, run, inbox, ann, bob } = await setup();
  const id = await item("Ethanol", 1, { minimum_quantity: 2 });
  await t.mutation(api.alertRules.save, { token: "manager", rule });
  await run(); await run();
  expect(await inbox(ann)).toHaveLength(1);
  expect((await inbox(ann))[0].message).toContain("Ethanol (1 left, minimum 2)");
  expect(await inbox(bob)).toHaveLength(0);
  await item("Tips", 0, { minimum_quantity: 1 });
  await run();
  expect(await inbox(ann)).toHaveLength(2);
  expect((await inbox(ann))[1].message).not.toContain("Ethanol");
  await t.run((ctx) => ctx.db.patch(id, { quantity: 9 })); await run();
  await t.run((ctx) => ctx.db.patch(id, { quantity: 1 })); await run();
  expect(await inbox(ann)).toHaveLength(3);
  expect((await t.query(api.alertRules.list, { token: "manager" })).rules[0].matching).toBe(2);
});

test("low stock drafts one order that waits for approval, even under the auto-approve limit", async () => {
  const { t, item, rule, run, manager } = await setup();
  await t.mutation(api.reagentCart.setAutoApproveLimit, { token: "manager", limit: 1000 });
  await item("Ethanol", 1, { minimum_quantity: 3, cost_per_unit: 10, supplier: "Sigma" });
  await item("Agar", 0, { minimum_quantity: 1 });
  await t.mutation(api.reagentCart.create, { token: "ann", name: "agar", quantity: 1 });
  await t.mutation(api.alertRules.save, { token: "manager", rule: { ...rule, draft_order: true } });
  await run(); await run();
  const orders = (await t.run((ctx) => ctx.db.query("reagent_cart").collect())).filter((r) => r.name === "Ethanol");
  expect(orders).toMatchObject([{ status: "pending", quantity: 5, supplier: "Sigma", user_id: manager }]);
  expect((await t.run((ctx) => ctx.db.query("reagent_cart").collect()))).toHaveLength(2);
});

test("expiry and calibration rules look ahead by the days given", async () => {
  const { t, item, labA, rule } = await setup();
  await item("Old serum", 1, { expiry_date: NOW - DAY });
  await item("Soon serum", 1, { expiry_date: NOW + 5 * DAY });
  await item("Empty serum", 0, { expiry_date: NOW + DAY });
  await item("Late serum", 1, { expiry_date: NOW + 50 * DAY });
  await t.run(async (ctx) => {
    for (const [sample_id, status, d] of [["S1", "stored", 3], ["S2", "consumed", 3], ["S3", "stored", 60]] as const) await ctx.db.insert("samples", { lab_id: labA, sample_id, name: sample_id, status, expires_at: NOW + d * DAY, created_at: NOW, updated_at: NOW });
    await ctx.db.insert("instruments", { lab_id: labA, name: "qPCR", status: "available", next_calibration: NOW + 2 * DAY, created_at: NOW, updated_at: NOW } as never);
  });
  const look = async (kind: "stock_expiry" | "sample_expiry" | "calibration") => (await t.query(api.alertRules.preview, { token: "pi", rule: { ...rule, kind, days: 14 } })).items.map((i) => i.name);
  expect(await look("stock_expiry")).toEqual(["Old serum", "Soon serum"]);
  expect(await look("sample_expiry")).toEqual(["S1"]);
  expect(await look("calibration")).toEqual(["qPCR"]);
});

test("only managers set rules, and only for people in their own lab", async () => {
  const { t, rule, otherPi, pi } = await setup();
  await expect(t.mutation(api.alertRules.save, { token: "ann", rule })).rejects.toThrow();
  await expect(t.mutation(api.alertRules.save, { token: "pi", rule: { ...rule, user_ids: [otherPi] } })).rejects.toThrow("in your lab");
  await expect(t.mutation(api.alertRules.save, { token: "pi", rule: { ...rule, user_ids: [] } })).rejects.toThrow("at least one person");
  const id = await t.mutation(api.alertRules.save, { token: "pi", rule: { ...rule, user_ids: [pi] } });
  await expect(t.mutation(api.alertRules.remove, { token: "other", id })).rejects.toThrow();
  await t.mutation(api.alertRules.remove, { token: "pi", id });
  expect((await t.query(api.alertRules.list, { token: "pi" })).rules).toEqual([]);
});

test("a warm freezer tells managers which samples are at risk, hourly until someone answers", async () => {
  const { t, labA, inbox, manager, ann, pi } = await setup();
  const { freezer_id } = await t.run(async (ctx) => {
    const base = { lab_id: labA, created_at: NOW };
    const freezer_id = await ctx.db.insert("freezers", { ...base, name: "ULT 1", temperature: -80 });
    const spare = await ctx.db.insert("freezers", { ...base, name: "ULT 2", temperature: -80 });
    await ctx.db.insert("freezers", { ...base, name: "Fridge", temperature: 4 });
    for (const f of [freezer_id, spare]) {
      const shelf_id = await ctx.db.insert("freezer_shelves", { ...base, freezer_id: f, name: "Top", position: 0 });
      const rack_id = await ctx.db.insert("freezer_racks", { ...base, freezer_id: f, shelf_id, name: "R1", position: 0 });
      const box_id = await ctx.db.insert("freezer_boxes", { ...base, freezer_id: f, rack_id, name: "Box A", rows: 2, cols: 2, position: 0 });
      if (f === freezer_id) for (const [col, sample_id] of [[0, "S1"], [1, "S2"]] as const) await ctx.db.insert("freezer_slots", { lab_id: labA, freezer_id: f, box_id, row: 0, col, sample_id, updated_at: NOW });
    }
    return { freezer_id };
  });
  const { api_key } = await t.mutation(api.iot.createSensor, { token: "ann", name: "ULT 1 probe", sensor_type: "temperature", freezer_id, unit: "°C", max_threshold: -70, critical_max: -60 });
  let at = NOW;
  const read = async (value: number, later: number) => { at += later; vi.setSystemTime(at); expect((await t.mutation(internal.iot.ingest, { key: api_key, value })).ok).toBe(true); };
  await read(-50, 60_000);
  expect(await inbox(manager)).toHaveLength(1);
  expect(await inbox(pi)).toHaveLength(1);
  expect(await inbox(ann)).toHaveLength(0);
  expect((await inbox(manager))[0].message).toMatch(/2 samples in ULT 1 are at risk: S1, S2/);
  await read(-50, 31 * 60_000);
  expect(await inbox(manager)).toHaveLength(1);
  await read(-50, 31 * 60_000);
  expect(await inbox(manager)).toHaveLength(2);
  const [a] = await t.query(api.iot.listAlerts, { token: "ann", unack_only: true });
  await t.mutation(api.iot.acknowledgeAlert, { token: "ann", id: a._id });
  await read(-50, 2 * HOUR);
  expect(await inbox(manager)).toHaveLength(2);
  await read(-80, HOUR); await read(-50, HOUR); // recovered, then failed again
  expect(await inbox(manager)).toHaveLength(3);

  const risk = await t.query(api.alertRules.atRisk, { token: "ann", freezer_id });
  expect(risk.samples.map((s) => s.place)).toEqual(["Top › R1 › Box A › A1", "Top › R1 › Box A › A2"]);
  expect(risk.backups).toEqual([{ name: "ULT 2", temperature: -80, free: 4 }]);
});

test("the bell shows each person their own unread messages", async () => {
  const { t, item, rule, run, ann } = await setup();
  await item("Ethanol", 0, { minimum_quantity: 2 });
  await t.mutation(api.alertRules.save, { token: "manager", rule });
  await run();
  const [n] = await t.query(api.notifications.mine, { token: "ann" });
  expect(n).toMatchObject({ entity_type: "alert", entity_id: "stock_low", title: expect.stringContaining("Low stock") });
  expect(await t.query(api.notifications.mine, { token: "bob" })).toEqual([]);
  await t.mutation(api.notifications.markRead, { token: "bob", id: n._id }); // someone else's: nothing happens
  expect(await t.query(api.notifications.mine, { token: "ann" })).toHaveLength(1);
  await t.mutation(api.notifications.markRead, { token: "ann", id: n._id });
  expect(await t.query(api.notifications.mine, { token: "ann" })).toEqual([]);
  expect(ann).toBeTruthy();
});
