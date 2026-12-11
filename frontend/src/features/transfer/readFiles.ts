/** Reads exported files in the browser. Nothing leaves this computer until the person presses Import. */
import Papa from 'papaparse';
import { isSupportedDocument, readDocumentText } from '../../lib/readDocumentText';

/** One sheet or CSV file: headings plus rows of plain text. */
export interface SheetTable { name: string; file: string; headers: string[]; rows: string[][] }

export const MAX_FILE_MB = 25;
export const MAX_ROWS = 20_000;
const MAX_NOTE_CHARS = 200_000; // one saved record can hold 1 MB; this leaves room

const tidy = (v: unknown): string => String(v ?? '').replace(/^﻿/, '').replace(/^="(.*)"$/s, '$1').trim();

/** Finds the heading row (exports often put a title above it), drops empty rows and makes headings unique. */
export function gridToTable(grid: unknown[][], name: string, file: string): SheetTable | null {
  const rows = grid.map((r) => r.map(tidy));
  const filled = (r: string[]) => r.filter(Boolean).length;
  const widest = Math.max(0, ...rows.slice(0, 15).map(filled));
  const at = rows.findIndex((r) => filled(r) > 0 && filled(r) >= Math.max(1, widest * 0.6));
  if (at < 0) return null;
  const seen = new Map<string, number>();
  const headers = rows[at].map((h, i) => {
    const base = h || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
  const body = rows.slice(at + 1).filter((r) => filled(r) > 0).map((r) => headers.map((_, i) => r[i] ?? ''));
  // A column with no heading and no values is only padding.
  const keep = headers.map((_, i) => !!rows[at][i] || body.some((r) => r[i]));
  const pick = <T,>(r: T[]) => r.filter((_, i) => keep[i]);
  return body.length ? { name, file, headers: pick(headers), rows: body.map(pick) } : null;
}

/** CSV is read as text only, so catalog numbers keep leading zeros and gene names never turn into dates. */
export const csvToTable = (text: string, file: string): SheetTable | null =>
  gridToTable(Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' }).data, file.replace(/\.[^.]+$/, ''), file);

async function workbookToTables(file: File): Promise<SheetTable[]> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellNF: true });
  return wb.SheetNames.flatMap((name) => {
    const ws = wb.Sheets[name];
    if (!ws['!ref']) return [];
    const range = XLSX.utils.decode_range(ws['!ref']);
    const grid: string[][] = [];
    for (let r = range.s.r; r <= range.e.r && grid.length <= MAX_ROWS + 15; r++) {
      const line: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (!cell) { line.push(''); continue; }
        // Excel stores dates as day numbers: turn them into a plain year-month-day so there is nothing to guess.
        const d = cell.t === 'n' && cell.z && XLSX.SSF.is_date(String(cell.z)) ? XLSX.SSF.parse_date_code(cell.v as number) : null;
        line.push(d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : String(cell.w ?? cell.v ?? ''));
      }
      grid.push(line);
    }
    const t = gridToTable(grid, wb.SheetNames.length > 1 ? name : file.name.replace(/\.[^.]+$/, ''), file.name);
    return t ? [t] : [];
  });
}

/** A notebook page saved from another app becomes one notebook entry. Text only: pictures stay in the original file. */
async function documentToRow(file: File): Promise<string[]> {
  const title = file.name.replace(/\.[^.]+$/, '');
  if (/\.html?$/i.test(file.name)) {
    const doc = new DOMParser().parseFromString(await file.text(), 'text/html');
    doc.querySelectorAll('script,style,noscript').forEach((n) => n.remove());
    doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
    doc.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6').forEach((n) => n.append('\n'));
    const text = (doc.body?.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return [doc.title.trim() || title, text.slice(0, MAX_NOTE_CHARS), file.name];
  }
  const { text, truncated } = await readDocumentText(file, MAX_NOTE_CHARS);
  return [title, truncated ? `${text}\n\n[The file was longer than LabOS can hold in one entry. Keep the original file.]` : text, file.name];
}

export const NOTE_HEADERS = ['Title', 'Content', 'Original file'];
export const ACCEPT = '.csv,.tsv,.xlsx,.xls,.pdf,.html,.htm,.txt,.md';

/** Reads every chosen file. A file that can't be read is reported by name and the rest still load. */
export async function readFiles(files: File[]): Promise<{ tables: SheetTable[]; errors: string[] }> {
  const tables: SheetTable[] = [];
  const notes: string[][] = [];
  const errors: string[] = [];
  for (const f of files) {
    try {
      if (f.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`is over ${MAX_FILE_MB} MB`);
      if (/\.(csv|tsv)$/i.test(f.name)) {
        const t = csvToTable(await f.text(), f.name);
        if (!t) throw new Error('has no rows');
        tables.push(t);
      } else if (/\.xlsx?$/i.test(f.name)) {
        const found = await workbookToTables(f);
        if (!found.length) throw new Error('has no rows');
        tables.push(...found);
      } else if (/\.html?$/i.test(f.name) || isSupportedDocument(f.name)) {
        const row = await documentToRow(f);
        if (!row[1]) throw new Error('has no readable text (a scanned page is a picture)');
        notes.push(row);
      } else throw new Error('is not a type LabOS can read');
    } catch (e) {
      errors.push(`${f.name} ${e instanceof Error ? e.message : 'could not be read'}`);
    }
  }
  const big = tables.filter((t) => t.rows.length > MAX_ROWS);
  errors.push(...big.map((t) => `${t.file} has over ${MAX_ROWS.toLocaleString()} rows. Split it into smaller files.`));
  const ok = tables.filter((t) => !big.includes(t));
  if (notes.length) ok.push({ name: `${notes.length} notebook ${notes.length === 1 ? 'page' : 'pages'}`, file: notes.length === 1 ? notes[0][2] : `${notes.length} files`, headers: NOTE_HEADERS, rows: notes });
  return { tables: ok, errors };
}
