import { useMemo, useState } from 'react';
import { Modal } from '../freezer/dialogs';

export interface PlannedRow { sampleId: string; date: string; time: string }
export interface PlanValues {
  projectId: string; type: string; owner: string; quantity: string; unit: string; method: string; rows: PlannedRow[];
}

const DAY = 86_400_000;
const pad = (n: number, w: number) => String(n).padStart(w, '0');
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;

/**
 * Plan many samples in one go, e.g. 20 blood draws on different days, all in the same project.
 * Each becomes a "not collected" sample; it is marked collected later, and then waits for the freezer.
 */
export default function PlanSeriesDialog({ projects, existingIds, defaultProjectId, defaultOwner, typeOptions, createProject, onCreate, onClose }: {
  projects: { _id: string; name: string }[];
  existingIds: string[];
  defaultProjectId: string;
  defaultOwner: string;
  typeOptions: string[];
  createProject: (name: string) => Promise<string>;
  onCreate: (v: PlanValues) => Promise<void>;
  onClose: () => void;
}) {
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [type, setType] = useState('');
  const [owner, setOwner] = useState(defaultOwner);
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('mL');
  const [method, setMethod] = useState('');
  const [prefix, setPrefix] = useState('');
  const [start, setStart] = useState(1);
  const [count, setCount] = useState(10);
  const [first, setFirst] = useState(isoDate(new Date()));
  const [every, setEvery] = useState(1);
  const [time, setTime] = useState('09:00');
  const [edits, setEdits] = useState<Record<number, Partial<PlannedRow>>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const n = Math.max(1, Math.min(200, count || 1));
  const width = Math.max(2, String(start + n - 1).length);
  const rows: PlannedRow[] = useMemo(() => Array.from({ length: n }, (_, i) => {
    const base = new Date(`${first}T00:00:00`);
    const auto = { sampleId: `${prefix}${pad(start + i, width)}`, date: isoDate(new Date(base.getTime() + i * Math.max(0, every) * DAY)), time };
    return { ...auto, ...edits[i] };
  }), [n, prefix, start, width, first, every, time, edits]);

  const taken = new Set(existingIds.map(x => x.toLowerCase()));
  const clash = rows.find((r, i) => taken.has(r.sampleId.toLowerCase()) || rows.findIndex(x => x.sampleId.toLowerCase() === r.sampleId.toLowerCase()) !== i);
  const edit = (i: number, k: keyof PlannedRow, v: string) => setEdits(e => ({ ...e, [i]: { ...e[i], [k]: v } }));

  const submit = async () => {
    setError('');
    if (!type.trim()) return setError('Choose the sample type.');
    if (!prefix.trim()) return setError('Enter an ID prefix, for example BRCA_UPN.');
    if (rows.some(r => !r.sampleId.trim() || !r.date)) return setError('Every row needs a sample ID and a date.');
    if (clash) return setError(`Sample ID ${clash.sampleId} is already used. Change the prefix or start number.`);
    setBusy(true);
    try { await onCreate({ projectId, type: type.trim(), owner: owner.trim(), quantity: quantity.trim(), unit, method: method.trim(), rows }); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const field = { display: 'flex', flexDirection: 'column' as const, gap: 4, fontSize: 13, fontWeight: 600 };
  return (
    <Modal title="Plan samples on several dates" onClose={onClose} width={760}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <label style={field}>Project
          <select className="form-select" value={projectId} onChange={async e => {
            if (e.target.value !== '__new__') { setProjectId(e.target.value); return; }
            const name = window.prompt('New project name')?.trim();
            if (!name) return;
            try { setProjectId(await createProject(name)); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
          }}>
            <option value="">No project</option>
            {projects.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
            <option value="__new__">+ New project…</option>
          </select>
        </label>
        <label style={field}>Sample type
          <input className="form-input" list="plan-types" value={type} onChange={e => setType(e.target.value)} placeholder="Plasma" />
          <datalist id="plan-types">{typeOptions.map(t => <option key={t} value={t} />)}</datalist>
        </label>
        <label style={field}>Owner<input className="form-input" value={owner} onChange={e => setOwner(e.target.value)} /></label>
        <label style={field}>Amount each
          <span style={{ display: 'flex', gap: 6 }}>
            <input className="form-input" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="5" style={{ flex: 1 }} />
            <select className="form-select" value={unit} onChange={e => setUnit(e.target.value)} style={{ width: 80 }}>
              {['mL', 'µL', 'mg', 'g', 'cells', 'vials', 'tubes'].map(u => <option key={u}>{u}</option>)}
            </select>
          </span>
        </label>
        <label style={field}>How collected<input className="form-input" value={method} onChange={e => setMethod(e.target.value)} placeholder="Venipuncture (blood draw)" /></label>
        <label style={field}>ID prefix<input className="form-input" value={prefix} onChange={e => setPrefix(e.target.value)} placeholder="BRCA_UPN" /></label>
        <label style={field}>First number<input type="number" min={0} className="form-input" value={start} onChange={e => setStart(Number(e.target.value))} /></label>
        <label style={field}>How many samples<input type="number" min={1} max={200} className="form-input" value={count} onChange={e => { setCount(Number(e.target.value)); setEdits({}); }} /></label>
        <label style={field}>First date<input type="date" className="form-input" value={first} onChange={e => setFirst(e.target.value)} /></label>
        <label style={field}>Every … days
          <input type="number" min={0} className="form-input" value={every} onChange={e => setEvery(Number(e.target.value))} title="0 = all on the same day" />
        </label>
        <label style={field}>Time<input type="time" className="form-input" value={time} onChange={e => setTime(e.target.value)} /></label>
      </div>

      <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '14px 0 6px' }}>
        Check the list. You can change any ID, date or time below before creating.
      </p>
      <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--r-md)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: 'var(--surface2)', textAlign: 'left' }}><th style={{ padding: 6 }}>#</th><th>Sample ID</th><th>Date</th><th>Time</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} style={{ borderTop: '1px solid var(--border)' }}>
                <td style={{ padding: '4px 6px', color: 'var(--text-muted)' }}>{i + 1}</td>
                <td><input className="form-input" style={{ padding: '4px 8px', borderColor: taken.has(r.sampleId.toLowerCase()) ? 'var(--bad-text)' : undefined }} value={r.sampleId} onChange={e => edit(i, 'sampleId', e.target.value)} aria-label={`Sample ID ${i + 1}`} /></td>
                <td><input type="date" className="form-input" style={{ padding: '4px 8px' }} value={r.date} onChange={e => edit(i, 'date', e.target.value)} aria-label={`Date ${i + 1}`} /></td>
                <td><input type="time" className="form-input" style={{ padding: '4px 8px' }} value={r.time} onChange={e => edit(i, 'time', e.target.value)} aria-label={`Time ${i + 1}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error && <p role="alert" style={{ color: 'var(--bad-text)', fontSize: 13, margin: '10px 0 0' }}>{error}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? 'Creating…' : `Create ${rows.length} planned sample${rows.length > 1 ? 's' : ''}`}</button>
      </div>
    </Modal>
  );
}
