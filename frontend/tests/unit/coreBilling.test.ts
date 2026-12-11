// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { chargeFor } from "../../convex/billingRules";
import { labSetup } from "./labSetup";

const NOW = Date.UTC(2026, 11, 10, 15, 0);
const HOUR = 3_600_000, DAY = 24 * HOUR;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function core() {
  const s = await labSetup();
  const scope = await s.t.run((ctx) => ctx.db.insert("instruments", { lab_id: s.labA, name: "Confocal", status: "available", rate_per_hour: 30, external_rate_per_hour: 90, no_show_fee: 15, created_at: NOW, updated_at: NOW }));
  const use = (user_id: typeof s.ann, start: number, hours: number, more: object = {}) => s.t.run((ctx) => ctx.db.insert("bookings", { lab_id: s.labA, instrument_id: scope, user_id, start_time: start, end_time: start + hours * HOUR, status: "confirmed", created_at: NOW, ...more }));
  return { ...s, scope, use };
}
const period = { from: NOW - 30 * DAY, to: NOW + DAY };
const link = (s: Awaited<ReturnType<typeof core>>) => s.t.mutation(api.outsideBooking.createLink, { token: "manager", name: "Partners", instrument_ids: [s.scope], days: 90 });
const visitor = { name: "Dana Lee", email: "dana@acme.test", organisation: "Acme", purpose: "Imaging of fixed slides", tz: "America/New_York" };

test("what one booking costs", () => {
  const inst = { rate_per_hour: 30, external_rate_per_hour: 90, no_show_fee: 15 };
  const b = { start_time: NOW - 5 * HOUR, end_time: NOW - 3 * HOUR, status: "confirmed" };
  expect(chargeFor(b, inst, false, NOW)).toMatchObject({ hours: 2, rate: 30, amount: 60 });
  expect(chargeFor(b, inst, true, NOW)).toMatchObject({ rate: 90, amount: 180 });
  expect(chargeFor(b, { ...inst, external_rate_per_hour: undefined }, true, NOW)).toMatchObject({ rate: 30 }); // no outside price set
  expect(chargeFor({ ...b, status: "completed", ended_at: b.start_time + 50 * 60_000 }, inst, false, NOW)).toMatchObject({ hours: 1, amount: 30 }); // finished early, rounded up to a quarter hour
  expect(chargeFor({ ...b, status: "completed", ended_at: b.start_time - HOUR }, inst, false, NOW)).toBeNull(); // given back before it began
  expect(chargeFor({ ...b, status: "no_show" }, inst, false, NOW)).toMatchObject({ hours: 0, amount: 15 });
  expect(chargeFor({ ...b, status: "cancelled" }, inst, false, NOW)).toBeNull();
  expect(chargeFor({ ...b, status: "pending_approval" }, inst, false, NOW)).toBeNull();
  expect(chargeFor({ ...b, end_time: NOW + HOUR }, inst, false, NOW)).toBeNull(); // still running
  expect(chargeFor(b, {}, false, NOW)).toBeNull();
});

test("use is billed once, to the right account, at the price of that day", async () => {
  const s = await core();
  const grant = await s.t.mutation(api.coreBilling.saveAccount, { token: "manager", name: "NIH R01", kind: "internal", code: "FUND-7", people: [s.ann] });
  await s.use(s.ann, NOW - 2 * DAY, 2);
  const loose = await s.use(s.bob, NOW - 2 * DAY + 5 * HOUR, 1);
  let o = await s.t.query(api.coreBilling.overview, { token: "manager", ...period });
  expect(o.groups.map((g) => [g.account?.name ?? null, g.total])).toEqual([["NIH R01", 60], [null, 30]]);
  await expect(s.t.query(api.coreBilling.overview, { token: "ann", ...period })).rejects.toThrow();
  await expect(s.t.mutation(api.coreBilling.createBill, { token: "ann", account_id: grant, ...period })).rejects.toThrow();

  const { number } = await s.t.mutation(api.coreBilling.createBill, { token: "manager", account_id: grant, ...period });
  expect(number).toBe("B-2026-001");
  await expect(s.t.mutation(api.coreBilling.createBill, { token: "manager", account_id: grant, ...period })).rejects.toThrow(/nothing/i);
  await s.t.run((ctx) => ctx.db.patch(s.scope, { rate_per_hour: 999 }));
  await s.t.mutation(api.coreBilling.assign, { token: "manager", booking_ids: [loose], account_id: grant });
  o = await s.t.query(api.coreBilling.overview, { token: "manager", ...period });
  expect(o.groups.map((g) => g.total)).toEqual([999]);
  expect(o.bills).toMatchObject([{ number: "B-2026-001", total: 60, status: "draft", account_name: "NIH R01" }]);

  // Taking a bill back puts its bookings on the list again. A paid bill stays.
  await s.t.mutation(api.coreBilling.setBillStatus, { token: "manager", id: o.bills[0]._id, status: "void" });
  o = await s.t.query(api.coreBilling.overview, { token: "manager", ...period });
  expect(o.groups[0].lines).toHaveLength(2);
  const second = await s.t.mutation(api.coreBilling.createBill, { token: "manager", account_id: grant, ...period });
  expect(second.number).toBe("B-2026-002");
  await s.t.mutation(api.coreBilling.setBillStatus, { token: "manager", id: second.id, status: "paid" });
  await expect(s.t.mutation(api.coreBilling.setBillStatus, { token: "manager", id: second.id, status: "void" })).rejects.toThrow(/paid/i);
  expect((await s.t.query(api.coreBilling.overview, { token: "other", ...period })).bills).toEqual([]);
});

