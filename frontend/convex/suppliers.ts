import { query, mutation } from "./tenant";
import type { QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { v, ConvexError } from "convex/values";
import { hubGuard } from "./authHelper";
import { hitRateLimit } from "./security";
import { emailConfigured } from "./inviteEmail";
import { logProcurement } from "./procurementAudit";
import { itemsText, poNumberOf, type PoDetails, type UniversityDetails } from "./poText";
// Students only reach this module if their PI allowed this hub.
const { requireAuth, requireRole } = hubGuard("Resources");

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = ["approved", "pending", "review", "rejected"];
const DAY = 86_400_000;
const MAX_IMPORT = 500;

// ── Suppliers ─────────────────────────────────────────────────────────────────

/** Everything a person can type about a supplier. Shared by create, update and the spreadsheet import. */
const supplierFields = {
  category: v.optional(v.string()),
  contact_email: v.optional(v.string()),
  contact_phone: v.optional(v.string()),
  website: v.optional(v.string()),
  approval_status: v.optional(v.string()),
  rating: v.optional(v.number()),
  notes: v.optional(v.string()),
  sales_rep_name: v.optional(v.string()),
  subcategory: v.optional(v.string()),
  description: v.optional(v.string()),
  priority: v.optional(v.string()),
  budget_tier: v.optional(v.string()),
  country: v.optional(v.string()),
};
type SupplierInput = { name?: string; rating?: number } & { [K in Exclude<keyof typeof supplierFields, "rating">]?: string };

const LIMITS: Record<string, number> = { name: 120, description: 2000, notes: 2000, website: 300 };

/**
 * Trims and checks what was typed. A field given as "" comes back undefined, which clears it on update.
 * Throws a message a person can act on; `label` names the row in a spreadsheet import.
 */
export function tidySupplier(input: SupplierInput, label = ""): Record<string, string | number | undefined> {
  const out: Record<string, string | number | undefined> = {};
  const at = label ? ` (${label})` : "";
  for (const [k, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    if (k === "rating") {
      if (!Number.isFinite(raw) || (raw as number) < 0 || (raw as number) > 5) throw new ConvexError(`Rating is 0 to 5${at}.`);
      out.rating = raw as number;
      continue;
    }
    const s = String(raw).replace(/\s+/g, " ").trim().slice(0, LIMITS[k] ?? 200);
    out[k] = s || undefined;
  }
  if (typeof out.contact_email === "string") {
    out.contact_email = out.contact_email.toLowerCase();
    if (!EMAIL.test(out.contact_email)) throw new ConvexError(`"${out.contact_email}" isn't an email address${at}.`);
  }
  if (typeof out.website === "string") {
    // Shown as a link, so only web addresses: "neb.com" becomes "https://neb.com".
    const w = /^https?:\/\//i.test(out.website) ? out.website : `https://${out.website}`;
    try { if (!/^https?:$/.test(new URL(w).protocol)) throw 0; } catch { throw new ConvexError(`"${out.website}" isn't a web address${at}.`); }
    out.website = w;
  }
  if (typeof out.approval_status === "string") {
    out.approval_status = out.approval_status.toLowerCase();
    if (!STATUSES.includes(out.approval_status)) throw new ConvexError(`Status is one of ${STATUSES.join(", ")}${at}.`);
  }
  return out;
}

export const list = query({
  args: {
    token: v.optional(v.string()),
    search: v.optional(v.string()),
    approval_status: v.optional(v.string()),
    category: v.optional(v.string()),
    paginationOpts: v.optional(
      v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) })
    ),
  },
  handler: async (ctx, { token, search, approval_status, category, paginationOpts }) => {
    await requireAuth(ctx, token);
    // ponytail: whole list in one go; a lab has hundreds of suppliers, not tens of thousands.
    const numItems = paginationOpts?.numItems ?? 2000;

    let docs;

    if (search && search.trim().length > 0) {
      docs = await ctx.db
        .query("suppliers")
        .withSearchIndex("search_name", (q) => q.search("name", search))
        .collect();
      if (approval_status) {
        docs = docs.filter((d) => d.approval_status === approval_status);
      }
    } else {
      // A to Z: with a whole directory imported, newest-first is hard to scan.
      docs = (await ctx.db.query("suppliers").collect()).sort((a, b) => a.name.localeCompare(b.name));
      if (approval_status) {
        docs = docs.filter((d) => d.approval_status === approval_status);
      }
    }
    if (category) docs = docs.filter((d) => d.category === category);

    // Manual cursor pagination
    const cursor = paginationOpts?.cursor ?? null;
    let startIndex = 0;
    if (cursor) {
      const idx = docs.findIndex((d) => d._id === cursor);
      if (idx !== -1) startIndex = idx + 1;
    }

    const page = docs.slice(startIndex, startIndex + numItems);
    const nextCursor =
      startIndex + numItems < docs.length
        ? page[page.length - 1]?._id ?? null
        : null;

    return { page, nextCursor, isDone: nextCursor === null };
  },
});

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("suppliers") },
  handler: async (ctx, { token, id }) => {
    await requireAuth(ctx, token);
    return await ctx.db.get(id);
  },
});

