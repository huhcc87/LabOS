/**
 * Vendor quotes for a request. "Ask every vendor" emails each of the lab's suppliers that has an email address a private
 * link; the vendor opens it (no account) and types in a price, lead time and quote number. Quotes that come by phone or
 * email can be typed in by hand. The Reagent Cart compares them and the cheapest can be chosen (reagentCart.update).
 */
import { query, mutation } from "./tenant";
import type { QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { hubGuard, hasRole } from "./authHelper";
import { sha256Hex } from "./cryptoSecrets";
import { hitRateLimit } from "./security";
import { emailConfigured } from "./inviteEmail";
import { logProcurement } from "./procurementAudit";

const { requireAuth } = hubGuard("Resources");
const token = v.optional(v.string());
const DAY = 86_400_000;
const HOUR = 3_600_000;
const LINK_DAYS = 30;
const MAX_VENDORS = 30;
const CLOSED = ["ordered", "received", "cancelled", "rejected"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const newSecret = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (s: string | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function checkAnswer(a: { unit_price?: number; lead_time_days?: number; valid_until?: number }) {
  if (a.unit_price === undefined || !Number.isFinite(a.unit_price) || a.unit_price <= 0 || a.unit_price > 10_000_000) throw new ConvexError("Enter the price per unit, in US dollars.");
  if (a.lead_time_days !== undefined && (!Number.isInteger(a.lead_time_days) || a.lead_time_days < 0 || a.lead_time_days > 730)) throw new ConvexError("Lead time is a whole number of days, 0 to 730.");
  if (a.valid_until !== undefined && !Number.isFinite(a.valid_until)) throw new ConvexError("Check the valid-until date.");
}

const shape = (q: Doc<"quote_requests">) => ({
  id: q._id, vendor: q.vendor, email: q.email ?? null, status: q.status, unit_price: q.unit_price ?? null, lead_time_days: q.lead_time_days ?? null,
  quote_number: q.quote_number ?? null, valid_until: q.valid_until ?? null, note: q.note ?? null, sent_at: q.sent_at, answered_at: q.answered_at ?? null,
  by_hand: !q.email,
});

/** The lab's suppliers that a quote request can be emailed to. */
export const vendors = query({
  args: { token },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return (await ctx.db.query("suppliers").collect())
      .filter((s) => s.contact_email && EMAIL.test(s.contact_email.trim()) && !["rejected", "blocked"].includes(s.approval_status))
      .map((s) => ({ id: s._id, name: s.name, email: s.contact_email!.trim() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** Quotes for one request, cheapest answer first, then the ones still waiting. */
export const forRequest = query({
  args: { token, request_id: v.id("reagent_cart") },
  handler: async (ctx, { token, request_id }) => {
    await requireAuth(ctx, token);
    if (!(await ctx.db.get(request_id))) return [];
    const rows = await ctx.db.query("quote_requests").withIndex("by_request", (q) => q.eq("request_id", request_id)).collect();
    return rows.map(shape).sort((a, b) => (a.unit_price ?? Infinity) - (b.unit_price ?? Infinity) || a.sent_at - b.sent_at);
  },
});

async function openRequest(ctx: { db: QueryCtx["db"] }, userId: Id<"users">, requestId: Id<"reagent_cart">) {
  const item = await ctx.db.get(requestId);
  if (!item) throw new ConvexError("Request not found.");
  if (CLOSED.includes(item.status)) throw new ConvexError("Quotes are for requests that aren't ordered, cancelled or rejected yet.");
  const me = (await ctx.db.get(userId))!;
  if (item.user_id !== userId && !hasRole(me.role, "manager")) throw new ConvexError("Only the person who asked for it, or a lab manager, can get quotes for this request.");
  return { item, me };
}

/** Email a quote request to each chosen supplier. A supplier already asked (and not yet answered) isn't asked twice. */
export const send = mutation({
  args: { token, request_id: v.id("reagent_cart"), supplier_ids: v.array(v.id("suppliers")), message: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const { item, me } = await openRequest(ctx, userId, a.request_id);
    if (!emailConfigured()) throw new ConvexError("Email isn't set up for LabOS yet, so quote requests can't be sent. Add quotes you get by phone or email with \"Add a quote\".");
    const ids = [...new Set(a.supplier_ids)];
    if (!ids.length) throw new ConvexError("Choose at least one vendor.");
    if (ids.length > MAX_VENDORS) throw new ConvexError(`Ask at most ${MAX_VENDORS} vendors at a time.`);
    await hitRateLimit(ctx.rawDb, `quotes:${item.lab_id}`, 200, DAY);
    const lab = item.lab_id ? await ctx.rawDb.get(item.lab_id) : null;
    const existing = await ctx.db.query("quote_requests").withIndex("by_request", (q) => q.eq("request_id", item._id)).collect();
    const now = Date.now();
    let sent = 0, skipped = 0;
    for (const sid of ids) {
      const s = await ctx.db.get(sid);
      const email = s?.contact_email?.trim().toLowerCase();
      if (!s || !email || !EMAIL.test(email)) throw new ConvexError(`${s?.name ?? "A vendor"} has no email address. Add one on the Suppliers page.`);
      if (existing.some((q) => q.email === email && q.status === "sent" && (q.expires_at ?? 0) > now)) { skipped++; continue; }
      const secret = newSecret();
      await ctx.db.insert("quote_requests", {
        request_id: item._id, vendor: s.name, email, token_hash: await sha256Hex(secret), expires_at: now + LINK_DAYS * DAY,
        status: "sent", sent_by: userId, sent_at: now,
      });
      await ctx.scheduler.runAfter(0, internal.quoteEmail.send, {
        to: email, vendor: s.name, lab: lab?.name ?? "A lab", from_name: me.full_name, reply_to: me.email,
        link: `${process.env.APP_URL!.replace(/\/+$/, "")}/?quote=${secret}`, message: clean(a.message, 1000),
        item: { name: item.name, catalog: item.catalog_number ?? "", size: item.size ?? "", quantity: item.quantity, unit: item.unit ?? "", cas: item.cas ?? "" },
      });
      sent++;
    }
    if (sent) await logProcurement(ctx, userId, "quote_request", item._id, { item: item.name, vendors: sent });
    return { sent, skipped };
  },
});

/** Type in a quote that came by phone or email. */
export const addByHand = mutation({
  args: { token, request_id: v.id("reagent_cart"), vendor: v.string(), unit_price: v.number(), lead_time_days: v.optional(v.number()), quote_number: v.optional(v.string()), note: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const { item } = await openRequest(ctx, userId, a.request_id);
    const vendor = clean(a.vendor, 120);
    if (!vendor) throw new ConvexError("Enter the vendor's name.");
    checkAnswer(a);
    const now = Date.now();
    return await ctx.db.insert("quote_requests", {
      request_id: item._id, vendor, status: "answered", unit_price: a.unit_price, lead_time_days: a.lead_time_days,
      quote_number: clean(a.quote_number, 60) || undefined, note: clean(a.note, 500) || undefined, sent_by: userId, sent_at: now, answered_at: now,
    });
  },
});

/** Take a quote off the list (e.g. one typed in by mistake). */
export const remove = mutation({
  args: { token, id: v.id("quote_requests") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const q = await ctx.db.get(id);
    if (!q) throw new ConvexError("Quote not found.");
    await openRequest(ctx, userId, q.request_id);
    await ctx.db.delete(id);
  },
});

// ── Public: the vendor's reply link ─────────────────────────────────────────

async function openLink(db: QueryCtx["db"], link: string) {
  if (!/^[0-9a-f]{48}$/.test(link)) return null;
  const hash = await sha256Hex(link);
  const q = await db.query("quote_requests").withIndex("by_hash", (x) => x.eq("token_hash", hash)).first();
  return q && (q.expires_at ?? 0) > Date.now() ? q : null;
}

/** What the vendor sees: the item and the lab asking. Null when the link is wrong or more than 30 days old. */
export const page = query({
  args: { link: v.string() },
  handler: async (ctx, { link }) => {
    const q = await openLink(ctx.rawDb, link);
    const item = q ? await ctx.rawDb.get(q.request_id) : null;
    if (!q || !item) return null;
    const lab = q.lab_id ? await ctx.rawDb.get(q.lab_id) : null;
    return {
      lab: lab?.name ?? "", vendor: q.vendor, status: q.status, closed: CLOSED.includes(item.status),
      item: { name: item.name, catalog: item.catalog_number ?? "", size: item.size ?? "", quantity: item.quantity, unit: item.unit ?? "", cas: item.cas ?? "" },
      answer: { unit_price: q.unit_price ?? null, lead_time_days: q.lead_time_days ?? null, quote_number: q.quote_number ?? null, valid_until: q.valid_until ?? null, note: q.note ?? null },
    };
  },
});

/** The vendor's quote (or "we can't quote this"). It can be changed while the link works and the item isn't ordered. */
export const answer = mutation({
  args: { link: v.string(), decline: v.optional(v.boolean()), unit_price: v.optional(v.number()), lead_time_days: v.optional(v.number()), quote_number: v.optional(v.string()), valid_until: v.optional(v.number()), note: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const db = ctx.rawDb;
    const q = await openLink(db, a.link);
    const item = q ? await db.get(q.request_id) : null;
    if (!q || !item) throw new ConvexError("This link no longer works. Ask the lab to send a new quote request.");
    if (CLOSED.includes(item.status)) throw new ConvexError("The lab has already ordered or closed this request, so it can't take quotes any more.");
    await hitRateLimit(db, `quote-answer:${q._id}`, 10, HOUR);
    if (!a.decline) checkAnswer(a);
    const now = Date.now();
    await db.patch(q._id, a.decline
      ? { status: "declined", unit_price: undefined, lead_time_days: undefined, quote_number: undefined, valid_until: undefined, note: clean(a.note, 500) || undefined, answered_at: now }
      : { status: "answered", unit_price: a.unit_price, lead_time_days: a.lead_time_days, quote_number: clean(a.quote_number, 60) || undefined, valid_until: a.valid_until, note: clean(a.note, 500) || undefined, answered_at: now });
    await db.insert("notifications", {
      lab_id: q.lab_id, user_id: q.sent_by, channel: "in_app", is_read: false, entity_type: "request", entity_id: item._id, created_at: now,
      title: a.decline ? `${q.vendor} can't quote ${item.name}` : `Quote from ${q.vendor}: $${a.unit_price!.toFixed(2)} per unit`,
      message: a.decline ? "Open the item in the Reagent Cart to see the other quotes." : `For ${item.name}. Compare it with the other quotes in the Reagent Cart.`,
    });
  },
});
