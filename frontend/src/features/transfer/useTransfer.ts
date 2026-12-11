/** Everything the move-in popup remembers: the files read so far, how each is matched, and the import itself. */
import { useMemo, useState } from 'react';
import { useConvex, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { errText } from '../../lib/errors';
import { NOTE_HEADERS, type SheetTable } from './readFiles';
import { KEY_FIELDS, autoMap, buildRows, dateColumns, guessTarget, usesDayFirst, type CheckedRow, type Mapping, type Target } from './mapping';
import type { TransferSource } from './sources';

export interface Dataset extends SheetTable {
  key: string;
  target: Target;
  include: boolean;
  mapping: Mapping;
  /** null while the file's dates could be read both ways and nobody has said which. */
  dayFirst: boolean | null;
  createStorage: boolean;
  prefix: string;
  boxSize: string; // "" = work it out, else "10x10"
}
export interface RowResult { row: number; state: 'added' | 'duplicate' | 'failed'; note?: string }
export interface Outcome { dataset: string; batchId: Id<'transfer_batches'>; target: Target; results: RowResult[]; error?: string }

/** Rows sent per call: notebook pages are long, the rest are short. */
const PER_CALL: Record<Target, number> = { samples: 40, inventory: 100, orders: 100, equipment: 100, notebook: 5 };
const PRECHECK = 400;

const prefixFor = (file: string) => file.replace(/\.[^.]+$/, '').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'IMP';
const dayOrder = (t: SheetTable, mapping: Mapping) => {
  const cols = dateColumns(mapping).map((h) => t.headers.indexOf(h));
  return usesDayFirst(t.rows.flatMap((r) => cols.map((c) => r[c] ?? '')).filter(Boolean));
};
export const datasetName = (d: Pick<Dataset, 'name' | 'file'>) => (d.file.startsWith(d.name) ? d.file : `${d.name} (${d.file})`);


export function useTransfer(token: string | null) {
  const convex = useConvex();
  const saved = useQuery(api.dataTransfer.mappings, token ? { token } : 'skip');
  const start = useMutation(api.dataTransfer.start);
  const addRows = useMutation(api.dataTransfer.addRows);
  const finish = useMutation(api.dataTransfer.finish);
  const saveMapping = useMutation(api.dataTransfer.saveMapping);
  const undo = useMutation(api.dataTransfer.undo);

  const [source, setSource] = useState<TransferSource | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [existing, setExisting] = useState<Record<string, boolean[]>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);

  const remembered = (target: Target): Mapping | null => {
    const row = saved?.find((m) => m.source === source?.id && m.target === target);
    try { return row ? (JSON.parse(row.mapping) as Mapping) : null; } catch { return null; }
  };

  const addTables = (tables: SheetTable[]) => setDatasets((cur) => {
    const fresh = tables.filter((t) => !cur.some((d) => d.file === t.file && d.name === t.name));
    return [...cur, ...fresh.map((t): Dataset => {
      const target = t.headers === NOTE_HEADERS ? 'notebook' : guessTarget(t.headers);
      const mapping = autoMap(t.headers, target, remembered(target));
      return { ...t, key: `${t.file}|${t.name}`, target, include: true, mapping, dayFirst: dayOrder(t, mapping), createStorage: true, prefix: prefixFor(t.file), boxSize: '' };
    })];
  });
  const removeDataset = (key: string) => setDatasets((cur) => cur.filter((d) => d.key !== key));

  /** Change one file's settings. A new kind of data or new matching also re-reads which way round its dates are. */
  const change = (key: string, part: Partial<Dataset>) => setDatasets((cur) => cur.map((d) => {
    if (d.key !== key) return d;
    const next = { ...d, ...part };
    if (part.target && part.target !== d.target) next.mapping = autoMap(d.headers, part.target, remembered(part.target));
    if (next.mapping !== d.mapping && part.dayFirst === undefined) {
      const order = dayOrder(next, next.mapping);
      next.dayFirst = order === null ? d.dayFirst : order;
    }
    return next;
  }));

  const checked = useMemo<Record<string, CheckedRow[]>>(() => Object.fromEntries(datasets.filter((d) => d.include).map((d) => {
    const [rows, cols] = d.boxSize.split('x').map(Number);
    return [d.key, buildRows(d, d.target, d.mapping, { dayFirst: d.dayFirst ?? false, createStorage: d.createStorage, prefix: d.prefix.trim() || 'IMP', boxSize: cols ? { rows, cols } : undefined })];
  })), [datasets]);

  /** Asks LabOS which rows it already has. */
  const findExisting = async () => {
    const out: Record<string, boolean[]> = {};
    for (const d of datasets.filter((x) => x.include)) {
      const rows = checked[d.key].map((r) => Object.fromEntries(KEY_FIELDS[d.target].filter((k) => r.record[k] !== undefined).map((k) => [k, r.record[k]])));
      const hits: boolean[] = [];
      for (let i = 0; i < rows.length; i += PRECHECK) hits.push(...(await convex.query(api.dataTransfer.precheck, { token: token!, target: d.target, rows: rows.slice(i, i + PRECHECK) as never })));
      out[d.key] = hits;
    }
    setExisting(out);
  };

  const runImport = async () => {
    const todo = datasets.filter((d) => d.include).map((d) => ({ d, rows: checked[d.key].filter((r) => !r.problems.length) })).filter((x) => x.rows.length);
    const total = todo.reduce((n, x) => n + x.rows.length, 0);
    let done = 0;
    setProgress({ done, total });
    const all: Outcome[] = [];
    for (const { d, rows } of todo) {
      const batchId = await start({ token: token!, source: source!.name, target: d.target, file_name: datasetName(d), total_rows: checked[d.key].length });
      const out: Outcome = { dataset: d.key, batchId, target: d.target, results: [] };
      try {
        for (let i = 0; i < rows.length; i += PER_CALL[d.target]) {
          const part = rows.slice(i, i + PER_CALL[d.target]);
          const payload = part.map((r) => ({ ...r.record, row: r.row }));
          const res = await addRows({ token: token!, batch_id: batchId, [d.target]: payload } as never);
          out.results.push(...(res.results as RowResult[]));
          done += part.length;
          setProgress({ done, total });
        }
        await saveMapping({ token: token!, source: source!.id, target: d.target, mapping: JSON.stringify({ ...remembered(d.target), ...d.mapping }) }).catch(() => undefined); // only a convenience
      } catch (e) {
        out.error = errText(e);
      }
      await finish({ token: token!, batch_id: batchId });
      all.push(out);
      setOutcomes([...all]);
    }
    setProgress(null);
  };

  const undoBatch = async (batchId: Id<'transfer_batches'>): Promise<number> => {
    for (;;) {
      const r = await undo({ token: token!, batch_id: batchId });
      if (r.done) return r.kept;
    }
  };

  return { source, setSource, datasets, addTables, removeDataset, change, checked, existing, findExisting, progress, outcomes, runImport, undoBatch };
}
export type Transfer = ReturnType<typeof useTransfer>;
