import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import { errText } from '../lib/errors';
import LabBanner from '../components/LabBanner';
import { PLANS, PLAN_IDS, SUB_STATUSES, EXTRA_SEAT_PRICE, TRIAL_DAYS, type PlanId } from '../../convex/plans';

type Row = NonNullable<ReturnType<typeof useQuery<typeof api.subscriptions.list>>>[number];

const STATUS_LOOK: Record<string, { label: string; bg: string; fg: string }> = {
  trialing: { label: 'Trial', bg: 'rgba(59,130,246,0.15)', fg: '#60a5fa' },
  active: { label: 'Active', bg: 'rgba(34,197,94,0.15)', fg: '#16a34a' },
  past_due: { label: 'Payment due', bg: 'rgba(234,179,8,0.18)', fg: '#ca8a04' },
  canceled: { label: 'Canceled', bg: 'rgba(239,68,68,0.15)', fg: '#ef4444' },
};
const toDay = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const money = (n: number) => `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** Super admin only: revenue, requests, the three plans and which plan each lab is on. */
export default function SubscriptionsPage() {
  const { token, hasRole } = useAuth();
  const on = !!token && hasRole('superadmin');
  const rows = useQuery(api.subscriptions.list, on ? { token } : 'skip');
  const stats = useQuery(api.subscriptions.stats, on ? { token } : 'skip');
  const requests = useQuery(api.subscriptions.pendingRequests, on ? { token } : 'skip');
  const answer = useMutation(api.subscriptions.answerRequest);
  const [editing, setEditing] = useState<Id<'labs'> | null>(null);
  const [history, setHistory] = useState<Id<'labs'> | null>(null);

  if (!hasRole('superadmin')) return <div className="card" style={{ padding: 24 }}>Only a super admin can manage subscriptions.</div>;

  const tile = (label: string, value: string | number, hint?: string, bad?: boolean) => (
    <div className="card" style={{ padding: 16, minWidth: 150, flex: 1 }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color: bad ? 'var(--bad-text)' : undefined }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{hint}</div>}
    </div>
  );

  return (
    <div>
      <LabBanner art="lab" title="Subscriptions" subtitle="Plans for each lab. Only super admins can see and change this page." />

      {/* Revenue dashboard */}
      <section aria-label="Revenue" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, margin: '20px 0 12px' }}>
        {tile('Monthly revenue', stats ? money(stats.mrr) : '…', stats ? `${money(stats.arr)} a year` : undefined)}
        {tile('Labs', stats?.labs ?? '…', stats ? `${stats.noPlan} without a plan` : undefined)}
        {tile('On trial', stats?.trialing ?? '…', stats ? `${stats.trialsEndingSoon} ending within 7 days` : undefined)}
        {tile('Payment due', stats?.pastDue ?? '…', undefined, !!stats?.pastDue)}
        {tile('Last 30 days', stats ? `${stats.convertedLast30} paid · ${stats.canceledLast30} left` : '…', 'trials turned paid · cancellations')}
      </section>

      {/* Plan requests */}
      {!!requests?.length && (
        <section aria-label="Plan requests" className="card" style={{ padding: 16, marginBottom: 16, borderLeft: '4px solid var(--accent)' }}>
          <strong>{requests.length} plan request{requests.length > 1 ? 's' : ''} waiting</strong>
          <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'grid', gap: 8 }}>
            {requests.map(r => (
              <li key={r.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', fontSize: 13 }}>
                <span><strong>{r.lab_name}</strong> ({r.by}) asked for <strong>{PLANS[r.plan as PlanId]?.name ?? r.plan}</strong>{r.note ? ` — “${r.note}”` : ''}</span>
                <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
                  <button className="btn btn-sm btn-primary" onClick={() => setEditing(r.lab_id)}>Set the plan</button>
                  <button className="btn btn-sm btn-secondary" onClick={() => answer({ token: token!, id: r.id, status: 'done' }).catch(e => toast.error(errText(e)))}>Mark done</button>
                  <button className="btn btn-sm btn-secondary" onClick={() => answer({ token: token!, id: r.id, status: 'declined' }).catch(e => toast.error(errText(e)))}>Decline</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Plans */}
      <section aria-label="Plans" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, margin: '8px 0 20px' }}>
        {PLAN_IDS.map(id => {
          const p = PLANS[id];
          return (
            <div key={id} className="card" style={{ padding: 20, border: id === 'pro' ? '2px solid var(--accent)' : undefined, position: 'relative' }}>
              {id === 'pro' && <span style={{ position: 'absolute', top: -11, left: 16, background: 'var(--accent)', color: '#fff', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 999 }}>Most popular</span>}
              <h2 style={{ margin: 0, fontSize: 18 }}>{p.name}</h2>
              <div style={{ margin: '6px 0 12px' }}><span style={{ fontSize: 32, fontWeight: 800 }}>${p.price}</span><span style={{ color: 'var(--text-muted)' }}> / lab / month</span></div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>{p.features.map(f => <li key={f}>{f}</li>)}</ul>
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>Hubs: {p.hubs.join(', ')}</div>
              <div style={{ marginTop: 6, fontSize: 12, fontWeight: 700 }}>{stats?.byPlan[id] ?? 0} lab(s) on this plan</div>
            </div>
          );
        })}
      </section>

      {/* Labs */}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="stack-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'var(--surface2)', textAlign: 'left' }}>
              {['Lab', 'PI', 'Plan', 'Status', 'People / seats', 'Pays', 'Renews', ''].map(h => <th key={h} style={{ padding: 12 }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows === undefined && <tr><td colSpan={8} style={{ padding: 20 }}>Loading…</td></tr>}
            {rows?.map(r => editing === r.lab_id
              ? <EditRow key={r.lab_id} row={r} token={token!} onDone={() => setEditing(null)} />
              : (
                <>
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
                    <td data-label="Pays" style={{ padding: 12 }}>{r.price ? `${money(r.price.billed)} ${r.price.cycle === 'annual' ? '/yr' : '/mo'}` : '—'}{r.discount_percent ? ` (−${r.discount_percent}%)` : ''}</td>
                    <td data-label="Renews" style={{ padding: 12 }}>{toDay(r.current_period_end) || '—'}</td>
                    <td data-label="" className="stack-actions" style={{ padding: 12, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-sm btn-secondary" style={{ marginRight: 6 }} onClick={() => setHistory(history === r.lab_id ? null : r.lab_id)}>History</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => setEditing(r.lab_id)}>{r.plan ? 'Change' : 'Set plan'}</button>
                    </td>
                  </tr>
                  {history === r.lab_id && <HistoryRow key={`${r.lab_id}-h`} labId={r.lab_id} token={token!} />}
                </>
              ))}
          </tbody>
        </table>
      </div>

      {!!stats?.events.length && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Recent plan changes (all labs)</summary>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
            {stats.events.map(e => <li key={e.id}><strong>{e.lab}</strong>: {e.summary} <span style={{ color: 'var(--text-muted)' }}>· {new Date(e.at).toLocaleString()}</span></li>)}
          </ul>
        </details>
      )}

      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 12 }}>
        New labs start on a {TRIAL_DAYS}-day Pro trial and fall back to Basic if not paid. Labs without a plan keep every hub, so nobody is locked out before you assign one.
        A canceled lab can sign in but can't open any hub. Annual billing pays for 10 months and gets 12. Extra seats are ${EXTRA_SEAT_PRICE} per person per month.
        Payments are recorded here by hand for now; automatic card billing can be added once the LabOS domain and Stripe products are set up.
      </p>
    </div>
  );
}

function HistoryRow({ labId, token }: { labId: Id<'labs'>; token: string }) {
  const events = useQuery(api.subscriptions.history, { token, lab_id: labId });
  return (
    <tr style={{ background: 'var(--surface2)' }}>
      <td colSpan={8} style={{ padding: 14, fontSize: 13 }}>
        {events === undefined ? 'Loading…' : events.length === 0 ? 'No changes recorded yet.' : (
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            {events.map(e => <li key={e.id}>{e.summary} <span style={{ color: 'var(--text-muted)' }}>· {e.by} · {new Date(e.at).toLocaleString()}</span></li>)}
          </ul>
        )}
      </td>
    </tr>
  );
}

function EditRow({ row, token, onDone }: { row: Row; token: string; onDone: () => void }) {
  const save = useMutation(api.subscriptions.set);
  const clear = useMutation(api.subscriptions.clear);
  const [plan, setPlan] = useState<PlanId>((row.plan as PlanId) ?? 'basic');
  const [status, setStatus] = useState(row.status ?? 'active');
  const [cycle, setCycle] = useState(row.billing_cycle);
  const [extra, setExtra] = useState(String(row.extra_seats || ''));
  const [discount, setDiscount] = useState(String(row.discount_percent || ''));
  const [coupon, setCoupon] = useState(row.coupon);
  const [renews, setRenews] = useState(toDay(row.current_period_end));
  const [notes, setNotes] = useState(row.notes);
  const [busy, setBusy] = useState(false);
  const box: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

  const submit = async () => {
    setBusy(true);
    try {
      await save({
        token, lab_id: row.lab_id, plan, status, billing_cycle: cycle, extra_seats: extra.trim() ? Number(extra) : 0,
        discount_percent: discount.trim() ? Number(discount) : 0, coupon, notes,
        current_period_end: renews ? new Date(`${renews}T00:00:00`).getTime() : null,
      });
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
      <td colSpan={8} style={{ padding: 16 }}>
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
          <label style={{ fontSize: 12 }}>Billing
            <select style={box} value={cycle} onChange={e => setCycle(e.target.value)}>
              <option value="monthly">Monthly</option>
              <option value="annual">Annual (2 months free)</option>
            </select>
          </label>
          <label style={{ fontSize: 12 }}>Extra seats (${EXTRA_SEAT_PRICE}/person/mo){PLANS[plan].seats === null ? ' — not needed' : ''}
            <input style={box} type="number" min={0} max={10000} value={extra} disabled={PLANS[plan].seats === null} onChange={e => setExtra(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>Coupon code
            <input style={box} maxLength={40} value={coupon} onChange={e => setCoupon(e.target.value)} placeholder="e.g. UNI-2026" />
          </label>
          <label style={{ fontSize: 12 }}>Discount %
            <input style={box} type="number" min={0} max={100} value={discount} onChange={e => setDiscount(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>Renews / trial ends on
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
