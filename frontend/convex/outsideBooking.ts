/**
 * Lets people outside the lab ask for instrument time through a link, without a LabOS account.
 *
 * PUBLIC: `page`, `request`, `requestStatus` and `withdraw` need no sign-in. Whoever holds the link sees the instruments
 * chosen for it and when they are busy: never who booked, why, or anything else in the lab. A request books nothing
 * until a manager approves it. Only hashes of the link and of each visitor's reference are stored.
 */
import { query, mutation } from "./tenant";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { hasRole, hubGuard } from "./authHelper";
import { sha256Hex } from "./cryptoSecrets";
import { hitRateLimit } from "./security";
import { emailConfigured } from "./inviteEmail";
import { DAY, FREE, HOUR, MAX_LEN, NOT_BOOKABLE, calibrationOverdue, findClash } from "./bookingRules";

const { requireRole } = hubGuard("Lab Hub");
const token = v.optional(v.string());
const AHEAD = 180 * DAY;
const SHOWN_AHEAD = 60 * DAY;
type Raw = Pick<QueryCtx, "db">;

const newSecret = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function openLink(db: Raw["db"], link: string): Promise<Doc<"booking_links"> | null> {
  const hash = await sha256Hex(link);
  const row = await db.query("booking_links").withIndex("by_hash", (q) => q.eq("token_hash", hash)).first();
  return row && row.is_active && row.expires_at > Date.now() ? row : null;
}
const byRef = async (db: Raw["db"], ref: string) => { const hash = await sha256Hex(ref); return db.query("outside_requests").withIndex("by_ref", (q) => q.eq("ref_hash", hash)).first(); };
const clean = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

// ── Public ────────────────────────────────────────────────────────────────

export const page = query({
  args: { link: v.string() },
  handler: async (ctx, { link }) => {
    const l = await openLink(ctx.rawDb, link);
    if (!l?.lab_id) return null;
    const now = Date.now();
    const instruments = [], busy = [];
    for (const id of l.instrument_ids) {
      const i = await ctx.rawDb.get(id);
      if (!i || i.lab_id !== l.lab_id || NOT_BOOKABLE.includes(i.status)) continue;
      instruments.push({ _id: i._id, name: i.name, model: i.model, location: i.location, rate: i.external_rate_per_hour ?? i.rate_per_hour, no_show_fee: i.no_show_fee });
      for (const b of await ctx.rawDb.query("bookings").withIndex("by_instrument_start", (q) => q.eq("instrument_id", id).gt("start_time", now - MAX_LEN).lt("start_time", now + SHOWN_AHEAD)).collect())
        if (!FREE.includes(b.status) && b.end_time > now) busy.push({ instrument_id: id, start_time: b.start_time, end_time: b.end_time });
    }
    return { lab: (await ctx.rawDb.get(l.lab_id))?.name ?? "", name: l.name, instruments, busy: busy.sort((a, b) => a.start_time - b.start_time), emails: emailConfigured() };
  },
});

