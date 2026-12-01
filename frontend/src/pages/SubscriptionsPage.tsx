import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import { errText } from '../lib/errors';
import LabBanner from '../components/LabBanner';
import { PLANS, PLAN_IDS, SUB_STATUSES, type PlanId } from '../../convex/plans';

type Row = NonNullable<ReturnType<typeof useQuery<typeof api.subscriptions.list>>>[number];

const STATUS_LOOK: Record<string, { label: string; bg: string; fg: string }> = {
  trialing: { label: 'Trial', bg: 'rgba(59,130,246,0.15)', fg: '#60a5fa' },
  active: { label: 'Active', bg: 'rgba(34,197,94,0.15)', fg: '#16a34a' },
  past_due: { label: 'Payment due', bg: 'rgba(234,179,8,0.18)', fg: '#ca8a04' },
  canceled: { label: 'Canceled', bg: 'rgba(239,68,68,0.15)', fg: '#ef4444' },
};
const toDay = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

/** Super admin only: the three plans and which plan each lab is on. */
export default function SubscriptionsPage() {
  const { token, hasRole } = useAuth();
  const rows = useQuery(api.subscriptions.list, token && hasRole('superadmin') ? { token } : 'skip');
  const [editing, setEditing] = useState<Id<'labs'> | null>(null);

  if (!hasRole('superadmin')) {
    return <div className="card" style={{ padding: 24 }}>Only a super admin can manage subscriptions.</div>;
  }

  const counts = PLAN_IDS.map(id => ({ id, n: (rows ?? []).filter(r => r.plan === id && r.status !== 'canceled').length }));
  const monthly = counts.reduce((sum, c) => sum + c.n * PLANS[c.id].price, 0);

  return (
    <div>
      <LabBanner art="lab" title="Subscriptions" subtitle="Plans for each lab. Only super admins can see and change this page." />

      {/* Plans */}
      <section aria-label="Plans" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, margin: '20px 0' }}>
        {PLAN_IDS.map(id => {
          const p = PLANS[id];
          const featured = id === 'pro';
          return (
            <div key={id} className="card" style={{ padding: 20, border: featured ? '2px solid var(--accent)' : undefined, position: 'relative' }}>
              {featured && <span style={{ position: 'absolute', top: -11, left: 16, background: 'var(--accent)', color: '#fff', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 999 }}>Most popular</span>}
              <h2 style={{ margin: 0, fontSize: 18 }}>{p.name}</h2>
              <div style={{ margin: '6px 0 12px' }}><span style={{ fontSize: 32, fontWeight: 800 }}>${p.price}</span><span style={{ color: 'var(--text-muted)' }}> / lab / month</span></div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>{p.features.map(f => <li key={f}>{f}</li>)}</ul>
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>Hubs: {p.hubs.join(', ')}</div>
              <div style={{ marginTop: 6, fontSize: 12, fontWeight: 700 }}>{counts.find(c => c.id === id)?.n ?? 0} lab(s) on this plan</div>
            </div>
          );
        })}
      </section>

      <div className="card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 14 }}>
        <span><strong>{rows?.length ?? 0}</strong> labs</span>
        <span><strong>{(rows ?? []).filter(r => !r.plan).length}</strong> without a plan (all hubs open)</span>
        <span>Expected monthly: <strong>${monthly.toLocaleString()}</strong></span>
      </div>

      {/* Labs */}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="stack-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'var(--surface2)', textAlign: 'left' }}>
              {['Lab', 'PI', 'Plan', 'Status', 'People / seats', 'Renews', ''].map(h => <th key={h} style={{ padding: 12 }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows === undefined && <tr><td colSpan={7} style={{ padding: 20 }}>Loading…</td></tr>}
            {rows?.map(r => editing === r.lab_id
              ? <EditRow key={r.lab_id} row={r} token={token!} onDone={() => setEditing(null)} />
              : (
                <tr key={r.lab_id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td data-label="Lab" style={{ padding: 12, fontWeight: 600 }}>{r.lab_name}</td>
                  <td data-label="PI" style={{ padding: 12 }}>{r.pi ?? '—'}</td>
                  <td data-label="Plan" style={{ padding: 12 }}>{r.plan ? `${PLANS[r.plan as PlanId].name} ($${PLANS[r.plan as PlanId].price})` : <span style={{ color: 'var(--text-muted)' }}>No plan</span>}</td>
                  <td data-label="Status" style={{ padding: 12 }}>
                    {r.status ? <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: STATUS_LOOK[r.status]?.bg, color: STATUS_LOOK[r.status]?.fg }}>{STATUS_LOOK[r.status]?.label ?? r.status}</span> : '—'}
                  </td>
                  <td data-label="People / seats" style={{ padding: 12, color: r.seats !== null && r.people > r.seats ? 'var(--bad-text)' : undefined, fontWeight: r.seats !== null && r.people > r.seats ? 700 : undefined }}>
                    {r.people} / {r.seats ?? '∞'}{r.seats !== null && r.people > r.seats ? ' (over)' : ''}
                  </td>
                  <td data-label="Renews" style={{ padding: 12 }}>{toDay(r.current_period_end) || '—'}</td>
                  <td data-label="" className="stack-actions" style={{ padding: 12, textAlign: 'right' }}>
                    <button className="btn btn-sm btn-secondary" onClick={() => setEditing(r.lab_id)}>{r.plan ? 'Change' : 'Set plan'}</button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 12 }}>
        Labs without a plan keep every hub, so nobody is locked out before you assign one. A canceled lab can sign in but can't open any hub.
        Payments are recorded here by hand for now; automatic card billing can be added once the LabOS domain and Stripe products are set up.
      </p>
    </div>
  );
}

