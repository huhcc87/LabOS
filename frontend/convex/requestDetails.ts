/** Everything about one purchase request or order: comments, files, tracking, deliveries, history. Also what was spent. */
import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hasRole, hubGuard } from "./authHelper";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { lineTotal } from "./cartBudgets";
import { logProcurement } from "./procurementAudit";
import { insertRequest } from "./reagentCart";
import { mayDecide, openRequest, tell, tellApprovers } from "./requestRules";
import { filesOf } from "./attachedFiles";
import { historyOf, namer, sameProduct } from "./recordHistory";

const { requireAuth, requireRole } = hubGuard("Resources");
const BOUGHT = ["ordered", "received"];
const token = v.optional(v.string());

async function deliveriesOf(ctx: QueryCtx, requests: Pick<Doc<"reagent_cart">, "_id" | "name">[]) {
  const nameOf = namer(ctx);
  const names = new Map(requests.map((r) => [r._id as string, r.name]));
  // ponytail: reads the lab's lots; add an index on cart_item_id if labs keep tens of thousands.
  const lots = (await ctx.db.query("inventory_lots").collect()).filter((l) => l.cart_item_id && names.has(l.cart_item_id));
  return await Promise.all(lots.sort((a, b) => b.received_at - a.received_at).map(async (l) => ({
    id: l._id, inventory_id: l.inventory_id, name: names.get(l.cart_item_id!)!, lot: l.lot_number, quantity: l.quantity_received, unit: l.unit, location: l.location, expiry_date: l.expiry_date, at: l.received_at, by: await nameOf(l.received_by),
  })));
}

export const detail = query({
  args: { token, id: v.id("reagent_cart") },
  handler: async (ctx, a) => {
    const { me, request, isManager, isMine } = await openRequest(ctx, a.token, a.id);
    const nameOf = namer(ctx);
    const comments = await ctx.db.query("request_comments").withIndex("by_request", (q) => q.eq("request_id", a.id)).collect();
    const bought = (await ctx.db.query("reagent_cart").collect()).filter((r) => r._id !== a.id && BOUGHT.includes(r.status) && sameProduct(r, request));
    return {
      request, isManager, isMine, canDecide: request.status === "pending" && mayDecide(me, request, await ctx.db.query("procurement_budgets").collect()),
      requested_by: await nameOf(request.user_id),
      approved_by: request.approved_by ? await nameOf(request.approved_by) : null, endorsed_by: request.endorsed_by ? await nameOf(request.endorsed_by) : null,
      comments: await Promise.all(comments.map(async (c) => ({ id: c._id, author: await nameOf(c.user_id), text: c.text, at: c.created_at, isMine: c.user_id === me._id }))),
      files: (await filesOf(ctx, "request", a.id)).map(({ added_by, ...f }) => ({ ...f, canRemove: isManager || added_by === me._id })),
      history: await historyOf(ctx, "procurement", [a.id, request.po_number]),
      received: await deliveriesOf(ctx, [request]),
      past: bought.sort((x, y) => (y.ordered_at ?? y.created_at) - (x.ordered_at ?? x.created_at)).slice(0, 6)
        .map((r) => ({ id: r._id, at: r.ordered_at ?? r.created_at, supplier: r.supplier ?? "", size: r.size ?? r.unit ?? "", quantity: r.quantity, unit_price: r.unit_price ?? null })),
    };
  },
});

export const comment = mutation({
  args: { token, id: v.id("reagent_cart"), text: v.string() },
  handler: async (ctx, a) => {
    const { me, request } = await openRequest(ctx, a.token, a.id);
    const text = a.text.trim();
    if (!text) throw new ConvexError("Write something first.");
    if (text.length > 2000) throw new ConvexError("Keep a comment under 2,000 characters.");
    const before = await ctx.db.query("request_comments").withIndex("by_request", (q) => q.eq("request_id", a.id)).collect();
    await ctx.db.insert("request_comments", { request_id: a.id, user_id: me._id, text, created_at: Date.now() });
    // Whoever asked, whoever decided, and whoever already joined in. If nobody has yet, the managers.
    let people = [request.user_id, request.approved_by, request.endorsed_by, ...before.map((c) => c.user_id)];
    if (!people.some((p) => p && p !== me._id)) people = (await ctx.db.query("users").collect()).filter((u) => u.is_active && hasRole(u.role, "manager")).map((u) => u._id);
    await tell(ctx, people, me._id, a.id, `${me.full_name ?? "Someone"} commented on ${request.name}`, text.slice(0, 300));
  },
});