export const request = mutation({
  args: { link: v.string(), instrument_id: v.id("instruments"), name: v.string(), email: v.string(), organisation: v.string(), purpose: v.string(), start_time: v.number(), end_time: v.number(), tz: v.string() },
  handler: async (ctx, a) => {
    const db = ctx.rawDb;
    const l = await openLink(db, a.link);
    if (!l?.lab_id) throw new ConvexError("This link no longer works. Ask the lab for a new one.");
    const now = Date.now();
    const name = clean(a.name, 80), organisation = clean(a.organisation, 120), purpose = a.purpose.trim().slice(0, 1000), email = a.email.trim().toLowerCase().slice(0, 200);
    if (!name || !organisation || !purpose) throw new ConvexError("Fill in your name, organisation and what you need the instrument for.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConvexError("Enter a valid email address.");
    const inst = l.instrument_ids.includes(a.instrument_id) ? await db.get(a.instrument_id) : null;
    if (!inst || inst.lab_id !== l.lab_id || NOT_BOOKABLE.includes(inst.status)) throw new ConvexError("That instrument can't be booked through this link.");
    if (!(a.end_time > a.start_time) || a.start_time < now) throw new ConvexError("Choose a start in the future and an end after it.");
    if (a.end_time - a.start_time > MAX_LEN) throw new ConvexError("A booking can be 7 days at most.");
    if (a.start_time > now + AHEAD) throw new ConvexError("Choose a time in the next 6 months.");
    if (await findClash({ db }, inst._id, a)) throw new ConvexError("That time is already taken. Choose a free one.");
    await hitRateLimit(db, `outside:${l._id}:${email}`, 5, HOUR);
    await hitRateLimit(db, `outside:${l._id}`, 30, HOUR);
    const ref = newSecret();
    const id = await db.insert("outside_requests", {
      lab_id: l.lab_id, link_id: l._id, instrument_id: inst._id, name, email, organisation, purpose, start_time: a.start_time, end_time: a.end_time,
      tz: clean(a.tz, 60), status: "waiting", ref_hash: await sha256Hex(ref), created_at: now,
    });
    for (const u of await db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", l.lab_id)).collect()) {
      if (u.is_active && hasRole(u.role, "manager")) await db.insert("notifications", { lab_id: l.lab_id, user_id: u._id, channel: "in_app", is_read: false, entity_type: "outside_request", entity_id: id, created_at: now, title: `Outside booking request: ${inst.name}`, message: `${name} (${organisation}) asks for time. Nothing is booked until you approve it.` });
    }
    return { ref };
  },
});

export const requestStatus = query({
  args: { ref: v.string() },
  handler: async (ctx, { ref }) => {
    const r = await byRef(ctx.rawDb, ref);
    if (!r) return null;
    const cancelled = r.booking_id ? (await ctx.rawDb.get(r.booking_id))?.status === "cancelled" : false;
    return { status: cancelled ? "cancelled" : r.status, note: r.note, instrument: (await ctx.rawDb.get(r.instrument_id))?.name ?? "Instrument", start_time: r.start_time, end_time: r.end_time };
  },
});

export const withdraw = mutation({
  args: { ref: v.string() },
  handler: async (ctx, { ref }) => {
    const r = await byRef(ctx.rawDb, ref);
    if (!r || r.status !== "waiting") throw new ConvexError("The lab has already answered. Contact them to change it.");
    await ctx.rawDb.patch(r._id, { status: "withdrawn" });
  },
});

// ── For managers ──────────────────────────────────────────────────────────

export const manage = query({
  args: { token },
  handler: async (ctx, { token: t }) => {
    await requireRole(ctx, t, "manager");
    const instruments = (await ctx.db.query("instruments").collect()).filter((i) => i.status !== "retired").sort((a, b) => a.name.localeCompare(b.name));
    const name = new Map(instruments.map((i) => [i._id as string, i.name]));
    const requests = (await ctx.db.query("outside_requests").order("desc").take(200)).map(({ ref_hash: _h, ...r }) => ({ ...r, instrument: name.get(r.instrument_id) ?? "Instrument" }));
    return {
      instruments: instruments.map((i) => ({ _id: i._id, name: i.name, location: i.location })),
      links: (await ctx.db.query("booking_links").order("desc").collect()).map(({ token_hash: _t, ...l }) => ({ ...l, instruments: l.instrument_ids.map((i) => name.get(i)).filter(Boolean) })),
      requests: requests.sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting")),
    };
  },
});

export const createLink = mutation({
  args: { token, name: v.string(), instrument_ids: v.array(v.id("instruments")), days: v.number() },
  handler: async (ctx, { token: t, name, instrument_ids, days }) => {
    const me = await requireRole(ctx, t, "manager");
    const label = clean(name, 80), ids = [...new Set(instrument_ids)];
    if (!label) throw new ConvexError("Name the link, for example after the people who get it.");
    if (!ids.length || ids.length > 50) throw new ConvexError("Choose between 1 and 50 instruments.");
    for (const i of ids) if (!(await ctx.db.get(i))) throw new ConvexError("Choose instruments in your lab only.");
    if (!(days >= 1 && days <= 365)) throw new ConvexError("A link can work for 1 to 365 days.");
    const secret = newSecret(), now = Date.now();
    const id = await ctx.db.insert("booking_links", { name: label, instrument_ids: ids, token_hash: await sha256Hex(secret), is_active: true, expires_at: now + days * DAY, created_by: me._id, created_at: now });
    await ctx.db.insert("audit_logs", { user_id: me._id, action: "booking_link_created", entity_type: "booking_links", entity_id: id, details: label, created_at: now });
    return { id, secret }; // shown once: only its hash is kept
  },
});

export const setLink = mutation({
  args: { token, id: v.id("booking_links"), is_active: v.boolean() },
  handler: async (ctx, { token: t, id, is_active }) => {
    await requireRole(ctx, t, "manager");
    await ctx.db.patch(id, { is_active });
  },
});

/** The account an outside booking is billed to: the one with this email address, or a new one. */
async function outsideAccount(ctx: Pick<MutationCtx, "db">, r: Doc<"outside_requests">): Promise<Id<"billing_accounts">> {
  const known = (await ctx.db.query("billing_accounts").collect()).find((a) => a.kind === "external" && a.is_active && a.email === r.email);
  return known?._id ?? (await ctx.db.insert("billing_accounts", { name: r.organisation, kind: "external", contact: r.name, email: r.email, people: [], is_active: true, created_at: Date.now() }));
}

export const decide = mutation({
  args: { token, id: v.id("outside_requests"), approve: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, { token: t, id, approve, note: raw }) => {
    const me = await requireRole(ctx, t, "manager");
    const r = await ctx.db.get(id);
    if (!r) throw new ConvexError("Request not found.");
    if (r.status !== "waiting") throw new ConvexError(`This request was already ${r.status}.`);
    const now = Date.now(), note = raw?.trim().slice(0, 500) || undefined;
    const inst = await ctx.db.get(r.instrument_id);
    let booking_id: Id<"bookings"> | undefined;
    if (approve) {
      if (!inst || NOT_BOOKABLE.includes(inst.status)) throw new ConvexError("That instrument can't be booked right now.");
      if (r.start_time < now) throw new ConvexError("That time has passed. Decline it and ask for a new time.");
      if (calibrationOverdue(inst, r.start_time)) throw new ConvexError(`${inst.name} is due for calibration before that time.`);
      if (await findClash(ctx, inst._id, r)) throw new ConvexError("Someone booked that time in the meantime. Decline this request, or free the slot first.");
      const priced = inst.external_rate_per_hour ?? inst.rate_per_hour ?? inst.no_show_fee;
      booking_id = await ctx.db.insert("bookings", {
        instrument_id: inst._id, user_id: me._id, start_time: r.start_time, end_time: r.end_time, purpose: r.purpose.slice(0, 300), status: "confirmed",
        person_name: `${r.name} (${r.organisation})`, decided_by: me._id, account_id: priced ? await outsideAccount(ctx, r) : undefined, created_at: now,
      });
    }
    await ctx.db.patch(id, { status: approve ? "approved" : "declined", note, booking_id, decided_by: me._id, decided_at: now });
    if (emailConfigured()) {
      const at = (ms: number) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: r.tz, dateStyle: "medium", timeStyle: "short" }).format(ms); } catch { return new Date(ms).toUTCString(); } };
      await ctx.scheduler.runAfter(0, internal.alertEmail.send, { to: r.email, name: r.name, outside: true, subject: `${approve ? "Booking approved" : "Booking declined"}: ${inst?.name ?? "instrument"}`, sections: [{ title: `${inst?.name ?? "Instrument"}, ${at(r.start_time)} to ${at(r.end_time)} (${r.tz})`, items: note ? [note] : [] }] });
    }
  },
});
