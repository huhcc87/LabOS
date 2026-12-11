// @vitest-environment edge-runtime
import { describe, expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";
import { KEY_FIELDS, autoMap, buildRows, type Target } from "../../src/features/transfer/mapping";
import { csvToTable } from "../../src/features/transfer/readFiles";

const start = (t: any, target: string, token = "manager", total_rows = 1) =>
  t.mutation(api.dataTransfer.start, { token, source: "Genemod", target, file_name: "export.csv", total_rows });
const place = { freezer: "ULT-1", rack: "Rack 2", box: "Box A", rows: 9, cols: 9 };
const undoAll = async (t: any, batch_id: any) => { for (let i = 0; i < 20; i++) { const r = await t.mutation(api.dataTransfer.undo, { token: "manager", batch_id }); if (r.done) return r; } throw new Error("undo never finished"); };

describe("moving data in from another app", () => {
  test("only a manager or higher can import, and only into their own lab", async () => {
    const { t } = await labSetup();
    await expect(start(t, "samples", "ann")).rejects.toThrow();
    const batch_id = await start(t, "samples");
    await expect(t.mutation(api.dataTransfer.addRows, { token: "other", batch_id, samples: [{ row: 1, sample_id: "X", name: "X", status: "stored" }] })).rejects.toThrow();
    expect(await t.query(api.dataTransfer.history, { token: "other" })).toHaveLength(0);
  });

  test("puts samples in their freezer position, building the freezer once", async () => {
    const { t, labA } = await labSetup();
    const batch_id = await start(t, "samples", "manager", 3);
    const res = await t.mutation(api.dataTransfer.addRows, {
      token: "manager", batch_id,
      samples: [
        { row: 1, sample_id: "S1", name: "Plasma", type: "Plasma", status: "stored", quantity: "50", unit: "uL", parent: "S0", custom_fields: [{ label: "µ conc.", value: "10" }], place: { ...place, row: 0, col: 0 } },
        { row: 2, sample_id: "S2", name: "Plasma", status: "stored", place: { ...place, freezer: "ult-1", row: 0, col: 1 } },
        { row: 3, sample_id: "S3", name: "Plasma", status: "stored", place: { ...place, index: 12 } },
      ],
    });
    expect(res.results.map((r: any) => r.state)).toEqual(["added", "added", "added"]);
    const all = await t.run(async (ctx) => ({
      freezers: await ctx.db.query("freezers").collect(), boxes: await ctx.db.query("freezer_boxes").collect(),
      slots: await ctx.db.query("freezer_slots").collect(), samples: await ctx.db.query("samples").collect(),
    }));
    expect(all.freezers).toHaveLength(1);
    expect(all.boxes).toHaveLength(1);
    expect(all.slots.map((s) => [s.row, s.col])).toEqual([[0, 0], [0, 1], [1, 2]]);
    expect(all.samples[0]).toMatchObject({ lab_id: labA, location: "ULT-1 › Shelf 1 › Rack 2 › Box A › A1", custom_fields: [{ label: "µ conc.", value: "10" }] });
    expect(JSON.parse(all.samples[0].metadata!)).toMatchObject({ quantity: "50", unit: "uL", parentSampleId: "S0" });
  });

  test("a taken position keeps the sample but not the place, and says so", async () => {
    const { t } = await labSetup();
    const batch_id = await start(t, "samples");
    const one = (id: string) => t.mutation(api.dataTransfer.addRows, { token: "manager", batch_id, samples: [{ row: 1, sample_id: id, name: id, status: "stored", place: { ...place, row: 0, col: 0 } }] });
    await one("S1");
    const r = (await one("S2")).results[0];
    expect(r.state).toBe("added");
    expect(r.note).toMatch(/A1.*already/);
  });

  test("importing the same file again adds nothing", async () => {
    const { t } = await labSetup();
    const rows = {
      samples: [{ row: 1, sample_id: "S1", name: "A", status: "stored" }],
      inventory: [{ row: 1, name: "Ethanol", catalog_number: "E-1", supplier: "Sigma", quantity: 2 }],
      orders: [{ row: 1, name: "Tips", quantity: 1, status: "received", requested_at: 1_700_000_000_000 }],
      equipment: [{ row: 1, name: "Scope", status: "available" }],
      notebook: [{ row: 1, title: "Day 1", content: "text" }],
    } as const;
    for (const [target, list] of Object.entries(rows)) {
      const a = await start(t, target);
      expect((await t.mutation(api.dataTransfer.addRows, { token: "manager", batch_id: a, [target]: list as any })).results[0].state).toBe("added");
      await t.mutation(api.dataTransfer.finish, { token: "manager", batch_id: a });
      const b = await start(t, target);
      expect((await t.mutation(api.dataTransfer.addRows, { token: "manager", batch_id: b, [target]: list as any })).results[0].state).toBe("duplicate");
    }
    const keys = await t.query(api.dataTransfer.precheck, { token: "manager", target: "inventory", rows: [{ name: "ethanol", catalog_number: "e1", supplier: "SIGMA" }, { name: "Methanol" }] });
    expect(keys).toEqual([true, false]);
  });

  test("identical stock rows in one file are both kept: they can be two bottles", async () => {
    const { t } = await labSetup();
    const batch_id = await start(t, "inventory");
    const row = { name: "Ethanol", quantity: 1, lot: "L1" };
    const r = await t.mutation(api.dataTransfer.addRows, { token: "manager", batch_id, inventory: [{ row: 1, ...row }, { row: 2, ...row }] });
    expect(r.results.map((x: any) => x.state)).toEqual(["added", "added"]);
    expect(await t.run((ctx) => ctx.db.query("inventory_lots").collect())).toHaveLength(2);
  });

  test("undo removes everything the import made, and keeps what people changed since", async () => {
    const { t } = await labSetup();
    const batch_id = await start(t, "samples", "manager", 2);
    await t.mutation(api.dataTransfer.addRows, {
      token: "manager", batch_id,
      samples: [{ row: 1, sample_id: "S1", name: "A", status: "stored", place: { ...place, row: 0, col: 0 } }, { row: 2, sample_id: "S2", name: "B", status: "stored", place: { ...place, freezer: "F2", row: 0, col: 1 } }],
    });
    await t.mutation(api.dataTransfer.finish, { token: "manager", batch_id });
    const s2 = await t.run(async (ctx) => (await ctx.db.query("samples").collect()).find((s) => s.sample_id === "S2")!);
    await t.mutation(api.samples.update, { token: "ann", id: s2._id, status: "in use" });
    const r = await undoAll(t, batch_id);
    expect(r.kept).toBeGreaterThan(0);
    const left = await t.run(async (ctx) => ({ s: await ctx.db.query("samples").collect(), f: await ctx.db.query("freezers").collect(), slots: await ctx.db.query("freezer_slots").collect(), e: await ctx.db.query("sample_events").collect() }));
    expect(left.s.map((x) => x.sample_id)).toEqual(["S2"]);
    expect(left.f.map((x) => x.name)).toEqual(["F2"]); // still holds S2
    expect(left.slots).toHaveLength(1);
    expect(left.e).toHaveLength(1);
    expect((await t.query(api.dataTransfer.history, { token: "manager" }))[0]).toMatchObject({ status: "undone", by: "Max Manager" });
    await expect(t.mutation(api.dataTransfer.undo, { token: "manager", batch_id })).rejects.toThrow(/already/);
  });

  test("stops at the plan's sample limit instead of failing the whole file", async () => {
    const { t, labA, pi } = await labSetup();
    await t.run(async (ctx) => { await ctx.db.insert("lab_subscriptions", { lab_id: labA, plan: "basic", status: "active", updated_at: Date.now(), updated_by: pi } as any); });
    const { PLANS } = await import("../../convex/plans");
    const limit = (PLANS as any).basic.limits.samples as number;
    await t.run(async (ctx) => { for (let i = 0; i < limit - 1; i++) await ctx.db.insert("samples", { lab_id: labA, sample_id: `P${i}`, name: "p", status: "stored", created_at: 1, updated_at: 1 }); });
    const batch_id = await start(t, "samples", "manager", 2);
    const r = await t.mutation(api.dataTransfer.addRows, { token: "manager", batch_id, samples: [{ row: 1, sample_id: "N1", name: "a", status: "stored" }, { row: 2, sample_id: "N2", name: "b", status: "stored" }] });
    expect(r.results.map((x: any) => x.state)).toEqual(["added", "failed"]);
    expect(r.results[1].note).toMatch(/plan includes/);
  });

  test("remembers column matching for the next file from the same app", async () => {
    const { t } = await labSetup();
    await t.mutation(api.dataTransfer.saveMapping, { token: "manager", source: "genemod", target: "samples", mapping: JSON.stringify({ ID: "sample_id" }) });
    await t.mutation(api.dataTransfer.saveMapping, { token: "manager", source: "genemod", target: "samples", mapping: JSON.stringify({ ID: "barcode" }) });
    const saved = await t.query(api.dataTransfer.mappings, { token: "manager" });
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0].mapping)).toEqual({ ID: "barcode" });
  });

  test("what the browser prepares from a file is what the server accepts, for every kind of data", async () => {
    const { t } = await labSetup();
    const files: Record<Target, string> = {
      samples: "ID,Item name,Location,Item type,Expires on,Vol/Mass,Price\nS1,HCT116,F1 > R1 > B1 > A1,Cell line,2028-01-31,1 mL,5",
      inventory: "Item Name,Vendor,Catalog Number,Amount in stock,Unit,Location,Expiration Date,Price\nFBS,Acme,C1,4,bottle,Fridge,2027-03-04,$412.50",
      orders: "Item,Vendor,Catalog #,Quantity,Price,Status,Requested by,Date requested\nTips,Acme,T1,3,20,Ordered,Ann,2026-10-01",
      equipment: "Equipment name,Model,Serial number,Location,Next calibration\nCentrifuge,5424,SN1,Room 2,2027-01-01",
      notebook: "Title,Content,Date\nDay 1,Plated cells,2026-10-01",
    };
    for (const [target, csv] of Object.entries(files) as [Target, string][]) {
      const table = csvToTable(csv, `${target}.csv`);
      const rows = buildRows(table, target, autoMap(table.headers, target), { dayFirst: false, createStorage: true });
      expect(rows[0].problems, target).toEqual([]);
      const keys = rows.map((r) => Object.fromEntries(KEY_FIELDS[target].filter((k) => r.record[k] !== undefined).map((k) => [k, r.record[k]])));
      expect(await t.query(api.dataTransfer.precheck, { token: "manager", target, rows: keys as never }), target).toEqual([false]);
      const batch_id = await t.mutation(api.dataTransfer.start, { token: "manager", source: "Genemod", target, file_name: "x.csv", total_rows: 1 });
      const res = await t.mutation(api.dataTransfer.addRows, { token: "manager", batch_id, [target]: rows.map((r) => ({ ...r.record, row: r.row })) } as never);
      expect(res.results[0], target).toMatchObject({ row: 1, state: "added" });
      await t.mutation(api.dataTransfer.finish, { token: "manager", batch_id });
      expect(await t.query(api.dataTransfer.precheck, { token: "manager", target, rows: keys as never }), `${target} again`).toEqual([true]);
    }
  });
});
