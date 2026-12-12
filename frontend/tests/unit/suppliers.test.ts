/** The lab's supplier list (add, edit, bulk import) and emailing a purchase order to purchasing or the vendor. */
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { labSetup } from "./labSetup";
import { directoryRows, fromSheet, toSheetRows } from "../../src/features/suppliers/supplierSheet";

afterEach(() => { vi.unstubAllEnvs(); });
const names = async (s: Awaited<ReturnType<typeof labSetup>>, token = "ann") =>
  (await s.t.query(api.suppliers.list, { token })).page.map((x) => x.name);

test("add, edit (blank clears a field) and delete a supplier with its sales rep; checks what was typed", async () => {
  const s = await labSetup();
  const id = await s.t.mutation(api.suppliers.create, {
    token: "ann", name: " New England Biolabs ", sales_rep_name: "Jordan Lee", contact_email: "Jordan@NEB.test", contact_phone: "+1 978 555 0100", website: "neb.com",
  }) as Id<"suppliers">;
  expect(await s.t.run((ctx) => ctx.db.get(id))).toMatchObject({
    name: "New England Biolabs", sales_rep_name: "Jordan Lee", contact_email: "jordan@neb.test", website: "https://neb.com", approval_status: "pending",
  });
  await expect(s.t.mutation(api.suppliers.create, { token: "ann", name: "new england biolabs" })).rejects.toThrow(/already in your supplier list/);
  await expect(s.t.mutation(api.suppliers.create, { token: "ann", name: "X", contact_email: "not-an-email" })).rejects.toThrow(/isn't an email/);
  await expect(s.t.mutation(api.suppliers.create, { token: "ann", name: "X", website: "javascript:alert(1)" })).rejects.toThrow(/web address/);

  await s.t.mutation(api.suppliers.update, { token: "ann", id, contact_phone: "", sales_rep_name: "Sam Rivera", approval_status: "approved" });
  const after = await s.t.run((ctx) => ctx.db.get(id));
  expect(after).toMatchObject({ sales_rep_name: "Sam Rivera", approval_status: "approved" });
  expect(after).not.toHaveProperty("contact_phone");

  await expect(s.t.mutation(api.suppliers.remove, { token: "ann", id })).rejects.toThrow(/Forbidden/); // staff can't delete
  await s.t.mutation(api.suppliers.remove, { token: "manager", id });
  expect(await names(s)).toEqual([]);
});

test("bulk import: adds new names, leaves or updates existing ones, reports bad rows; managers only; per lab", async () => {
  const s = await labSetup();
  await s.t.mutation(api.suppliers.create, { token: "ann", name: "Bio-Rad", contact_email: "old@biorad.test", contact_phone: "111" });
  const rows = [
    { name: "bio-rad", contact_email: "rep@biorad.test", contact_phone: "" },
    { name: "Abcam", sales_rep_name: "Kim", category: "Antibodies" },
    { name: "Bad Row Inc", contact_email: "nope" },
    { name: "   " },
  ];
  await expect(s.t.mutation(api.suppliers.importMany, { token: "ann", rows, update_existing: true })).rejects.toThrow(/Forbidden/);

  const kept = await s.t.mutation(api.suppliers.importMany, { token: "manager", rows, update_existing: false });
  expect(kept).toMatchObject({ added: 1, updated: 0, unchanged: 1, problem_count: 2 });
  expect(kept.problems[0]).toMatch(/Bad Row Inc/);

  const upd = await s.t.mutation(api.suppliers.importMany, { token: "manager", rows, update_existing: true });
  expect(upd).toMatchObject({ added: 0, updated: 1, unchanged: 1 });
  const bioRad = (await s.t.query(api.suppliers.list, { token: "ann" })).page.find((x) => x.name === "Bio-Rad");
  expect(bioRad).toMatchObject({ contact_email: "rep@biorad.test", contact_phone: "111" }); // blank cell keeps the phone
  expect(await names(s)).toEqual(["Abcam", "Bio-Rad"]); // A to Z
  expect(await names(s, "other")).toEqual([]); // another lab sees none of it

  // The whole built-in directory, once; running it again adds nothing.
  const dir = directoryRows();
  const first = await s.t.mutation(api.suppliers.importMany, { token: "pi", rows: dir, update_existing: false });
  expect(first.added + first.unchanged).toBe(dir.length);
  expect(first.problem_count).toBe(0);
  expect((await s.t.mutation(api.suppliers.importMany, { token: "pi", rows: dir, update_existing: false })).added).toBe(0);
});

test("spreadsheet round trip: the download's columns read back, and other tools' headers are understood", () => {
  const sheet = toSheetRows([{ name: "Abcam", sales_rep_name: "Kim", contact_phone: "+44 1223 696000", rating: 4 }]);
  expect(Object.keys(sheet[0]).slice(0, 4)).toEqual(["Company name", "Sales representative", "Email", "Phone"]);
  const headers = Object.keys(sheet[0]);
  expect(fromSheet({ name: "x", file: "x.xlsx", headers, rows: [headers.map((h) => String(sheet[0][h]))] }))
    .toEqual([{ name: "Abcam", sales_rep_name: "Kim", contact_phone: "+44 1223 696000", rating: 4 }]);
  expect(fromSheet({ name: "x", file: "x.csv", headers: ["Vendor", "Telephone", "Account Manager", "Unknown"], rows: [["VWR", "800-932-5000", "Lee", "?"], ["", "1", "", ""]] }))
    .toEqual([{ name: "VWR", contact_phone: "800-932-5000", sales_rep_name: "Lee" }]);
  expect(() => fromSheet({ name: "x", file: "x.csv", headers: ["Phone"], rows: [["1"]] })).toThrow(/Company name/);
  const dir = directoryRows();
  expect(new Set(dir.map((d) => d.name.toLowerCase())).size).toBe(dir.length);
  expect(dir.every((d) => !d.contact_phone && !d.contact_email)).toBe(true); // no invented contacts
});

const scheduledPoEmails = (s: Awaited<ReturnType<typeof labSetup>>) =>
  s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.includes("poEmail")).map((f) => f.args[0]));

