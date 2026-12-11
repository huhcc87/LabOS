/** Finds one vendor written several ways ("abcam", "Abcam, Inc.", "abcam (ab290)") and joins the spellings. Managers only. */
import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hubGuard } from "./authHelper";
import { logProcurement } from "./procurementAudit";

const { requireRole } = hubGuard("Resources");
const LEGAL = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|ag|usa|com)\b/g;

export const vendorKey = (name: string): string => {
  const plain = name.toLowerCase().replace(/\([^)]*\)/g, " ");
  const short = plain.replace(/[.,]/g, " ").replace(LEGAL, " ").replace(/[^a-z0-9]/g, "");
  return short || plain.replace(/[^a-z0-9]/g, "") || name.toLowerCase().trim();
};

export const list = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    const all = new Map<string, { name: string; items: number; requests: number }>();
    const count = (name: string | undefined, what: "items" | "requests") => {
      const n = name?.trim();
      if (!n) return;
      const e = all.get(n) ?? { name: n, items: 0, requests: 0 };
      all.set(n, { ...e, [what]: e[what] + 1 });
    };
    for (const i of await ctx.db.query("inventory").collect()) count(i.supplier, "items");
    for (const r of await ctx.db.query("reagent_cart").collect()) count(r.supplier, "requests");
    const vendors = [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
    const alike = new Map<string, typeof vendors>();
    for (const x of vendors) alike.set(vendorKey(x.name), [...(alike.get(vendorKey(x.name)) ?? []), x]);
    return { vendors, groups: [...alike.values()].filter((g) => g.length > 1).map((g) => [...g].sort((a, b) => b.items + b.requests - (a.items + a.requests))) };
  },
});

/** Rewrites the vendor on stock, lots and requests. Returns how many stock items and requests changed. */
export const merge = mutation({
  args: { token: v.optional(v.string()), from: v.array(v.string()), to: v.string() },
  handler: async (ctx, { token, from, to }) => {
    const me = await requireRole(ctx, token, "manager");
    const name = to.trim().slice(0, 120);
    if (!name) throw new ConvexError("Choose the name to keep.");
    const old = new Set(from.map((f) => f.trim()).filter((f) => f && f !== name));
    if (!old.size) throw new ConvexError("Choose at least one other spelling.");
    let changed = 0;
    for (const table of ["inventory", "inventory_lots", "reagent_cart"] as const) {
      for (const row of await ctx.db.query(table).collect()) {
        if (!row.supplier || !old.has(row.supplier.trim())) continue;
        await ctx.db.patch(row._id, { supplier: name });
        if (table !== "inventory_lots") changed++;
      }
    }
    await logProcurement(ctx, me._id, "vendor_merge", name, { from: [...old], to: name, changed });
    return changed;
  },
});
