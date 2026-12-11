/** What happened to one record, newest first, in a shape screens can show. Reads the audit log. */
import type { QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

export interface HistoryLine { at: number; who: string; action: string; note?: string; quantity?: number; lot?: string; changes: { field: string; from: unknown; to: unknown }[] }

/** Looks people up once each. `ctx.db` must be lab-scoped. */
export function namer(ctx: { db: QueryCtx["db"] }) {
  const seen = new Map<string, string>();
  return async (id: Id<"users"> | undefined): Promise<string> => {
    if (!id) return "LabOS";
    if (!seen.has(id)) seen.set(id, (await ctx.db.get(id))?.full_name ?? "Unknown");
    return seen.get(id)!;
  };
}

export async function historyOf(ctx: { db: QueryCtx["db"] }, kind: "procurement" | "inventory", ids: (string | undefined)[]): Promise<HistoryLine[]> {
  const nameOf = namer(ctx);
  const rows = (await Promise.all(ids.filter((x): x is string => !!x).map((id) => ctx.db.query("audit_logs").withIndex("by_entity_id", (q) => q.eq("entity_id", id)).order("desc").take(200)))).flat();
  const mine = rows.filter((r) => r.entity_type === kind).sort((a, b) => b._creationTime - a._creationTime);
  return await Promise.all(mine.map(async (r) => {
    const d = parse(r.details);
    const changes = d.changes && typeof d.changes === "object" ? Object.entries(d.changes as Record<string, { from?: unknown; to?: unknown }>) : [];
    return {
      at: r.created_at, who: await nameOf(r.user_id), action: r.action,
      note: text(d.note) ?? text(d.reason), quantity: typeof d.quantity === "number" ? d.quantity : undefined, lot: text(d.lot),
      changes: changes.map(([field, c]) => ({ field, from: c?.from ?? null, to: c?.to ?? null })),
    };
  }));
}

const text = (x: unknown): string | undefined => (typeof x === "string" && x ? x : undefined);
const parse = (json?: string): Record<string, unknown> => {
  try { const x: unknown = JSON.parse(json ?? "{}"); return x && typeof x === "object" ? (x as Record<string, unknown>) : {}; } catch { return {}; }
};

/** Same product: the catalog number when both have one, else the name. Ignores case, spaces and dashes. */
export function sameProduct(a: { name: string; catalog_number?: string }, b: { name: string; catalog_number?: string }): boolean {
  const n = (s?: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return n(a.catalog_number) && n(b.catalog_number) ? n(a.catalog_number) === n(b.catalog_number) : n(a.name) !== "" && n(a.name) === n(b.name);
}