test("university details: managers save them once; new POs carry the institution and ship-to; per lab", async () => {
  const s = await labSetup();
  const details = { name: "Procurement Office", email: "Buy@Uni.test", cc: "grants@uni.test, buy@uni.test", institution: "State University", department: "Dept of Biology", ship_to: "Bldg 4, Rm 210\n1 College Ave" };
  await expect(s.t.mutation(api.suppliers.setPurchasingContact, { token: "ann", ...details })).rejects.toThrow(/Forbidden/);
  await expect(s.t.mutation(api.suppliers.setPurchasingContact, { token: "manager", ...details, cc: "nope" })).rejects.toThrow(/isn't an email/);
  await s.t.mutation(api.suppliers.setPurchasingContact, { token: "manager", ...details });
  expect(await s.t.query(api.suppliers.purchasingContact, { token: "ann" })).toEqual({ ...details, email: "buy@uni.test", cc: "grants@uni.test" });
  expect(await s.t.query(api.suppliers.purchasingContact, { token: "other" })).toBeNull();

  const po = await s.t.mutation(api.suppliers.createOrder, { token: "ann", po_number: "PO-1" }) as Id<"purchase_orders">;
  expect(await s.t.query(api.suppliers.orderDetails, { token: "ann", id: po }))
    .toMatchObject({ institution: "State University", department: "Dept of Biology", ship_to: "Bldg 4, Rm 210\n1 College Ave" });
  const other = await s.t.mutation(api.suppliers.createOrder, { token: "ann", ship_to: "Cold room, Bldg 9" }) as Id<"purchase_orders">;
  expect((await s.t.query(api.suppliers.orderDetails, { token: "ann", id: other })).ship_to).toBe("Cold room, Bldg 9");
});

test("emails a PO, PDF attached, to the university office (and copies) or the vendor; another lab can't", async () => {
  const s = await labSetup();
  const sup = await s.t.mutation(api.suppliers.create, { token: "ann", name: "NEB", sales_rep_name: "Jordan", contact_email: "jordan@neb.test", contact_phone: "555" }) as Id<"suppliers">;
  const po = await s.t.mutation(api.suppliers.createOrder, {
    token: "ann", supplier_id: sup, total_amount: 190, items: "2 × Taq polymerase, M0273S, $95", po_number: "PO-123", project_code: "R01 CA1", expected_delivery: "2027-01-15", urgency: "urgent",
  }) as Id<"purchase_orders">;

  await expect(s.t.mutation(api.suppliers.emailOrder, { token: "ann", id: po, to: "buy@uni.test" })).rejects.toThrow(/Open in my email app/);
  const details = await s.t.query(api.suppliers.orderDetails, { token: "ann", id: po });
  expect(details).toMatchObject({ po_number: "PO-123", lab: "Lab A", requester: "Ann Staff", vendor: "NEB", vendor_rep: "Jordan", total: 190, project_code: "R01 CA1" });

  vi.stubEnv("BREVO_API_KEY", "k"); vi.stubEnv("INVITE_FROM_EMAIL", "labos@x.test"); vi.stubEnv("APP_URL", "https://labos.example");
  await expect(s.t.mutation(api.suppliers.emailOrder, { token: "ann", id: po, to: "buy@uni.test, not-an-email" })).rejects.toThrow(/isn't an email address/);
  await expect(s.t.mutation(api.suppliers.emailOrder, { token: "ann", id: po, to: " , " })).rejects.toThrow(/email address to send it to/);
  await s.t.mutation(api.suppliers.emailOrder, { token: "ann", id: po, to: "Buy@Uni.test, grants@uni.test; buy@uni.test", to_name: "Purchasing", message: "Please process." });
  await s.t.mutation(api.suppliers.emailOrder, { token: "ann", id: po, to: "jordan@neb.test", to_name: "Jordan" });
  const sent = await scheduledPoEmails(s);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatchObject({
    to: [{ email: "buy@uni.test", name: "" }, { email: "grants@uni.test", name: "" }], cc_sender: true, message: "Please process.",
    po: { po_number: "PO-123", vendor_email: "jordan@neb.test", items: "2 × Taq polymerase, M0273S, $95" },
  });
  expect(sent[1]).toMatchObject({ to: [{ email: "jordan@neb.test", name: "Jordan" }] });
  expect(await s.t.run((ctx) => ctx.db.get(po))).toMatchObject({ last_emailed_to: "jordan@neb.test" });
  await expect(s.t.mutation(api.suppliers.emailOrder, { token: "other", id: po, to: "x@y.test" })).rejects.toThrow(/not found/); // other lab
});

test("the PO PDF is a real PDF with the PO's details, and long item lists run onto more pages", async () => {
  const { poPdf } = await import("../../convex/poPdf");
  const base = {
    po_number: "PO-123", lab: "Lab A", requester: "Ann Staff", requester_email: "ann@x.test", vendor: "NEB", status: "draft", currency: "USD",
    created: "2026-12-11", total: 190, institution: "State University", ship_to: "Bldg 4\n1 College Ave", items: "2 × Taq polymerase",
  };
  const bytes = new Uint8Array(poPdf(base));
  const text = new TextDecoder("latin1").decode(bytes);
  expect(text.startsWith("%PDF-")).toBe(true);
  expect(text).toContain("PO-123");
  expect(text).toContain("State University");
  expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1);
  const long = new TextDecoder("latin1").decode(new Uint8Array(poPdf({ ...base, items: Array.from({ length: 80 }, (_, i) => `Item ${i + 1}`).join("\n") })));
  expect(long.match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
});

test("PO items read as lines, whether typed or stored as a JSON list by older orders", async () => {
  const { itemsText } = await import("../../convex/poText");
  expect(itemsText("2 × Taq\n1 × dNTP")).toBe("2 × Taq\n1 × dNTP");
  expect(itemsText('[{"name":"Taq","quantity":2,"unit_price":95,"catalog_number":"M0273S"},{"name":"Tips"}]'))
    .toBe("2 × Taq, cat# M0273S, $95.00 each\nTips");
  expect(itemsText("[]")).toBeUndefined();
  expect(itemsText("[not json")).toBe("[not json");
  expect(itemsText(undefined)).toBeUndefined();
});
