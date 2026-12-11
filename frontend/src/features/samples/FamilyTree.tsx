import { useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { StatusChip } from '../../lib/sampleStatus';
import type { LabSample } from '../../lib/useLabSamples';
import { familyOf } from './family';

/** Where a sample came from and what was made from it, with a quick way to split it into aliquots. */
export default function FamilyTree({ samples, sample, onOpen }: { samples: LabSample[]; sample: LabSample; onOpen: (s: LabSample) => void }) {
  const { token } = useAuth();
  const splitM = useMutation(api.sampleCheckout.split);
  const rows = useMemo(() => familyOf(samples, sample.sampleId), [samples, sample.sampleId]);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState('4');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const made = await splitM({ token: token!, sample_id: sample.sampleId, count: Number(count), amount: amount.trim() ? Number(amount) : undefined });
      toast.success(`${made.length} made: ${made[0]}${made.length > 1 ? ` to ${made[made.length - 1]}` : ''}`);
      setOpen(false);
    } catch (err) { toast.error(errText(err)); } finally { setBusy(false); }
  };
  return (
    <section aria-label="Family" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <h4 style={{ margin: 0, fontSize: 14 }}>Family</h4>
        {rows.length > 1 && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{rows.length} samples</span>}
        <button type="button" className="btn btn-sm btn-secondary" style={{ marginLeft: 'auto' }} aria-expanded={open} onClick={() => setOpen(!open)}>Split into aliquots</button>
      </div>
      {open && (
        <form onSubmit={submit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 13, padding: 12, marginBottom: 10, borderRadius: 'var(--r-md)', background: 'var(--surface2)' }}>
          <label>Make <input className="form-input" style={{ width: 70 }} type="number" min={1} max={96} required value={count} onChange={(e) => setCount(e.target.value)} /></label>
          <label>of <input className="form-input" style={{ width: 90 }} type="number" min={0} step="any" placeholder="amount" value={amount} onChange={(e) => setAmount(e.target.value)} /> {sample.unit || 'each'}</label>
          <button className="btn btn-sm btn-primary" disabled={busy}>Split</button>
          <span style={{ flexBasis: '100%', color: 'var(--text-muted)' }}>Each gets its own ID and keeps {sample.sampleId} as its parent. {amount ? 'The amount is taken from this sample.' : 'Leave the amount empty to keep this sample’s amount as it is.'}</span>
        </form>
      )}
      {rows.length > 1 ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 240, overflowY: 'auto' }}>
          {rows.map((r) => (
            <li key={r.id} aria-current={r.self || undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', marginLeft: Math.min(r.depth, 6) * 18, borderRadius: 'var(--r-sm)', borderLeft: r.depth ? '2px solid var(--border)' : 'none', background: r.self ? 'var(--surface2)' : undefined, fontSize: 13 }}>
              {r.sample && !r.self ? <button type="button" onClick={() => onOpen(r.sample!)} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--accent)', fontWeight: 600, font: 'inherit' }}>{r.id}</button> : <strong>{r.id}</strong>}
              <span style={{ color: 'var(--text-muted)' }}>{r.sample ? [r.sample.type, `${r.sample.quantity} ${r.sample.unit}`.trim()].filter(Boolean).join(' · ') : 'Not in LabOS'}</span>
              {r.sample && <span style={{ marginLeft: 'auto' }}><StatusChip status={r.sample.status} /></span>}
            </li>
          ))}
        </ul>
      ) : <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>No parent, and nothing made from it yet.</p>}
    </section>
  );
}
