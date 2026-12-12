"use node";
/**
 * Renewal invoice emails: the lab's renewal invoice as a PDF attachment, sent 30, 20 and 10 days before an annual plan
 * renews (see sendRenewalReminders in subscriptions.ts). Uses the same Brevo settings as the other plan emails.
 * How to pay comes from the INVOICE_PAYMENT_INSTRUCTIONS environment variable (e.g. bank transfer details).
 */
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { jsPDF } from "jspdf";
import { emailConfigured } from "./inviteEmail";
import { brevoPlanEmail } from "./subscriptionEmail";

export interface InvoicePdfData {
  number: string; issued_at: number; due_at: number; plan: string; period_start: number | null; period_end: number | null;
  lines: { description: string; amount: number }[]; subtotal: number; tax_percent: number; tax: number; total: number;
  status: string; billed_to: { name: string; address: string; tax_id: string };
}

const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const INK: [number, number, number] = [21, 25, 45];
const MUTED: [number, number, number] = [107, 112, 133];

/** The invoice as a one-page US Letter PDF. */
export function invoicePdf(inv: InvoicePdfData, howToPay = ""): ArrayBuffer {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const L = 54, R = 558, W = R - L;
  const text = (s: string | string[], x: number, y: number, o: { size?: number; bold?: boolean; muted?: boolean; right?: boolean } = {}) => {
    doc.setFont("helvetica", o.bold ? "bold" : "normal").setFontSize(o.size ?? 10).setTextColor(...(o.muted ? MUTED : INK));
    doc.text(s, x, y, o.right ? { align: "right" } : undefined);
  };
  const rule = (y: number, heavy = false) => { doc.setDrawColor(...(heavy ? INK : [225, 227, 233] as [number, number, number])).setLineWidth(heavy ? 1 : 0.5).line(L, y, R, y); };

  doc.setFillColor(...INK).rect(0, 0, 612, 6, "F");
  text("LabOS", L, 64, { size: 20, bold: true });
  text("Invoice", R, 64, { size: 20, bold: true, right: true });

  let y = 100;
  for (const [k, val] of [["Number", inv.number], ["Issued", day(inv.issued_at)], ["Due", day(inv.due_at)]]) {
    text(k, L, y, { muted: true });
    text(val, L + 70, y, { bold: k === "Number" });
    y += 15;
  }

  y += 14;
  text("Bill to", L, y, { muted: true });
  y += 15;
  text(inv.billed_to.name, L, y, { bold: true });
  const address = inv.billed_to.address.split(/\r?\n/).filter(Boolean);
  if (inv.billed_to.tax_id) address.push(`Tax ID: ${inv.billed_to.tax_id}`);
  for (const line of address) { y += 14; text(doc.splitTextToSize(line, W / 2), L, y); }

  y += 40;
  text(`${usd(inv.total)} USD due ${day(inv.due_at)}`, L, y, { size: 16, bold: true });
  if (inv.period_start && inv.period_end) { y += 18; text(`${inv.plan} plan, ${day(inv.period_start)} to ${day(inv.period_end)}`, L, y, { muted: true }); }

  y += 34;
  text("Description", L, y, { size: 9, muted: true });
  text("Amount", R, y, { size: 9, muted: true, right: true });
  y += 8; rule(y, true);
  for (const l of inv.lines) {
    const desc: string[] = doc.splitTextToSize(l.description, W - 120);
    y += 18;
    text(desc, L, y);
    text(usd(l.amount), R, y, { right: true });
    y += (desc.length - 1) * 12 + 8; rule(y);
  }
  const totals: [string, string, boolean][] = [];
  if (inv.tax > 0) totals.push(["Subtotal", usd(inv.subtotal), false], [`Tax (${inv.tax_percent}%, included)`, usd(inv.tax), false]);
  totals.push(["Total", usd(inv.total), false], ["Amount due", `${usd(inv.total)} USD`, true]);
  y += 6;
  for (const [k, val, bold] of totals) { y += 18; text(k, R - 220, y, { bold }); text(val, R, y, { bold, right: true }); }

  y += 44;
  text("How to pay", L, y, { bold: true });
  const pay = [...(howToPay.trim() ? howToPay.trim().split(/\r?\n/) : ["Contact LabOS to arrange payment."]), `Please quote ${inv.number} with your payment.`];
  for (const line of pay) for (const part of doc.splitTextToSize(line, W) as string[]) { y += 14; text(part, L, y); }

  rule(742);
  text(`${inv.number} · ${usd(inv.total)} USD due ${day(inv.due_at)}`, L, 758, { size: 8, muted: true });
  text("Thank you for choosing LabOS.", R, 758, { size: 8, muted: true, right: true });
  return doc.output("arraybuffer");
}

/** Email the renewal invoice with its PDF, unless it was paid or voided since the reminder was queued. */
export const send = internalAction({
  args: { invoice_id: v.id("invoices"), to: v.string(), name: v.string(), subject: v.string(), body: v.string() },
  handler: async (ctx, a) => {
    if (!emailConfigured()) return;
    const inv = await ctx.runQuery(internal.invoices.getForEmail, { id: a.invoice_id });
    if (!inv || inv.status !== "open") return;
    const content = Buffer.from(invoicePdf(inv, process.env.INVOICE_PAYMENT_INSTRUCTIONS ?? "")).toString("base64");
    await brevoPlanEmail({ to: a.to, name: a.name, subject: a.subject, body: a.body }, [{ name: `${inv.number}.pdf`, content }]);
  },
});
