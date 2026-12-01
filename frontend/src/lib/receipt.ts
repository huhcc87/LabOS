/** One recorded payment, as shown on a receipt. */
export interface PaymentLine {
  invoice_number: string; amount: number; paid_at: number; method: string; plan: string;
  period_start: number | null; period_end: number | null; reference: string; notes: string; voided?: boolean;
}

/** Who the receipt is made out to, and the tax included in the amount. */
export interface Billing { name: string; address: string; tax_id: string; tax_percent: number }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { dateStyle: 'long' }) : '');
const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Opens a clean receipt in a new tab and prints it (the browser's "Save as PDF" makes the PDF). */
export function printReceipt(labName: string, p: PaymentLine, billing?: Billing | null) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const row = (k: string, v: string) => (v ? `<tr><td style="color:#6b7085;padding:6px 16px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0"><strong>${esc(v).replace(/\n/g, '<br>')}</strong></td></tr>` : '');
  // The amount paid includes tax; show how much of it is tax.
  const tax = billing && billing.tax_percent > 0 ? p.amount - p.amount / (1 + billing.tax_percent / 100) : 0;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.invoice_number)}</title></head>
<body style="font-family:Lato,Arial,sans-serif;color:#15192D;max-width:560px;margin:40px auto;padding:0 20px">
<h1 style="margin:0 0 4px">LabOS</h1><div style="color:#6b7085;margin-bottom:28px">Payment receipt</div>
<table style="border-collapse:collapse;font-size:15px">
${row('Receipt number', p.invoice_number)}${row('Billed to', billing?.name || labName)}${row('Address', billing?.address ?? '')}${row('Tax ID', billing?.tax_id ?? '')}
${row('Date paid', day(p.paid_at))}${row('Plan', p.plan)}${row('Period', p.period_start && p.period_end ? `${day(p.period_start)} to ${day(p.period_end)}` : '')}
${row('Paid by', p.method)}${row('Reference', p.reference)}${row('Notes', p.notes)}
</table>
${tax > 0 ? `<div style="margin-top:20px;font-size:14px;color:#6b7085">Subtotal ${usd(p.amount - tax)} · Tax (${billing!.tax_percent}%) ${usd(tax)}</div>` : ''}
<div style="margin-top:12px;font-size:22px">Amount paid: <strong>${usd(p.amount)}</strong> USD</div>
${p.voided ? '<p style="color:#c0392b;font-weight:700">VOID</p>' : ''}
<p style="color:#6b7085;font-size:12px;margin-top:40px">Thank you. Keep this receipt for your records.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),200)</script></body></html>`);
  w.document.close();
  return true;
}
