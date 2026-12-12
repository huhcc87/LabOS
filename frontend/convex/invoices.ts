/**
 * Invoices for buying LabOS. One is issued when a lab starts or renews a paid plan (or by hand), and every invoice
 * is kept for audit: it is never edited or deleted, only voided. Each issue, payment and void also goes into the
 * lab's audit trail and the plan history.
 * (Plain builders on purpose: these look across labs, so they check roles themselves.)
 */
import { query, mutation, internalQuery } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requireRole } from "./authHelper";
import { PLANS, isPlanId, priceFor, EXTRA_SEAT_PRICE } from "./plans";

const DAY = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

async function audit(ctx: MutationCtx, labId: Id<"labs">, userId: Id<"users"> | undefined, action: string, entityId: string, details: string) {
  await ctx.db.insert("audit_logs", { lab_id: labId, user_id: userId, action, entity_type: "invoice", entity_id: entityId, details, created_at: Date.now() });
  await ctx.db.insert("subscription_events", { lab_id: labId, actor_id: userId, action: "set", summary: details, at: Date.now() });
}

async function nextNumber(ctx: MutationCtx, at: number) {
  const prefix = `INV-${new Date(at).getFullYear()}-`;
  const all = await ctx.db.query("invoices").withIndex("by_issued").collect();
  const last = all.map((i) => i.number).filter((n) => n.startsWith(prefix)).map((n) => Number(n.slice(prefix.length)) || 0).reduce((m, n) => Math.max(m, n), 0);
  return `${prefix}${String(last + 1).padStart(4, "0")}`;
}

/**
 * Issue an invoice for a lab's current plan and billing period. Used when a plan is bought or renewed, and by hand.
 * The amount includes any tax set for the lab; the bill-to details are copied so the invoice never changes later.
 */
export async function issueInvoice(ctx: MutationCtx, labId: Id<"labs">, actor: Id<"users"> | undefined, opts: { periodStart?: number; periodEnd?: number; dueInDays?: number; dueAt?: number } = {}) {
  const sub = await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
  const lab = await ctx.db.get(labId);
  if (!sub || !lab || !isPlanId(sub.plan)) throw new ConvexError("This lab has no plan to invoice");
  const plan = PLANS[sub.plan];
  const price = priceFor(sub);
  if (price.billed <= 0) throw new ConvexError(plan.custom ? "Enter the agreed price for this lab first" : "Nothing to invoice");

  const annual = price.cycle === "annual";
  const base = sub.custom_price ?? plan.price;
  const months = annual ? 10 : 1;
  const lines: { description: string; amount: number }[] = [{ description: `${plan.name} plan, ${annual ? "12 months (2 free)" : "1 month"}`, amount: round2(base * months) }];
  if (sub.extra_seats) lines.push({ description: `${sub.extra_seats} extra seat${sub.extra_seats > 1 ? "s" : ""}`, amount: round2(sub.extra_seats * EXTRA_SEAT_PRICE * months) });
  const list = lines.reduce((s, l) => s + l.amount, 0);
  if (sub.discount_percent) lines.push({ description: `Discount ${sub.discount_percent}%${sub.coupon ? ` (${sub.coupon})` : ""}`, amount: round2(-list * sub.discount_percent / 100) });
  const total = round2(lines.reduce((s, l) => s + l.amount, 0));
  const taxPct = sub.tax_percent ?? 0;
  const tax = round2(taxPct ? total - total / (1 + taxPct / 100) : 0);

  const now = Date.now();
  const start = opts.periodStart ?? Math.max(now, sub.current_period_end ?? now);
  const endD = new Date(start);
  if (annual) endD.setFullYear(endD.getFullYear() + 1); else endD.setMonth(endD.getMonth() + 1);
  const number = await nextNumber(ctx, now);
  const id = await ctx.db.insert("invoices", {
    lab_id: labId, number, issued_at: now, due_at: opts.dueAt ?? now + (opts.dueInDays ?? 14) * DAY, plan: plan.name,
    period_start: start, period_end: opts.periodEnd ?? endD.getTime(), lines, subtotal: round2(total - tax), tax_percent: taxPct, tax, total,
    status: "open", billed_to: { name: lab.billing_name || lab.name, address: lab.billing_address ?? "", tax_id: lab.tax_id ?? "" },
    created_by: actor, created_at: now,
  });
  await audit(ctx, labId, actor, "invoice_issued", id, `Invoice ${number} issued: $${total} for the ${plan.name} plan`);
  return { id, number, total };
}

