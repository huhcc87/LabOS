import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hubGuard, hasRole } from "./authHelper";
import type { Doc, Id } from "./_generated/dataModel";
import { lineTotal, overBudget, committedFor } from "./cartBudgets";
import { matchPo } from "./invoiceMatch";
import { logProcurement } from "./procurementAudit";
import { draftReorder } from "./reorder";
import { checkRequired, listing, mayDecide, needsPi, piIds, readRules, saveAutoLimit, tell, tellApprovers } from "./requestRules";
import { customFieldArgs } from "./customFields";
import { dropFiles } from "./attachedFiles";
import { recordCommunityVendor } from "./communityVendors";
// Students only reach this module if their PI allowed this hub.
const { requireAuth, requireRole } = hubGuard("Resources");

/**
 * Reagent requests. A request moves: pending -> approved -> ordered -> received
 * (or rejected / cancelled). Managers approve and order; anyone can request.
 * Requests at or under the lab's auto-approve limit skip the approval queue.
 */

const URGENCY = ["normal", "urgent"];
const DAY = 86_400_000;
const MAX_ITEMS = 100;
/** Changing any of these on an approved request means it is no longer what was approved. */
const APPROVED_TERMS = ["quantity", "unit_price", "grant", "project", "budget_code"];

// ── List ──────────────────────────────────────────────────────────────────────

/** Your own requests. */
export const list = query({
  args: { token: v.optional(v.string()), status: v.optional(v.string()) },
  handler: async (ctx, { token, status }) => {
    const userId = await requireAuth(ctx, token);
    const items = await ctx.db.query("reagent_cart").withIndex("by_user", (q) => q.eq("user_id", userId)).collect();
    return status ? items.filter((i) => i.status === status) : items;
  },
});

/** Everyone's requests in the lab for managers; your own, and those on budgets you look after, for everyone else. Includes who asked. */
export const listAll = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const names = new Map<string, string>();
    const budgets = await ctx.db.query("procurement_budgets").collect();
    const everyone = await ctx.db.query("reagent_cart").collect(); // budgets count the whole lab's requests
    const rows = everyone.filter((r) => r.user_id === userId || mayDecide(me, r, budgets));
    const tally = (ids: string[]) => ids.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<string, number>());
    const comments = tally((await ctx.db.query("request_comments").collect()).map((c) => c.request_id));
    const files = tally((await ctx.db.query("attachments").collect()).filter((f) => f.entity_type === "request").map((f) => f.entity_id));
    const out = [];
    for (const r of rows) {
      if (!names.has(r.user_id)) names.set(r.user_id, (await ctx.db.get(r.user_id))?.full_name ?? "Unknown");
      // Budgets this request would push over their limit if approved.
      const over = r.status === "pending" ? overBudget(budgets, everyone, r, r._id).map((o) => o.name) : [];
      out.push({
        ...r, requested_by: names.get(r.user_id)!, over_budget: over, comment_count: comments.get(r._id) ?? 0, file_count: files.get(r._id) ?? 0,
        can_decide: r.status === "pending" && mayDecide(me, r, budgets), waiting_for_pi: r.status === "pending" && !!r.endorsed_by,
      });
    }
    return out.sort((a, b) => b.created_at - a.created_at);
  },
});

/** Lab settings the cart screen needs. */
export const config = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const { auto_approve_limit, pi_approval_over, required } = await readRules(ctx);
    return { auto_approve_limit, pi_approval_over, required, can_manage: hasRole(me.role, "manager") };
  },
});

/** Kept for tabs still open on an older version; the settings panel uses requestRules.save. */
export const setAutoApproveLimit = mutation({
  args: { token: v.optional(v.string()), limit: v.number() },
  handler: async (ctx, { token, limit }) => { await requireRole(ctx, token, "manager"); await saveAutoLimit(ctx, limit); },
});

// ── Create ────────────────────────────────────────────────────────────────────

const detailArgs = {
  catalog_number: v.optional(v.string()),
  supplier: v.optional(v.string()),
  unit: v.optional(v.string()),
  unit_price: v.optional(v.number()),
  url: v.optional(v.string()),
  notes: v.optional(v.string()),
  size: v.optional(v.string()),
  cas: v.optional(v.string()),
  project: v.optional(v.string()),
  grant: v.optional(v.string()),
  budget_code: v.optional(v.string()),
  urgency: v.optional(v.string()),
  needed_by: v.optional(v.number()),
  type: v.optional(v.string()),
  requisition_number: v.optional(v.string()),
  custom_fields: customFieldArgs,
};

