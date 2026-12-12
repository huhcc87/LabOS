import { Fragment, useState } from 'react';
import { useConvex, useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import { errText } from '../lib/errors';
import LabBanner from '../components/LabBanner';
import { PLANS, PLAN_IDS, SUB_STATUSES, EXTRA_SEAT_PRICE, TRIAL_DAYS, type PlanId } from '../../convex/plans';
import { HUBS } from '../../convex/hubs';
import { exportCSV } from '../lib/export';
import { useNavigate } from '../context/NavigationContext';
import { printReceipt, printInvoice, type PaymentLine } from '../lib/receipt';

const METHODS = ['card', 'bank transfer', 'cheque', 'cash', 'other'];

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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
  const [paying, setPaying] = useState<Id<'labs'> | null>(null);
  const navigate = useNavigate();
  const convex = useConvex();
  const switchLab = useMutation(api.labsAdmin.switchTo);

  /** Step into a lab (the same switch super admins already have) and show its dashboard. */
  const openLab = async (labId: Id<'labs'>) => {
    try { await switchLab({ token: token!, lab_id: labId }); toast.success('Now working inside that lab. Switch back from Subscriptions any time.'); navigate('dashboard'); }
    catch (e) { toast.error(errText(e)); }
  };
  const exportLab = async (labId: Id<'labs'>, name: string) => {
    try {
      const data = await convex.query(api.labsSupport.exportLab, { token: token!, lab_id: labId });
      download(`${name.replace(/[^\w-]+/g, '_')}_export_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
      toast.success(data.truncated.length ? `Exported (cut at 2000 rows: ${data.truncated.join(', ')})` : 'Exported');
    } catch (e) { toast.error(errText(e)); }
  };
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkPlan, setBulkPlan] = useState<PlanId>('basic');
  const bulk = useMutation(api.subscriptionOps.bulkApply);
  const redeem = useMutation(api.subscriptionOps.redeemReferral);

  const applyReferral = async (labId: Id<'labs'>) => {
    const code = window.prompt('Referral code the lab signed up with');
    if (!code?.trim()) return;
    try { const r = await redeem({ token: token!, lab_id: labId, code }); toast.success(`Done: ${r.extended} plan(s) extended by 30 days`); }
    catch (e) { toast.error(errText(e)); }
  };
  const runBulk = async (action: 'plan' | 'extend' | 'remind') => {
    const ids = [...picked] as Id<'labs'>[];
    let days: number | undefined;
    if (action === 'extend') { const t = window.prompt('Extend renewal by how many days?', '30'); days = Number(t); if (!t || !Number.isInteger(days)) return; }
    if (action === 'plan' && !window.confirm(`Move ${ids.length} lab(s) to ${PLANS[bulkPlan].name}?`)) return;
    try { const r = await bulk({ token: token!, lab_ids: ids, action, plan: action === 'plan' ? bulkPlan : undefined, days }); toast.success(`${r.done} lab(s) updated`); setPicked(new Set()); }
    catch (e) { toast.error(errText(e)); }
  };
  const exportInvoices = async () => {
    try {
      const all = await convex.query(api.invoices.exportAll, { token: token! });
      if (!all.length) { toast('No invoices yet'); return; }
      exportCSV(all.map(i => ({ Invoice: i.number, Lab: i.lab, Issued: new Date(i.issued_at).toISOString().slice(0, 10), Due: new Date(i.due_at).toISOString().slice(0, 10), Plan: i.plan, Subtotal: i.subtotal, Tax: i.tax, Total: i.total, Status: i.status, Paid: i.paid_at ? new Date(i.paid_at).toISOString().slice(0, 10) : '', 'Billed to': i.billed_to.name, 'Tax ID': i.billed_to.tax_id })), 'labos-invoices');
    } catch (e) { toast.error(errText(e)); }
  };
  const exportPayments = async () => {
    try {
      const all = await convex.query(api.subscriptionPayments.exportAll, { token: token! });
      if (!all.length) { toast('No payments recorded yet'); return; }
      exportCSV(all.map(p => ({ Invoice: p.invoice_number, Lab: p.lab, Date: new Date(p.paid_at).toISOString().slice(0, 10), Amount: p.amount, Method: p.method, Plan: p.plan, Reference: p.reference, Notes: p.notes, Void: p.voided ? 'yes' : '' })), 'labos-payments');
    } catch (e) { toast.error(errText(e)); }
  };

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

      <div style={{ textAlign: 'right', marginTop: 12 }}>
        <button className="btn btn-sm btn-secondary" style={{ marginRight: 8 }} onClick={exportInvoices}>Export all invoices (CSV)</button>
        <button className="btn btn-sm btn-secondary" onClick={exportPayments}>Export all payments (CSV)</button>
      </div>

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
              {id === 'pro' && <span style={{ position: 'absolute', top: -11, left: 16, background: 'var(--accent-fill)', color: '#fff', fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 999 }}>Most popular</span>}
              <h2 style={{ margin: 0, fontSize: 18 }}>{p.name}</h2>
              <div style={{ margin: '6px 0 12px' }}><span style={{ fontSize: 32, fontWeight: 800 }}>{p.custom ? 'Custom' : `$${p.price}`}</span><span style={{ color: 'var(--text-muted)' }}>{p.custom ? ' price per customer' : ' / lab / month'}</span></div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>{p.features.map(f => <li key={f}>{f}</li>)}</ul>
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>Hubs: {p.hubs.join(', ')}</div>
              <div style={{ marginTop: 6, fontSize: 12, fontWeight: 700 }}>{stats?.byPlan[id] ?? 0} lab(s) on this plan</div>
            </div>
          );
        })}
      </section>

      <Reports token={token!} />

      {picked.size > 0 && (
        <div role="region" aria-label="Bulk actions" className="card" style={{ padding: 12, marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', position: 'sticky', top: 8, zIndex: 5 }}>
          <strong>{picked.size} selected</strong>
          <select aria-label="Plan for selected labs" className="form-select" style={{ width: 150 }} value={bulkPlan} onChange={e => setBulkPlan(e.target.value as PlanId)}>
            {PLAN_IDS.map(id => <option key={id} value={id}>{PLANS[id].name}</option>)}
          </select>
          <button className="btn btn-sm btn-primary" onClick={() => runBulk('plan')}>Move to plan</button>
          <button className="btn btn-sm btn-secondary" onClick={() => runBulk('extend')}>Extend renewal…</button>
          <button className="btn btn-sm btn-secondary" onClick={() => runBulk('remind')}>Send reminder</button>
          <button className="btn btn-sm btn-secondary" style={{ marginLeft: 'auto' }} onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}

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
                <Fragment key={r.lab_id}>
                  <tr style={{ borderTop: '1px solid var(--border)' }}>
                    <td data-label="Lab" style={{ padding: 12, fontWeight: 600 }}>
                      <input type="checkbox" aria-label={`Select ${r.lab_name}`} style={{ marginRight: 8 }} checked={picked.has(r.lab_id)}
                        onChange={e => setPicked(s => { const n = new Set(s); if (e.target.checked) n.add(r.lab_id); else n.delete(r.lab_id); return n; })} />
                      {r.lab_name}
                      {r.pending_change && <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--warn-text)' }}>Scheduled: {r.pending_change}</div>}
                    </td>
                    <td data-label="PI" style={{ padding: 12 }}>{r.pi ?? '—'}</td>
                    <td data-label="Plan" style={{ padding: 12 }}>{r.plan ? `${PLANS[r.plan as PlanId].name}${r.price ? ` ($${r.price.monthly}/mo)` : ''}`: <span style={{ color: 'var(--text-muted)' }}>No plan</span>}</td>
                    <td data-label="Status" style={{ padding: 12 }}>
                      {r.status ? <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: STATUS_LOOK[r.status]?.bg, color: STATUS_LOOK[r.status]?.fg }}>{STATUS_LOOK[r.status]?.label ?? r.status}</span> : '—'}
                    </td>
                    <td data-label="People / seats" style={{ padding: 12, color: r.seats !== null && r.people > r.seats ? 'var(--bad-text)' : undefined, fontWeight: r.seats !== null && r.people > r.seats ? 700 : undefined }}>
                      {r.people} / {r.seats ?? '∞'}{r.seats !== null && r.people > r.seats ? ' (over)' : ''}
                    </td>
                    <td data-label="Pays" style={{ padding: 12 }}>{r.price ? `${money(r.price.billed)} ${r.price.cycle === 'annual' ? '/yr' : '/mo'}` : '—'}{r.discount_percent ? ` (−${r.discount_percent}%)` : ''}</td>
                    <td data-label="Renews" style={{ padding: 12 }}>{toDay(r.current_period_end) || '—'}</td>
                    <td data-label="" className="stack-actions" style={{ padding: 12, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-sm btn-secondary" style={{ marginRight: 6 }} onClick={() => setPaying(paying === r.lab_id ? null : r.lab_id)}>Payments</button>
                      <button className="btn btn-sm btn-secondary" style={{ marginRight: 6 }} onClick={() => setHistory(history === r.lab_id ? null : r.lab_id)}>History</button>
                      <button className="btn btn-sm btn-secondary" style={{ marginRight: 6 }} onClick={() => setEditing(r.lab_id)}>{r.plan ? 'Change' : 'Set plan'}</button>
                      <button className="btn btn-sm btn-secondary" title="Work inside this lab to help them" style={{ marginRight: 6 }} onClick={() => openLab(r.lab_id)}>Open lab</button>
                      <button className="btn btn-sm btn-secondary" title="Download this lab's main records as JSON" style={{ marginRight: 6 }} onClick={() => exportLab(r.lab_id, r.lab_name)}>Export</button>
                      <button className="btn btn-sm btn-secondary" title="Another lab's referral code: both labs get a free month" onClick={() => applyReferral(r.lab_id)}>Referral</button>
                    </td>
                  </tr>
                  {paying === r.lab_id && <PaymentsRow key={`${r.lab_id}-p`} row={r} token={token!} />}
                  {history === r.lab_id && <HistoryRow key={`${r.lab_id}-h`} labId={r.lab_id} token={token!} />}
                </Fragment>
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

/** One lab's invoices (kept for audit): issue one by hand, print it, or void a mistake with a reason. */
function LabInvoices({ row, token }: { row: Row; token: string }) {
  const rows = useQuery(api.invoices.listForLab, { token, lab_id: row.lab_id });
  const issue = useMutation(api.invoices.issue);
  const voidIt = useMutation(api.invoices.voidInvoice);
  const look: Record<string, string> = { open: 'var(--warn-text)', paid: '#16a34a', void: 'var(--text-muted)' };
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 }}>
        <strong>Invoices for {row.lab_name}</strong>
        <button className="btn btn-sm btn-secondary" disabled={!row.plan} onClick={() => issue({ token, lab_id: row.lab_id }).then(r => toast.success(`Invoice ${r.number} issued ($${r.total})`)).catch(e => toast.error(errText(e)))}>Issue invoice</button>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: 13, display: 'grid', gap: 6 }}>
        {rows === undefined && <li>Loading…</li>}
        {rows?.length === 0 && <li style={{ color: 'var(--text-muted)' }}>No invoices yet. One is issued automatically when the lab buys or renews a plan.</li>}
        {rows?.map(i => (
          <li key={i.id} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <strong>{i.number}</strong><span>{money(i.total)}</span><span>{new Date(i.issued_at).toLocaleDateString()}</span>
            <span style={{ fontWeight: 700, color: look[i.status] }}>{i.status === 'open' ? `due ${new Date(i.due_at).toLocaleDateString()}` : i.status}</span>
            <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
              <button className="btn btn-sm btn-secondary" onClick={() => { if (!printInvoice(i)) toast.error('Allow pop-ups to open the invoice'); }}>Invoice</button>
              {i.status === 'open' && <button className="btn btn-sm btn-secondary" onClick={() => {
                const reason = window.prompt(`Why void ${i.number}? (kept in the audit trail)`);
                if (reason?.trim()) voidIt({ token, id: i.id, reason }).catch(e => toast.error(errText(e)));
              }}>Void</button>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One lab's payments: record a new one (optionally renewing the lab), print receipts, void mistakes. */
function PaymentsRow({ row, token }: { row: Row; token: string }) {
  const pays = useQuery(api.subscriptionPayments.listForLab, { token, lab_id: row.lab_id });
  const billing = useQuery(api.subscriptionPayments.billingOf, { token, lab_id: row.lab_id });
  const record = useMutation(api.subscriptionPayments.record);
  const voidIt = useMutation(api.subscriptionPayments.voidPayment);
  const suggested = row.price?.billed ?? 0;
  const [amount, setAmount] = useState(suggested ? String(suggested) : '');
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState('bank transfer');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [renew, setRenew] = useState(!!row.plan);
  const [busy, setBusy] = useState(false);
  const box: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

  const submit = async () => {
    setBusy(true);
    try {
      await record({ token, lab_id: row.lab_id, amount: Number(amount), paid_at: new Date(`${paidOn}T12:00:00`).getTime(), method, reference, notes, renew });
      toast.success('Payment recorded'); setReference(''); setNotes('');
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <tr style={{ background: 'var(--surface2)' }}>
      <td colSpan={8} style={{ padding: 16 }}>
        <LabInvoices row={row} token={token} />
        <div style={{ fontWeight: 700, margin: '16px 0 10px' }}>Payments for {row.lab_name}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          <label style={{ fontSize: 12 }}>Amount (USD)<input style={box} type="number" min={0} step="0.01" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label style={{ fontSize: 12 }}>Date paid<input style={box} type="date" value={paidOn} onChange={e => setPaidOn(e.target.value)} /></label>
          <label style={{ fontSize: 12 }}>Paid by
            <select style={box} value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(m => <option key={m} value={m}>{m}</option>)}</select>
          </label>
          <label style={{ fontSize: 12 }}>Reference<input style={box} maxLength={60} value={reference} onChange={e => setReference(e.target.value)} placeholder="transfer ref, cheque no." /></label>
          <label style={{ fontSize: 12, gridColumn: '1 / -1' }}>Notes<input style={box} maxLength={300} value={notes} onChange={e => setNotes(e.target.value)} /></label>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" disabled={busy || !Number(amount)} onClick={submit}>{busy ? 'Saving…' : 'Record payment'}</button>
          {row.plan && <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={renew} onChange={e => setRenew(e.target.checked)} /> Mark active and renew for one {row.billing_cycle === 'annual' ? 'year' : 'month'}
          </label>}
        </div>
        <ul style={{ listStyle: 'none', margin: '14px 0 0', padding: 0, fontSize: 13, display: 'grid', gap: 6 }}>
          {pays === undefined && <li>Loading…</li>}
          {pays?.length === 0 && <li style={{ color: 'var(--text-muted)' }}>No payments recorded yet.</li>}
          {pays?.map(p => (
            <li key={p.id} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', textDecoration: p.voided ? 'line-through' : undefined, color: p.voided ? 'var(--text-muted)' : undefined }}>
              <strong>{p.invoice_number}</strong><span>{money(p.amount)}</span><span>{new Date(p.paid_at).toLocaleDateString()}</span><span>{p.method}{p.reference ? ` · ${p.reference}` : ''}</span>
              {!p.voided && (
                <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (!printReceipt(row.lab_name, p as PaymentLine, billing)) toast.error('Allow pop-ups to print the receipt'); }}>Receipt</button>
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (window.confirm(`Void ${p.invoice_number}? It stays in the books but leaves the lab's receipts.`)) voidIt({ token, id: p.id }).catch(e => toast.error(errText(e))); }}>Void</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </td>
    </tr>
  );
}

/** Revenue by month, who is overdue, who left, and the plan mix. */
function Reports({ token }: { token: string }) {
  const r = useQuery(api.subscriptionOps.reports, { token });
  const remind = useMutation(api.subscriptionOps.remindOverdue);
  if (!r) return null;
  const max = Math.max(1, ...r.months.map(m => m.revenue));
  return (
    <section aria-label="Reports" className="card" style={{ padding: 16, marginBottom: 16 }}>
      <strong>Revenue, last 12 months</strong>
      <div role="img" aria-label={`Monthly revenue, highest ${money(max)}`} style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 120, margin: '12px 0 4px' }}>
        {r.months.map((m, i) => (
          <div key={i} style={{ flex: 1, textAlign: 'center', fontSize: 10, color: 'var(--text-muted)' }} title={`${m.label}: ${money(m.revenue)}`}>
            <div style={{ height: Math.max(2, Math.round((m.revenue / max) * 90)), background: 'var(--accent-fill)', borderRadius: 3, margin: '0 auto', width: '70%' }} />
            {m.label}
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginTop: 12, fontSize: 13 }}>
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
            Overdue ({r.overdue.length})
            {r.overdue.length > 0 && <button className="btn btn-sm btn-secondary" onClick={() => remind({ token }).then(x => toast.success(`${x.sent} reminder(s) sent`)).catch(e => toast.error(errText(e)))}>Email them all</button>}
          </div>
          {r.overdue.length === 0 ? <span style={{ color: 'var(--text-muted)' }}>Nobody is overdue.</span> : (
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
              {r.overdue.map(o => <li key={o.lab_id}>{o.lab}: {money(o.amount)}{o.due ? `, since ${new Date(o.due).toLocaleDateString()}` : ''}{o.graceEnds ? ` (locks ${new Date(o.graceEnds).toLocaleDateString()})` : ''}</li>)}
            </ul>
          )}
        </div>
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Left in the last 90 days ({r.churn.length})</div>
          {r.churn.length === 0 ? <span style={{ color: 'var(--text-muted)' }}>No cancellations.</span> : (
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>{r.churn.map((c, i) => <li key={i}>{c.lab} <span style={{ color: 'var(--text-muted)' }}>· {new Date(c.at).toLocaleDateString()}</span></li>)}</ul>
          )}
        </div>
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Labs per plan</div>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>{r.mix.map(m => <li key={m.plan}>{m.plan}: {m.labs}</li>)}</ul>
        </div>
      </div>
    </section>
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
  const [tax, setTax] = useState(String(row.tax_percent || ""));
  const [customPrice, setCustomPrice] = useState(row.custom_price ? String(row.custom_price) : '');
  const [coupon, setCoupon] = useState(row.coupon);
  const [renews, setRenews] = useState(toDay(row.current_period_end));
  const [notes, setNotes] = useState(row.notes);
  const [invoiceEmails, setInvoiceEmails] = useState(row.invoice_reminders);
  const [busy, setBusy] = useState(false);
  // Per hub: follow the plan, or switch it on / off for this lab only.
  const [hubSwitch, setHubSwitch] = useState<Record<string, 'plan' | 'on' | 'off'>>(
    () => Object.fromEntries(HUBS.map(h => [h, row.extra_hubs.includes(h) ? 'on' : row.blocked_hubs.includes(h) ? 'off' : 'plan'])));
  const box: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };

  const submit = async () => {
    setBusy(true);
    try {
      await save({
        token, lab_id: row.lab_id, plan, status, billing_cycle: cycle,
        extra_hubs: HUBS.filter(h => hubSwitch[h] === 'on'), blocked_hubs: HUBS.filter(h => hubSwitch[h] === 'off'), extra_seats: extra.trim() ? Number(extra) : 0,
        discount_percent: discount.trim() ? Number(discount) : 0, tax_percent: tax.trim() ? Number(tax) : 0, coupon, notes,
        custom_price: customPrice.trim() ? Number(customPrice) : null,
        current_period_end: renews ? new Date(`${renews}T00:00:00`).getTime() : null,
        invoice_reminders: invoiceEmails,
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
              {PLAN_IDS.map(id => <option key={id} value={id}>{PLANS[id].name} ({PLANS[id].custom ? 'custom price' : `$${PLANS[id].price}/mo`})</option>)}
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
          <label style={{ fontSize: 12 }}>Agreed monthly price $ {PLANS[plan].custom ? '(required for Enterprise)' : '(blank = list price)'}
            <input style={box} type="number" min={1} step="0.01" value={customPrice} onChange={e => setCustomPrice(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>Tax % included in the price
            <input style={box} type="number" min={0} max={60} step="0.1" value={tax} onChange={e => setTax(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>Renews / trial ends on
            <input style={box} type="date" value={renews} onChange={e => setRenews(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, gridColumn: '1 / -1' }}>Notes (invoice number, contact…)
            <input style={box} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} />
          </label>
          <label style={{ fontSize: 13, gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={invoiceEmails} onChange={e => setInvoiceEmails(e.target.checked)} style={{ marginTop: 3 }} />
            <span>Email the renewal invoice (PDF) to the PI 30, 20 and 10 days before the plan renews, until it's paid
              <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)' }}>
                {cycle === 'annual' ? 'Annual plans only.' : 'Annual plans only: this lab pays monthly, so it gets the 7-day and 1-day reminders.'} Not sent while the PI's cancellation or downgrade is waiting.
              </span>
            </span>
          </label>
        </div>
        <fieldset style={{ margin: '12px 0 0', padding: 12, border: '1px solid var(--border)', borderRadius: 'var(--r-md)' }}>
          <legend style={{ fontSize: 12, fontWeight: 700, padding: '0 6px' }}>Hubs for this lab (the plan decides unless you switch one)</legend>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            {HUBS.map(h => (
              <label key={h} style={{ fontSize: 12 }}>{h} {PLANS[plan].hubs.includes(h) ? '(in plan)' : '(not in plan)'}
                <select style={box} value={hubSwitch[h]} onChange={e => setHubSwitch(s => ({ ...s, [h]: e.target.value as 'plan' | 'on' | 'off' }))}>
                  <option value="plan">Follow the plan</option>
                  <option value="on">Always on</option>
                  <option value="off">Always off</option>
                </select>
              </label>
            ))}
          </div>
        </fieldset>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
          <button className="btn btn-secondary btn-sm" onClick={onDone}>Cancel</button>
          {row.plan && <button className="btn btn-sm" style={{ marginLeft: 'auto', color: 'var(--bad-text)' }} onClick={remove}>Remove plan</button>}
        </div>
      </td>
    </tr>
  );
}
