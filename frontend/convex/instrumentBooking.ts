/**
 * Pick an instrument and book it on one screen. Checks clashes, confirms on the spot, and can remind
 * the person who booked every 2 days until their slot starts.
 */
import { query, mutation } from "./tenant";
import { internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { hubGuard, hasRole } from "./authHelper";
import { isTrained } from "./training";
import { emailConfigured } from "./inviteEmail";
import { DAY, FREE, MAX_LEN, NOT_BOOKABLE, calibrationOverdue, detailLine, emailBooking, offerSlot, slotProblem, tell } from "./bookingRules";
import type { Id } from "./_generated/dataModel";
import { accountsFor } from "./coreBilling";
const { requireAuth } = hubGuard("Lab Hub");

/** Working hours bookable without approval: minutes after local midnight (08:00 to 18:00 unless an admin sets others). */
const DEFAULT_START = 8 * 60;
const DEFAULT_END = 18 * 60;
const dupKey = (i: { name: string; location?: string }) => `${i.name.trim().toLowerCase()}|${(i.location ?? "").trim().toLowerCase()}`;

/** Dates one repeating booking can cover, counting the first. */
const MAX_DATES = 52;

export const REMINDER_EVERY_MS = 2 * DAY;

/** Instruments with their upcoming bookings (who has it, when). */
export const overview = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const labId = me.role === "superadmin" ? me.active_lab_id ?? me.home_lab_id : me.home_lab_id;
    const lab = labId ? await ctx.db.get(labId) : null;
    // One entry per instrument: the same name in the same room is shown once (the oldest record wins), A to Z.
    const all = (await ctx.db.query("instruments").collect()).filter((i) => i.status !== "retired").sort((a, c) => a.created_at - c.created_at);
    const canon = new Map<string, Id<"instruments">>(); // duplicate id -> the one shown
    const firstByKey = new Map<string, Id<"instruments">>();
    const instruments = all.filter((i) => {
      const k = dupKey(i);
      const first = firstByKey.get(k);
      canon.set(i._id, first ?? i._id);
      if (first) return false;
      firstByKey.set(k, i._id);
      return true;
    }).sort((a, c) => a.name.localeCompare(c.name, undefined, { sensitivity: "base", numeric: true }));
    const now = Date.now();
    const manager = hasRole(me.role, "manager");
    const upcoming = (await ctx.db.query("bookings").withIndex("by_start", (q) => q.gte("start_time", now - MAX_LEN)).collect())
      .filter((b) => !FREE.includes(b.status) && b.end_time > now);
    const names = new Map<string, string>();
    const bookings = [];
    for (const b of upcoming.sort((a, c) => a.start_time - c.start_time)) {
      if (!names.has(b.user_id)) names.set(b.user_id, (await ctx.db.get(b.user_id))?.full_name ?? "Unknown");
      bookings.push({
        ...b, instrument_id: canon.get(b.instrument_id) ?? b.instrument_id, user_name: names.get(b.user_id)!, mine: b.user_id === userId,
        can_cancel: b.user_id === userId || manager, can_decide: manager && b.status === "pending_approval",
      });
    }
    const waitlist = [];
    for (const i of instruments) {
      const line = await ctx.db.query("booking_waitlist").withIndex("by_instrument", (q) => q.eq("instrument_id", i._id).eq("status", "waiting")).collect();
      for (const w of line) if (w.start_time > now) waitlist.push({ _id: w._id, instrument_id: i._id, start_time: w.start_time, end_time: w.end_time, person_name: w.person_name, mine: w.user_id === userId, place: line.filter((x) => x.start_time < w.end_time && x.end_time > w.start_time && x._creationTime <= w._creationTime).length });
    }
    const shown = [];
    for (const i of instruments) shown.push({
      ...i, bookable: !NOT_BOOKABLE.includes(i.status), work_start_min: i.work_start_min ?? DEFAULT_START, work_end_min: i.work_end_min ?? DEFAULT_END,
      trained: !i.requires_training || (await isTrained(ctx, userId, i._id, now)), calibration_overdue: calibrationOverdue(i, now),
    });
    return {
      instruments: shown,
      waitlist,
      duplicates: all.length - instruments.length,
      bookings,
      emails: emailConfigured() && !!me.email,
      accounts: (await accountsFor(ctx, userId)).map((x) => ({ _id: x._id, name: x.name, mine: x.people.includes(userId) })),
      can_add_instrument: manager, // only an admin / PI adds instruments; everyone else books
      can_manage: manager, // switch Active / Not used, set working hours, approve out-of-hours requests
      person: me.full_name,
      lab: lab?.name ?? "",
    };
  },
});

