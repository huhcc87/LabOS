/**
 * Instrument billing for core facilities: who pays (accounts), what is not billed yet, and the bills made from it.
 * A bill keeps its own copy of every line, so later price changes never alter it, and a booking is on one bill only.
 * LabOS does not take payments; "paid" is what a manager records.
 */
import { query, mutation } from "./tenant";
import type { QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { hubGuard } from "./authHelper";
import { cents, chargeFor } from "./billingRules";
import { emailConfigured } from "./inviteEmail";

const { requireRole } = hubGuard("Lab Hub");
const token = v.optional(v.string());
const period = { from: v.number(), to: v.number() };
const MAX_LINES = 500;
const YEAR = 366 * 86_400_000;

type Db = Pick<QueryCtx, "db">;
interface Line { booking_id: Id<"bookings">; instrument: string; person: string; start_time: number; hours: number; rate: number; amount: number; what: string; purpose?: string }

/** Accounts someone may charge when they book: lab accounts that are open to all, or that list them. */
export async function accountsFor(ctx: Db, userId: Id<"users">): Promise<Doc<"billing_accounts">[]> {
  return (await ctx.db.query("billing_accounts").collect()).filter((a) => a.is_active && a.kind === "internal" && (!a.people.length || a.people.includes(userId)));
}

/** Finished, unbilled use in the period, grouped by who pays. A booking with no account goes to the account that lists the person. */
async function unbilled(ctx: Db, from: number, to: number) {
  if (!(to > from) || to - from > YEAR) throw new ConvexError("Choose a period of one year or less.");
  const now = Date.now();
  const instruments = new Map((await ctx.db.query("instruments").collect()).map((i) => [i._id as string, i]));
  const names = new Map((await ctx.db.query("users").collect()).map((u) => [u._id as string, u.full_name]));
  const accounts = await ctx.db.query("billing_accounts").collect();
  const byId = new Map(accounts.map((a) => [a._id as string, a]));
  const groups = new Map<string, { account: Doc<"billing_accounts"> | null; lines: Line[]; total: number }>();
  for (const b of await ctx.db.query("bookings").withIndex("by_start", (q) => q.gte("start_time", from).lt("start_time", to)).collect()) {
    const inst = instruments.get(b.instrument_id);
    if (b.bill_id || !inst) continue;
    const account = (b.account_id && byId.get(b.account_id)) || accounts.find((a) => a.is_active && a.people.includes(b.user_id)) || null;
    const c = chargeFor(b, inst, account?.kind === "external", now);
    if (!c) continue;
    const g = groups.get(account?._id ?? "") ?? { account, lines: [], total: 0 };
    g.lines.push({ booking_id: b._id, instrument: inst.name, person: b.person_name ?? names.get(b.user_id) ?? "Unknown", start_time: b.start_time, purpose: b.purpose, ...c });
    g.total = cents(g.total + c.amount);
    groups.set(account?._id ?? "", g);
  }
  return [...groups.values()].sort((a, b) => (a.account ? 0 : 1) - (b.account ? 0 : 1) || (a.account?.name ?? "").localeCompare(b.account?.name ?? ""));
}

export const overview = query({
  args: { token, ...period },
  handler: async (ctx, { token: t, from, to }) => {
    const me = await requireRole(ctx, t, "manager");
    const people = (await ctx.db.query("users").collect()).filter((u) => u.is_active).map((u) => ({ _id: u._id, name: u.full_name })).sort((a, b) => a.name.localeCompare(b.name));
    const lab = ctx.labId ? await ctx.db.get(ctx.labId) : null;
    return {
      lab: lab?.name ?? "", me: me.full_name, people, emails: emailConfigured(),
      groups: await unbilled(ctx, from, to),
      accounts: (await ctx.db.query("billing_accounts").collect()).sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name)),
      bills: await ctx.db.query("instrument_bills").order("desc").take(200),
      priced: (await ctx.db.query("instruments").collect()).filter((i) => i.rate_per_hour || i.external_rate_per_hour || i.no_show_fee).length,
    };
  },
});