function checkDetails(a: { quantity?: number; unit_price?: number; urgency?: string; name?: string }) {
  if (a.name !== undefined && !a.name.trim()) throw new ConvexError("Item name is required.");
  if (a.quantity !== undefined && (!Number.isFinite(a.quantity) || a.quantity <= 0 || a.quantity > 100000)) throw new ConvexError("Quantity must be more than 0.");
  if (a.unit_price !== undefined && (!Number.isFinite(a.unit_price) || a.unit_price < 0)) throw new ConvexError("Price cannot be negative.");
  if (a.urgency !== undefined && !URGENCY.includes(a.urgency)) throw new ConvexError("Urgency must be normal or urgent.");
}

/**
 * Adds one request. Shared by the app and the browser-extension endpoint (extensionKeys.ts).
 * `ctx.db` must already be lab-scoped (the tenant wrapper does that; the extension path uses scopeDb).
 */
export async function insertRequest(
  ctx: { db: any },
  userId: Id<"users">,
  fields: { name: string; quantity: number; unit_price?: number; urgency?: string; [k: string]: unknown },
): Promise<Id<"reagent_cart">> {
  checkDetails(fields);
  const rules = await readRules(ctx);
  const limit = rules.auto_approve_limit;
  // A request that would exceed a grant/project/budget limit always waits for a manager.
  const over = overBudget(await ctx.db.query("procurement_budgets").collect(), await ctx.db.query("reagent_cart").collect(), fields as any);
  const auto = !over.length && limit > 0 && fields.unit_price !== undefined && lineTotal({ unit_price: fields.unit_price, quantity: fields.quantity }) <= limit && !needsPi(rules, fields);
  const id = await ctx.db.insert("reagent_cart", {
    ...fields,
    name: fields.name.trim(),
    user_id: userId,
    status: auto ? "approved" : "pending",
    ...(auto ? { approved_at: Date.now(), decision_note: `Auto-approved (under ${limit})` } : {}),
    ...(over.length ? { decision_note: `Needs a manager: over budget (${over.map((o: { name: string }) => o.name).join(", ")})` } : {}),
    created_at: Date.now(),
  });
  await logProcurement(ctx as any, userId, "request", id, {
    item: fields.name.trim(), quantity: fields.quantity, total: lineTotal({ unit_price: fields.unit_price, quantity: fields.quantity }),
    status: auto ? "approved" : "pending", ...(auto ? { auto_approved_under: limit } : {}), ...(over.length ? { over_budget: over.map((o: { name: string }) => o.name) } : {}),
  });
  return id;
}

export const create = mutation({
  args: { token: v.optional(v.string()), name: v.string(), quantity: v.number(), ...detailArgs },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);
    const { token: _t, ...fields } = args;
    checkRequired(await readRules(ctx), fields);
    const id = await insertRequest(ctx, userId, fields);
    await tellApprovers(ctx, userId, [id]);
    // A product link from a vendor that is not listed yet adds the vendor to Shop & Vendors for every lab.
    await recordCommunityVendor(ctx.db, { supplier: fields.supplier, url: fields.url });
    return id;
  },
});

/** Several requests in one go. Either all of them are saved or none. */
export const createMany = mutation({
  args: { token: v.optional(v.string()), items: v.array(v.object({ name: v.string(), quantity: v.number(), ...detailArgs })) },
  handler: async (ctx, { token, items }) => {
    const userId = await requireAuth(ctx, token);
    if (!items.length) throw new ConvexError("Add at least one item.");
    if (items.length > MAX_ITEMS) throw new ConvexError(`Send at most ${MAX_ITEMS} items at a time.`);
    const rules = await readRules(ctx);
    const ids: Id<"reagent_cart">[] = [];
    for (const [i, fields] of items.entries()) {
      try {
        checkRequired(rules, fields);
        ids.push(await insertRequest(ctx, userId, fields));
      } catch (e) {
        if (e instanceof ConvexError && items.length > 1) throw new ConvexError(`Item ${i + 1}${fields.name.trim() ? ` (${fields.name.trim()})` : ""}: ${String(e.data)}`);
        throw e;
      }
      await recordCommunityVendor(ctx.db, { supplier: fields.supplier, url: fields.url });
    }
    await tellApprovers(ctx, userId, ids);
    return ids;
  },
});

// ── Update / remove ───────────────────────────────────────────────────────────

