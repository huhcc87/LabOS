import { describe, expect, test } from "vitest";
import { qrSide, printedLines, labelsToSave } from "../../src/features/labels/labelLayout";

const fields = [
  { key: "name", label: "Name", value: "brc", show: true },
  { key: "type", label: "Type", value: "Blood", show: true },
  { key: "hazard", label: "Hazard", value: "Biohazard (BSL-1)", show: true },
  { key: "lot", label: "Lot #", value: "", show: true },
  { key: "notes", label: "Notes", value: "hidden", show: false },
];

describe("label QR size", () => {
  test("the QR keeps its size however much text the label holds (a shrunken QR stops scanning)", () => {
    // 19 × 13 mm cryo label at 3.78 px/mm
    expect(qrSide({ w: 72, roomH: 42, qrPct: 60, minimal: false })).toBeCloseTo(72 * 0.42);
  });
  test("minimal layout gives the QR the whole label height", () => {
    expect(qrSide({ w: 72, roomH: 42, qrPct: 60, minimal: true })).toBe(36);
    expect(qrSide({ w: 200, roomH: 42, qrPct: 60, minimal: true })).toBe(42);
  });
  test("never smaller than 8 px", () => {
    expect(qrSide({ w: 10, roomH: 4, qrPct: 20, minimal: false })).toBe(8);
  });
});

describe("printed lines (Zebra)", () => {
  test("full layout prints every shown field that has a value", () => {
    expect(printedLines(fields, "LAB-1", "full")).toEqual(["brc", "Type: Blood", "Hazard: Biohazard (BSL-1)"]);
  });
  test("minimal layout prints only the name and the ID", () => {
    expect(printedLines(fields, "LAB-1", "minimal")).toEqual(["brc", "LAB-1"]);
  });
  test("serial numbers stay on both layouts", () => {
    expect(printedLines(fields, "LAB-1-01", "minimal", "1/2", "2026-12-11 10:00")).toEqual(["brc", "LAB-1-01", "1/2 2026-12-11 10:00"]);
  });
});

describe("labels saved for scanning", () => {
  test("an added field is saved under the name the user gave it", () => {
    const out = labelsToSave([{ uid: "LAB-9", fields: [{ key: "custom15", label: "Batch", value: "B7", show: true }] }], "INST-");
    expect(out).toEqual([{ code: "LAB-9", details: { Batch: "B7" } }]);
  });
  test("saves every label's details, skips instrument codes and labels with nothing on them", () => {
    const out = labelsToSave([
      { uid: "LAB-1", fields },
      { uid: "INST-abc", fields },
      { uid: "LAB-2", fields: [{ key: "name", label: "Name", value: " ", show: true }] },
      { uid: "LAB-3", fields, serial: "3/3" },
    ], "INST-");
    expect(out).toEqual([
      { code: "LAB-1", details: { name: "brc", type: "Blood", hazard: "Biohazard (BSL-1)" } },
      { code: "LAB-3", details: { name: "brc", type: "Blood", hazard: "Biohazard (BSL-1)", serial: "3/3" } },
    ]);
  });
});