type NewSupplier = Omit<Doc<"suppliers">, "_id" | "_creationTime">;

async function findByName(ctx: { db: QueryCtx["db"] }, name: string) {
  const key = name.toLowerCase();
  return (await ctx.db.query("suppliers").collect()).find((s) => s.name.toLowerCase() === key) ?? null;
}

export const create = mutation({
  args: { token: v.optional(v.string()), name: v.string(), ...supplierFields },
  handler: async (ctx, { token, ...input }) => {
    await requireAuth(ctx, token);
    const f = tidySupplier(input);
    const name = f.name as string | undefined;
    if (!name) throw new ConvexError("Enter the company name.");
    if (await findByName(ctx, name)) throw new ConvexError(`${name} is already in your supplier list. Edit it there instead.`);
    const now = Date.now();
    return await ctx.db.insert("suppliers", {
      ...f, name, approval_status: (f.approval_status as string | undefined) ?? "pending", created_at: now, updated_at: now,
    } as NewSupplier);
  },
});

/** Change any detail. A field sent as "" is cleared. */
export const update = mutation({
  args: { token: v.optional(v.string()), id: v.id("suppliers"), name: v.optional(v.string()), ...supplierFields },
  handler: async (ctx, { token, id, ...input }) => {
    await requireAuth(ctx, token);
    const supplier = await ctx.db.get(id);
    if (!supplier) throw new ConvexError("Supplier not found");
    const f = tidySupplier(input);
    // These two can't be blank.
    if ("name" in f && !f.name) throw new ConvexError("Enter the company name.");
    if ("approval_status" in f && !f.approval_status) delete f.approval_status;
    const name = f.name as string | undefined;
    if (name && name.toLowerCase() !== supplier.name.toLowerCase()) {
      const other = await findByName(ctx, name);
      if (other && other._id !== id) throw new ConvexError(`${name} is already in your supplier list.`);
    }
    await ctx.db.patch(id, { ...f, updated_at: Date.now() } as Partial<NewSupplier>);
  },
});

/**
 * Adds many suppliers at once: the built-in directory, or rows from an uploaded spreadsheet. A company already in the
 * list (same name, any capitals) is left alone, or with `update_existing` gets the filled-in cells of its row
 * (a blank cell keeps what's there). Managers only, since it can change where quote requests are emailed.
 */
