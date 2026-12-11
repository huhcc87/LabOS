import type { Doc } from '../../../convex/_generated/dataModel';
import { csvCell, esc } from '../cart/cartExport';

type Bill = Pick<Doc<'instrument_bills'>, 'number' | 'account_name' | 'account_code' | 'contact' | 'email' | 'from' | 'to' | 'lines' | 'total' | 'status' | 'created_at'>;
export const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' });

export function billsCsv(bills: Bill[]): string {
  const head = ['Bill', 'Status', 'Account', 'Code', 'Date', 'Instrument', 'Person', 'For', 'Hours', 'Price per hour', 'Amount'];
  const rows = bills.flatMap((b) => b.lines.map((l) => [
    b.number, b.status, b.account_name, b.account_code, new Date(l.start_time).toISOString().slice(0, 10), l.instrument, l.person,
    l.what === 'missed' ? 'Missed booking' : l.purpose, l.hours, l.rate.toFixed(2), l.amount.toFixed(2),
  ].map(csvCell).join(',')));
  return [head.map(csvCell).join(','), ...rows].join('\r\n');
}

/** A bill as a page to print or save as PDF. */
export function billHtml(b: Bill, lab: string): string {
  const rows = b.lines.map((l) => `<tr><td>${esc(day(l.start_time))}</td><td>${esc(l.instrument)}</td><td>${esc(l.person)}</td><td>${esc(l.what === 'missed' ? 'Missed booking' : l.purpose ?? '')}</td>
    <td class="n">${l.what === 'missed' ? '' : l.hours}</td><td class="n">${l.what === 'missed' ? '' : l.rate.toFixed(2)}</td><td class="n">${l.amount.toFixed(2)}</td></tr>`).join('');
  const to = [b.account_name, b.account_code && `Code: ${b.account_code}`, b.contact, b.email].filter((x): x is string => !!x).map(esc).join('<br>');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(b.number)}</title><style>
    body{font-family:-apple-system,"Segoe UI",Arial,sans-serif;margin:40px;color:#111} h1{font-size:22px;margin:0 0 4px} .m{color:#555;font-size:13px;line-height:1.5}
    .top{display:flex;justify-content:space-between;gap:24px;margin-bottom:24px} table{width:100%;border-collapse:collapse;font-size:13px} th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left} th{font-weight:600;color:#555}
    .n{text-align:right;font-variant-numeric:tabular-nums} .t{text-align:right;font-size:17px;font-weight:700;margin-top:14px} tr{break-inside:avoid}</style></head><body>
    <div class="top"><div><h1>Instrument use, ${esc(b.number)}</h1><div class="m">${esc(lab)}<br>${esc(day(b.from))} to ${esc(day(b.to - 1))}<br>Made on ${esc(day(b.created_at))}${b.status === 'paid' ? '<br><strong>Paid</strong>' : b.status === 'void' ? '<br><strong>Taken back, do not pay</strong>' : ''}</div></div><div class="m"><strong>Bill to</strong><br>${to}</div></div>
    <table><thead><tr><th>Date</th><th>Instrument</th><th>Person</th><th>For</th><th class="n">Hours</th><th class="n">$ / hour</th><th class="n">Amount $</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="t">Total ${money(b.total)}</div></body></html>`;
}
