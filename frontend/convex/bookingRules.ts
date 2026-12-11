/** The rules every booking goes through, whichever screen or job makes it. Plain helpers, no public functions. */
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { isTrained } from "./training";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const MAX_LEN = 7 * DAY;
/** Instruments in these states can't be booked. */
export const NOT_BOOKABLE = ["not_used", "maintenance", "out_of_service", "retired", "offline"];
/** A booking in these states no longer holds its time slot; every other booking blocks it. */
export const FREE = ["cancelled", "completed", "no_show"];

type Db = Pick<QueryCtx, "db">;
type Slot = { start_time: number; end_time: number };

const days = (ms: number) => { const d = Math.ceil(ms / DAY); return d <= 1 ? "within the next day" : `in about ${d} days`; };

/** All the booking details in one line, for notifications. */
export const detailLine = (
  b: { room?: string; lab_name?: string; person_name?: string; when_text?: string; purpose?: string; start_time: number },
  inst: { name: string; location?: string } | null,
  now: number,
) => [
  `Instrument: ${inst?.name ?? "instrument"}`,
  (b.room || inst?.location) && `Room: ${b.room ?? inst?.location}`,
  b.lab_name && `Lab: ${b.lab_name}`,
  b.person_name && `Booked by: ${b.person_name}`,
  `When: ${b.when_text ?? days(b.start_time - now)}`,
  b.purpose && `For: ${b.purpose}`,
].filter(Boolean).join(" · ");

export async function findClash(ctx: Db, instrument: Id<"instruments">, slot: Slot, ignore?: Id<"bookings">): Promise<Doc<"bookings"> | undefined> {
  const near = await ctx.db.query("bookings")
    .withIndex("by_instrument_start", (q) => q.eq("instrument_id", instrument).gt("start_time", slot.start_time - MAX_LEN).lt("start_time", slot.end_time)).collect();
  return near.find((b) => b._id !== ignore && !FREE.includes(b.status) && b.end_time > slot.start_time);
}

export const calibrationOverdue = (inst: Doc<"instruments">, at: number) => !!inst.block_when_calibration_due && inst.next_calibration !== undefined && inst.next_calibration <= at;

/** Why this person can't have this instrument at this time, apart from someone else holding it. Null when they can. */
export async function notAllowed(ctx: Db, inst: Doc<"instruments">, userId: Id<"users">, at: number): Promise<string | null> {
  if (NOT_BOOKABLE.includes(inst.status)) return `${inst.name} can't be booked right now (${inst.status.replace(/_/g, " ")}).`;
  if (calibrationOverdue(inst, at)) return `${inst.name} is due for calibration before that time. It can be booked again once a manager records the calibration.`;
  if (inst.requires_training && !(await isTrained(ctx, userId, inst._id, at))) return `${inst.name} needs training that is valid on that day. Ask a manager or your PI to record your training under Safety & Quality.`;
  return null;
}

/** Why this slot can't be booked, in words for the person booking. Null when it can. */
export async function slotProblem(ctx: Db, inst: Doc<"instruments">, userId: Id<"users">, slot: Slot, ignore?: Id<"bookings">): Promise<string | null> {
  if (!Number.isFinite(slot.start_time) || !Number.isFinite(slot.end_time)) return "Choose a start and end time.";
  if (slot.end_time <= slot.start_time) return "The end must be after the start.";
  if (slot.end_time - slot.start_time > MAX_LEN) return "A booking can be 7 days at most.";
  if (slot.start_time < Date.now() - 5 * 60_000) return "That time is in the past.";
  const no = await notAllowed(ctx, inst, userId, slot.start_time);
  if (no) return no;
  const clash = await findClash(ctx, inst._id, slot, ignore);
  if (!clash) return null;
  return `${inst.name} is already booked by ${clash.person_name ?? (await ctx.db.get(clash.user_id))?.full_name ?? "someone"} during part of that time.`;
}

/** In-app notice about a booking. `lab_id` is passed so it also works from timed jobs. */
export const tell = (ctx: MutationCtx, lab_id: Id<"labs"> | undefined, user_id: Id<"users">, entity_id: string, title: string, message: string) =>
  ctx.db.insert("notifications", { lab_id, user_id, channel: "in_app", is_read: false, entity_type: "booking", entity_id, created_at: Date.now(), title, message });

/** Email the booker the details plus a calendar invite (no-op unless email is configured and the user has an address). */
export async function emailBooking(ctx: MutationCtx, user: { email?: string; full_name: string }, b: { _id: Id<"bookings"> } & Slot, name: string, location: string | undefined, body: string) {
  if (!user.email) return;
  await ctx.scheduler.runAfter(0, internal.instrumentEmail.sendBookingEmail, { to: user.email, name: user.full_name, subject: `Instrument booked: ${name}`, body, uid: b._id, title: `${name} (LabOS booking)`, location, start: b.start_time, end: b.end_time });
}

/**
 * A slot became free: give it to the first person waiting whose whole time is now free and who may use the instrument.
 * If their time has already begun, nobody is booked for them; everyone waiting is told it is free.
 */
export async function offerSlot(ctx: MutationCtx, freed: Doc<"bookings">): Promise<void> {
  const now = Date.now();
  if (freed.end_time <= now) return;
  const inst = await ctx.db.get(freed.instrument_id);
  if (!inst) return;
  const waiting = (await ctx.db.query("booking_waitlist").withIndex("by_instrument", (q) => q.eq("instrument_id", inst._id).eq("status", "waiting")).collect())
    .filter((w) => w.start_time < freed.end_time && w.end_time > freed.start_time);
  for (const w of waiting) {
    if (w.end_time <= now) { await ctx.db.patch(w._id, { status: "expired" }); continue; }
    const user = await ctx.db.get(w.user_id);
    if (!user?.is_active || (await findClash(ctx, inst._id, w)) || (await notAllowed(ctx, inst, w.user_id, Math.max(w.start_time, now)))) continue;
    if (w.start_time <= now) {
      await tell(ctx, w.lab_id, w.user_id, w._id, `${inst.name} is free now`, "The time you were waiting for opened up. The first person to book it gets it.");
      continue;
    }
    const id = await ctx.db.insert("bookings", {
      lab_id: w.lab_id, instrument_id: inst._id, user_id: w.user_id, start_time: w.start_time, end_time: w.end_time, person_name: w.person_name, when_text: w.when_text,
      purpose: w.purpose, status: w.needs_approval ? "pending_approval" : "confirmed", outside_hours: w.needs_approval, created_at: now,
    });
    await ctx.db.patch(w._id, { status: "booked" });
    const line = detailLine(w, inst, now);
    await tell(ctx, w.lab_id, w.user_id, id, `You got the slot: ${inst.name}`, `${w.needs_approval ? "It is outside working hours, so an admin or PI still has to approve it. " : "Cancel it if you no longer need it, so the next person gets it. "}${line}`);
    if (!w.needs_approval) await emailBooking(ctx, user, { _id: id, start_time: w.start_time, end_time: w.end_time }, inst.name, inst.location, `A slot you were waiting for opened up and is now yours. ${line}`);
  }
}