export const removeComment = mutation({
  args: { token, id: v.id("request_comments") },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const c = await ctx.db.get(a.id);
    if (!c) throw new ConvexError("Comment not found.");
    if (c.user_id !== userId) throw new ConvexError("You can only remove your own comments.");
    await ctx.db.delete(a.id);
  },
});

const TEXTS = ["requisition_number", "confirmation_number", "tracking_number"] as const;

/** What the vendor told us. Managers only, and possible after the request is ordered. An empty text clears the field. */
export const setOrder = mutation({
  args: {
    token, id: v.id("reagent_cart"), requisition_number: v.optional(v.string()), confirmation_number: v.optional(v.string()), tracking_number: v.optional(v.string()),
    shipping_cost: v.optional(v.union(v.number(), v.null())), is_backordered: v.optional(v.boolean()), expected_at: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, a) => {
    const me = await requireRole(ctx, a.token, "manager");
    const r = await ctx.db.get(a.id);
    if (!r) throw new ConvexError("Request not found.");
    if (a.shipping_cost != null && !(a.shipping_cost >= 0 && a.shipping_cost < 1_000_000)) throw new ConvexError("Shipping can't be negative.");
    if (a.expected_at != null && !Number.isFinite(a.expected_at)) throw new ConvexError("That date is not valid.");
    if (a.is_backordered && r.status !== "ordered") throw new ConvexError("Only an ordered item can be on back order.");
    const patch: Record<string, unknown> = {};
    for (const k of TEXTS) if (a[k] !== undefined) patch[k] = a[k]!.trim().slice(0, 120) || undefined;
    for (const k of ["shipping_cost", "expected_at"] as const) if (a[k] !== undefined) patch[k] = a[k] ?? undefined;
    if (a.is_backordered !== undefined) patch.is_backordered = a.is_backordered || undefined;
    const old = r as unknown as Record<string, unknown>;
    const changes = Object.fromEntries(Object.entries(patch).filter(([k, x]) => old[k] !== x).map(([k, x]) => [k, { from: old[k] ?? null, to: x ?? null }]));
    if (!Object.keys(changes).length) return;
    await ctx.db.patch(a.id, patch);
    await logProcurement(ctx, me._id, "update", a.id, { item: r.name, changes });
    if (a.is_backordered && !r.is_backordered) {
      const when = a.expected_at ? ` Expected ${new Date(a.expected_at).toISOString().slice(0, 10)}.` : "";
      await tell(ctx, [r.user_id], me._id, a.id, "Your order is on back order", `${r.name}${r.supplier ? ` from ${r.supplier}` : ""}.${when}`);
    }
  },
});

/** A new request for the same thing, for whoever presses the button. */
export const again = mutation({
  args: { token, id: v.id("reagent_cart"), quantity: v.optional(v.number()), copy_funding: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const { me, request: r } = await openRequest(ctx, a.token, a.id);
    const funding = a.copy_funding === false ? {} : { project: r.project, grant: r.grant, budget_code: r.budget_code };
    const id = await insertRequest(ctx, me._id, {
      name: r.name, quantity: a.quantity ?? r.quantity, catalog_number: r.catalog_number, supplier: r.supplier, unit: r.unit, unit_price: r.unit_price, url: r.url, size: r.size, cas: r.cas, type: r.type, custom_fields: r.custom_fields, ...funding,
    });
    await tellApprovers(ctx, me._id, [id]);
    return id;
  },
});

/** One order (PO): files on its items, what was delivered, and its invoices. */
export const order = query({
  args: { token, po_number: v.string() },
  handler: async (ctx, a) => {
    const userId = await requireAuth(ctx, a.token);
    const isManager = hasRole((await ctx.db.get(userId))!.role, "manager");
    const lines = (await ctx.db.query("reagent_cart").collect()).filter((r) => r.po_number === a.po_number && (isManager || r.user_id === userId));
    if (!lines.length) throw new ConvexError("Order not found.");
    const invoices = isManager ? await ctx.db.query("cart_invoices").withIndex("by_po", (q) => q.eq("po_number", a.po_number)).collect() : [];
    return {
      files: (await Promise.all(lines.map(async (r) => (await filesOf(ctx, "request", r._id)).map((f) => ({ id: f.id, filename: f.filename, size: f.size, url: f.url, by: f.by, at: f.at, name: r.name }))))).flat(),
      deliveries: await deliveriesOf(ctx, lines),
      invoices: invoices.map((i) => ({ id: i._id, number: i.invoice_number, amount: i.amount, date: i.invoice_date ?? null })),
      shipping: lines.reduce((s, r) => s + (r.shipping_cost ?? 0), 0),
    };
  },
});

