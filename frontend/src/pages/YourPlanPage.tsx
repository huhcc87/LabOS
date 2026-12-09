import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../context/AuthContext';
import { errText } from '../lib/errors';
import LabBanner from '../components/LabBanner';
import { PLANS, PLAN_IDS, EXTRA_SEAT_PRICE, ANNUAL_MONTHS_BILLED, type PlanId } from '../../convex/plans';
import { printReceipt, printInvoice } from '../lib/receipt';

const INV_LOOK: Record<string, { label: string; color: string }> = { open: { label: 'Due', color: 'var(--warn-text)' }, paid: { label: 'Paid', color: '#16a34a' }, void: { label: 'Void', color: 'var(--text-muted)' } };

/** Invoices for the lab's LabOS plan, kept for audit; open one to print or save as PDF. */
function Invoices() {
  const { token } = useAuth();
  const rows = useQuery(api.invoices.mine, token ? { token } : 'skip');
  if (!rows || rows.length === 0) return null;
  return (
    <section aria-label="Invoices" style={{ marginTop: 24 }}>
      <h3 style={{ margin: '0 0 8px' }}>Invoices</h3>
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: 'var(--surface2)', textAlign: 'left' }}>{['Invoice', 'Issued', 'Plan', 'Total', 'Status', ''].map(h => <th key={h} style={{ padding: 10 }}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map(i => (
              <tr key={i.id} style={{ borderTop: '1px solid var(--border)' }}>
                <td style={{ padding: 10, fontWeight: 600 }}>{i.number}</td>
                <td style={{ padding: 10 }}>{new Date(i.issued_at).toLocaleDateString()}</td>
                <td style={{ padding: 10 }}>{i.plan}</td>
                <td style={{ padding: 10 }}>${i.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                <td style={{ padding: 10, fontWeight: 700, color: INV_LOOK[i.status]?.color }}>{INV_LOOK[i.status]?.label ?? i.status}{i.status === 'open' ? ` by ${new Date(i.due_at).toLocaleDateString()}` : ''}</td>
                <td style={{ padding: 10, textAlign: 'right' }}>
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (!printInvoice(i)) toast.error('Allow pop-ups to open the invoice'); }}>Invoice (PDF)</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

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
      <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 'var(--r-xs)', background: 'var(--surface2)', overflow: 'hidden' }}>
        <div style={{ width: `${limit === null ? 4 : pct}%`, height: '100%', background: hot ? '#ef4444' : 'var(--accent-fill)' }} />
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
          {plan.graceEnds && plan.status === 'past_due' && <p role="alert" style={{ color: 'var(--bad-text)', fontWeight: 600 }}>
            {plan.graceEnds > Date.now() ? `Payment is due. Your hubs stay open until ${new Date(plan.graceEnds).toLocaleDateString()}, then lock until it is paid.` : 'Payment is overdue, so your hubs are locked until it is paid.'}
          </p>}
          {plan.trialEnded &&<p role="alert" style={{ color: 'var(--bad-text)', fontWeight: 600 }}>Your trial has ended, so your lab is on Basic. Ask for a plan below to get your {PLANS[plan.plan].name} hubs back.</p>}
          {plan.extra_seats > 0 && <p style={{ margin: '8px 0 0', fontSize: 13 }}>Includes {plan.extra_seats} extra seat{plan.extra_seats > 1 ? 's' : ''}.</p>}
          {plan.discount_percent > 0 && <p style={{ margin: '4px 0 0', fontSize: 13 }}>{plan.discount_percent}% discount applied.</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, marginTop: 16 }}>
            <Meter label="Active people" used={plan.usage.people.used} limit={plan.usage.people.limit} />
            <Meter label="Samples" used={plan.usage.samples.used} limit={plan.usage.samples.limit} />
            <Meter label="Freezers" used={plan.usage.freezers.used} limit={plan.usage.freezers.limit} />
            <Meter label="AI requests this month" used={plan.usage.aiCredits.used} limit={plan.usage.aiCredits.limit} />
            <Meter label="File storage (GB)" used={plan.usage.storageGb.used} limit={plan.usage.storageGb.limit} />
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
              <div style={{ margin: '6px 0 4px' }}><span style={{ fontSize: 30, fontWeight: 800 }}>{p.custom ? 'Custom' : `$${p.price}`}</span>{!p.custom && <span style={{ color: 'var(--text-muted)' }}> / month</span>}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>{p.custom ? 'Price agreed with your institution' : `or $${p.price * ANNUAL_MONTHS_BILLED} a year (2 months free)`}</div>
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
      {plan.plan && <ChangePlan current={plan.plan} pending={plan.pending_change} endsOn={plan.current_period_end} />}
      <Referral />
      <Billing />
      <Invoices />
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
  const billing = useQuery(api.subscriptionPayments.myBillingForReceipts, token ? { token } : 'skip');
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
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (!printReceipt(data.lab_name, p, billing)) toast.error('Allow pop-ups to print the receipt'); }}>Receipt (PDF)</button>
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
  const box: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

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

const boxStyle: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

