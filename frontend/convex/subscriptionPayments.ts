/**
 * Payments recorded for lab subscriptions (by hand, until card billing exists). Super admins record and void them;
 * a lab's PI / admins can read their own lab's payments to download receipts.
 * (Plain builders on purpose: these look across labs, so they check roles themselves.)
 */
import { query, mutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { requireRole } from "./authHelper";
import { PLANS, isPlanId } from "./plans";
import { subscriptionFor } from "./subscriptions";
import { settleInvoice } from "./invoices";

export const METHODS = ["card", "bank transfer", "cheque", "cash", "other"] as const;
const shape = (p: { _id: Id<"subscription_payments">; invoice_number: string; amount: number; paid_at: number; method: string; plan?: string; period_start?: number; period_end?: number; reference?: string; notes?: string; voided?: boolean }) => ({
  id: p._id, invoice_number: p.invoice_number, amount: p.amount, paid_at: p.paid_at, method: p.method,
  plan: p.plan && isPlanId(p.plan) ? PLANS[p.plan].name : p.plan ?? "", period_start: p.period_start ?? null, period_end: p.period_end ?? null,
  reference: p.reference ?? "", notes: p.notes ?? "", voided: !!p.voided,
});

/** Super admin: one lab's payments, newest first. */
export const listForLab = query({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    await requireRole(ctx, token, "superadmin");
    const rows = await ctx.db.query("subscription_payments").withIndex("by_lab", (q) => q.eq("lab_id", lab_id)).order("desc").take(200);
    return rows.map(shape);
  },
});

/** A lab's PI / admin: their own lab's payments, for receipts. */
export const mine = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    if (!me.home_lab_id) return { lab_name: "", rows: [] };
    const labId = me.home_lab_id;
    const rows = await ctx.db.query("subscription_payments").withIndex("by_lab", (q) => q.eq("lab_id", labId)).order("desc").take(200);
    return { lab_name: (await ctx.db.get(labId))?.name ?? "", rows: rows.filter((r) => !r.voided).map(shape) };
  },
});

/** Super admin: every payment, for the CSV export and the books. */
export const exportAll = query({
  args: { token: v.optional(v.string()), from: v.optional(v.number()), to: v.optional(v.number()) },
  handler: async (ctx, { token, from, to }) => {
    await requireRole(ctx, token, "superadmin");
    const rows = await ctx.db.query("subscription_payments").withIndex("by_paid_at").order("desc").take(5000);
    const names = new Map<string, string>();
    const out = [];
    for (const r of rows) {
      if ((from && r.paid_at < from) || (to && r.paid_at > to)) continue;
      if (!names.has(r.lab_id)) names.set(r.lab_id, (await ctx.db.get(r.lab_id))?.name ?? "(deleted lab)");
      out.push({ ...shape(r), lab: names.get(r.lab_id)! });
    }
    return out;
  },
});