export const importMany = mutation({
  args: { token: v.optional(v.string()), rows: v.array(v.object({ name: v.string(), ...supplierFields })), update_existing: v.boolean() },
  handler: async (ctx, { token, rows, update_existing }) => {
    const me = await requireRole(ctx, token, "manager");
    if (rows.length > MAX_IMPORT) throw new ConvexError(`Send at most ${MAX_IMPORT} rows at a time.`);
    // name → id and current values, so a re-uploaded unchanged row writes nothing.
    const byName = new Map<string, { id: Id<"suppliers">; doc: Record<string, unknown> }>(
      (await ctx.db.query("suppliers").collect()).map((s) => [s.name.toLowerCase(), { id: s._id, doc: s }]));
    const now = Date.now();
    let added = 0, updated = 0, unchanged = 0;
    const problems: string[] = [];
    for (const [i, row] of rows.entries()) {
      const label = row.name.trim() || `row ${i + 2}`;
      let f: Record<string, string | number | undefined>;
      try { f = tidySupplier(row, label); } catch (e) { problems.push(e instanceof ConvexError ? String(e.data) : `Couldn't read ${label}.`); continue; }
      const name = f.name as string | undefined;
      if (!name) { problems.push(`Row ${i + 2} has no company name.`); continue; }
      const found = byName.get(name.toLowerCase());
      if (!found) {
        const doc = { ...f, name, approval_status: (f.approval_status as string | undefined) ?? "pending", created_at: now, updated_at: now } as NewSupplier;
        byName.set(name.toLowerCase(), { id: await ctx.db.insert("suppliers", doc), doc });
        added++;
        continue;
      }
      const patch = Object.fromEntries(Object.entries(f).filter(([k, val]) => val !== undefined && k !== "name" && found.doc[k] !== val));
      if (!update_existing || !Object.keys(patch).length) { unchanged++; continue; }
      await ctx.db.patch(found.id, { ...patch, updated_at: now } as Partial<NewSupplier>);
      byName.set(name.toLowerCase(), { id: found.id, doc: { ...found.doc, ...patch } });
      updated++;
    }
    if (added || updated) await logProcurement(ctx, me._id, "supplier_import", "suppliers", { added, updated });
    return { added, updated, unchanged, problems: problems.slice(0, 20), problem_count: problems.length };
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("suppliers") },
  handler: async (ctx, { token, id }) => {
    await requireRole(ctx, token, "manager");

    const supplier = await ctx.db.get(id);
    if (!supplier) throw new ConvexError("Supplier not found");

    await ctx.db.delete(id);
  },
});

// ── Purchase Orders ───────────────────────────────────────────────────────────

export const listOrders = query({
  args: { token: v.optional(v.string()),
    status: v.optional(v.string()),
    supplier_id: v.optional(v.id("suppliers")),
    paginationOpts: v.optional(
      v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) })
    ),
  },
  handler: async (ctx, { token, status, supplier_id, paginationOpts }) => {
    await requireAuth(ctx, token);
    const numItems = paginationOpts?.numItems ?? 50;

    let docs;

    if (status) {
      docs = await ctx.db
        .query("purchase_orders")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .collect();
    } else {
      docs = await ctx.db.query("purchase_orders").order("desc").collect();
    }

    if (supplier_id) {
      docs = docs.filter((d) => d.supplier_id === supplier_id);
    }

    // Manual cursor pagination
    const cursor = paginationOpts?.cursor ?? null;
    let startIndex = 0;
    if (cursor) {
      const idx = docs.findIndex((d) => d._id === cursor);
      if (idx !== -1) startIndex = idx + 1;
    }

    const page = docs.slice(startIndex, startIndex + numItems);
    const nextCursor =
      startIndex + numItems < docs.length
        ? page[page.length - 1]?._id ?? null
        : null;

    return { page, nextCursor, isDone: nextCursor === null };
  },
});

export const createOrder = mutation({
  args: {
    token: v.optional(v.string()),
    supplier_id: v.optional(v.id("suppliers")),
    total_amount: v.optional(v.number()),
    currency: v.optional(v.string()),
    notes: v.optional(v.string()),
    items: v.optional(v.string()),
    po_number: v.optional(v.string()),
    urgency: v.optional(v.string()),
    project_code: v.optional(v.string()),
    expected_delivery: v.optional(v.string()),
    ship_to: v.optional(v.string()), // left out = the lab's saved ship-to address
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);
    if (args.total_amount !== undefined && (!Number.isFinite(args.total_amount) || args.total_amount < 0)) throw new ConvexError("Check the total.");
    const t = (s: string | undefined, max: number) => s?.trim().slice(0, max) || undefined;
    const uni = await readUniversity(ctx.db);

    const now = Date.now();
    return await ctx.db.insert("purchase_orders", {
      supplier_id: args.supplier_id,
      status: "draft",
      total_amount: args.total_amount,
      currency: args.currency ?? "USD",
      ordered_by: userId,
      notes: t(args.notes, 2000),
      items: t(args.items, 10_000),
      po_number: t(args.po_number, 40),
      urgency: t(args.urgency, 20),
      project_code: t(args.project_code, 80),
      expected_delivery: t(args.expected_delivery, 20),
      institution: uni?.institution,
      department: uni?.department,
      ship_to: t(args.ship_to ?? uni?.ship_to, 500),
      created_at: now,
      updated_at: now,
    });
  },
});

