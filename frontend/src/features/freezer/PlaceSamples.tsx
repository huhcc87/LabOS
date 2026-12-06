import { useMemo, useState } from 'react';
import type { LabSample } from '../../lib/useLabSamples';

/** Samples that are collected but not in a freezer position yet. */
const WAITING = ['collected', 'processing'];
export const waitingSamples = (samples: LabSample[]) => samples.filter(s => WAITING.includes(s.status));

export type FillOrder = 'rows' | 'cols';
const letter = (n: number) => String.fromCharCode(65 + n);
export const posName = (key: string) => { const [r, c] = key.split(':').map(Number); return `${letter(r)}${c + 1}`; };

/** Well keys ("row:col") in the order samples go in: A1, A2 … (rows) or A1, B1 … (columns). */
export function orderWells(keys: Iterable<string>, order: FillOrder): string[] {
  return [...keys].map(k => k.split(':').map(Number) as [number, number])
    .sort((a, b) => order === 'rows' ? a[0] - b[0] || a[1] - b[1] : a[1] - b[1] || a[0] - b[0])
    .map(([r, c]) => `${r}:${c}`);
}

/**
 * The "waiting for the freezer" tray: tick samples, select wells in the box (drag across them,
 * or "Pick next empty wells"), then place them in order with one click.
 */
export default function PlaceSamples({ samples, boxName, selectedWells, emptyWells, order, setOrder, selecting, setSelecting, setWells, onPlace }: {
  samples: LabSample[];
  boxName?: string;
  selectedWells: string[];        // already in fill order
  emptyWells: string[];           // all empty wells of the open box, in fill order
  order: FillOrder; setOrder: (o: FillOrder) => void;
  selecting: boolean; setSelecting: (on: boolean) => void;
  setWells: (keys: string[]) => void;
  onPlace: (pairs: { sample: LabSample; well: string }[]) => Promise<void>;
}) {
  const waiting = useMemo(() => waitingSamples(samples), [samples]);
  const [picked, setPicked] = useState<string[]>([]); // sample ids, in the order they will go in
  const [busy, setBusy] = useState(false);
  const chosen = picked.map(id => waiting.find(s => s.id === id)).filter((s): s is LabSample => !!s);
  if (!waiting.length) return null;

  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const allOn = chosen.length === waiting.length;
  const n = Math.min(chosen.length, selectedWells.length);
  const pairs = chosen.slice(0, n).map((sample, i) => ({ sample, well: selectedWells[i] }));

  const place = async () => {
    setBusy(true);
    try { await onPlace(pairs); setPicked(p => p.filter(id => !pairs.some(x => x.sample.id === id))); setWells([]); }
    finally { setBusy(false); }
  };

  return (
    <div className="card" style={{ padding: 16, marginBottom: 16, border: '1px solid var(--accent)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <strong>{waiting.length} sample{waiting.length > 1 ? 's' : ''} waiting for the freezer</strong>
        <button className="btn btn-sm btn-secondary" onClick={() => setPicked(allOn ? [] : waiting.map(s => s.id))}>{allOn ? 'Clear' : 'Select all'}</button>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{chosen.length} selected · they go in the order you tick them</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
        {waiting.map(s => {
          const i = picked.indexOf(s.id);
          return (
            <button key={s.id} onClick={() => toggle(s.id)} aria-pressed={i >= 0}
              className={`btn btn-sm ${i >= 0 ? 'btn-primary' : 'btn-secondary'}`} title={`${s.type} · ${s.owner} · ${s.quantity} ${s.unit}`}>
              {i >= 0 && <span style={{ opacity: 0.8, marginRight: 4 }}>{i + 1}.</span>}{s.sampleId}
              <span style={{ opacity: 0.7, marginLeft: 4 }}>{s.type}</span>
            </button>
          );
        })}
      </div>

      {!boxName ? (
        <p style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>Open a box below to choose where they go.</p>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <span style={{ fontSize: 13 }}>Into <strong>{boxName}</strong>:</span>
          <button className={`btn btn-sm ${selecting ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSelecting(!selecting)}
            title="Then click or drag across empty wells in the box">{selecting ? 'Selecting wells… (drag across the box)' : 'Select wells'}</button>
          <button className="btn btn-sm btn-secondary" disabled={!chosen.length}
            onClick={() => { setWells(emptyWells.slice(0, chosen.length)); setSelecting(true); }}>
            Pick next {chosen.length || ''} empty wells
          </button>
          {selectedWells.length > 0 && <button className="btn btn-sm btn-secondary" onClick={() => setWells([])}>Clear wells</button>}
          <label style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            Fill
            <select className="form-select" style={{ width: 'auto' }} value={order} onChange={e => setOrder(e.target.value as FillOrder)}>
              <option value="rows">across rows (A1, A2, A3…)</option>
              <option value="cols">down columns (A1, B1, C1…)</option>
            </select>
          </label>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{selectedWells.length} well{selectedWells.length === 1 ? '' : 's'} selected</span>
          <button className="btn btn-sm btn-primary" style={{ marginLeft: 'auto' }} disabled={!n || busy} onClick={place}>
            {busy ? 'Placing…' : n ? `Place ${n} sample${n > 1 ? 's' : ''}` : 'Place samples'}
          </button>
          {n > 0 && (
            <div style={{ flexBasis: '100%', fontSize: 12, color: 'var(--text-muted)' }}>
              {pairs.slice(0, 12).map(p => `${p.sample.sampleId} → ${posName(p.well)}`).join(' · ')}{pairs.length > 12 ? ` · and ${pairs.length - 12} more` : ''}
              {chosen.length !== selectedWells.length && ` (${chosen.length} samples, ${selectedWells.length} wells: placing ${n})`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
