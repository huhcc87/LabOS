import { csvCell } from '../cart/cartExport';
import type { SheetTable } from './readFiles';

/** The person's own rows, exactly as they were in the file, with a first column saying why each one is listed. */
export function rowsCsv(table: Pick<SheetTable, 'headers' | 'rows'>, notes: { row: number; note?: string }[]): string {
  const lines = notes.map((n) => [n.note ?? '', ...(table.rows[n.row - 1] ?? [])]);
  return [['Why this row is here', ...table.headers], ...lines].map((r) => r.map(csvCell).join(',')).join('\r\n');
}
