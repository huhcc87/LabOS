/** Drafts orders for items that ran low. They always wait for a manager, whatever the auto-approve limit is. `ctx.db` must be lab-scoped. */
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

/** Asks for more of an item that has just fallen to its minimum, when the lab turned that on for it. */
export async function reorderIfLow(ctx: Pick<MutationCtx, "db">, userId: Id<"users">, id: Id<"inventory">): Promise<void> {
  const i = await ctx.db.get(id);
  if (!i?.auto_reorder || i.minimum_quantity === undefined || i.quantity > i.minimum_quantity) return;
  await draftReorder(ctx, userId, [id], "Stock fell to its minimum: asked for automatically");
}

/** Skips anything with an open request for the same catalog number or name. Returns how many were drafted. */
export async function draftReorder(ctx: Pick<MutationCtx, "db">, userId: Id<"users">, items: Id<"inventory">[], notes: string, floor = 0): Promise<number> {
  const open = (await ctx.db.query("reagent_cart").collect()).filter((r) => ["pending", "approved", "ordered"].includes(r.status));
  const asked = new Set(open.flatMap((r) => [r.name.toLowerCase(), r.catalog_number?.toLowerCase()]).filter(Boolean));
  let made = 0;
  for (const id of items) {
    const i = await ctx.db.get(id);
    if (!i || asked.has(i.name.toLowerCase()) || (i.catalog_number && asked.has(i.catalog_number.toLowerCase()))) continue;
    await ctx.db.insert("reagent_cart", {
      user_id: userId, name: i.name, catalog_number: i.catalog_number, supplier: i.supplier, unit: i.unit, unit_price: i.cost_per_unit,
      quantity: Math.max(1, (i.maximum_quantity || (i.minimum_quantity ?? floor) * 2) - i.quantity), notes, status: "pending", created_at: Date.now(),
    });
    made++;
  }
  return made;
}