/** What the lab ordered between two dates, one line per request. The screen groups it. Managers only. */
export const spend = query({
  args: { token, from: v.number(), to: v.number() },
  handler: async (ctx, a) => {
    await requireRole(ctx, a.token, "manager");
    const nameOf = namer(ctx);
    const when = (r: Doc<"reagent_cart">) => r.ordered_at ?? r.imported_requested_at ?? r.created_at;
    const rows = (await ctx.db.query("reagent_cart").collect()).filter((r) => BOUGHT.includes(r.status) && when(r) >= a.from && when(r) < a.to);
    return await Promise.all(rows.sort((x, y) => when(y) - when(x)).map(async (r) => ({
      id: r._id as Id<"reagent_cart">, at: when(r), name: r.name, quantity: r.quantity, total: lineTotal(r), hasPrice: r.unit_price !== undefined, shipping: r.shipping_cost ?? 0, status: r.status,
      vendor: r.supplier?.trim() ?? "", type: r.type?.trim() ?? "", grant: r.grant?.trim() ?? "", project: r.project?.trim() ?? "", budget_code: r.budget_code?.trim() ?? "", person: await nameOf(r.user_id), po_number: r.po_number ?? "",
    })));
  },
});

/** Products, vendors and funding the lab has used before, so a form can fill itself in. Never says who asked. */
export const known = query({
  args: { token },
  handler: async (ctx, a) => {
    await requireAuth(ctx, a.token);
    const requests = (await ctx.db.query("reagent_cart").collect()).sort((x, y) => y.created_at - x.created_at);
    const stock = await ctx.db.query("inventory").collect();
    const key = (r: { name: string; catalog?: string; vendor?: string }) => `${r.catalog || r.name}|${r.catalog ? r.vendor : ""}`.toLowerCase();
    const products = new Map<string, { name: string; vendor: string; catalog: string; size: string; type: string; url: string; unit_price: number | null; in_stock: number | null }>();
    const put = (p: { name: string; vendor: string; catalog: string; size: string; type: string; url: string; unit_price: number | null; in_stock: number | null }) => {
      const old = products.get(key(p));
      products.set(key(p), old ? { ...old, size: old.size || p.size, type: old.type || p.type, url: old.url || p.url, unit_price: old.unit_price ?? p.unit_price, in_stock: old.in_stock ?? p.in_stock } : p);
    };
    for (const r of requests) if (r.status !== "rejected") put({ name: r.name, vendor: r.supplier ?? "", catalog: r.catalog_number ?? "", size: r.size ?? r.unit ?? "", type: r.type ?? "", url: r.url ?? "", unit_price: r.unit_price ?? null, in_stock: null });
    for (const i of stock) put({ name: i.name, vendor: i.supplier ?? "", catalog: i.catalog_number ?? "", size: i.unit ?? "", type: i.category ?? "", url: "", unit_price: i.cost_per_unit || null, in_stock: i.quantity });
    const distinct = (xs: (string | undefined)[]) => [...new Map(xs.map((x) => x?.trim() ?? "").filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((x, y) => x.localeCompare(y));
    const budgets = (await ctx.db.query("procurement_budgets").collect()).map((b) => b.name);
    return {
      products: [...products.values()].slice(0, 3000), // ponytail: search on the server if a lab outgrows this
      vendors: distinct([...requests.map((r) => r.supplier), ...stock.map((i) => i.supplier)]),
      types: distinct([...requests.map((r) => r.type), ...stock.map((i) => i.category)]),
      grants: distinct([...budgets.filter((b) => !requests.some((r) => [r.project, r.budget_code].includes(b))), ...requests.map((r) => r.grant)]),
      projects: distinct(requests.map((r) => r.project)),
      budget_codes: distinct(requests.map((r) => r.budget_code)),
    };
  },
});