/** Book a slot. Fails with a clear message if it clashes. Returns what to show as confirmation. */
export const book = mutation({
  args: {
    token: v.optional(v.string()),
    instrument_id: v.id("instruments"),
    start_time: v.number(),
    end_time: v.number(),
    purpose: v.optional(v.string()),
    lab_name: v.optional(v.string()),
    person_name: v.optional(v.string()),
    room: v.optional(v.string()),
    when_text: v.optional(v.string()),
    remind_every_2_days: v.optional(v.boolean()),
    account_id: v.optional(v.id("billing_accounts")), // who pays, when the lab bills instrument time
    // Local clock times of the start and end (minutes after midnight), to check the working hours in the booker's time zone
    start_min: v.optional(v.number()),
    end_min: v.optional(v.number()),
    // Further dates of the same booking. The browser works them out, so 9 AM stays 9 AM when the clocks change.
    repeats: v.optional(v.array(v.object({ start_time: v.number(), end_time: v.number(), when_text: v.optional(v.string()) }))),
  },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const me = (await ctx.db.get(userId))!;
    const inst = await ctx.db.get(a.instrument_id);
    if (!inst) throw new ConvexError("Instrument not found.");
    if ((a.repeats?.length ?? 0) >= MAX_DATES) throw new ConvexError(`A repeating booking can have ${MAX_DATES} dates at most.`);
    const problem = await slotProblem(ctx, inst, userId, a);
    if (problem) throw new ConvexError(problem);
    if (a.account_id && !(await accountsFor(ctx, userId)).some((x) => x._id === a.account_id)) throw new ConvexError("You can't charge that account. Choose another, or ask a manager to add you to it.");
    const now = Date.now();
    // Outside the instrument's working hours: a manager books freely, anyone else waits for an admin/PI to approve.
    const ws = inst.work_start_min ?? DEFAULT_START, we = inst.work_end_min ?? DEFAULT_END;
    const outside = a.start_min !== undefined && a.end_min !== undefined && (a.start_min < ws || a.end_min > we || a.end_min <= 0);
    const pending = outside && !hasRole(me.role, "manager");
    const details = {
      instrument_id: a.instrument_id,
      user_id: userId,
      account_id: a.account_id,
      purpose: a.purpose?.trim().slice(0, 300) || undefined,
      lab_name: a.lab_name?.trim().slice(0, 100) || undefined,
      person_name: a.person_name?.trim().slice(0, 100) || undefined,
      room: a.room?.trim().slice(0, 60) || undefined,
      series_id: a.repeats?.length ? crypto.randomUUID() : undefined,
      status: pending ? "pending_approval" : "confirmed",
      outside_hours: outside || undefined,
      remind_every_2_days: a.remind_every_2_days ? true : undefined,
      last_reminded_at: a.remind_every_2_days ? now : undefined,
      created_at: now,
    };
    const id = await ctx.db.insert("bookings", { ...details, start_time: a.start_time, end_time: a.end_time, when_text: a.when_text?.slice(0, 120) });
    // Take every other date that is free, and report the ones that are not.
    const skipped: { start_time: number; reason: string }[] = [];
    for (const r of a.repeats ?? []) {
      const reason = await slotProblem(ctx, inst, userId, r);
      if (reason) skipped.push({ start_time: r.start_time, reason });
      else await ctx.db.insert("bookings", { ...details, start_time: r.start_time, end_time: r.end_time, when_text: r.when_text?.slice(0, 120) });
    }
    const booked = 1 + (a.repeats?.length ?? 0) - skipped.length;
    const line = detailLine({ ...a, purpose: a.purpose?.trim() }, inst, now) + (booked > 1 ? ` · and ${booked - 1} more ${booked === 2 ? "date" : "dates"}` : "");
    if (pending) {
      // Ask the admins / PIs of the booker's lab to approve; the booker is told it is waiting.
      const leaders = (await ctx.db.query("users").collect()).filter((u) => u.is_active && hasRole(u.role, "manager") && (u.home_lab_id === me.home_lab_id || u.role === "superadmin") && u._id !== userId);
      for (const u of leaders) await ctx.db.insert("notifications", { user_id: u._id, channel: "in_app", is_read: false, entity_type: "booking", entity_id: id, created_at: now, title: `Approve out-of-hours booking: ${inst.name}`, message: `${me.full_name} asks for time outside ${fmtMin(ws)}-${fmtMin(we)}. ${line}` });
      await ctx.db.insert("notifications", { user_id: userId, channel: "in_app", is_read: false, entity_type: "booking", entity_id: id, created_at: now, title: `Waiting for approval: ${inst.name}`, message: `Outside working hours (${fmtMin(ws)}-${fmtMin(we)}); an admin or PI must approve. ${line}` });
    } else {
      // Send the full details right away; the reminders (if on) repeat them every 2 days.
      await ctx.db.insert("notifications", { user_id: userId, channel: "in_app", is_read: false, entity_type: "booking", entity_id: id, created_at: now, title: `Booking confirmed: ${inst.name}`, message: line });
      await emailBooking(ctx, me, { _id: id, start_time: a.start_time, end_time: a.end_time }, inst.name, a.room?.trim() || inst.location, `Booking confirmed. ${line}`);
    }
    return { id, instrument: inst.name, location: a.room?.trim() || inst.location, start_time: a.start_time, end_time: a.end_time, reminders: !!a.remind_every_2_days, pending, booked, skipped };
  },
});

