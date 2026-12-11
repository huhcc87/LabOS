import { useState } from 'react';
import { toDay } from '../../lib/day';
import { downloadText } from '../cart/cartExport';
import { CUSTOM, FIELDS, SKIP, TARGETS, dateColumns, parseDay, placeText, type CheckedRow, type ImportRecord, type Target } from './mapping';
import { datasetName, type Dataset, type Transfer } from './useTransfer';
import { rowsCsv } from './report';

/** Pick which file you are looking at, when there is more than one. */
function FileTabs({ list, at, onPick }: { list: Dataset[]; at: string; onPick: (key: string) => void }) {
  if (list.length < 2) return null;
  return (
    <div className="tw-files" role="group" aria-label="Files">
      {list.map((d) => <button key={d.key} type="button" className="tw-file" aria-pressed={d.key === at} onClick={() => onPick(d.key)} style={d.include ? undefined : { textDecoration: 'line-through' }}>{d.name}</button>)}
    </div>
  );
}

const firstSlashDate = (d: Dataset): string => {
  const cols = dateColumns(d.mapping).map((h) => d.headers.indexOf(h));
  return d.rows.flatMap((r) => cols.map((c) => r[c] ?? '')).find((v) => /^\d{1,2}[/.-]\d{1,2}[/.-]/.test(v) && parseDay(v, true) !== parseDay(v, false)) ?? '';
};
const longDay = (text: string, dayFirst: boolean) => { const t = parseDay(text, dayFirst); return t ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) : 'not a date'; };

interface StepProps { t: Transfer; onBack: () => void; onNext: () => void }

