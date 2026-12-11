// @vitest-environment edge-runtime
/** Taking samples out of the freezer: the place stays reserved, late samples are chased, and aliquots keep their parent. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

const NOW = Date.UTC(2026, 11, 10, 15);
const HOUR = 3_600_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function withSample() {
  const s = await labSetup();
  const id = await s.t.mutation(api.samples.create, { token: "ann", sample_id: "P-1", name: "Plasma 1", type: "Plasma", status: "stored", metadata: JSON.stringify({ quantity: "2", unit: "mL", owner: "Ann Staff", parentSampleId: "B-1" }) });
  const box = await s.t.run(async (ctx) => {
    const freezer_id = await ctx.db.insert("freezers", { lab_id: s.labA, name: "ULT 1", created_at: NOW });
    const shelf_id = await ctx.db.insert("freezer_shelves", { lab_id: s.labA, freezer_id, name: "Top", position: 0, created_at: NOW });
    const rack_id = await ctx.db.insert("freezer_racks", { lab_id: s.labA, freezer_id, shelf_id, name: "Rack 1", position: 0, created_at: NOW });
    return await ctx.db.insert("freezer_boxes", { lab_id: s.labA, freezer_id, rack_id, name: "Box A", rows: 9, cols: 9, position: 0, created_at: NOW });
  });
  await s.t.mutation(api.freezer.setSlot, { token: "ann", box_id: box, row: 1, col: 2, sample_id: "P-1" });
  const get = () => s.t.run((ctx) => ctx.db.get(id));
  const inbox = (user: typeof s.ann) => s.t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.user_id === user));
  return { ...s, id, box, get, inbox };
}

test("a checked-out sample keeps its place, and going back puts it there with one more thaw", async () => {
  const { t, get, box } = await withSample();
  await t.mutation(api.sampleCheckout.checkOut, { token: "ann", ids: ["P-1"], due_at: NOW + HOUR, purpose: "ELISA" });
  expect((await get())!.status).toBe("checked out");
  expect((await get())!.location).toContain("B3");
  const out = await t.query(api.sampleCheckout.listOut, { token: "bob" });
  expect(out).toMatchObject([{ sample_id: "P-1", person: "Ann Staff", mine: false, overdue: false, purpose: "ELISA" }]);
  expect(out[0].place).toBe("ULT 1 › Top › Rack 1 › Box A › B3");
  expect(await t.query(api.freezer.boxSlots, { token: "bob", box_id: box })).toHaveLength(1);

  await t.mutation(api.sampleCheckout.putBack, { token: "ann", sample_id: "P-1", thawed: true, left: "1.5" });
  expect(await get()).toMatchObject({ status: "stored", freeze_thaws: 1 });
  expect(JSON.parse((await get())!.metadata!)).toMatchObject({ quantity: "1.5", unit: "mL", owner: "Ann Staff", parentSampleId: "B-1" });
  expect(await t.query(api.sampleCheckout.listOut, { token: "bob" })).toEqual([]);
  const events = await t.run((ctx) => ctx.db.query("sample_events").collect());
  expect(events.map((e) => e.event_type)).toEqual(["Stored", "Checked Out", "Returned"]);
});

test("one sample can't be out twice, and a bad one stops the whole scan list", async () => {
  const { t, id } = await withSample();
  const go = (token: string, ids: string[], due_at = NOW + HOUR) => t.mutation(api.sampleCheckout.checkOut, { token, ids, due_at });
  await expect(go("ann", ["P-1", "NOPE"])).rejects.toThrow("NOPE");
  await expect(go("ann", ["P-1"], NOW - HOUR)).rejects.toThrow("later");
  await expect(go("other", ["P-1"])).rejects.toThrow("P-1");
  expect((await t.run((ctx) => ctx.db.get(id)))!.status).toBe("stored");
  await go("ann", ["P-1"]);
  await expect(go("bob", ["P-1"])).rejects.toThrow("Ann Staff");
});

test("used up frees the place; storing it elsewhere ends the checkout", async () => {
  const { t, get, box } = await withSample();
  const out = () => t.mutation(api.sampleCheckout.checkOut, { token: "ann", ids: ["P-1"], due_at: NOW + HOUR });
  await out();
  await t.mutation(api.labels.store, { token: "bob", code: "P-1", box_id: box, row: 4, col: 4, sample: { sample_id: "P-1" } });
  expect((await get())!.status).toBe("stored");
  expect(await t.query(api.sampleCheckout.listOut, { token: "ann" })).toEqual([]);
  await out();
  await t.mutation(api.sampleCheckout.putBack, { token: "ann", sample_id: "P-1", used_up: true });
  expect(await get()).toMatchObject({ status: "consumed" });
  expect(await t.query(api.freezer.boxSlots, { token: "bob", box_id: box })).toEqual([]);
});

test("late samples: the person is told once at the due time, managers an hour later, and more time starts over", async () => {
  const { t, ann, manager, inbox } = await withSample();
  await t.mutation(api.sampleCheckout.checkOut, { token: "ann", ids: ["P-1"], due_at: NOW + HOUR });
  const chase = () => t.mutation(internal.sampleCheckout.chaseLate, {});
  await chase();
  expect(await inbox(ann)).toHaveLength(0);
  vi.setSystemTime(NOW + HOUR + 60_000);
  await chase(); await chase();
  expect(await inbox(ann)).toHaveLength(1);
  expect(await inbox(manager)).toHaveLength(0);
  vi.setSystemTime(NOW + 2 * HOUR + 60_000);
  await chase(); await chase();
  expect(await inbox(manager)).toHaveLength(1);
  expect((await inbox(manager))[0]).toMatchObject({ entity_type: "sample", message: expect.stringContaining("Ann Staff") });
  await t.mutation(api.sampleCheckout.moreTime, { token: "ann", sample_id: "P-1", due_at: NOW + 4 * HOUR });
  expect((await t.query(api.sampleCheckout.listOut, { token: "ann" }))[0].overdue).toBe(false);
  vi.setSystemTime(NOW + 4 * HOUR + 60_000);
  await chase();
  expect(await inbox(ann)).toHaveLength(2);
});

test("splitting makes numbered aliquots under the parent and takes their amount from it", async () => {
  const { t, get } = await withSample();
  const made = await t.mutation(api.sampleCheckout.split, { token: "ann", sample_id: "P-1", count: 3, amount: 0.5 });
  expect(made).toEqual(["P-1-A01", "P-1-A02", "P-1-A03"]);
  const child = await t.run((ctx) => ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", "P-1-A02")).first());
  expect(child).toMatchObject({ type: "Plasma", status: "collected" });
  expect(JSON.parse(child!.metadata!)).toMatchObject({ parentSampleId: "P-1", quantity: "0.5", unit: "mL", owner: "Ann Staff" });
  expect(JSON.parse((await get())!.metadata!).quantity).toBe("0.5");
  expect(await t.mutation(api.sampleCheckout.split, { token: "ann", sample_id: "P-1", count: 1, amount: 0.5 })).toEqual(["P-1-A04"]);
  await expect(t.mutation(api.sampleCheckout.split, { token: "ann", sample_id: "P-1", count: 2, amount: 1 })).rejects.toThrow("only 0 mL");
  await expect(t.mutation(api.sampleCheckout.split, { token: "ann", sample_id: "P-1", count: 0 })).rejects.toThrow("1 to 96");
});