/** Super admin: record a payment. Optionally mark the lab active and renew it for one billing period. */
export const record = mutation({
  args: {
    token: v.optional(v.string()),
    lab_id: v.id("labs"),
    amount: v.number(),
    paid_at: v.number(),
    method: v.string(),
    reference: v.optional(v.string()),
    notes: v.optional(v.string()),
    renew: v.boolean(),
  },
  handler: async (ctx, a) => {
    const me = await requireRole(ctx, a.token, "superadmin");
    if (!(await ctx.db.get(a.lab_id))) throw new ConvexError("Lab not found");
    if (!Number.isFinite(a.amount) || a.amount <= 0 || a.amount > 1_000_000) throw new ConvexError("Enter an amount above 0");
    if (!(METHODS as readonly string[]).includes(a.method)) throw new ConvexError("Choose how it was paid");
    const sub = await subscriptionFor(ctx, a.lab_id);
    const now = Date.now();

    // Receipt numbers run RCPT-<year>-0001, 0002 … across all labs (invoices have their own INV- numbers).
    const year = new Date(a.paid_at).getFullYear();
    const prefix = `RCPT-${year}-`;
    const all = await ctx.db.query("subscription_payments").withIndex("by_paid_at").collect();
    const last = all.map((p) => p.invoice_number).filter((n) => n.startsWith(prefix)).map((n) => Number(n.slice(prefix.length))).reduce((m, n) => Math.max(m, n || 0), 0);
    const invoice_number = `${prefix}${String(last + 1).padStart(4, "0")}`;

    let period_start: number | undefined;
    let period_end: number | undefined;
    if (a.renew && sub) {
      const base = sub.current_period_end && sub.current_period_end > a.paid_at ? sub.current_period_end : a.paid_at;
      const end = new Date(base);
      if (sub.billing_cycle === "annual") end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
      period_start = base; period_end = end.getTime();
      await ctx.db.patch(sub._id, { status: "active", current_period_end: period_end, reminded_stage: undefined, updated_by: me._id, updated_at: now });
      await ctx.db.insert("subscription_events", { lab_id: a.lab_id, actor_id: me._id, action: "set", at: now, summary: `Payment ${invoice_number} recorded ($${a.amount}); active until ${new Date(period_end).toDateString()}` });
    } else {
      await ctx.db.insert("subscription_events", { lab_id: a.lab_id, actor_id: me._id, action: "set", at: now, summary: `Payment ${invoice_number} recorded ($${a.amount})` });
    }
    const paymentId = await ctx.db.insert("subscription_payments", {
      lab_id: a.lab_id, invoice_number, amount: Math.round(a.amount * 100) / 100, paid_at: a.paid_at, method: a.method,
      plan: sub?.plan, period_start, period_end, reference: a.reference?.trim().slice(0, 60) || undefined,
      notes: a.notes?.trim().slice(0, 300) || undefined, recorded_by: me._id, created_at: now,
    });
    // Every purchase has an invoice: settle the open one, or issue one already marked paid.
    await settleInvoice(ctx, a.lab_id, me._id, (await ctx.db.get(paymentId))!);
    return paymentId;
  },
});

/** Super admin: void a payment recorded by mistake (kept for the books, excluded from the lab's receipts). */
export const voidPayment = mutation({
  args: { token: v.optional(v.string()), id: v.id("subscription_payments") },
  handler: async (ctx, { token, id }) => {
    const me = await requireRole(ctx, token, "superadmin");
    const p = await ctx.db.get(id);
    if (!p) throw new ConvexError("Payment not found");
    await ctx.db.patch(id, { voided: true });
    await ctx.db.insert("subscription_events", { lab_id: p.lab_id, actor_id: me._id, action: "set", at: Date.now(), summary: `Payment ${p.invoice_number} voided` });
    // The invoice it paid is open again (and the audit trail says why).
    if (p.invoice_id) {
      const inv = await ctx.db.get(p.invoice_id);
      if (inv && inv.status === "paid") {
        await ctx.db.patch(inv._id, { status: "open", paid_at: undefined, payment_id: undefined });
        await ctx.db.insert("audit_logs", { lab_id: p.lab_id, user_id: me._id, action: "invoice_reopened", entity_type: "invoice", entity_id: inv._id, details: `Invoice ${inv.number} reopened: payment ${p.invoice_number} voided`, created_at: Date.now() });
      }
    }
  },
});


/** Who a lab's receipts are made out to, and the tax on them. */
async function billingFor(ctx: { db: import("./_generated/server").QueryCtx["db"] }, labId: Id<"labs">) {
  const lab = await ctx.db.get(labId);
  const sub = await subscriptionFor(ctx as never, labId);
  return { name: lab?.billing_name || lab?.name || "", address: lab?.billing_address ?? "", tax_id: lab?.tax_id ?? "", tax_percent: sub?.tax_percent ?? 0 };
}

export const billingOf = query({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    await requireRole(ctx, token, "superadmin");
    return await billingFor(ctx, lab_id);
  },
});

export const myBillingForReceipts = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    return me.home_lab_id ? await billingFor(ctx, me.home_lab_id) : null;
  },
});