// ── Emailing a purchase order ─────────────────────────────────────────────────

const PURCHASING_KEY = "purchasing_contact";
const MAX_TO = 10;

/** The lab's saved university purchasing / HR details (settings are per lab). */
async function readUniversity(db: QueryCtx["db"]): Promise<UniversityDetails | null> {
  const row = await db.query("settings").withIndex("by_key", (q) => q.eq("key", PURCHASING_KEY)).first();
  try { return row?.value ? (JSON.parse(row.value) as UniversityDetails) : null; } catch { return null; }
}

/** "a@x.edu, b@y.com; c@z.org" → checked, lowercased, de-duplicated addresses. */
function parseEmails(s: string, required: boolean): string[] {
  const list = [...new Set(s.split(/[\s,;]+/).map((e) => e.toLowerCase()).filter(Boolean))];
  if (required && !list.length) throw new ConvexError("Enter the email address to send it to.");
  if (list.length > MAX_TO) throw new ConvexError(`Send to at most ${MAX_TO} addresses at a time.`);
  const bad = list.find((e) => !EMAIL.test(e));
  if (bad) throw new ConvexError(`"${bad.slice(0, 80)}" isn't an email address.`);
  return list;
}

async function poDetails(ctx: { db: QueryCtx["db"]; rawDb: QueryCtx["db"] }, order: Doc<"purchase_orders">): Promise<PoDetails> {
  const [supplier, requester, lab] = await Promise.all([
    order.supplier_id ? ctx.db.get(order.supplier_id) : null,
    ctx.rawDb.get(order.ordered_by),
    order.lab_id ? ctx.rawDb.get(order.lab_id) : null,
  ]);
  return {
    po_number: poNumberOf(order, order._id), lab: lab?.name ?? "Our lab", requester: requester?.full_name ?? "Lab member", requester_email: requester?.email ?? "",
    vendor: supplier?.name ?? "Vendor not set", vendor_rep: supplier?.sales_rep_name, vendor_email: supplier?.contact_email,
    vendor_phone: supplier?.contact_phone, vendor_website: supplier?.website, status: order.status, total: order.total_amount,
    currency: order.currency, project_code: order.project_code, expected_delivery: order.expected_delivery, urgency: order.urgency,
    items: itemsText(order.items), notes: order.notes,
    created: new Date(order.created_at).toISOString().slice(0, 10),
    institution: order.institution, department: order.department, ship_to: order.ship_to,
  };
}

/** Everything an email about this PO says, for the "open in my email app" button. */
export const orderDetails = query({
  args: { token: v.optional(v.string()), id: v.id("purchase_orders") },
  handler: async (ctx, { token, id }) => {
    await requireAuth(ctx, token);
    const order = await ctx.db.get(id);
    if (!order) throw new ConvexError("Purchase order not found");
    return poDetails(ctx, order);
  },
});

/** The lab's university purchasing / HR office that POs go to, with what every PO prints at the top. */
export const purchasingContact = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return readUniversity(ctx.db);
  },
});

export const setPurchasingContact = mutation({
  args: {
    token: v.optional(v.string()), name: v.string(), email: v.string(),
    institution: v.optional(v.string()), department: v.optional(v.string()), ship_to: v.optional(v.string()), cc: v.optional(v.string()),
  },
  handler: async (ctx, { token, name, email, ...rest }) => {
    await requireRole(ctx, token, "manager");
    const e = email.trim().toLowerCase();
    if (!EMAIL.test(e)) throw new ConvexError("Enter the purchasing office's email address.");
    const t = (s: string | undefined, max: number) => s?.trim().slice(0, max) || undefined;
    const cc = parseEmails(rest.cc ?? "", false).filter((x) => x !== e).join(", ") || undefined;
    const details: UniversityDetails = {
      name: name.trim().slice(0, 80) || "Purchasing", email: e, cc,
      institution: t(rest.institution, 120), department: t(rest.department, 120), ship_to: t(rest.ship_to, 500),
    };
    const value = JSON.stringify(details);
    const row = await ctx.db.query("settings").withIndex("by_key", (q) => q.eq("key", PURCHASING_KEY)).first();
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { value, updated_at: now });
    else await ctx.db.insert("settings", { key: PURCHASING_KEY, value, category: "procurement", label: "University purchasing contact", created_at: now, updated_at: now });
  },
});

