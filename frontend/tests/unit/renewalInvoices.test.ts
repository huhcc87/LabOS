/** Annual plans: the renewal invoice (PDF) is emailed 30, 20 and 10 days before the plan renews. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { sha256Hex } from "../../convex/cryptoSecrets";
import { renewalStage } from "../../convex/subscriptions";
import { invoicePdf } from "../../convex/renewalInvoiceEmail";
import { labSetup } from "./labSetup";

const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 1);
type Lab = Awaited<ReturnType<typeof labSetup>>;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

test("annual plans reach a reminder 30, 20 and 10 days out; the 7-day, 1-day and payment-due reminders stay", () => {
  const at = (days: number, more: object = {}) => renewalStage({ status: "active", billing_cycle: "annual", current_period_end: days * DAY, ...more }, 0);
  expect([31, 30, 25, 20, 15, 10, 8, 7, 3, 1, 0.5].map((d) => at(d))).toEqual([null, "30", "30", "20", "20", "10", "10", "7", "7", "1", "1"]);
  expect([at(25, { billing_cycle: undefined }), at(5, { billing_cycle: undefined })]).toEqual([null, "7"]); // monthly
  expect([at(25, { status: "trialing" }), at(5, { status: "trialing" })]).toEqual([null, "7"]);
  expect([at(25, { status: "past_due" }), at(25, { status: "canceled" })]).toEqual(["due", null]);
});

async function annualLab(more: object = {}) {
  const s = await labSetup();
  await s.t.run(async (ctx) => {
    await ctx.db.patch(s.labA, { pi_user_id: s.pi, billing_address: "1 Lab Way" });
    await ctx.db.insert("lab_subscriptions", { lab_id: s.labA, plan: "pro", status: "active", billing_cycle: "annual", current_period_end: T0 + 29 * DAY, updated_by: s.pi, updated_at: T0, ...more });
  });
  return s;
}
const remind = async (s: Lab, day: number) => { vi.setSystemTime(T0 + day * DAY); await s.t.mutation(internal.subscriptions.sendRenewalReminders, {}); };
const invoices = (s: Lab) => s.t.run((ctx) => ctx.db.query("invoices").collect());
const sent = (s: Lab) => s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect())
  .map((f) => ({ fn: f.name.includes("renewalInvoiceEmail") ? "invoice" : "text", ...(f.args[0] as { invoice_id?: string; to?: string }) })));

test("one renewal invoice is issued, due on the renewal date, and emailed to the PI 30, 20 and 10 days before", async () => {
  const s = await annualLab();
  await remind(s, 0);
  const [inv] = await invoices(s);
  expect(inv).toMatchObject({ status: "open", due_at: T0 + 29 * DAY, period_start: T0 + 29 * DAY, plan: "Pro" });
  await remind(s, 0); // same day again: nothing new
  await remind(s, 10);
  await remind(s, 20);
  expect(await invoices(s)).toHaveLength(1);
  expect(await sent(s)).toEqual([0, 1, 2].map(() => expect.objectContaining({ fn: "invoice", invoice_id: inv._id, to: "pi@x.test" })));
  await remind(s, 23); // 6 days left: the usual text reminder
  expect((await sent(s)).map((m) => m.fn)).toEqual(["invoice", "invoice", "invoice", "text"]);
  const notes = await s.t.run((ctx) => ctx.db.query("notifications").collect());
  expect(notes[0]).toMatchObject({ user_id: s.pi, title: expect.stringMatching(/invoice/i) });
});

test("no more invoice emails once the invoice is paid", async () => {
  const s = await annualLab();
  await remind(s, 0);
  const [inv] = await invoices(s);
  await s.t.run((ctx) => ctx.db.patch(inv._id, { status: "paid", paid_at: Date.now() }));
  await remind(s, 10);
  await remind(s, 20);
  expect(await invoices(s)).toHaveLength(1);
  expect(await sent(s)).toHaveLength(1);
});

test("no invoice when the option is off, the PI is cancelling, or the plan is monthly", async () => {
  for (const more of [{ invoice_reminders: false }, { pending_change: { kind: "cancel", requested_at: T0 } }, { billing_cycle: undefined }]) {
    const s = await annualLab(more);
    await remind(s, 0);
    expect(await invoices(s)).toEqual([]);
    expect(await sent(s)).toEqual([]);
  }
});

test("the invoice PDF shows the number, who it's for, the amount due and the due date", () => {
  const pdf = invoicePdf({
    number: "INV-2027-0007", issued_at: T0, due_at: T0 + 29 * DAY, plan: "Pro", period_start: T0 + 29 * DAY, period_end: T0 + 394 * DAY,
    lines: [{ description: "Pro plan, 12 months (2 free)", amount: 990 }], subtotal: 990, tax_percent: 0, tax: 0, total: 990, status: "open",
    billed_to: { name: "Lab A", address: "1 Lab Way", tax_id: "" },
  }, "Pay by bank transfer, quoting the invoice number.");
  const text = new TextDecoder("latin1").decode(pdf);
  expect(text.startsWith("%PDF")).toBe(true);
  for (const s of ["INV-2027-0007", "Lab A", "1 Lab Way", "$990.00 USD due January 30, 2027", "Pro plan, 12 months", "Pay by bank transfer"]) expect(text).toContain(s);
});

test("a super admin can switch the invoice emails off for a lab, and later edits keep that choice", async () => {
  const s = await annualLab();
  await s.t.run(async (ctx) => {
    const id = await ctx.db.insert("users", { email: "boss@x.test", full_name: "Super Admin", role: "superadmin", hashed_password: "x", is_active: true, totp_enabled: false, failed_login_attempts: 0, created_at: T0, updated_at: T0 });
    await ctx.db.insert("sessions", { user_id: id, token: await sha256Hex("boss"), expires_at: T0 + 1e9, created_at: T0 });
  });
  const edit = (more: object) => s.t.mutation(api.subscriptions.set, { token: "boss", lab_id: s.labA, plan: "pro", status: "active", billing_cycle: "annual", current_period_end: T0 + 29 * DAY, ...more });
  const row = async () => (await s.t.query(api.subscriptions.list, { token: "boss" })).find((r) => r.lab_id === s.labA)!;
  expect((await row()).invoice_reminders).toBe(true);
  await edit({ invoice_reminders: false });
  await edit({ notes: "renewal talk in May" });
  expect((await row()).invoice_reminders).toBe(false);
  await remind(s, 0);
  expect(await sent(s)).toEqual([]);
});
