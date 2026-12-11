/** Turns pasted cells or a spreadsheet into request items. Uses the same heading names as Move Data In. */
import { autoMap, parseAmount } from '../transfer/mapping';
import type { SheetTable } from '../transfer/readFiles';

/** What LabOS filled in from an earlier purchase, so a different choice can replace it without touching what was typed. */
export type Filled = Partial<Record<'name' | 'vendor' | 'catalog' | 'size' | 'type' | 'url' | 'price', string>>;
export interface ItemDraft { key: string; name: string; vendor: string; catalog: string; size: string; quantity: string; price: string; type: string; url: string; notes: string; files: File[]; filled?: Filled }

let next = 0;
export const emptyItem = (from: Partial<ItemDraft> = {}): ItemDraft => ({ name: '', vendor: '', catalog: '', size: '', quantity: '1', price: '', type: '', url: '', notes: '', files: [], ...from, key: `item-${++next}` });

/** Fills empty fields, and fields LabOS itself filled last time. */
export function fillFrom(item: ItemDraft, product: Filled): ItemDraft {
  const out = { ...item, filled: product };
  for (const [k, v] of Object.entries(product) as [keyof Filled, string][]) if (!item[k] || item[k] === item.filled?.[k]) out[k] = v;
  return out;
}

export const SHEET_HEADINGS = ['Item', 'Vendor', 'Catalog number', 'Quantity', 'Price each', 'Size', 'Type', 'Link', 'Notes'];

export function sheetToItems(table: SheetTable | null): { items: ItemDraft[]; skipped: number; error?: string } {
  if (!table) return { items: [], skipped: 0, error: 'There is nothing to read. Copy the heading row and at least one item.' };
  const map = autoMap(table.headers, 'orders');
  const column = (key: string) => table.headers.findIndex((h) => map[h] === key);
  const type = table.headers.findIndex((h) => /^(item )?(type|category)$/i.test(h.trim()));
  if (column('name') < 0) return { items: [], skipped: 0, error: 'The first row needs headings, with one called Item. Others LabOS knows: Vendor, Catalog number, Quantity, Price each, Size, Type, Link, Notes.' };
  const items: ItemDraft[] = [];
  let skipped = 0;
  for (const row of table.rows) {
    const get = (key: string) => (column(key) < 0 ? '' : row[column(key)].trim());
    if (!get('name')) { skipped++; continue; }
    const quantity = parseAmount(get('quantity'))?.n || 1;
    const each = parseAmount(get('unit_price'))?.n, total = parseAmount(get('total'))?.n;
    const price = each ?? (total === undefined ? undefined : Math.round((total / quantity) * 100) / 100);
    items.push(emptyItem({ name: get('name'), vendor: get('supplier'), catalog: get('catalog_number'), size: get('unit'), quantity: String(quantity), price: price === undefined ? '' : String(price), type: type < 0 ? '' : row[type].trim(), url: get('url'), notes: get('notes') }));
  }
  return { items, skipped };
}
