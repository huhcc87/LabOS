import { useEffect, useState } from 'react';
import { freezerDue, type LabSample } from '../lib/useLabSamples';

/**
 * "Put in the freezer" reminder, shared by the Samples page and the Freezer / Biobank page.
 * Both read the same sample records, so they always agree; storing a sample in a freezer
 * position marks it stored and the reminder disappears.
 */
export default function FreezerReminders({ samples, onOpen }: { samples: LabSample[]; onOpen?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const due = freezerDue(samples, now);
  if (!due.length) return null;
  const overdue = due.some(d => d.overdue);
  return (
    <div role="alert" style={{
      marginBottom: 16, padding: '12px 16px', borderRadius: 'var(--r-lg)',
      background: overdue ? 'var(--bad-bg)' : 'var(--warn-bg)', color: overdue ? 'var(--bad-text)' : 'var(--warn-text)',
      border: `1px solid ${overdue ? 'var(--bad-text)' : 'var(--warn-text)'}`,
    }}>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>
        {overdue ? '!! ' : '! '}{due.length} sample{due.length > 1 ? 's' : ''} {overdue ? 'should already be' : 'to go'} in the freezer
        {onOpen && <button className="btn btn-sm btn-secondary" style={{ marginLeft: 12 }} onClick={onOpen}>Open Freezer / Biobank</button>}
      </div>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
        {due.slice(0, 6).map(({ s, at, overdue: o }) => (
          <li key={s.id}>
            <strong>{s.sampleId}</strong> ({s.type || 'sample'}) {o ? 'was due' : 'due'} {new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
          </li>
        ))}
        {due.length > 6 && <li>and {due.length - 6} more</li>}
      </ul>
    </div>
  );
}
