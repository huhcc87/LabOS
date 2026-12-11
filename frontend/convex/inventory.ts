import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hubGuard } from "./authHelper";
import { customFieldArgs } from "./customFields";
import { reorderIfLow } from "./reorder";
import { dropFiles } from "./attachedFiles";
// Students only reach this module if their PI allowed this hub.
const { requireAuth } = hubGuard("Resources");

const checkCount = (n?: number) => { if (n !== undefined && !(n >= 0 && Number.isFinite(n))) throw new ConvexError("The amount in stock can't be below 0."); };
/** An empty form field is saved as "" or 0. That is not a change from a value that was never set. */
const isBlank = (x: unknown) => x === undefined || x === null || x === "" || x === 0 || x === false;

const checkLevels = (min?: number, max?: number) => {
  if (max !== undefined && (!Number.isFinite(max) || max < 0)) throw new ConvexError("The most you keep must be 0 or more.");
  if (max && min !== undefined && max <= min) throw new ConvexError("The most you keep must be more than the minimum.");
};

/** Every stock item, for the Inventory tab. */
export const all = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return await ctx.db.query("inventory").order("desc").take(8000); // ponytail: one query, page on the server past this
  },
});

export const list = query({
  args: {
    token: v.optional(v.string()),
    search: v.optional(v.string()),
    category: v.optional(v.string()),
    paginationOpts: v.optional(
      v.object({
        numItems: v.number(),
        cursor: v.union(v.string(), v.null()),
      })
    ),
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    // ponytail: client paginates in memory, so default to a bounded full set (500), not 20
    const LIMIT = 500;
    const numItems = args.paginationOpts?.numItems ?? LIMIT;
    const cursor = args.paginationOpts?.cursor ?? null;

    const base = args.category
      ? ctx.db.query("inventory").withIndex("by_category", (q) => q.eq("category", args.category!))
      : ctx.db.query("inventory");

    if (!args.search) {
      return await base.paginate({ numItems, cursor });
    }

    // Substring search over name/catalog/supplier, honoring category.
    const term = args.search.toLowerCase();
    const rows = await base.take(LIMIT * 4);
    const page = rows
      .filter(
        (item) =>
          item.name.toLowerCase().includes(term) ||
          (item.catalog_number ?? "").toLowerCase().includes(term) ||
          (item.supplier ?? "").toLowerCase().includes(term)
      )
      .slice(0, numItems);
    return { page, isDone: true, continueCursor: "" };
  },
});

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("inventory") },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    return await ctx.db.get(args.id);
  },
});

export const create = mutation({
  args: {
    token: v.optional(v.string()),
    name: v.string(),
    catalog_number: v.optional(v.string()),
    supplier: v.optional(v.string()),
    category: v.optional(v.string()),
    quantity: v.number(),
    unit: v.optional(v.string()),
    location: v.optional(v.string()),
    minimum_quantity: v.optional(v.number()),
    expiry_date: v.optional(v.number()),
    cost_per_unit: v.optional(v.number()),
    notes: v.optional(v.string()),
    barcode: v.optional(v.string()),
    sds_url: v.optional(v.string()),
    hazards: v.optional(v.string()),
    maximum_quantity: v.optional(v.number()),
    auto_reorder: v.optional(v.boolean()),
    custom_fields: customFieldArgs,
    created_by: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);
    const { token: _, ...fields } = args;
    checkCount(fields.quantity);
    checkLevels(fields.minimum_quantity, fields.maximum_quantity);
    const now = Date.now();
    return await ctx.db.insert("inventory", {
      ...fields,
      created_by: fields.created_by ?? userId,
      created_at: now,
      updated_at: now,
    });
  },
});

export const update = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("inventory"),
    name: v.optional(v.string()),
    catalog_number: v.optional(v.string()),
    supplier: v.optional(v.string()),
    category: v.optional(v.string()),
    quantity: v.optional(v.number()),
    unit: v.optional(v.string()),
    location: v.optional(v.string()),
    minimum_quantity: v.optional(v.number()),
    expiry_date: v.optional(v.union(v.number(), v.null())), // null clears it
    cost_per_unit: v.optional(v.number()),
    notes: v.optional(v.string()),
    barcode: v.optional(v.string()),
    sds_url: v.optional(v.string()),
    hazards: v.optional(v.string()),
    maximum_quantity: v.optional(v.number()),
    auto_reorder: v.optional(v.boolean()),
    custom_fields: customFieldArgs,
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);
    const { id, token: _, ...fields } = args;
    const patch: Record<string, unknown> = { updated_at: Date.now() };
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) patch[key] = value ?? undefined;
    }
    const before = await ctx.db.get(id);
    if (!before) throw new ConvexError("Item not found.");
    checkCount(fields.quantity);
    checkLevels(fields.minimum_quantity ?? before.minimum_quantity, fields.maximum_quantity ?? before.maximum_quantity);
    await ctx.db.patch(id, patch);
    const log = (action: string, details: object) => ctx.db.insert("audit_logs", { user_id: userId, action, entity_type: "inventory", entity_id: id, details: JSON.stringify(details), created_at: Date.now() });
    // A lower count is use. The reorder forecast (aiChat.ts) reads these, together with lots used on the Receiving page.
    const isUse = fields.quantity !== undefined && fields.quantity < before.quantity;
    if (isUse) await log("consume", { quantity: before.quantity - fields.quantity! });
    const old = before as unknown as Record<string, unknown>;
    const changes = Object.fromEntries(Object.entries(patch)
      .filter(([k, x]) => k !== "updated_at" && k !== "custom_fields" && !(k === "quantity" && isUse) && old[k] !== x && !(isBlank(old[k]) && isBlank(x)))
      .map(([k, x]) => [k, { from: old[k] ?? null, to: x ?? null }]));
    if (Object.keys(changes).length) await log("update", { changes });
    if (isUse) await reorderIfLow(ctx, userId, id);
    return await ctx.db.get(id);
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("inventory") },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    await dropFiles(ctx, "inventory", args.id);
    // Its lots go too: a lot that points at a deleted item breaks lot lists and label scans.
    for (const lot of await ctx.db.query("inventory_lots").withIndex("by_inventory", (q) => q.eq("inventory_id", args.id)).collect()) await ctx.db.delete(lot._id);
    await ctx.db.delete(args.id);
    return { success: true };
  },
});

export const lowStock = query({
  args: { token: v.optional(v.string()),},
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    const allItems = await ctx.db.query("inventory").collect();
    return allItems.filter(
      (item) =>
        item.minimum_quantity !== undefined &&
        item.quantity <= item.minimum_quantity
    );
  },
});

export const expiringSoon = query({
  args: { token: v.optional(v.string()),
    withinDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    const days = args.withinDays ?? 30;
    const now = Date.now();
    const threshold = now + days * 24 * 60 * 60 * 1000;
    const allItems = await ctx.db.query("inventory").collect();
    return allItems.filter(
      (item) =>
        item.expiry_date !== undefined &&
        item.expiry_date > now &&
        item.expiry_date <= threshold
    );
  },
});
