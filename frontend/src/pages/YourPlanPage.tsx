import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../context/AuthContext';
import { errText } from '../lib/errors';
import LabBanner from '../components/LabBanner';
import { PLANS, PLAN_IDS, EXTRA_SEAT_PRICE, ANNUAL_MONTHS_BILLED, type PlanId } from '../../convex/plans';
import { printReceipt } from '../lib/receipt';

const STATUS_TEXT: Record<string, string> = { trialing: 'Free trial', active: 'Active', past_due: 'Payment due', canceled: 'Ended' };

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit === null ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const hot = limit !== null && used >= limit * 0.9;
  return (
    <div style={{ minWidth: 200, flex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
        <span>{label}</span>
        <strong style={{ color: hot ? 'var(--bad-text)' : undefined }}>{used.toLocaleString()} / {limit === null ? 'Unlimited' : limit.toLocaleString()}</strong>
      </div>
      <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 4, background: 'var(--surface2)', overflow: 'hidden' }}>
        <div style={{ width: `${limit === null ? 4 : pct}%`, height: '100%', background: hot ? '#ef4444' : 'var(--accent)' }} />
      </div>
    </div>
  );
}

/** A lab's own plan: what it includes, usage against the limits, and a way to ask for a different plan. */
export default function YourPlanPage() {
  const { token } = useAuth();
  const plan = useQuery(api.subscriptions.mine, token ? { token } : 'skip');
  const request = useQuery(api.subscriptions.myRequest, token ? { token } : 'skip');
  const ask = useMutation(api.subscriptions.requestPlan);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (id: PlanId) => {
    if (!token) return;
    setBusy(true);
    try { await ask({ token, plan: id, note }); setNote(''); toast.success(`Request for ${PLANS[id].name} sent to LabOS`); }
    catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  if (!plan) return <div className="card" style={{ padding: 24 }}>Loading…</div>;
  const current = plan.effective;
  const pending = request?.status === 'pending';

  return (
    <div>
      <LabBanner art="lab" title="Your plan" subtitle="What your lab's LabOS subscription includes, how much you use, and how to change it." />

      {!plan.plan ? (
        <div className="card" style={{ padding: 20, margin: '20px 0' }}>
          <strong>No plan is set for your lab yet</strong>, so every hub is open. LabOS will assign a plan; you can ask for one below.
        </div>
      ) : (
        <div className="card" style={{ padding: 20, margin: '20px 0' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'baseline' }}>
            <h2 style={{ margin: 0 }}>{current ? PLANS[current].name : 'No plan'}</h2>
            <span style={{ fontWeight: 700 }}>{STATUS_TEXT[plan.status ?? ''] ?? plan.status}</span>
            {plan.price && <span>${plan.price.billed.toLocaleString()} {plan.price.cycle === 'annual' ? 'per year' : 'per month'}</span>}
            {plan.current_period_end && <span style={{ color: 'var(--text-muted)' }}>{plan.status === 'trialing' ? 'Trial ends' : 'Renews'} {new Date(plan.current_period_end).toLocaleDateString()}</span>}
          </div>
          {plan.trialEnded && <p role="alert" style={{ color: 'var(--bad-text)', fontWeight: 600 }}>Your trial has ended, so your lab is on Basic. Ask for a plan below to get your {PLANS[plan.plan].name} hubs back.</p>}
          {plan.extra_seats > 0 && <p style={{ margin: '8px 0 0', fontSize: 13 }}>Includes {plan.extra_seats} extra seat{plan.extra_seats > 1 ? 's' : ''}.</p>}
          {plan.discount_percent > 0 && <p style={{ margin: '4px 0 0', fontSize: 13 }}>{plan.discount_percent}% discount applied.</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, marginTop: 16 }}>
            <Meter label="Active people" used={plan.usage.people.used} limit={plan.usage.people.limit} />
            <Meter label="Samples" used={plan.usage.samples.used} limit={plan.usage.samples.limit} />
            <Meter label="Freezers" used={plan.usage.freezers.used} limit={plan.usage.freezers.limit} />
          </div>
        </div>
      )}

      <h3 style={{ margin: '24px 0 8px' }}>Plans</h3>
      <section aria-label="Plans" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        {PLAN_IDS.map(id => {
          const p = PLANS[id];
          const mine = current === id;
          return (
            <div key={id} className="card" style={{ padding: 20, border: mine ? '2px solid var(--accent)' : undefined }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>{p.name}{mine && <span style={{ fontSize: 12, marginLeft: 8, color: 'var(--accent)' }}>Your plan</span>}</h2>
              <div style={{ margin: '6px 0 4px' }}><span style={{ fontSize: 30, fontWeight: 800 }}>${p.price}</span><span style={{ color: 'var(--text-muted)' }}> / month</span></div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>or ${p.price * ANNUAL_MONTHS_BILLED} a year (2 months free)</div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>{p.features.map(f => <li key={f}>{f}</li>)}</ul>
              {!mine && <button className="btn btn-primary btn-sm" style={{ marginTop: 14, width: '100%' }} disabled={busy || pending} onClick={() => send(id)}>
                {pending ? 'Request sent' : `Ask for ${p.name}`}
              </button>}
            </div>
          );
        })}
      </section>
      {pending && <p role="status" style={{ marginTop: 12, fontSize: 13 }}>Your request for the {PLANS[request!.plan as PlanId]?.name ?? request!.plan} plan is waiting for LabOS. You will be notified when it is answered.</p>}
      {!pending && <label style={{ display: 'block', marginTop: 12, fontSize: 13 }}>Note for LabOS (optional)
        <input className="form-input" style={{ width: '100%', marginTop: 4 }} maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. we are adding 4 students in January" />
      </label>}
      <Receipts />
      <Branding />
      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 12 }}>
        Need more people? Extra seats are ${EXTRA_SEAT_PRICE} per person per month on any plan except Advanced, which is unlimited. Ask LabOS when you request.
      </p>
    </div>
  );
}

