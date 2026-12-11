// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

const H = 3_600_000, DAY = 24 * H, MIN = 60_000;
const NOW = new Date("2026-12-14T09:00:00Z").getTime();

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

async function setup(rules: Record<string, unknown> = {}) {
  const s = await labSetup();
  const inst = await s.t.run((ctx: any) => ctx.db.insert("instruments", { lab_id: s.labA, name: "Confocal", status: "active", created_at: NOW, updated_at: NOW, ...rules }));
  const book = (token: string, start: number, end: number, more = {}) => s.t.mutation(api.instrumentBooking.book, { token, instrument_id: inst, start_time: start, end_time: end, ...more });
  const rows = () => s.t.run((ctx: any) => ctx.db.query("bookings").collect());
  const told = (user: any) => s.t.run(async (ctx: any) => (await ctx.db.query("notifications").collect()).filter((n: any) => n.user_id === user).map((n: any) => `${n.title} ${n.message}`));
  return { ...s, inst, book, rows, told };
}

describe("who and what can be booked", () => {
  test("an instrument that needs training can only be booked by someone whose training is still valid on that day", async () => {
    const { t, inst, book, ann } = await setup({ requires_training: true });
    await expect(book("ann", NOW + H, NOW + 2 * H)).rejects.toThrow("training");
    await t.mutation(api.training.create, { token: "manager", user_id: ann, training_name: "Confocal", instrument_id: inst, status: "completed", expires_at: NOW + 3 * DAY });
    await book("ann", NOW + H, NOW + 2 * H);
    await expect(book("ann", NOW + 5 * DAY, NOW + 5 * DAY + H)).rejects.toThrow("training");
    await expect(book("bob", NOW + 3 * H, NOW + 4 * H)).rejects.toThrow("training");
  });

  test("overdue calibration blocks booking only when that rule is on, and staff can't move the date to get round it", async () => {
    const { t, inst, book } = await setup({ next_calibration: NOW + DAY });
    await book("ann", NOW + 2 * DAY, NOW + 2 * DAY + H);
    await expect(t.mutation(api.bookingQueue.setRules, { token: "ann", id: inst, block_when_calibration_due: true })).rejects.toThrow();
    await t.mutation(api.bookingQueue.setRules, { token: "manager", id: inst, block_when_calibration_due: true });
    await book("ann", NOW + H, NOW + 2 * H); // before it is due
    await expect(book("ann", NOW + 3 * DAY, NOW + 3 * DAY + H)).rejects.toThrow("calibration");
    await expect(t.mutation(api.instruments.update, { token: "ann", id: inst, next_calibration: NOW + 90 * DAY })).rejects.toThrow();
    await t.mutation(api.instruments.update, { token: "manager", id: inst, next_calibration: NOW + 90 * DAY });
    await book("ann", NOW + 3 * DAY, NOW + 3 * DAY + H);
  });

  test("the older booking functions follow the same rules", async () => {
    const { t, inst, book, ann, bob, rows } = await setup({ requires_training: true });
    await expect(t.mutation(api.instruments.createBooking, { token: "ann", instrument_id: inst, user_id: ann, start_time: NOW + H, end_time: NOW + 2 * H })).rejects.toThrow("training");
    await t.mutation(api.training.create, { token: "manager", user_id: ann, training_name: "Confocal", instrument_id: inst, status: "completed" });
    await book("ann", NOW + H, NOW + 2 * H);
    const id = (await rows())[0]._id;
    await expect(t.mutation(api.instruments.cancelBooking, { token: "bob", id })).rejects.toThrow();
    await expect(t.mutation(api.instruments.updateBooking, { token: "bob", id, status: "cancelled" })).rejects.toThrow();
    await expect(t.mutation(api.instruments.createBooking, { token: "ann", instrument_id: inst, user_id: bob, start_time: NOW + 5 * H, end_time: NOW + 6 * H })).rejects.toThrow();
  });
});

describe("repeating bookings", () => {
  test("books every free date, says which dates clashed, and cancels this one or all later ones", async () => {
    const { t, book, rows } = await setup();
    await book("bob", NOW + 8 * DAY, NOW + 8 * DAY + H);
    const at = (n: number) => ({ start_time: NOW + (1 + 7 * n) * DAY, end_time: NOW + (1 + 7 * n) * DAY + H });
    const r = await book("ann", at(0).start_time, at(0).end_time, { repeats: [at(1), at(2), at(3)] });
    expect(r.booked).toBe(3);
    expect(r.skipped).toEqual([expect.objectContaining({ start_time: at(1).start_time, reason: expect.stringContaining("Bob Staff") })]);
    const mine = (await rows()).filter((b: any) => b.series_id);
    expect(new Set(mine.map((b: any) => b.series_id)).size).toBe(1);
    await t.mutation(api.instrumentBooking.cancel, { token: "ann", id: mine[1]._id, later_too: true });
    expect((await rows()).filter((b: any) => b.series_id).map((b: any) => b.status)).toEqual(["confirmed", "cancelled", "cancelled"]);
  });

  test("no more than 52 at a time, and never two of its own dates on top of each other", async () => {
    const { book } = await setup();
    const many = Array.from({ length: 53 }, (_, n) => ({ start_time: NOW + (n + 2) * DAY, end_time: NOW + (n + 2) * DAY + H }));
    await expect(book("ann", NOW + DAY, NOW + DAY + H, { repeats: many })).rejects.toThrow("52");
    const r = await book("ann", NOW + DAY, NOW + DAY + H, { repeats: [{ start_time: NOW + DAY + H / 2, end_time: NOW + DAY + 2 * H }] });
    expect(r).toMatchObject({ booked: 1, skipped: [expect.anything()] });
  });
});