/** Cancel or move to a cheaper plan when the paid period ends, after seeing what would change. */
function ChangePlan({ current, pending, endsOn }: { current: PlanId; pending: { kind: string; plan: string | null } | null; endsOn: number | null }) {
  const { token } = useAuth();
  const schedule = useMutation(api.subscriptionOps.scheduleChange);
  const clear = useMutation(api.subscriptionOps.clearChange);
  const lower = PLAN_IDS.filter(id => PLAN_IDS.indexOf(id) < PLAN_IDS.indexOf(current));
  const [target, setTarget] = useState<PlanId | ''>('');
  const preview = useQuery(api.subscriptionOps.previewChange, token && target ? { token, plan: target } : 'skip');
  const [busy, setBusy] = useState(false);
  const when = endsOn ? new Date(endsOn).toLocaleDateString() : 'the end of the period';

  const run = async (kind: 'cancel' | 'downgrade') => {
    if (kind === 'cancel' && !window.confirm(`Cancel your plan on ${when}? Your hubs lock after that.`)) return;
    setBusy(true);
    try { await schedule({ token: token!, kind, plan: kind === 'downgrade' ? target || undefined : undefined }); toast.success('Scheduled'); }
    catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <section aria-label="Change or cancel" className="card" style={{ marginTop: 24, padding: 20 }}>
      <h3 style={{ margin: '0 0 8px' }}>Change or cancel</h3>
      {pending ? (
        <div role="status" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 14 }}>
          <span>{pending.kind === 'cancel' ? `Your plan will be canceled on ${when}.` : `Your plan will change to ${PLANS[pending.plan as PlanId]?.name ?? pending.plan} on ${when}.`}</span>
          <button className="btn btn-sm btn-secondary" onClick={() => clear({ token: token! }).catch(e => toast.error(errText(e)))}>Keep my plan</button>
        </div>
      ) : (
        <>
          <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--text-muted)' }}>Changes take effect on {when}, when the period you paid for ends. Nothing is deleted.</p>
          {lower.length > 0 && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
              <label style={{ fontSize: 12, minWidth: 200 }}>Move to a cheaper plan
                <select style={boxStyle} value={target} onChange={e => setTarget(e.target.value as PlanId | '')}>
                  <option value="">Choose…</option>
                  {lower.map(id => <option key={id} value={id}>{PLANS[id].name} (${PLANS[id].price}/mo)</option>)}
                </select>
              </label>
              <button className="btn btn-sm btn-secondary" disabled={busy || !target} onClick={() => run('downgrade')}>Schedule downgrade</button>
            </div>
          )}
          {preview && target && (
            <ul style={{ margin: '12px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
              <li>{preview.lostHubs.length ? `You lose: ${preview.lostHubs.join(', ')}.` : 'You keep every hub you have now.'}</li>
              {preview.peopleOver > 0 && <li>{preview.peopleOver} more active people than the {preview.plan} plan allows; nobody can be added until you are under it.</li>}
              {preview.samplesOver > 0 && <li>{preview.samplesOver} more samples than {preview.plan} allows; you can't add samples until you are under it.</li>}
              {preview.freezersOver > 0 && <li>{preview.freezersOver} more freezers than {preview.plan} allows; you can't add freezers until you are under it.</li>}
            </ul>
          )}
          <div style={{ marginTop: 14 }}>
            <button className="btn btn-sm" style={{ color: 'var(--bad-text)' }} disabled={busy} onClick={() => run('cancel')}>Cancel at the end of the period</button>
          </div>
        </>
      )}
    </section>
  );
}

/** A lab's referral code: when another lab joins with it, both get a free month. */
function Referral() {
  const { token } = useAuth();
  const make = useMutation(api.subscriptionOps.myReferral);
  const [code, setCode] = useState<string | null>(null);
  return (
    <section aria-label="Referral" className="card" style={{ marginTop: 24, padding: 20 }}>
      <h3 style={{ margin: '0 0 4px' }}>Refer a lab, get a free month</h3>
      <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--text-muted)' }}>When another lab joins LabOS with your code, both labs get 30 days added to their plan.</p>
      {code
        ? <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><code style={{ fontSize: 18, fontWeight: 800 }}>{code}</code>
            <button className="btn btn-sm btn-secondary" onClick={() => { navigator.clipboard?.writeText(code); toast.success('Copied'); }}>Copy</button></div>
        : <button className="btn btn-sm btn-secondary" onClick={() => make({ token: token! }).then(setCode).catch(e => toast.error(errText(e)))}>Show my code</button>}
    </section>
  );
}

/** Who receipts are made out to, and the tax number printed on them. */
function Billing() {
  const { token } = useAuth();
  const current = useQuery(api.subscriptionOps.myBilling, token ? { token } : 'skip');
  const save = useMutation(api.subscriptionOps.setBilling);
  const [f, setF] = useState<{ name: string; address: string; tax_id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!current) return null;
  const v = f ?? { name: current.name, address: current.address, tax_id: current.tax_id };
  const submit = async () => {
    setBusy(true);
    try { await save({ token: token!, ...v }); toast.success('Saved'); setF(null); }
    catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <section aria-label="Billing details" className="card" style={{ marginTop: 24, padding: 20 }}>
      <h3 style={{ margin: '0 0 4px' }}>Billing details</h3>
      <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>Printed on your receipts{current.tax_percent ? `; ${current.tax_percent}% tax is included in what you pay` : ''}.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <label style={{ fontSize: 12 }}>Name on receipts<input style={boxStyle} maxLength={100} value={v.name} onChange={e => setF({ ...v, name: e.target.value })} /></label>
        <label style={{ fontSize: 12 }}>Tax / VAT number<input style={boxStyle} maxLength={40} value={v.tax_id} onChange={e => setF({ ...v, tax_id: e.target.value })} /></label>
        <label style={{ fontSize: 12, gridColumn: '1 / -1' }}>Address<input style={boxStyle} maxLength={300} value={v.address} onChange={e => setF({ ...v, address: e.target.value })} /></label>
      </div>
      <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} disabled={busy || !f} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
    </section>
  );
}
