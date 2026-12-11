/** Waitlist, check-in and the per-instrument booking rules a manager sets. */
import { mutation } from "./tenant";
import { internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { hubGuard, hasRole } from "./authHelper";
import { MAX_LEN, findClash, notAllowed, offerSlot, tell } from "./bookingRules";
const { requireAuth, requireRole } = hubGuard("Lab Hub");

const token = v.optional(v.string());
/** Check-in opens this long before the start. */
const EARLY_MS = 15 * 60_000;

/** A value is saved, null switches the rule off, leaving it out changes nothing. */
const amount = v.optional(v.union(v.number(), v.null()));

export const setRules = mutation({
  args: {
    token, id: v.id("instruments"), requires_training: v.optional(v.boolean()), block_when_calibration_due: v.optional(v.boolean()),
    retrain_months: amount, check_in_minutes: amount, next_calibration: amount, rate_per_hour: amount, external_rate_per_hour: amount, no_show_fee: amount,
  },
  handler: async (ctx, { token: t, id, ...rules }) => {
    const me = await requireRole(ctx, t, "manager");
    const inst = await ctx.db.get(id);
    if (!inst) throw new ConvexError("Instrument not found.");
    for (const n of Object.values(rules)) if (typeof n === "number" && !(Number.isFinite(n) && n >= 0)) throw new ConvexError("Numbers must be zero or more.");
    if (rules.check_in_minutes && (rules.check_in_minutes < 5 || rules.check_in_minutes > 240)) throw new ConvexError("Give people between 5 minutes and 4 hours to check in.");
    if (rules.check_in_minutes === 0 || rules.retrain_months === 0) throw new ConvexError("Use 1 or more, or leave it empty to switch it off.");
    const patch = Object.fromEntries(Object.entries(rules).filter(([, x]) => x !== undefined).map(([k, x]) => [k, x ?? undefined]));
    // Bookings that began before the check-in rule existed are never released by it.
    if (rules.check_in_minutes && !inst.check_in_minutes) patch.check_in_since = Date.now();
    await ctx.db.patch(id, { ...patch, updated_at: Date.now() });
    await ctx.db.insert("audit_logs", { user_id: me._id, action: "update", entity_type: "instrument", entity_id: id, details: `Booking rules for ${inst.name}: ${JSON.stringify(rules)}`, created_at: Date.now() });
  },
});

/** Wait for a taken slot. If it frees up before it starts, it is booked for the first person in line. */
export const joinWaitlist = mutation({
  args: {
    token, instrument_id: v.id("instruments"), start_time: v.number(), end_time: v.number(), purpose: v.optional(v.string()), when_text: v.optional(v.string()),
    start_min: v.optional(v.number()), end_min: v.optional(v.number()),
  },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const me = (await ctx.db.get(userId))!;
    const inst = await ctx.db.get(a.instrument_id);
    if (!inst) throw new ConvexError("Instrument not found.");
    if (!(a.end_time > a.start_time) || a.end_time - a.start_time > MAX_LEN || a.start_time < Date.now()) throw new ConvexError("Choose a time that is still to come, up to 7 days long.");
    const no = await notAllowed(ctx, inst, userId, a.start_time);
    if (no) throw new ConvexError(no);
    const clash = await findClash(ctx, inst._id, a);
    if (!clash) throw new ConvexError("That time is free. Book it now instead of waiting.");
    if (clash.user_id === userId) throw new ConvexError("You already have a booking in that time.");
    const line = await ctx.db.query("booking_waitlist").withIndex("by_instrument", (q) => q.eq("instrument_id", inst._id).eq("status", "waiting")).collect();
    if (line.some((w) => w.user_id === userId && w.start_time < a.end_time && w.end_time > a.start_time)) throw new ConvexError("You are already waiting for that time.");
    const outside = a.start_min !== undefined && a.end_min !== undefined && (a.start_min < (inst.work_start_min ?? 8 * 60) || a.end_min > (inst.work_end_min ?? 18 * 60) || a.end_min <= 0);
    await ctx.db.insert("booking_waitlist", {
      instrument_id: inst._id, user_id: userId, person_name: me.full_name, start_time: a.start_time, end_time: a.end_time, purpose: a.purpose?.trim().slice(0, 300) || undefined,
      when_text: a.when_text?.slice(0, 120), needs_approval: (outside && !hasRole(me.role, "manager")) || undefined, status: "waiting", created_at: Date.now(),
    });
    return { place: line.filter((w) => w.start_time < a.end_time && w.end_time > a.start_time).length + 1 };
  },
});

export const leaveWaitlist = mutation({
  args: { token, id: v.id("booking_waitlist") },
  handler: async (ctx, { token: t, id }) => {
    const userId = await requireAuth(ctx, t);
    const w = await ctx.db.get(id);
    if (!w || w.status !== "waiting") return;
    if (w.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only the person waiting, or an admin / PI, can do that.");
    await ctx.db.patch(id, { status: "left" });
  },
});

export const checkIn = mutation({
  args: { token, id: v.id("bookings") },
  handler: async (ctx, { token: t, id }) => {
    const userId = await requireAuth(ctx, t);
    const b = await ctx.db.get(id);
    if (!b) throw new ConvexError("Booking not found.");
    if (b.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only the person who booked, or an admin / PI, can check in.");
    if (b.status === "no_show") throw new ConvexError("Nobody checked in on time, so this slot was released. Book it again if it is still free.");
    if (b.status !== "confirmed") throw new ConvexError("Only a confirmed booking can be checked in.");
    if (b.checked_in_at) return;
    const now = Date.now();
    if (now < b.start_time - EARLY_MS) throw new ConvexError("Check-in opens 15 minutes before the start.");
    if (now >= b.end_time) throw new ConvexError("This booking is over.");
    await ctx.db.patch(id, { checked_in_at: now });
  },
});

/** Every 5 minutes: free the slots nobody checked in to, where the instrument has that rule. */
export const releaseNoShows = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // ponytail: scans every instrument; add a by_check_in index when there are thousands.
    for (const inst of await ctx.db.query("instruments").collect()) {
      if (!inst.check_in_minutes) continue;
      const since = Math.max(inst.check_in_since ?? now, now - MAX_LEN);
      const begun = await ctx.db.query("bookings").withIndex("by_instrument_start", (q) => q.eq("instrument_id", inst._id).gte("start_time", since).lte("start_time", now)).collect();
      for (const b of begun) {
        const deadline = Math.min(b.end_time, Math.max(b.start_time, b.created_at) + inst.check_in_minutes * 60_000);
        if (b.status !== "confirmed" || b.checked_in_at || now < deadline) continue;
        await ctx.db.patch(b._id, { status: "no_show", remind_every_2_days: undefined });
        await tell(ctx, b.lab_id, b.user_id, b._id, `Booking released: ${inst.name}`, `Nobody checked in within ${inst.check_in_minutes} minutes of the start, so the slot was released for others.`);
        await offerSlot(ctx, b);
      }
    }
  },
});