/**
 * Emails the PO as a PDF, with its vendor, items, total, grant and ship-to in the message too, to one or more addresses
 * (comma separated): usually the university's purchasing or HR office, or the vendor's sales rep. Replies go to the
 * sender, who also gets a copy.
 */
export const emailOrder = mutation({
  args: { token: v.optional(v.string()), id: v.id("purchase_orders"), to: v.string(), to_name: v.optional(v.string()), message: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const order = await ctx.db.get(a.id);
    if (!order) throw new ConvexError("Purchase order not found");
    if (order.status === "cancelled") throw new ConvexError("This order was cancelled.");
    const to = parseEmails(a.to, true);
    if (!emailConfigured()) throw new ConvexError("Email isn't set up for LabOS yet. Download the PDF and use \"Open in my email app\" to send it from your own email instead.");
    await hitRateLimit(ctx.rawDb, `po-email:${order.lab_id}`, 100, DAY);
    const po = await poDetails(ctx, order);
    const name = to.length === 1 ? (a.to_name ?? "").trim().slice(0, 80) : "";
    await ctx.scheduler.runAfter(0, internal.poEmail.send, {
      to: to.map((email) => ({ email, name })), cc_sender: true, message: (a.message ?? "").trim().slice(0, 2000), po,
    });
    const now = Date.now();
    await ctx.db.patch(order._id, { last_emailed_to: to.join(", "), last_emailed_at: now, updated_at: now });
    await logProcurement(ctx, userId, "po_email", order._id, { po: po.po_number, to: to.join(", ") });
    return { to };
  },
});

export const updateOrder = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("purchase_orders"),
    supplier_id: v.optional(v.id("suppliers")),
    total_amount: v.optional(v.number()),
    currency: v.optional(v.string()),
    notes: v.optional(v.string()),
    items: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, ...fields }) => {
    const userId = await requireAuth(ctx, token);

    const order = await ctx.db.get(id);
    if (!order) throw new ConvexError("Purchase order not found");

    // Prevent editing orders that have already been received
    if (order.status === "received") {
      throw new ConvexError(
        "Cannot modify a received purchase order. Create a new order if changes are needed."
      );
    }

    const updates = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined)
    );

    await ctx.db.patch(id, { ...updates, updated_at: Date.now() });
  },
});

export const approveOrder = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("purchase_orders"),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, notes }) => {
    const userId = await requireAuth(ctx, token);

    const order = await ctx.db.get(id);
    if (!order) throw new ConvexError("Purchase order not found");

    if (order.status === "approved") {
      throw new ConvexError("Order is already approved.");
    }
    if (order.status === "received") {
      throw new ConvexError("Cannot approve an order that has already been received.");
    }
    if (order.status === "cancelled") {
      throw new ConvexError("Cannot approve a cancelled order.");
    }

    const patch: Record<string, unknown> = {
      status: "approved",
      approved_by: userId,
      updated_at: Date.now(),
    };
    if (notes !== undefined) patch.notes = notes;

    await ctx.db.patch(id, patch);
  },
});

export const receiveOrder = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("purchase_orders"),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, notes }) => {
    const userId = await requireAuth(ctx, token);

    const order = await ctx.db.get(id);
    if (!order) throw new ConvexError("Purchase order not found");

    if (order.status === "received") {
      throw new ConvexError("Order has already been marked as received.");
    }
    if (order.status === "cancelled") {
      throw new ConvexError("Cannot receive a cancelled order.");
    }
    if (order.status === "draft") {
      throw new ConvexError(
        "Cannot receive a draft order. The order must be approved before it can be received."
      );
    }

    const patch: Record<string, unknown> = {
      status: "received",
      updated_at: Date.now(),
    };
    if (notes !== undefined) patch.notes = notes;

    await ctx.db.patch(id, patch);
  },
});
