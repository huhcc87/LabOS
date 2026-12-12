/**
 * The supplier list as a spreadsheet. The download has one column per detail; the same file, edited, can be uploaded
 * again: rows are matched to suppliers by company name, new names are added. Upload also accepts common header names
 * from other tools ("Company", "Vendor", "Phone", "Sales rep" …).
 */
import { BIOMEDICAL_SUPPLIERS } from '../../data/biomedicalSuppliers';
import type { SheetTable } from '../transfer/readFiles';

export type SupplierRow = {
  name: string;
  sales_rep_name?: string;
  contact_email?: string;
  contact_phone?: string;
  website?: string;
  category?: string;
  subcategory?: string;
  country?: string;
  approval_status?: string;
  priority?: string;
  budget_tier?: string;
  rating?: number;
  description?: string;
  notes?: string;
};

/** Download columns, in order. The first header of each is what the download uses. */
const COLUMNS: [keyof SupplierRow, string[]][] = [
  ['name', ['Company name', 'company', 'supplier', 'vendor', 'name', 'supplier name', 'vendor name']],
  ['sales_rep_name', ['Sales representative', 'sales rep', 'rep', 'rep name', 'sales rep name', 'contact name', 'contact person', 'account manager']],
  ['contact_email', ['Email', 'sales rep email', 'contact email', 'e-mail', 'email address']],
  ['contact_phone', ['Phone', 'contact phone', 'telephone', 'phone number', 'tel']],
  ['website', ['Website', 'web site', 'url', 'web']],
  ['category', ['Category']],
  ['subcategory', ['Subcategory', 'sub category', 'specialty', 'products']],
  ['country', ['Country', 'country / region', 'region']],
  ['approval_status', ['Status', 'approval status']],
  ['priority', ['Priority', 'procurement priority']],
  ['budget_tier', ['Budget tier', 'tier']],
  ['rating', ['Rating']],
  ['description', ['Description', 'about']],
  ['notes', ['Notes', 'comments']],
];

const key = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

/** One object per supplier, keyed by the download headers, ready for exportToXlsx. */
export function toSheetRows(suppliers: SupplierRow[]): Record<string, string | number>[] {
  return suppliers.map((s) => Object.fromEntries(COLUMNS.map(([f, [header]]) => [header, s[f] ?? ''])));
}

/** Reads an uploaded table. Throws when no column looks like the company name. */
export function fromSheet(table: SheetTable): SupplierRow[] {
  const fieldAt = table.headers.map((h) => COLUMNS.find(([, names]) => names.some((n) => key(n) === key(h)))?.[0]);
  const nameAt = fieldAt.indexOf('name');
  if (nameAt < 0) throw new Error('No "Company name" column found. Download the list first to see the columns LabOS reads.');
  return table.rows
    .filter((r) => r[nameAt]?.trim())
    .map((r) => {
      const row: SupplierRow = { name: r[nameAt].trim() };
      fieldAt.forEach((f, i) => {
        const val = r[i]?.trim();
        if (!f || f === 'name' || !val) return;
        if (f === 'rating') { const n = Number(val); if (Number.isFinite(n)) row.rating = n; return; }
        row[f] = val;
      });
      return row;
    });
}

/**
 * The built-in vendor directory as supplier rows (one per company; some are listed under two categories).
 * It has no phone numbers or sales contacts: those are each lab's own, so they're left for the lab to fill in.
 */
export function directoryRows(): SupplierRow[] {
  const seen = new Set<string>();
  return BIOMEDICAL_SUPPLIERS.filter((s) => !seen.has(s.name.toLowerCase()) && seen.add(s.name.toLowerCase())).map((s) => ({
    name: s.name, website: s.website, category: s.category, subcategory: s.specialty.slice(0, 4).join(', '),
    country: s.country, description: s.description,
  }));
}