export const update = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("reagent_cart"),
    name: v.optional(v.string()),
    quantity: v.optional(v.number()),
    status: v.optional(v.string()),
    ...detailArgs,
  },
  handler: async (ctx, { token, id, ...fields }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const isManager = hasRole(me.role, "manager");
    const item = await ctx.db.get(id);
    if (!item) throw new ConvexError("Request not found.");
    if (item.user_id !== userId && !isManager) throw new ConvexError("You can only change your own requests.");
    checkDetails(fields);

    // Approving, rejecting and ordering are decisions: use decide / placeOrder, which check the role.
    if (fields.status !== undefined && !(fields.status === "cancelled" && ["pending", "approved"].includes(item.status))) {
      throw new ConvexError("Use Approve, Reject or Place order to change a request's status.");
    }
    // Once ordered, what was ordered is fixed.
    if (["ordered", "received"].includes(item.status) && Object.keys(fields).some((k) => k !== "status" && k !== "notes")) {
      throw new ConvexError("This request is already ordered and can't be edited.");
    }

    const patch: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(fields)) if (val !== undefined) patch[k] = k === "name" ? (val as string).trim() : val;
    // Changing how much or who pays on a request someone already approved sends it back for approval.
    // A manager can change it without that, unless the new total is for the PI to approve.
    const changesTerms = APPROVED_TERMS.some((k) => k in patch && patch[k] !== (item as any)[k]);
    const forPi = !hasRole(me.role, "pi") && needsPi(await readRules(ctx), { ...item, ...patch } as typeof item);
    const isReopened = changesTerms && patch.status === undefined && (item.status === "approved" ? !isManager || forPi : item.status === "pending" && !!item.endorsed_by);
    if (isReopened) Object.assign(patch, { status: "pending", approved_by: undefined, approved_at: undefined, endorsed_by: undefined, endorsed_at: undefined });
    await ctx.db.patch(id, patch);
    if (isReopened) await tellApprovers(ctx, userId, [id]);
    // Record what changed (old to new) so a price or quantity edit can't pass unnoticed.
    const changes = Object.fromEntries(Object.entries(patch).filter(([k, val]) => (item as any)[k] !== val).map(([k, val]) => [k, { from: (item as any)[k] ?? null, to: val ?? null }]));
    if (Object.keys(changes).length) await logProcurement(ctx, userId, patch.status === "cancelled" ? "cancel" : "update", id, { item: item.name, changes });
    return id;
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("reagent_cart") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const item = await ctx.db.get(id);
    if (!item) throw new ConvexError("Request not found.");
    if (item.user_id !== userId && !hasRole(me.role, "manager")) throw new ConvexError("You can only remove your own requests.");
    if (["ordered", "received"].includes(item.status)) throw new ConvexError("Ordered requests are kept as a record. Cancel it instead.");
    await logProcurement(ctx, userId, "cancel", id, { item: item.name, status_was: item.status });
    for (const c of await ctx.db.query("request_comments").withIndex("by_request", (q) => q.eq("request_id", id)).collect()) await ctx.db.delete(c._id);
    await dropFiles(ctx, "request", id);
    await ctx.db.delete(id);
    return id;
  },
});

// ── Approval ──────────────────────────────────────────────────────────────────

export const decide = mutation({
  args: {
    token: v.optional(v.string()),
    ids: v.array(v.id("reagent_cart")),
    decision: v.union(v.literal("approve"), v.literal("reject")),
    note: v.optional(v.string()),
    /** Approve even when it goes over a budget limit. */
    override: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, ids, decision, note, override }) => {
    const userId = await requireAuth(ctx, token);
    const me = (await ctx.db.get(userId))!;
    const rules = await readRules(ctx);
    const now = Date.now();
    let changed = 0;
    const forPi: string[] = [];
    const blocked: { id: Id<"reagent_cart">; name: string; budgets: string[] }[] = [];
    const budgets = await ctx.db.query("procurement_budgets").collect();
    let rows = decision === "approve" ? await ctx.db.query("reagent_cart").collect() : [];
    for (const id of ids) {
      const item = await ctx.db.get(id);
      if (!item || item.status !== "pending") continue;
      if (!mayDecide(me, item, budgets)) throw new ConvexError("Only a manager, or whoever looks after the budget, can decide on this request.");
      if (decision === "approve" && !override) {
        const over = overBudget(budgets, rows, item, id);
        if (over.length) { blocked.push({ id, name: item.name, budgets: over.map((o) => o.name) }); continue; }
      }
      // Over the lab's limit a manager's yes passes it on to the PI.
      if (decision === "approve" && needsPi(rules, item) && !hasRole(me.role, "pi")) {
        forPi.push(item.name);
        if (item.endorsed_by) continue;
        await ctx.db.patch(id, { endorsed_by: userId, endorsed_at: now, decision_note: note?.trim() || undefined });
        await logProcurement(ctx, userId, "endorse", id, { item: item.name, total: lineTotal(item) });
        await tell(ctx, await piIds(ctx), userId, id, "A large request is waiting for you", `${me.full_name ?? "A manager"} approved ${item.name}. It needs the PI because it is over ${rules.pi_approval_over}.`);
        continue;
      }
      await ctx.db.patch(id, {
        status: decision === "approve" ? "approved" : "rejected",
        approved_by: userId,
        approved_at: now,
        decision_note: note?.trim() || undefined,
      });
      await tell(ctx, [item.user_id], userId, id, decision === "approve" ? "Your request is approved" : "Your request was not approved", `${item.name}${note?.trim() ? `: ${note.trim()}` : ""}`);
      if (decision === "approve") rows = rows.map((r) => (r._id === id ? { ...r, status: "approved" } : r)); // counts for the next one
      await logProcurement(ctx, userId, decision, id, {
        item: item.name, total: lineTotal(item), ...(note?.trim() ? { note: note.trim() } : {}), ...(override ? { budget_override: true } : {}),
      });
      changed++;
    }
    return { changed, blocked, waiting_for_pi: forPi };
  },
});

