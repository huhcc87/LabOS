import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { csvCell, downloadText } from '../cart/cartExport';

/** For a freezer that is failing: what is inside, box by box, and where there is room to move it. */
export default function AtRisk({ freezerId }: { freezerId: Id<'freezers'> }) {
  const { token } = useAuth();
  const risk = useQuery(api.alertRules.atRisk, token ? { token, freezer_id: freezerId } : 'skip');
  if (!risk) return <p style={{ color: 'var(--text-muted)' }}>Loading…</p>;
  const csv = () => downloadText(`${risk.freezer} samples.csv`, [['Place', 'Sample', 'Type', 'Owner', 'Amount'], ...risk.samples.map((s) => [s.place, s.id, s.type, s.owner, s.volume])].map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
  return (
    <section aria-label={`Samples in ${risk.freezer}`} style={{ flexBasis: '100%', padding: 14, borderRadius: 'var(--r-lg)', background: 'var(--surface2)', fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <strong>{risk.samples.length ? `${risk.samples.length} in ${risk.freezer}` : `Nothing is recorded in ${risk.freezer}`}</strong>
        {risk.samples.length > 0 && <button type="button" className="btn btn-sm btn-secondary" style={{ marginLeft: 'auto' }} onClick={csv}>Download the list</button>}
      </div>
      <p style={{ margin: '0 0 8px' }}>{risk.backups.length ? `Room to move them: ${risk.backups.map((b) => `${b.name} (${b.temperature} °C, ${b.free} free)`).join(', ')}.` : 'No other freezer at a similar temperature has free positions in LabOS.'}</p>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 280, overflowY: 'auto' }}>
        {risk.samples.map((s, n) => <li key={`${s.place}${n}`} style={{ padding: '5px 0', borderTop: '1px solid var(--border)' }}><strong>{s.id}</strong> <span style={{ color: 'var(--text-muted)' }}>{[s.place, s.type, s.owner, s.volume].filter(Boolean).join(' · ')}</span></li>)}
      </ul>
    </section>
  );
}
