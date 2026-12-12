"use node";
/**
 * A purchase order as a US Letter PDF. The server attaches it to PO emails (poEmail.send) and the Suppliers page shows
 * and downloads the same file, so what the university receives is exactly what the lab saw. No Node APIs here: the
 * browser runs it too.
 */
import { jsPDF } from "jspdf";
import type { PoDetails } from "./poText";

const INK: [number, number, number] = [21, 25, 45];
const MUTED: [number, number, number] = [107, 112, 133];
const LINE: [number, number, number] = [225, 227, 233];

const money = (p: PoDetails) =>
  p.total === undefined ? "Not set" : `${p.currency === "USD" ? "$" : `${p.currency} `}${p.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function poPdf(p: PoDetails): ArrayBuffer {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const L = 54, R = 558, W = R - L, MID = L + W / 2 + 12, BOTTOM = 720;
  let y = 0;
  const text = (s: string | string[], x: number, at: number, o: { size?: number; bold?: boolean; muted?: boolean; right?: boolean } = {}) => {
    doc.setFont("helvetica", o.bold ? "bold" : "normal").setFontSize(o.size ?? 10).setTextColor(...(o.muted ? MUTED : INK));
    doc.text(s, x, at, o.right ? { align: "right" } : undefined);
  };
  const rule = (at: number, heavy = false) => { doc.setDrawColor(...(heavy ? INK : LINE)).setLineWidth(heavy ? 1 : 0.5).line(L, at, R, at); };
  /** Starts a new page when the next `h` points won't fit. */
  const room = (h: number) => { if (y + h > BOTTOM) { doc.addPage(); y = 60; } };
  const wrap = (s: string, width: number): string[] => s.split(/\r?\n/).flatMap((line) => doc.splitTextToSize(line || " ", width) as string[]);

  doc.setFillColor(...INK).rect(0, 0, 612, 6, "F");
  text(p.institution || p.lab, L, 64, { size: 16, bold: true });
  text("Purchase order", R, 64, { size: 20, bold: true, right: true });
  if (p.department) text(p.department, L, 80, { muted: true });
  text(p.lab, L, p.department ? 94 : 80, { muted: true });

  y = 120;
  const meta: [string, string][] = [["PO number", p.po_number], ["Date", p.created], ["Status", p.status.replace(/_/g, " ")]];
  if (p.expected_delivery) meta.push(["Needed by", p.expected_delivery]);
  if (p.urgency && p.urgency !== "normal") meta.push(["Urgency", p.urgency]);
  if (p.project_code) meta.push(["Grant / account", p.project_code]);
  for (const [k, v] of meta) { text(k, L, y, { muted: true }); text(v, L + 96, y, { bold: k === "PO number" }); y += 15; }

  // Two columns: vendor on the left, requester and ship-to on the right.
  y += 14;
  const top = y;
  text("Vendor", L, y, { muted: true });
  let ly = y + 15;
  for (const [i, line] of [p.vendor, p.vendor_rep && `Attn: ${p.vendor_rep}`, p.vendor_email, p.vendor_phone, p.vendor_website].filter(Boolean).entries()) {
    for (const part of wrap(line as string, W / 2 - 12)) { text(part, L, ly, { bold: i === 0 }); ly += 14; }
  }
  text("Requested by", MID, y, { muted: true });
  let ry = y + 15;
  text(p.requester, MID, ry, { bold: true }); ry += 14;
  if (p.requester_email) { text(p.requester_email, MID, ry); ry += 14; }
  if (p.ship_to?.trim()) {
    ry += 8; text("Ship to", MID, ry, { muted: true }); ry += 15;
    for (const part of wrap(p.ship_to.trim(), R - MID)) { text(part, MID, ry); ry += 14; }
  }
  y = Math.max(ly, ry, top + 40) + 18;

  room(60);
  text("Items", L, y, { size: 9, muted: true });
  y += 8; rule(y, true);
  const items = p.items?.trim() ? wrap(p.items.trim(), W) : ["No items listed."];
  y += 6;
  for (const line of items) { room(16); y += 14; text(line, L, y, { muted: !p.items?.trim() }); }
  y += 10; rule(y);

  room(40);
  y += 22;
  text("Total", R - 200, y, { bold: true, size: 12 });
  text(money(p), R, y, { bold: true, size: 12, right: true });

  if (p.notes?.trim()) {
    room(50);
    y += 34; text("Notes", L, y, { bold: true });
    for (const line of wrap(p.notes.trim(), W)) { room(16); y += 14; text(line, L, y); }
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    rule(742);
    text(`${p.po_number} · ${p.vendor} · ${money(p)}`, L, 758, { size: 8, muted: true });
    text(`Made with LabOS${pages > 1 ? ` · page ${i} of ${pages}` : ""}`, R, 758, { size: 8, muted: true, right: true });
  }
  return doc.output("arraybuffer");
}
