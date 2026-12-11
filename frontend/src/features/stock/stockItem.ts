/** One stock item as the Inventory tab shows it, and the way back to what Convex stores. */
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { filledOnly, type CustomValue } from '../fields/customValues';
import { fromDay, toDay } from '../../lib/day';

export interface StockItem {
  id: Id<'inventory'>; name: string; catalog: string; category: string; quantity: number; unit: string; minStock: number; maxStock: number; autoReorder: boolean;
  location: string; supplier: string; cost: number; status: 'ok' | 'low' | 'critical'; updated: string; expires: string; hazards: string; sds_url: string; cas: string; barcode: string; notes: string; customFields: CustomValue[];
}
export type StockDraft = Omit<StockItem, 'id' | 'status' | 'updated'>;

export const CATEGORIES = ['Reagents', 'Consumables', 'Cell Culture', 'PPE', 'Chemicals', 'Glassware', 'Electronics', 'Other'];
export const UNITS = ['pcs', 'tubes', 'bottles', 'pairs', 'boxes', 'mL', 'L', 'g', 'kg', 'packs'];
export const EMPTY: StockDraft = { name: '', catalog: '', category: 'Reagents', quantity: 0, unit: 'pcs', minStock: 10, maxStock: 0, autoReorder: false, location: '', supplier: '', cost: 0, expires: '', hazards: '', sds_url: '', cas: '', barcode: '', notes: '', customFields: [] };
/** The CAS number has no column of its own, so it is kept with the extra fields. */
const CAS = 'CAS Number';

/** "4 tubes", but "4 × 10 mg vials" when the unit itself starts with a number. */
export const amount = (n: number, unit: string): string => `${n} ${/^\d/.test(unit) ? '× ' : ''}${unit}`;

export function toItem(r: Doc<'inventory'>): StockItem {
  const min = r.minimum_quantity ?? 0;
  return {
    id: r._id, name: r.name, catalog: r.catalog_number ?? '', category: r.category ? r.category.charAt(0).toUpperCase() + r.category.slice(1) : 'Reagents',
    quantity: r.quantity, unit: r.unit ?? 'pcs', minStock: min, maxStock: r.maximum_quantity ?? 0, autoReorder: !!r.auto_reorder, location: r.location ?? '', supplier: r.supplier ?? '', cost: r.cost_per_unit ?? 0,
    status: min > 0 && r.quantity <= min * 0.25 ? 'critical' : min > 0 && r.quantity <= min ? 'low' : 'ok',
    updated: toDay(r.updated_at ?? r.created_at), expires: toDay(r.expiry_date), hazards: r.hazards ?? '', sds_url: r.sds_url ?? '', barcode: r.barcode ?? '', notes: r.notes ?? '',
    cas: r.custom_fields?.find((x) => x.label === CAS)?.value ?? '', customFields: r.custom_fields?.filter((x) => x.label !== CAS) ?? [],
  };
}

/** Built-in categories are stored in lower case, as older records are. A lab's own type keeps its capitals. */
const categoryKey = (c: string) => CATEGORIES.find((x) => x.toLowerCase() === c.trim().toLowerCase())?.toLowerCase() ?? c.trim();

/** Only what was edited. Saving the rest too would undo a count a colleague changed while the form was open. */
export function changedFields(from: StockDraft, to: StockDraft) {
  const before: Record<string, unknown> = toFields(from), after = toFields(to);
  const changed = Object.fromEntries(Object.entries(after).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(before[k]))) as Partial<typeof after>;
  return { ...changed, ...(from.expires && !to.expires ? { expiry_date: null } : {}) };
}

export function toFields(d: StockDraft) {
  return {
    name: d.name.trim(), category: categoryKey(d.category), quantity: d.quantity, unit: d.unit.trim(), minimum_quantity: d.minStock, maximum_quantity: d.maxStock, auto_reorder: d.autoReorder,
    location: d.location.trim(), cost_per_unit: d.cost, hazards: d.hazards, sds_url: d.sds_url.trim(), notes: d.notes.trim(), catalog_number: d.catalog.trim(), supplier: d.supplier.trim(), barcode: d.barcode.trim(), expiry_date: fromDay(d.expires),
    custom_fields: filledOnly([...d.customFields, { label: CAS, value: d.cas }]),
  };
}