// ── Ordering ──────────────────────────────────────────────────────────────────

/** Orders approved requests. One PO number per supplier, so a PO covers everything bought from them. */
export const placeOrder = mutation({
  args: { token: v.optional(v.string()), ids: v.array(v.id("reagent_cart")) },
  handler: async (ctx, { token, ids }) => {
    const orderer = await requireRole(ctx, token, "manager");
    const now = Date.now();
    const stamp = new Date(now).toISOString().slice(0, 10).replace(/-/g, "");
    const rows: Doc<"reagent_cart">[] = [];
    for (const id of ids) {
      const r = await ctx.db.get(id);
      if (r && r.status === "approved") rows.push(r);
    }
    const bySupplier = new Map<string, Doc<"reagent_cart">[]>();
    for (const r of rows) {
      const key = (r.supplier ?? "").trim() || "Unassigned";
      bySupplier.set(key, [...(bySupplier.get(key) ?? []), r]);
    }
    let n = 0;
    const orders = [];
    for (const [supplier, group] of bySupplier) {
      const po = `PO-${stamp}-${String(++n).padStart(2, "0")}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      for (const r of group) await ctx.db.patch(r._id, { status: "ordered", po_number: po, ordered_at: now });
      await logProcurement(ctx, orderer._id, "order", po, { supplier, items: group.map((r) => r.name), total: group.reduce((s, r) => s + lineTotal(r), 0) });
      for (const person of new Set(group.map((r) => r.user_id))) {
        const theirs = group.filter((r) => r.user_id === person);
        await tell(ctx, [person], orderer._id, theirs[0]._id, "Your request is ordered", `${listing(theirs.map((r) => r.name))} from ${supplier}.`);
      }
      orders.push({ po_number: po, supplier, total: group.reduce((s, r) => s + lineTotal(r), 0), ids: group.map((r) => r._id as Id<"reagent_cart">) });
    }
    return { ordered: rows.length, skipped: ids.length - rows.length, orders };
  },
});

/** Older name, kept for callers that still use it: orders the approved requests among `item_ids`. */
export const checkout = mutation({
  args: { token: v.optional(v.string()), item_ids: v.array(v.id("reagent_cart")) },
  handler: async (ctx, { token, item_ids }): Promise<Id<"reagent_cart">[]> => {
    await requireRole(ctx, token, "manager");
    const now = Date.now();
    const done: Id<"reagent_cart">[] = [];
    for (const id of item_ids) {
      const r = await ctx.db.get(id);
      if (!r || r.status !== "approved") continue;
      await ctx.db.patch(id, { status: "ordered", ordered_at: now });
      done.push(id);
    }
    return done;
  },
});

// ── Reorder low stock ─────────────────────────────────────────────────────────

/** Requests every inventory item at or under its minimum, unless a request for it is already open. */
export const reorderLowStock = mutation({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const low = (await ctx.db.query("inventory").collect()).filter((i) => i.minimum_quantity !== undefined && i.quantity <= i.minimum_quantity);
    return { created: await draftReorder(ctx, userId, low.map((i) => i._id), "Low stock: auto-requested"), low: low.length };
  },
});

// ── Spend ─────────────────────────────────────────────────────────────────────

/** Money by project, grant and person: committed (approved or ordered) and received. Managers only. */
export const spend = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    const rows = (await ctx.db.query("reagent_cart").collect()).filter((r) => ["approved", "ordered", "received"].includes(r.status));
    const by = (key: (r: Doc<"reagent_cart">) => string) => {
      const m = new Map<string, { name: string; committed: number; received: number; count: number }>();
      for (const r of rows) {
        const k = key(r) || "(none)";
        const e = m.get(k) ?? { name: k, committed: 0, received: 0, count: 0 };
        e.count++;
        if (r.status === "received") e.received += lineTotal(r); else e.committed += lineTotal(r);
        m.set(k, e);
      }
      return [...m.values()].sort((a, b) => b.committed + b.received - (a.committed + a.received));
    };
    const people = new Map<string, string>();
    for (const r of rows) if (!people.has(r.user_id)) people.set(r.user_id, (await ctx.db.get(r.user_id))?.full_name ?? "Unknown");
    const everyone = await ctx.db.query("reagent_cart").collect();
    const budgets = (await ctx.db.query("procurement_budgets").collect()).map((b) => {
      const committed = committedFor(b, everyone);
      return { name: b.name, limit: b.amount, committed, remaining: b.amount - committed };
    });
    return {
      budgets,
      by_project: by((r) => r.project ?? ""),
      by_grant: by((r) => r.grant ?? ""),
      by_person: by((r) => people.get(r.user_id) ?? ""),
      last_30_days: rows.filter((r) => (r.ordered_at ?? r.created_at) > Date.now() - 30 * DAY).reduce((s, r) => s + lineTotal(r), 0),
    };
  },
});

// ── Invoices and three-way match ──────────────────────────────────────────────

const poRows = async (ctx: { db: any }, po: string): Promise<Doc<"reagent_cart">[]> =>
  (await ctx.db.query("reagent_cart").collect()).filter((r: Doc<"reagent_cart">) => r.po_number === po);

/** Enter a supplier invoice against a PO. */
export const addInvoice = mutation({
  args: {
    token: v.optional(v.string()),
    po_number: v.string(),
    invoice_number: v.string(),
    invoice_date: v.optional(v.number()),
    amount: v.number(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { token, po_number, invoice_number, invoice_date, amount, notes }) => {
    const manager = await requireRole(ctx, token, "manager");
    const number = invoice_number.trim();
    if (!number || number.length > 64) throw new ConvexError("Enter the invoice number.");
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) throw new ConvexError("Invoice amount must be more than 0.");
    if (invoice_date !== undefined && !Number.isFinite(invoice_date)) throw new ConvexError("Invoice date is not valid.");
    if (!(await poRows(ctx, po_number)).length) throw new ConvexError("No order has that PO number.");
    const same = await ctx.db.query("cart_invoices").withIndex("by_po", (q) => q.eq("po_number", po_number)).collect();
    if (same.some((i) => i.invoice_number.toLowerCase() === number.toLowerCase())) throw new ConvexError("That invoice number is already entered for this PO.");
    return await ctx.db.insert("cart_invoices", {
      po_number, invoice_number: number, invoice_date, amount, notes: notes?.trim() || undefined,
      entered_by: manager._id, created_at: Date.now(),
    });
  },
});

export const removeInvoice = mutation({
  args: { token: v.optional(v.string()), id: v.id("cart_invoices") },
  handler: async (ctx, { token, id }) => {
    await requireRole(ctx, token, "manager");
    await ctx.db.delete(id);
  },
});

/** Every PO with what was ordered, received and invoiced, and whether they agree. Managers only. */
export const invoiceMatch = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    const rows = (await ctx.db.query("reagent_cart").collect()).filter((r) => r.po_number && ["ordered", "received"].includes(r.status));
    const invoices = await ctx.db.query("cart_invoices").collect();
    const byPo = new Map<string, Doc<"reagent_cart">[]>();
    for (const r of rows) byPo.set(r.po_number!, [...(byPo.get(r.po_number!) ?? []), r]);
    return [...byPo.entries()]
      .map(([po_number, lines]) => {
        const mine = invoices.filter((i) => i.po_number === po_number).sort((a, b) => a.created_at - b.created_at);
        return {
          po_number,
          supplier: (lines[0].supplier ?? "").trim() || "Unassigned",
          ordered_at: lines[0].ordered_at ?? 0,
          lines: lines.map((l) => ({ id: l._id as Id<"reagent_cart">, name: l.name, quantity: l.quantity, received: l.received_quantity ?? 0, price: l.unit_price })),
          invoices: mine.map((i) => ({ id: i._id as Id<"cart_invoices">, number: i.invoice_number, date: i.invoice_date, amount: i.amount, notes: i.notes })),
          ...matchPo(lines, mine.map((i) => i.amount)),
        };
      })
      .sort((a, b) => b.ordered_at - a.ordered_at);
  },
});
