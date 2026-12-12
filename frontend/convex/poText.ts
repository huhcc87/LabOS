/**
 * The words of a purchase-order email. Pure (no server imports) so the server email (poEmail.send) and the
 * "open in my email app" fallback on the Suppliers page say exactly the same thing.
 */
export type PoDetails = {
  po_number: string;
  lab: string;
  requester: string;
  requester_email: string;
  vendor: string;
  vendor_rep?: string;
  vendor_email?: string;
  vendor_phone?: string;
  vendor_website?: string;
  status: string;
  total?: number;
  currency: string;
  project_code?: string;
  expected_delivery?: string;
  urgency?: string;
  items?: string;
  notes?: string;
  created: string; // YYYY-MM-DD
  institution?: string;
  department?: string;
  ship_to?: string;
};

/** The lab's university details, saved once and copied onto each new PO. */
export type UniversityDetails = { name: string; email: string; institution?: string; department?: string; ship_to?: string; cc?: string };

/** Old orders kept the PO number inside the notes ("PO PO-123 · …"); newer ones have their own field. */
export const poNumberOf = (o: { po_number?: string; notes?: string }, id: string): string =>
  o.po_number ?? o.notes?.match(/^PO (\S+)/)?.[1] ?? `PO-${id.slice(-6).toUpperCase()}`;

/**
 * A PO's items as lines a person reads. Typed POs keep plain lines; older ones (and the Inventory reorder) stored a JSON
 * list like [{"name":"Taq","quantity":2,"unit_price":95}], which would otherwise print as code.
 */
export function itemsText(raw?: string): string | undefined {
  const s = raw?.trim();
  if (!s || s === "[]") return undefined;
  if (!s.startsWith("[")) return s;
  try {
    const list = JSON.parse(s) as unknown;
    if (!Array.isArray(list)) return s;
    const lines = list.map((it: Record<string, unknown>) => {
      const name = String(it?.name ?? it?.product_name ?? "Item");
      const qty = Number(it?.quantity ?? it?.qty);
      const price = Number(it?.unit_price ?? it?.price);
      const cat = it?.catalog_number ? `, cat# ${String(it.catalog_number)}` : "";
      return `${Number.isFinite(qty) && qty > 0 ? `${qty} × ` : ""}${name}${cat}${Number.isFinite(price) && price > 0 ? `, $${price.toFixed(2)} each` : ""}`;
    });
    return lines.join("\n") || undefined;
  } catch {
    return s;
  }
}

/** Label/value pairs with empty values left out. */
export function poRows(p: PoDetails): [string, string][] {
  const money = p.total === undefined ? "" : `${p.currency === "USD" ? "$" : `${p.currency} `}${p.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const rows: [string, string][] = [
    ["PO number", p.po_number], ["Date", p.created], ["Status", p.status.replace(/_/g, " ")],
    ["Institution", p.institution ?? ""], ["Department", p.department ?? ""], ["Lab", p.lab],
    ["Requested by", `${p.requester}${p.requester_email ? ` <${p.requester_email}>` : ""}`],
    ["Vendor", p.vendor], ["Sales rep", p.vendor_rep ?? ""], ["Vendor email", p.vendor_email ?? ""], ["Vendor phone", p.vendor_phone ?? ""],
    ["Vendor website", p.vendor_website ?? ""], ["Grant / account", p.project_code ?? ""], ["Needed by", p.expected_delivery ?? ""],
    ["Urgency", p.urgency && p.urgency !== "normal" ? p.urgency : ""], ["Total", money],
  ];
  return rows.filter(([, v]) => v);
}

export function poSubject(p: PoDetails): string {
  return `Purchase order ${p.po_number} from ${p.lab}: ${p.vendor}`.slice(0, 200);
}

/** Plain-text body: greeting, the details, the items, notes, then the sender's own message. */
export function poText(p: PoDetails, greeting: string, message: string): string {
  return [
    `${greeting},`, "",
    `Please find the details of purchase order ${p.po_number} below.`, "",
    ...poRows(p).map(([k, v]) => `${k}: ${v}`),
    ...(p.ship_to?.trim() ? ["", "Ship to:", p.ship_to.trim()] : []),
    ...(p.items?.trim() ? ["", "Items:", p.items.trim()] : []),
    ...(p.notes?.trim() ? ["", `Notes: ${p.notes.trim()}`] : []),
    ...(message.trim() ? ["", message.trim()] : []),
    "", `Thank you,`, p.requester,
  ].join("\n");
}