describe("waitlist", () => {
  test("when a slot frees up, the first person in line who fits gets it and is told", async () => {
    const { t, inst, book, rows, told, ann, bob, manager } = await setup();
    const slot = { start_time: NOW + DAY, end_time: NOW + DAY + 2 * H };
    const { id } = await book("ann", slot.start_time, slot.end_time);
    await expect(t.mutation(api.bookingQueue.joinWaitlist, { token: "bob", instrument_id: inst, start_time: NOW + 2 * DAY, end_time: NOW + 2 * DAY + H })).rejects.toThrow("free");
    await t.mutation(api.bookingQueue.joinWaitlist, { token: "bob", instrument_id: inst, ...slot });
    await expect(t.mutation(api.bookingQueue.joinWaitlist, { token: "bob", instrument_id: inst, ...slot })).rejects.toThrow("already");
    await t.mutation(api.bookingQueue.joinWaitlist, { token: "manager", instrument_id: inst, ...slot });
    await t.mutation(api.instrumentBooking.cancel, { token: "ann", id });
    const live = (await rows()).filter((b: any) => b.status === "confirmed");
    expect(live.map((b: any) => b.user_id)).toEqual([bob]);
    expect((await told(bob)).join()).toContain("You got the slot");
    expect((await told(manager)).join()).not.toContain("You got the slot");
    expect((await told(ann)).length).toBeGreaterThan(0);
  });

  test("someone whose training ran out is passed over", async () => {
    const { t, inst, book, rows, ann, bob, manager } = await setup({ requires_training: true });
    for (const [user_id, expires_at] of [[ann, undefined], [bob, NOW + DAY / 2], [manager, undefined]] as const) await t.mutation(api.training.create, { token: "pi", user_id, training_name: "C", instrument_id: inst, status: "completed", expires_at });
    const slot = { start_time: NOW + DAY / 4, end_time: NOW + DAY / 4 + H };
    const { id } = await book("ann", slot.start_time, slot.end_time);
    await t.mutation(api.bookingQueue.joinWaitlist, { token: "bob", instrument_id: inst, ...slot });
    await t.mutation(api.bookingQueue.joinWaitlist, { token: "manager", instrument_id: inst, ...slot });
    await t.run(async (ctx: any) => { const r = (await ctx.db.query("training").collect()).find((x: any) => x.user_id === bob); await ctx.db.patch(r._id, { expires_at: NOW + 1 }); });
    await t.mutation(api.instrumentBooking.cancel, { token: "ann", id });
    expect((await rows()).filter((b: any) => b.status === "confirmed").map((b: any) => b.user_id)).toEqual([manager]);
  });
});

describe("check-in", () => {
  test("a slot nobody checks in to is freed and the next person is offered it; checked-in slots stay", async () => {
    const { t, inst, book, rows, told, ann, bob } = await setup();
    await t.mutation(api.bookingQueue.setRules, { token: "manager", id: inst, check_in_minutes: 15 });
    const a = await book("ann", NOW + H, NOW + 3 * H);
    const b = await book("bob", NOW + 3 * H, NOW + 4 * H);
    await expect(t.mutation(api.bookingQueue.checkIn, { token: "ann", id: a.id })).rejects.toThrow("15 minutes");
    await t.mutation(api.bookingQueue.joinWaitlist, { token: "bob", instrument_id: inst, start_time: NOW + H, end_time: NOW + 3 * H });
    vi.setSystemTime(NOW + H + 14 * MIN);
    await t.mutation(internal.bookingQueue.releaseNoShows, {});
    expect((await rows())[0].status).toBe("confirmed");
    vi.setSystemTime(NOW + H + 16 * MIN);
    await t.mutation(internal.bookingQueue.releaseNoShows, {});
    expect((await rows())[0].status).toBe("no_show");
    expect((await told(ann)).join()).toContain("released");
    expect((await told(bob)).join()).toContain("free now");
    await expect(t.mutation(api.bookingQueue.checkIn, { token: "ann", id: a.id })).rejects.toThrow();
    vi.setSystemTime(NOW + 3 * H - 5 * MIN);
    await t.mutation(api.bookingQueue.checkIn, { token: "bob", id: b.id });
    vi.setSystemTime(NOW + 3 * H + 30 * MIN);
    await t.mutation(internal.bookingQueue.releaseNoShows, {});
    expect((await rows()).find((r: any) => r._id === b.id)).toMatchObject({ status: "confirmed", checked_in_at: NOW + 3 * H - 5 * MIN });
  });

  test("bookings that started before the rule was switched on are left alone", async () => {
    const { t, inst, book, rows } = await setup();
    await book("ann", NOW + H, NOW + 5 * H);
    vi.setSystemTime(NOW + 2 * H);
    await t.mutation(api.bookingQueue.setRules, { token: "manager", id: inst, check_in_minutes: 10 });
    await t.mutation(internal.bookingQueue.releaseNoShows, {});
    expect((await rows())[0].status).toBe("confirmed");
  });
});

test("the booking page is told what applies to me", async () => {
  const { t, book, inst } = await setup({ requires_training: true, block_when_calibration_due: true, next_calibration: NOW - 1 });
  const i = (await t.query(api.instrumentBooking.overview, { token: "ann" })).instruments[0];
  expect(i).toMatchObject({ _id: inst, trained: false, calibration_overdue: true });
  await expect(book("ann", NOW + H, NOW + 2 * H)).rejects.toThrow();
});
