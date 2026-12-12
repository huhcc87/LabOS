/** Vendor quotes: ask every supplier by email, vendors answer on a private link, the lab compares and chooses. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { labSetup } from "./labSetup";

const DAY = 86_400_000;
type Lab = Awaited<ReturnType<typeof labSetup>>;

beforeEach(() => { vi.stubEnv("BREVO_API_KEY", "k"); vi.stubEnv("INVITE_FROM_EMAIL", "labos@x.test"); vi.stubEnv("APP_URL", "https://labos.example/"); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

async function setup() {
  const s = await labSetup();
  const [sigma, thermo, noMail] = await s.t.run(async (ctx) => {
    const sup = (name: string, contact_email?: string) => ctx.db.insert("suppliers", { lab_id: s.labA, name, contact_email, approval_status: "approved", created_at: 0, updated_at: 0 });
    return [await sup("Sigma", "Quotes@Sigma.test"), await sup("Thermo", "sales@thermo.test"), await sup("NoMail")];
  });
  const req = await s.t.mutation(api.reagentCart.create, { token: "ann", name: "SYBR Green Master Mix", quantity: 3, unit_price: 495, supplier: "Applied Biosystems", catalog_number: "4385612", size: "5 mL kit" }) as Id<"reagent_cart">;
  return { ...s, sigma, thermo, noMail, req };
}
const emails = (s: Lab) => s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect())
  .filter((f) => f.name.includes("quoteEmail")).map((f) => f.args[0] as { to: string; link: string; reply_to: string; item: { name: string } }));
const secret = (link: string) => new URL(link).searchParams.get("quote")!;

test("asks every chosen vendor by email, each with its own private reply link, and never twice", async () => {
  const s = await setup();
  expect((await s.t.query(api.quotes.vendors, { token: "ann" })).map((v) => v.name)).toEqual(["Sigma", "Thermo"]); // no email, not listed
  expect(await s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.sigma, s.thermo] })).toEqual({ sent: 2, skipped: 0 });
  const sent = await emails(s);
  expect(sent.map((e) => e.to)).toEqual(["quotes@sigma.test", "sales@thermo.test"]);
  expect(sent[0]).toMatchObject({ reply_to: "ann@x.test", item: { name: "SYBR Green Master Mix" } });
  expect(sent.every((e) => e.link.startsWith("https://labos.example/?quote="))).toBe(true);
  expect(secret(sent[0].link)).not.toBe(secret(sent[1].link));
  expect(await s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.sigma] })).toEqual({ sent: 0, skipped: 1 });
  expect((await s.t.query(api.quotes.forRequest, { token: "ann", request_id: s.req })).map((q) => q.status)).toEqual(["sent", "sent"]);
  await expect(s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.noMail] })).rejects.toThrow(/no email address/);
});

test("the vendor answers on the link without an account; the cheapest comes first and the requester is told", async () => {
  const s = await setup();
  await s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.sigma, s.thermo] });
  const [sigmaLink, thermoLink] = (await emails(s)).map((e) => secret(e.link));
  expect(await s.t.query(api.quotes.page, { link: sigmaLink })).toMatchObject({ lab: "Lab A", vendor: "Sigma", status: "sent", item: { name: "SYBR Green Master Mix", catalog: "4385612", quantity: 3 } });
  expect(await s.t.query(api.quotes.page, { link: "f".repeat(48) })).toBeNull();
  await expect(s.t.mutation(api.quotes.answer, { link: sigmaLink, unit_price: -1 })).rejects.toThrow(/price per unit/);
  await s.t.mutation(api.quotes.answer, { link: thermoLink, unit_price: 460, lead_time_days: 2 });
  await s.t.mutation(api.quotes.answer, { link: sigmaLink, unit_price: 420, lead_time_days: 5, quote_number: "Q-77" });
  const quotes = await s.t.query(api.quotes.forRequest, { token: "ann", request_id: s.req });
  expect(quotes.map((q) => [q.vendor, q.status, q.unit_price])).toEqual([["Sigma", "answered", 420], ["Thermo", "answered", 460]]);
  const notes = await s.t.run((ctx) => ctx.db.query("notifications").collect());
  expect(notes.filter((n) => n.user_id === s.ann).map((n) => n.title)).toContain("Quote from Sigma: $420.00 per unit");
  // Choosing the cheapest is an ordinary edit of the request.
  await s.t.mutation(api.reagentCart.update, { token: "ann", id: s.req, supplier: "Sigma", unit_price: 420 });
  expect(await s.t.run((ctx) => ctx.db.get(s.req))).toMatchObject({ supplier: "Sigma", unit_price: 420 });
});

test("a vendor can decline; quotes stop once the request is ordered; links last 30 days", async () => {
  const s = await setup();
  await s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.sigma, s.thermo] });
  const [sigmaLink, thermoLink] = (await emails(s)).map((e) => secret(e.link));
  await s.t.mutation(api.quotes.answer, { link: thermoLink, decline: true, note: "Discontinued" });
  expect((await s.t.query(api.quotes.forRequest, { token: "ann", request_id: s.req })).find((q) => q.vendor === "Thermo")).toMatchObject({ status: "declined", note: "Discontinued" });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 31 * DAY);
  expect(await s.t.query(api.quotes.page, { link: sigmaLink })).toBeNull();
  vi.useRealTimers();
  await s.t.run((ctx) => ctx.db.patch(s.req, { status: "ordered" }));
  await expect(s.t.mutation(api.quotes.answer, { link: sigmaLink, unit_price: 400 })).rejects.toThrow(/already ordered/);
  await expect(s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.sigma] })).rejects.toThrow(/aren't ordered/);
});

test("without email set up it says so, and quotes can still be typed in by hand", async () => {
  const s = await setup();
  vi.unstubAllEnvs();
  await expect(s.t.mutation(api.quotes.send, { token: "ann", request_id: s.req, supplier_ids: [s.sigma] })).rejects.toThrow(/Email isn't set up/);
  await s.t.mutation(api.quotes.addByHand, { token: "ann", request_id: s.req, vendor: "VWR", unit_price: 450, quote_number: "by phone" });
  const [q] = await s.t.query(api.quotes.forRequest, { token: "ann", request_id: s.req });
  expect(q).toMatchObject({ vendor: "VWR", status: "answered", unit_price: 450, by_hand: true });
  await s.t.mutation(api.quotes.remove, { token: "ann", id: q.id });
  expect(await s.t.query(api.quotes.forRequest, { token: "ann", request_id: s.req })).toEqual([]);
});

test("only the requester or a manager asks for quotes, and another lab sees nothing", async () => {
  const s = await setup();
  await expect(s.t.mutation(api.quotes.send, { token: "bob", request_id: s.req, supplier_ids: [s.sigma] })).rejects.toThrow(/Only the person/);
  await s.t.mutation(api.quotes.send, { token: "manager", request_id: s.req, supplier_ids: [s.sigma] });
  expect(await s.t.query(api.quotes.forRequest, { token: "other", request_id: s.req })).toEqual([]);
  expect(await s.t.query(api.quotes.vendors, { token: "other" })).toEqual([]);
  await expect(s.t.mutation(api.quotes.send, { token: "other", request_id: s.req, supplier_ids: [s.sigma] })).rejects.toThrow(/not found/);
});