export function MatchStep({ t, busy, onBack, onNext }: StepProps & { busy: boolean }) {
  const [at, setAt] = useState(t.datasets[0]?.key ?? '');
  const d = t.datasets.find((x) => x.key === at) ?? t.datasets[0];
  if (!d) return null;
  const set = (part: Partial<Dataset>) => t.change(d.key, part);
  const used = new Set(Object.values(d.mapping));
  const example = firstSlashDate(d);
  const unsure = t.datasets.find((x) => x.include && x.dayFirst === null);
  const matched = d.headers.filter((h) => ![CUSTOM, SKIP].includes(d.mapping[h])).length;
  const none = !t.datasets.some((x) => x.include);
  return (
    <>
      <FileTabs list={t.datasets} at={d.key} onPick={setAt} />
      <div className="tw-options" style={{ marginTop: 0 }}>
        <label><span>What is in this file?</span>
          <select className="form-select" value={d.target} onChange={(e) => set({ target: e.target.value as Target })}>
            {TARGETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
          <small className="tw-note">{TARGETS.find((x) => x.key === d.target)!.about}</small>
        </label>
        {t.datasets.length > 1 && <label className="tw-check" style={{ alignSelf: 'center' }}><input type="checkbox" checked={d.include} onChange={(e) => set({ include: e.target.checked })} /> Bring this file in</label>}
      </div>

      {d.dayFirst === null && example && (
        <div className="tw-ask" role="group" aria-label="Date order">
          <strong>How should {example} be read?</strong> The dates in this file work both ways.
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => set({ dayFirst: false })}>{longDay(example, false)}</button>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => set({ dayFirst: true })}>{longDay(example, true)}</button>
          </div>
        </div>
      )}

      <p className="tw-note" style={{ margin: '0 0 10px' }}>{matched} of {d.headers.length} columns matched. The rest are kept as extra fields, so nothing is lost. Change any you like.</p>
      <div className="tw-scroll">
        <table className="tw-table">
          <thead><tr><th>Column in your file</th><th className="tw-eg">Examples</th><th>Becomes in LabOS</th></tr></thead>
          <tbody>
            {d.headers.map((h, i) => {
              const now = d.mapping[h];
              const eg = [...new Set(d.rows.slice(0, 200).map((r) => r[i]).filter(Boolean))].slice(0, 3).map((x) => (x.length > 40 ? `${x.slice(0, 40)}…` : x)).join(' · ');
              return (
                <tr key={h} className={now === CUSTOM || now === SKIP ? 'tw-extra' : undefined}>
                  <td><strong>{h}</strong></td>
                  <td className="tw-eg">{eg || 'Empty'}</td>
                  <td>
                    <select className="form-select" aria-label={`What ${h} becomes`} value={now} onChange={(e) => set({ mapping: { ...d.mapping, [h]: e.target.value } })}>
                      <option value={CUSTOM}>Keep as extra field</option>
                      <option value={SKIP}>Leave out</option>
                      <optgroup label="LabOS fields">
                        {FIELDS[d.target].map((f) => <option key={f.key} value={f.key} disabled={used.has(f.key) && now !== f.key}>{f.label}</option>)}
                      </optgroup>
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {d.target === 'samples' && (
        <div className="tw-options">
          <label className="tw-check"><input type="checkbox" checked={d.createStorage} onChange={(e) => set({ createStorage: e.target.checked })} /> Make the freezers, racks and boxes that LabOS does not have yet, and put each sample in its position</label>
          {d.createStorage && (
            <label><span>Size of new boxes</span>
              <select className="form-select" value={d.boxSize} onChange={(e) => set({ boxSize: e.target.value })}>
                <option value="">Work it out from the positions</option>
                {['5x5', '8x12', '9x9', '10x10', '12x8', '13x13', '16x24'].map((s) => <option key={s} value={s}>{s.replace('x', ' rows by ')} columns</option>)}
              </select>
            </label>
          )}
          <label><span>Start of IDs for samples without one</span>
            <input className="form-input" value={d.prefix} maxLength={12} onChange={(e) => set({ prefix: e.target.value })} />
            <small className="tw-note">Example: {d.prefix || 'IMP'}-0001</small>
          </label>
        </div>
      )}
      {d.target === 'inventory' && !used.has('quantity') && <p className="tw-note" style={{ marginTop: 12 }}>No column holds the amount in stock, so every item starts at 1.</p>}

      <div className="tw-actions">
        <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
        {unsure && <span className="tw-warn" style={{ fontSize: 13 }}>Answer the date question{t.datasets.length > 1 ? ` for ${unsure.name}` : ''} to go on.</span>}
        <button type="button" className="btn btn-primary" disabled={busy || !!unsure || none} onClick={onNext}>{busy ? 'Checking…' : 'Next: check'}</button>
      </div>
    </>
  );
}

const show = (v: unknown, key: string): string =>
  v === undefined || v === '' ? '' : typeof v === 'number' && /(_at|date|collected|expires|calibrat)/.test(key) ? toDay(v) : String(v);

/** A few columns per kind of data, enough to see that the matching is right. */
const PREVIEW: Record<Target, [string, (r: ImportRecord) => string][]> = {
  samples: [['Sample ID', (r) => show(r.sample_id, '')], ['Name', (r) => show(r.name, '')], ['Type', (r) => show(r.type, '')], ['Amount', (r) => `${show(r.quantity, '')} ${show(r.unit, '')}`.trim()],
    ['Where', (r) => (r.place ? placeText({ ...r.place, position: r.place.row !== undefined ? `${String.fromCharCode(65 + r.place.row)}${r.place.col! + 1}` : r.place.index ? String(r.place.index) : undefined }) : show(r.location, ''))]],
  inventory: [['Item', (r) => show(r.name, '')], ['Catalog', (r) => show(r.catalog_number, '')], ['Supplier', (r) => show(r.supplier, '')], ['In stock', (r) => `${show(r.quantity, '')} ${show(r.unit, '')}`.trim()], ['Expires', (r) => show(r.expiry_date, 'expiry_date')]],
  orders: [['Item', (r) => show(r.name, '')], ['Supplier', (r) => show(r.supplier, '')], ['Quantity', (r) => show(r.quantity, '')], ['Price each', (r) => show(r.unit_price, '')], ['Status', (r) => show(r.status, '')], ['Requested', (r) => show(r.requested_at, 'requested_at')]],
  equipment: [['Name', (r) => show(r.name, '')], ['Model', (r) => show(r.model, '')], ['Serial', (r) => show(r.serial_number, '')], ['Next calibration', (r) => show(r.next_calibration, 'next_calibration')]],
  notebook: [['Title', (r) => show(r.title, '')], ['Text', (r) => show(r.content, '').slice(0, 120)], ['Date', (r) => show(r.date, 'date')]],
};

export function CheckStep({ t, onBack, onNext }: StepProps) {
  const list = t.datasets.filter((d) => d.include);
  const [at, setAt] = useState(list[0]?.key ?? '');
  const d = list.find((x) => x.key === at) ?? list[0];
  const split = (key: string) => {
    const rows = t.checked[key].map((r, i) => ({ ...r, exists: !!t.existing[key]?.[i] }));
    return { rows, bad: rows.filter((r) => r.problems.length), have: rows.filter((r) => !r.problems.length && r.exists), ready: rows.filter((r) => !r.problems.length && !r.exists) };
  };
  const mine = split(d.key);
  const warned = mine.ready.filter((r) => r.warnings.length);
  const total = list.reduce((n, x) => n + split(x.key).ready.length, 0);
  const freezers = new Set(mine.ready.map((r) => r.record.place?.freezer.toLowerCase()).filter(Boolean)).size;
  const boxes = new Set(mine.ready.map((r) => r.record.place && placeText({ ...r.record.place, position: undefined }).toLowerCase()).filter(Boolean)).size;
  const columns = PREVIEW[d.target];
  const attention: CheckedRow[] = [...mine.bad, ...warned];
  return (
    <>
      <FileTabs list={list} at={d.key} onPick={setAt} />
      <div className="tw-counts">
        <div><b className="tw-ok">{mine.ready.length.toLocaleString()}</b><span>ready to bring in</span></div>
        <div><b>{mine.have.length.toLocaleString()}</b><span>already in LabOS, will be left alone</span></div>
        <div><b className={mine.bad.length ? 'tw-bad' : undefined}>{mine.bad.length.toLocaleString()}</b><span>can’t be brought in</span></div>
        {d.target === 'samples' && boxes > 0 && <div><b>{boxes}</b><span>{boxes === 1 ? 'box' : 'boxes'} in {freezers} {freezers === 1 ? 'freezer' : 'freezers'}</span></div>}
      </div>

      {attention.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', marginBottom: 8 }}>
            <h3 style={{ fontSize: 15 }}>Please look at these</h3>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => downloadText('rows-to-check.csv', rowsCsv(d, attention.map((r) => ({ row: r.row, note: [...r.problems, ...r.warnings].join('; ') }))))}>Download these rows</button>
          </div>
          <div className="tw-scroll" style={{ maxHeight: '22vh', marginBottom: 18 }}>
            <table className="tw-table">
              <thead><tr><th>Row</th><th>What</th><th>What LabOS will do</th></tr></thead>
              <tbody>
                {attention.slice(0, 200).map((r, i) => (
                  <tr key={`${r.row}-${i}`}><td>{r.row}</td><td className={r.problems.length ? 'tw-bad' : 'tw-warn'}>{[...r.problems, ...r.warnings].join('. ')}</td><td>{r.problems.length ? 'Not brought in' : 'Brought in'}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {attention.length > 200 && <p className="tw-note">Showing 200 of {attention.length}. Download the rows to see them all.</p>}
        </>
      )}

      {mine.ready.length > 0 && (
        <>
          <h3 style={{ fontSize: 15, marginBottom: 8 }}>How the first rows will look</h3>
          <div className="tw-scroll" style={{ maxHeight: '26vh' }}>
            <table className="tw-table">
              <thead><tr>{columns.map(([h]) => <th key={h}>{h}</th>)}<th>Extra fields</th></tr></thead>
              <tbody>{mine.ready.slice(0, 8).map((r, i) => <tr key={i}>{columns.map(([h, get]) => <td key={h}>{get(r.record)}</td>)}<td className="tw-note">{r.record.custom_fields?.map((c) => `${c.label}: ${c.value}`).join(' · ')}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}

      <div className="tw-actions">
        <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
        <span className="tw-note">{list.length > 1 ? `${list.map(datasetName).length} files` : 'Nothing has been saved yet.'}</span>
        <button type="button" className="btn btn-primary" disabled={!total} onClick={onNext}>Bring in {total.toLocaleString()} {total === 1 ? 'record' : 'records'}</button>
      </div>
    </>
  );
}