/** The lab's recorded payments, each with a printable receipt. */
function Receipts() {
  const { token } = useAuth();
  const data = useQuery(api.subscriptionPayments.mine, token ? { token } : 'skip');
  if (!data || data.rows.length === 0) return null;
  return (
    <section aria-label="Payments and receipts" style={{ marginTop: 24 }}>
      <h3 style={{ margin: '0 0 8px' }}>Payments and receipts</h3>
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: 'var(--surface2)', textAlign: 'left' }}>{['Receipt', 'Date', 'Amount', 'Paid by', ''].map(h => <th key={h} style={{ padding: 10 }}>{h}</th>)}</tr></thead>
          <tbody>
            {data.rows.map(p => (
              <tr key={p.id} style={{ borderTop: '1px solid var(--border)' }}>
                <td style={{ padding: 10, fontWeight: 600 }}>{p.invoice_number}</td>
                <td style={{ padding: 10 }}>{new Date(p.paid_at).toLocaleDateString()}</td>
                <td style={{ padding: 10 }}>${p.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                <td style={{ padding: 10 }}>{p.method}</td>
                <td style={{ padding: 10, textAlign: 'right' }}>
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (!printReceipt(data.lab_name, p)) toast.error('Allow pop-ups to print the receipt'); }}>Receipt (PDF)</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The name and logo shown under LabOS in the sidebar. */
function Branding() {
  const { token } = useAuth();
  const current = useQuery(api.labsSupport.myBranding, token ? { token } : 'skip');
  const save = useMutation(api.labsSupport.setBranding);
  const [name, setName] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!current) return null;
  const n = name ?? current.brand_name;
  const l = logo ?? current.logo_url;
  const box: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

  const submit = async () => {
    setBusy(true);
    try { await save({ token: token!, brand_name: n, logo_url: l }); toast.success('Saved. Reload to see it in the sidebar.'); setName(null); setLogo(null); }
    catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <section aria-label="Lab branding" className="card" style={{ marginTop: 24, padding: 20 }}>
      <h3 style={{ margin: '0 0 4px' }}>Lab name and logo</h3>
      <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>Shown under LabOS in the sidebar for everyone in {current.lab_name}.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <label style={{ fontSize: 12 }}>Display name
          <input style={box} maxLength={60} value={n} placeholder={current.lab_name} onChange={e => setName(e.target.value)} />
        </label>
        <label style={{ fontSize: 12 }}>Logo link (https image)
          <input style={box} maxLength={500} value={l} placeholder="https://…/logo.png" onChange={e => setLogo(e.target.value)} />
        </label>
      </div>
      <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
    </section>
  );
}