function EditRow({ row, token, onDone }: { row: Row; token: string; onDone: () => void }) {
  const save = useMutation(api.subscriptions.set);
  const clear = useMutation(api.subscriptions.clear);
  const [plan, setPlan] = useState<PlanId>((row.plan as PlanId) ?? 'basic');
  const [status, setStatus] = useState(row.status ?? 'active');
  const [seats, setSeats] = useState(row.seats !== null && row.plan && row.seats !== PLANS[row.plan as PlanId].seats ? String(row.seats) : '');
  const [renews, setRenews] = useState(toDay(row.current_period_end));
  const [notes, setNotes] = useState(row.notes);
  const [busy, setBusy] = useState(false);
  const box: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

  const submit = async () => {
    setBusy(true);
    try {
      await save({ token, lab_id: row.lab_id, plan, status, seats: seats.trim() ? Number(seats) : null,
        current_period_end: renews ? new Date(`${renews}T00:00:00`).getTime() : null, notes });
      toast.success(`${row.lab_name}: ${PLANS[plan].name} (${status})`);
      onDone();
    } catch (e) { toast.error(errText(e)); setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Remove the plan from ${row.lab_name}? The lab goes back to having every hub open.`)) return;
    try { await clear({ token, lab_id: row.lab_id }); onDone(); } catch (e) { toast.error(errText(e)); }
  };

  return (
    <tr style={{ borderTop: '1px solid var(--border)', background: 'var(--surface2)' }}>
      <td colSpan={7} style={{ padding: 16 }}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>{row.lab_name}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
          <label style={{ fontSize: 12 }}>Plan
            <select style={box} value={plan} onChange={e => setPlan(e.target.value as PlanId)}>
              {PLAN_IDS.map(id => <option key={id} value={id}>{PLANS[id].name} (${PLANS[id].price}/mo)</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12 }}>Status
            <select style={box} value={status} onChange={e => setStatus(e.target.value)}>
              {SUB_STATUSES.map(s => <option key={s} value={s}>{STATUS_LOOK[s].label}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12 }}>Seats (blank = plan default: {PLANS[plan].seats ?? 'unlimited'})
            <input style={box} type="number" min={1} max={10000} value={seats} onChange={e => setSeats(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>Renews / ends on
            <input style={box} type="date" value={renews} onChange={e => setRenews(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, gridColumn: '1 / -1' }}>Notes (invoice number, contact…)
            <input style={box} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} />
          </label>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
          <button className="btn btn-secondary btn-sm" onClick={onDone}>Cancel</button>
          {row.plan && <button className="btn btn-sm" style={{ marginLeft: 'auto', color: 'var(--bad-text)' }} onClick={remove}>Remove plan</button>}
        </div>
      </td>
    </tr>
  );
}