export const saveAccount = mutation({
  args: {
    token, id: v.optional(v.id("billing_accounts")), name: v.string(), kind: v.union(v.literal("internal"), v.literal("external")), code: v.optional(v.string()),
    contact: v.optional(v.string()), email: v.optional(v.string()), people: v.array(v.id("users")), is_active: v.optional(v.boolean()),
  },
  handler: async (ctx, { token: t, id, ...a }) => {
    await requireRole(ctx, t, "manager");
    const name = a.name.trim().slice(0, 120), email = a.email?.trim().toLowerCase() || undefined;
    if (!name) throw new ConvexError("Give the account a name.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConvexError("That email address doesn't look right.");
    const people = [...new Set(a.people)];
    for (const p of people) if (!(await ctx.db.get(p))) throw new ConvexError("Choose people in your lab only.");
    const data = { name, kind: a.kind, code: a.code?.trim().slice(0, 60) || undefined, contact: a.contact?.trim().slice(0, 120) || undefined, email, people, is_active: a.is_active ?? true };
    if (!id) return await ctx.db.insert("billing_accounts", { ...data, created_at: Date.now() });
    await ctx.db.patch(id, data);
    return id;
  },
});

/** Say who pays for bookings that are not billed yet. */
export const assign = mutation({
  args: { token, booking_ids: v.array(v.id("bookings")), account_id: v.id("billing_accounts") },
  handler: async (ctx, { token: t, booking_ids, account_id }) => {
    await requireRole(ctx, t, "manager");
    if (!(await ctx.db.get(account_id))?.is_active) throw new ConvexError("Choose an active account.");
    for (const id of booking_ids.slice(0, MAX_LINES)) {
      const b = await ctx.db.get(id);
      if (!b || b.bill_id) throw new ConvexError("One of these is already on a bill. Refresh and try again.");
      await ctx.db.patch(id, { account_id });
    }
  },
});

export const createBill = mutation({
  args: { token, account_id: v.id("billing_accounts"), ...period },
  handler: async (ctx, { token: t, account_id, from, to }) => {
    const me = await requireRole(ctx, t, "manager");
    const g = (await unbilled(ctx, from, to)).find((x) => x.account?._id === account_id);
    if (!g?.account) throw new ConvexError("There is nothing to bill to this account in that period.");
    const lines = g.lines.sort((a, b) => a.start_time - b.start_time).slice(0, MAX_LINES); // the rest stays on the list for the next bill
    const year = new Date().getUTCFullYear();
    const made = (await ctx.db.query("instrument_bills").collect()).filter((b) => b.number.startsWith(`B-${year}-`)).length;
    const number = `B-${year}-${String(made + 1).padStart(3, "0")}`;
    const id = await ctx.db.insert("instrument_bills", {
      number, account_id, account_name: g.account.name, account_code: g.account.code, contact: g.account.contact, email: g.account.email, from, to, lines,
      total: cents(lines.reduce((s, l) => s + l.amount, 0)), status: "draft", created_by: me._id, created_at: Date.now(),
    });
    for (const l of lines) await ctx.db.patch(l.booking_id, { bill_id: id, account_id });
    await ctx.db.insert("audit_logs", { user_id: me._id, action: "bill_created", entity_type: "instrument_bills", entity_id: id, details: number, created_at: Date.now() });
    return { id, number };
  },
});

export const setBillStatus = mutation({
  args: { token, id: v.id("instrument_bills"), status: v.union(v.literal("sent"), v.literal("paid"), v.literal("void")), email: v.optional(v.boolean()) },
  handler: async (ctx, { token: t, id, status, email }) => {
    const me = await requireRole(ctx, t, "manager");
    const bill = await ctx.db.get(id);
    if (!bill) throw new ConvexError("Bill not found.");
    if (bill.status === "void") throw new ConvexError("This bill was taken back.");
    if (bill.status === "paid") throw new ConvexError("This bill is already paid.");
    const now = Date.now();
    if (status === "sent" && email) {
      if (!emailConfigured()) throw new ConvexError("Email isn't set up for LabOS yet. Print the bill or save it as a PDF instead.");
      if (!bill.email) throw new ConvexError("This account has no email address.");
      const money = (n: number) => `$${n.toFixed(2)}`;
      await ctx.scheduler.runAfter(0, internal.alertEmail.send, {
        to: bill.email, name: bill.contact ?? bill.account_name, subject: `Instrument use, bill ${bill.number}`, outside: true,
        sections: [{ title: `Bill ${bill.number}, total ${money(bill.total)}`, items: bill.lines.map((l) => `${new Date(l.start_time).toISOString().slice(0, 10)}, ${l.instrument}, ${l.person}: ${l.what === "missed" ? "missed booking" : `${l.hours} h at ${money(l.rate)}`} = ${money(l.amount)}`) }],
      });
    }
    await ctx.db.patch(id, { status, ...(status === "sent" ? { sent_at: now } : status === "paid" ? { paid_at: now } : {}) });
    if (status === "void") for (const l of bill.lines) if ((await ctx.db.get(l.booking_id))?.bill_id === id) await ctx.db.patch(l.booking_id, { bill_id: undefined });
    await ctx.db.insert("audit_logs", { user_id: me._id, action: `bill_${status}`, entity_type: "instrument_bills", entity_id: id, details: bill.number, created_at: now });
  },
});