const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Admin / PI: approve or decline an out-of-hours request. */
export const decide = mutation({
  args: { token: v.optional(v.string()), id: v.id("bookings"), approve: v.boolean() },
  handler: async (ctx, { token, id, approve }) => {
    const userId = await requireAuth(ctx, token);
    if (!hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only an admin or PI can approve bookings.");
    const b = await ctx.db.get(id);
    if (!b || b.status !== "pending_approval") throw new ConvexError("This request is no longer waiting for approval.");
    const inst = await ctx.db.get(b.instrument_id);
    const booker = await ctx.db.get(b.user_id);
    await ctx.db.patch(id, { status: approve ? "confirmed" : "cancelled", decided_by: userId });
    const line = detailLine(b, inst, Date.now());
    await ctx.db.insert("notifications", { user_id: b.user_id, channel: "in_app", is_read: false, entity_type: "booking", entity_id: id, created_at: Date.now(), title: `${approve ? "Approved" : "Declined"}: ${inst?.name ?? "instrument"} booking`, message: line });
    if (approve && booker && inst) await emailBooking(ctx, booker, b, inst.name, b.room ?? inst.location, `Booking approved. ${line}`);
    if (!approve) await offerSlot(ctx, b);
  },
});

/** Admin / PI: set the hours (minutes after midnight) that can be booked without approval. */
export const setHours = mutation({
  args: { token: v.optional(v.string()), id: v.id("instruments"), start_min: v.number(), end_min: v.number() },
  handler: async (ctx, { token, id, start_min, end_min }) => {
    const userId = await requireAuth(ctx, token);
    if (!hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only an admin or PI can set working hours.");
    if (!(start_min >= 0 && end_min <= 24 * 60 && start_min < end_min)) throw new ConvexError("Working hours must start before they end.");
    await ctx.db.patch(id, { work_start_min: start_min, work_end_min: end_min, updated_at: Date.now() });
  },
});

/** Admin / PI: retire the extra copies of an instrument (same name and room), moving their bookings to the one kept. */
export const removeDuplicates = mutation({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    if (!hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only an admin or PI can clean up instruments.");
    const all = (await ctx.db.query("instruments").collect()).filter((i) => i.status !== "retired").sort((a, c) => a.created_at - c.created_at);
    const keep = new Map<string, Id<"instruments">>();
    let removed = 0;
    for (const i of all) {
      const first = keep.get(dupKey(i));
      if (!first) { keep.set(dupKey(i), i._id); continue; }
      for (const b of await ctx.db.query("bookings").withIndex("by_instrument", (q) => q.eq("instrument_id", i._id)).collect()) await ctx.db.patch(b._id, { instrument_id: first });
      await ctx.db.patch(i._id, { status: "retired", updated_at: Date.now() });
      removed++;
    }
    return { removed };
  },
});

export const cancel = mutation({
  args: { token: v.optional(v.string()), id: v.id("bookings"), later_too: v.optional(v.boolean()) }, // later_too: every later date of a repeating booking
  handler: async (ctx, { token, id, later_too }) => {
    const userId = await requireAuth(ctx, token);
    const b = await ctx.db.get(id);
    if (!b) throw new ConvexError("Booking not found.");
    if (b.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only the person who booked, or an admin / PI, can cancel this booking.");
    if (FREE.includes(b.status)) return;
    const all = later_too && b.series_id
      ? (await ctx.db.query("bookings").withIndex("by_user", (q) => q.eq("user_id", b.user_id)).collect()).filter((x) => x.series_id === b.series_id && x.start_time >= b.start_time && !FREE.includes(x.status))
      : [b];
    for (const x of all) await ctx.db.patch(x._id, { status: "cancelled" });
    for (const x of all) await offerSlot(ctx, x);
    // Someone else cancelled it: say so.
    if (b.user_id !== userId) await tell(ctx, b.lab_id, b.user_id, id, `Booking cancelled: ${(await ctx.db.get(b.instrument_id))?.name ?? "instrument"}`, `${(await ctx.db.get(userId))!.full_name} cancelled ${all.length === 1 ? "your booking" : `${all.length} of your bookings`}${b.when_text ? ` (${b.when_text})` : ""}.`);
  },
});

/** Done with the instrument: frees the rest of the slot so others can book it. */
export const complete = mutation({
  args: { token: v.optional(v.string()), id: v.id("bookings") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const b = await ctx.db.get(id);
    if (!b) throw new ConvexError("Booking not found.");
    if (b.user_id !== userId) throw new ConvexError("Only the person who booked can mark this booking complete.");
    if (FREE.includes(b.status)) return;
    await ctx.db.patch(id, { status: "completed", ended_at: Date.now(), remind_every_2_days: undefined });
    await offerSlot(ctx, b);
  },
});

/** Turn the 2-day reminder on or off for one of your bookings. */
export const setReminder = mutation({
  args: { token: v.optional(v.string()), id: v.id("bookings"), on: v.boolean() },
  handler: async (ctx, { token, id, on }) => {
    const userId = await requireAuth(ctx, token);
    const b = await ctx.db.get(id);
    if (!b || b.user_id !== userId) throw new ConvexError("Booking not found.");
    await ctx.db.patch(id, { remind_every_2_days: on || undefined, last_reminded_at: on ? Date.now() : undefined });
  },
});

/** Hourly: remind whoever booked, every 2 days, until the booking starts. */
export const sendReminders = internalMutation({
  args: { every_ms: v.optional(v.number()) }, // only for testing; the schedule uses the 2-day default
  handler: async (ctx, { every_ms }) => {
    const now = Date.now();
    const gap = every_ms ?? REMINDER_EVERY_MS;
    const upcoming = await ctx.db.query("bookings").withIndex("by_start", (q) => q.gt("start_time", now)).take(1000);
    for (const b of upcoming) {
      if (FREE.includes(b.status) || !b.remind_every_2_days) continue;
      if (now - (b.last_reminded_at ?? b.created_at) < gap) continue;
      const inst = await ctx.db.get(b.instrument_id);
      await ctx.db.insert("notifications", {
        lab_id: b.lab_id, user_id: b.user_id, channel: "in_app", is_read: false, entity_type: "booking", entity_id: b._id, created_at: now,
        title: `Reminder: ${inst?.name ?? "instrument"} booking`,
        // The server has no time zone for the user, so say "in N days" and let My bookings show the clock time.
        message: detailLine(b, inst, now),
      });
      await ctx.db.patch(b._id, { last_reminded_at: now });
    }
  },
});

/** Manager: mark an instrument Active (bookable) or Not used (can't be booked). */
export const setActive = mutation({
  args: { token: v.optional(v.string()), id: v.id("instruments"), active: v.boolean() },
  handler: async (ctx, { token, id, active }) => {
    const userId = await requireAuth(ctx, token);
    if (!hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only a manager can change an instrument's status.");
    if (!(await ctx.db.get(id))) throw new ConvexError("Instrument not found.");
    await ctx.db.patch(id, { status: active ? "active" : "not_used", updated_at: Date.now() });
  },
});

// ── Calendar notes ──────────────────────────────────────────────────────────

/** Notes from today on (a week back for context), with who wrote them. */
export const notes = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const since = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
    const rows = await ctx.db.query("calendar_notes").withIndex("by_date", (q) => q.gte("date", since)).take(500);
    const names = new Map<string, string>();
    const out = [];
    for (const n of rows) {
      if (!names.has(n.user_id)) names.set(n.user_id, (await ctx.db.get(n.user_id))?.full_name ?? "Unknown");
      out.push({ _id: n._id, instrument_id: n.instrument_id, date: n.date, text: n.text, author: names.get(n.user_id)!, can_delete: n.user_id === userId || hasRole(me.role, "manager") });
    }
    return out;
  },
});

/** Anyone can pin a note to a day (optionally for one instrument). */
export const addNote = mutation({
  args: { token: v.optional(v.string()), date: v.string(), text: v.string(), instrument_id: v.optional(v.id("instruments")) },
  handler: async (ctx, { token, date, text, instrument_id }) => {
    const userId = await requireAuth(ctx, token);
    const clean = text.trim().slice(0, 500);
    if (!clean) throw new ConvexError("Write a note first.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConvexError("Pick a day.");
    const me = (await ctx.db.get(userId))!;
    return await ctx.db.insert("calendar_notes", { lab_id: me.home_lab_id, instrument_id, user_id: userId, date, text: clean, created_at: Date.now() });
  },
});

/** The author, or an admin / PI, can remove a note. */
export const removeNote = mutation({
  args: { token: v.optional(v.string()), id: v.id("calendar_notes") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const n = await ctx.db.get(id);
    if (!n) return;
    if (n.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only the author or an admin / PI can delete this note.");
    await ctx.db.delete(id);
  },
});