/** Settle the lab's oldest open invoice with a recorded payment (or issue one already paid, so every purchase has an invoice). */
export async function settleInvoice(ctx: MutationCtx, labId: Id<"labs">, actor: Id<"users">, payment: Doc<"subscription_payments">) {
  const open = (await ctx.db.query("invoices").withIndex("by_lab", (q) => q.eq("lab_id", labId)).collect())
    .filter((i) => i.status === "open").sort((a, b) => a.issued_at - b.issued_at);
  let inv = open[0];
  if (!inv) {
    try {
      const made = await issueInvoice(ctx, labId, actor, { periodStart: payment.period_start, periodEnd: payment.period_end });
      inv = (await ctx.db.get(made.id))!;
    } catch { return null; } // no plan to invoice: the payment still stands on its own
  }
  await ctx.db.patch(inv._id, { status: "paid", paid_at: payment.paid_at, payment_id: payment._id });
  await ctx.db.patch(payment._id, { invoice_id: inv._id });
  await audit(ctx, labId, actor, "invoice_paid", inv._id, `Invoice ${inv.number} paid ($${payment.amount}, ${payment.method}, receipt ${payment.invoice_number})`);
  return inv._id;
}

const shape = (i: Doc<"invoices">) => ({
  id: i._id, number: i.number, issued_at: i.issued_at, due_at: i.due_at, plan: i.plan, period_start: i.period_start ?? null, period_end: i.period_end ?? null,
  lines: i.lines, subtotal: i.subtotal, tax_percent: i.tax_percent, tax: i.tax, total: i.total, status: i.status, paid_at: i.paid_at ?? null, billed_to: i.billed_to,
});

/** One invoice, for the renewal-invoice email (renewalInvoiceEmail.ts). */
export const getForEmail = internalQuery({
  args: { id: v.id("invoices") },
  handler: async (ctx, { id }) => { const i = await ctx.db.get(id); return i ? shape(i) : null; },
});

/** Super admin: one lab's invoices. */
export const listForLab = query({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    await requireRole(ctx, token, "superadmin");
    return (await ctx.db.query("invoices").withIndex("by_lab", (q) => q.eq("lab_id", lab_id)).order("desc").take(200)).map(shape);
  },
});

/** A lab's PI / admin: their own invoices. */
export const mine = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    if (!me.home_lab_id) return [];
    const labId = me.home_lab_id;
    return (await ctx.db.query("invoices").withIndex("by_lab", (q) => q.eq("lab_id", labId)).order("desc").take(200)).map(shape);
  },
});

/** Super admin: every invoice, for the books (CSV). */
export const exportAll = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    const rows = await ctx.db.query("invoices").withIndex("by_issued").order("desc").take(5000);
    const names = new Map<string, string>();
    const out = [];
    for (const r of rows) {
      if (!names.has(r.lab_id)) names.set(r.lab_id, (await ctx.db.get(r.lab_id))?.name ?? "(deleted lab)");
      out.push({ ...shape(r), lab: names.get(r.lab_id)! });
    }
    return out;
  },
});

/** Super admin: issue an invoice by hand for a lab's current plan. */
export const issue = mutation({
  args: { token: v.optional(v.string()), lab_id: v.id("labs"), due_in_days: v.optional(v.number()) },
  handler: async (ctx, { token, lab_id, due_in_days }) => {
    const me = await requireRole(ctx, token, "superadmin");
    if (due_in_days !== undefined && (!Number.isInteger(due_in_days) || due_in_days < 0 || due_in_days > 120)) throw new ConvexError("Due in 0 to 120 days");
    return await issueInvoice(ctx, lab_id, me._id, { dueInDays: due_in_days });
  },
});

/** Super admin: void an invoice issued by mistake. It stays on record, marked void. */
export const voidInvoice = mutation({
  args: { token: v.optional(v.string()), id: v.id("invoices"), reason: v.string() },
  handler: async (ctx, { token, id, reason }) => {
    const me = await requireRole(ctx, token, "superadmin");
    const inv = await ctx.db.get(id);
    if (!inv) throw new ConvexError("Invoice not found");
    if (inv.status === "paid") throw new ConvexError("A paid invoice can't be voided; void its payment first");
    if (!reason.trim()) throw new ConvexError("Give a reason (it goes in the audit trail)");
    await ctx.db.patch(id, { status: "void" });
    await audit(ctx, inv.lab_id, me._id, "invoice_voided", id, `Invoice ${inv.number} voided: ${reason.trim().slice(0, 200)}`);
  },
});
