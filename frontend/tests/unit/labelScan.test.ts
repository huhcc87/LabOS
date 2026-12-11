import { afterEach, describe, expect, test, vi } from "vitest";
import { labelQrText, parseScan } from "../../src/features/labels/scanCode";
import { isPublicAppBase } from "../../src/features/instruments/instrumentQr";
import { labelsToZpl } from "../../src/lib/zebraUsb";

afterEach(() => vi.unstubAllEnvs());

describe("what a sample label's QR holds", () => {
  test("a phone-camera label holds a LabOS link that opens the sample", () => {
    vi.stubEnv("VITE_PUBLIC_APP_URL", "https://labos.example/");
    expect(labelQrText("LAB-2026-TBLFFY", true)).toBe("https://labos.example/?label=LAB-2026-TBLFFY");
  });
  test("a USB-scanner label holds just the short code", () => {
    expect(labelQrText("LAB-2026-TBLFFY", false)).toBe("LAB-2026-TBLFFY");
  });
  test("a USB scanner reading the link still finds the sample", () => {
    vi.stubEnv("VITE_PUBLIC_APP_URL", "https://labos.example");
    expect(parseScan(labelQrText("LAB-2026-TBLFFY", true))).toBe("LAB-2026-TBLFFY");
  });
  test("phones can't open this computer's localhost, so links need a public address", () => {
    expect(isPublicAppBase()).toBe(false); // tests run on localhost
    vi.stubEnv("VITE_PUBLIC_APP_URL", "https://labos.example");
    expect(isPublicAppBase()).toBe(true);
  });
});

describe("Zebra labels", () => {
  test("the QR holds the link and the barcode keeps the short code", () => {
    const zpl = labelsToZpl([{ code: "LAB-1", qr: "https://labos.example/?label=LAB-1", lines: ["brc"] }],
      { widthMm: 54, heightMm: 25, dpi: 300, qr: true, barcode: true });
    expect(zpl).toContain("^FDLA,https://labos.example/?label=LAB-1^FS");
    expect(zpl).toContain("^BCN");
    expect(zpl).toMatch(/\^BCN[^\n]*\^FDLAB-1\^FS/);
  });
});