test("people can only charge accounts they belong to", async () => {
  const s = await core();
  const closed = await s.t.mutation(api.coreBilling.saveAccount, { token: "manager", name: "Bob only", kind: "internal", people: [s.bob] });
  const open = await s.t.mutation(api.coreBilling.saveAccount, { token: "manager", name: "Everyone", kind: "internal", people: [] });
  const book = (account_id: typeof open, n: number) => s.t.mutation(api.instrumentBooking.book, { token: "ann", instrument_id: s.scope, start_time: NOW + n * DAY, end_time: NOW + n * DAY + HOUR, account_id });
  await expect(book(closed, 1)).rejects.toThrow(/account/i);
  await book(open, 2);
  expect((await s.t.query(api.instrumentBooking.overview, { token: "ann" })).accounts.map((a) => a.name)).toEqual(["Everyone"]);
});

test("an outside link shows free and busy times, never names, and only its own instruments", async () => {
  const s = await core();
  const hidden = await s.t.run((ctx) => ctx.db.insert("instruments", { lab_id: s.labA, name: "Secret sequencer", status: "available", created_at: NOW, updated_at: NOW }));
  await s.use(s.ann, NOW + DAY, 1, { person_name: "Ann Staff", purpose: "unpublished result" });
  await expect(s.t.mutation(api.outsideBooking.createLink, { token: "ann", name: "x", instrument_ids: [s.scope], days: 30 })).rejects.toThrow();
  const { secret } = await link(s);
  expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("booking_links").collect()))).not.toContain(secret);
  const page = (await s.t.query(api.outsideBooking.page, { link: secret }))!;
  expect(page).toMatchObject({ lab: "Lab A", instruments: [{ name: "Confocal", rate: 90 }], busy: [{ instrument_id: s.scope, start_time: NOW + DAY }] });
  expect(JSON.stringify(page)).not.toMatch(/Ann|unpublished|sequencer/);
  expect(await s.t.query(api.outsideBooking.page, { link: "wrong" })).toBeNull();
  const ask = (more: object = {}) => s.t.mutation(api.outsideBooking.request, { link: secret, instrument_id: s.scope, ...visitor, start_time: NOW + 3 * DAY, end_time: NOW + 3 * DAY + 2 * HOUR, ...more });
  await expect(ask({ instrument_id: hidden })).rejects.toThrow();
  await expect(ask({ start_time: NOW + DAY, end_time: NOW + DAY + HOUR })).rejects.toThrow(/taken/i);
  await expect(ask({ email: "not an email" })).rejects.toThrow(/email/i);
  await expect(ask({ start_time: NOW - DAY })).rejects.toThrow();
  const row = (await s.t.run((ctx) => ctx.db.query("booking_links").first()))!;
  await s.t.mutation(api.outsideBooking.setLink, { token: "manager", id: row._id, is_active: false });
  expect(await s.t.query(api.outsideBooking.page, { link: secret })).toBeNull();
  await expect(ask()).rejects.toThrow();
});

test("an outside request books nothing until a manager approves it, and is then billed at the outside price", async () => {
  const s = await core();
  const { secret } = await link(s);
  const start_time = NOW + 3 * DAY, end_time = start_time + 2 * HOUR;
  const { ref } = await s.t.mutation(api.outsideBooking.request, { link: secret, instrument_id: s.scope, ...visitor, start_time, end_time });
  const bookings = () => s.t.run((ctx) => ctx.db.query("bookings").collect());
  expect(await bookings()).toEqual([]);
  expect(await s.t.query(api.outsideBooking.requestStatus, { ref })).toMatchObject({ status: "waiting", instrument: "Confocal" });
  expect((await s.t.query(api.notifications.mine, { token: "manager" }))[0].title).toMatch(/Outside booking request/);
  expect(await s.t.query(api.notifications.mine, { token: "ann" })).toEqual([]);
  const [req] = (await s.t.query(api.outsideBooking.manage, { token: "manager" })).requests;
  await expect(s.t.mutation(api.outsideBooking.decide, { token: "ann", id: req._id, approve: true })).rejects.toThrow();
  await expect(s.t.mutation(api.outsideBooking.decide, { token: "other", id: req._id, approve: true })).rejects.toThrow();
  await s.t.mutation(api.outsideBooking.decide, { token: "manager", id: req._id, approve: true, note: "Come to room 12" });
  expect(await bookings()).toMatchObject([{ start_time, status: "confirmed", person_name: "Dana Lee (Acme)", lab_id: s.labA }]);
  expect(await s.t.query(api.outsideBooking.requestStatus, { ref })).toMatchObject({ status: "approved", note: "Come to room 12" });
  await expect(s.t.mutation(api.outsideBooking.decide, { token: "manager", id: req._id, approve: false })).rejects.toThrow(/already/i);
  vi.setSystemTime(end_time + HOUR);
  await s.t.run(async (ctx) => { for (const x of await ctx.db.query("sessions").collect()) await ctx.db.patch(x._id, { expires_at: end_time + DAY }); });
  const o = await s.t.query(api.coreBilling.overview, { token: "manager", from: NOW, to: end_time + DAY });
  expect(o.groups).toMatchObject([{ account: { name: "Acme", kind: "external", email: "dana@acme.test" }, total: 180 }]);
});

test("one visitor can't flood the lab with requests", async () => {
  const s = await core();
  const { secret } = await link(s);
  const ask = (n: number) => s.t.mutation(api.outsideBooking.request, { link: secret, instrument_id: s.scope, ...visitor, start_time: NOW + n * DAY, end_time: NOW + n * DAY + HOUR });
  for (let n = 1; n <= 5; n++) await ask(n);
  await expect(ask(6)).rejects.toThrow(/too many/i);
});
