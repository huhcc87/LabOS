import { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from '../context/NavigationContext';
import LabBanner from '../components/LabBanner';
import AccountForm from '../features/billing/AccountForm';
import OutsideBookings from '../features/billing/OutsideBookings';
import { billHtml, billsCsv, money } from '../features/billing/billDoc';
import { downloadText, openPrint } from '../features/cart/cartExport';
import { errText } from '../lib/errors';

const muted: React.CSSProperties = { fontSize: 13, color: 'var(--text-muted)' };
const cell: React.CSSProperties = { padding: '8px 10px', borderTop: '1px solid var(--border)', textAlign: 'left' };
const num: React.CSSProperties = { ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const TONE: Record<string, string> = { draft: 'warn', sent: 'info', paid: 'ok' };
const LABEL: Record<string, string> = { draft: 'Not sent', sent: 'Sent', paid: 'Paid', void: 'Taken back' };
type Tab = 'open' | 'bills' | 'accounts' | 'outside';

/** Month by month, newest first, in the person's own calendar. */
const months = () => Array.from({ length: 12 }, (_, n) => {
  const now = new Date(), d = new Date(now.getFullYear(), now.getMonth() - n, 1);
  return { label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), from: d.getTime(), to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() };
});

/** Lab Hub > Billing: charge instrument time to grants and outside customers, and handle outside booking requests. */
export default function CoreBillingPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const list = useMemo(months, []);
  const [month, setMonth] = useState(0);
  const { from, to } = list[month];
  const data = useQuery(api.coreBilling.overview, token ? { token, from, to } : 'skip');
  const outside = useQuery(api.outsideBooking.manage, token ? { token } : 'skip');
  const createBill = useMutation(api.coreBilling.createBill);
  const setStatus = useMutation(api.coreBilling.setBillStatus);
  const saveAccount = useMutation(api.coreBilling.saveAccount);
  const assign = useMutation(api.coreBilling.assign);
  const [picked, setPicked] = useState<Tab | null>(null);
  const [editing, setEditing] = useState<Doc<'billing_accounts'> | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = outside?.requests.filter((r) => r.status === 'waiting').length ?? 0;
  const tab: Tab = picked ?? (waiting ? 'outside' : 'open'); // someone outside is waiting for an answer: show that first

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); toast.success(done); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const print = (b: Doc<'instrument_bills'>) => { if (!openPrint(billHtml(b, data?.lab ?? ''))) toast.error('Allow pop-ups for LabOS to print.'); };
  const tabs: [Tab, string][] = [['open', 'To bill'], ['bills', `Bills${data?.bills.length ? ` (${data.bills.length})` : ''}`], ['accounts', 'Who pays'], ['outside', `Outside bookings${waiting ? ` (${waiting})` : ''}`]];

  return (
    <div className="page">
      <LabBanner art="lab" title="Instrument Billing" subtitle="Turn instrument time into bills for grants and outside customers." style={{ marginBottom: 18 }} />
      <div role="tablist" aria-label="Billing" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: '1px solid var(--border)', marginBottom: 18 }}>
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setPicked(k)} style={{ background: 'none', border: 0, cursor: 'pointer', padding: '10px 14px', fontSize: 14, fontWeight: 600, color: tab === k ? 'var(--accent)' : 'var(--text-muted)', borderBottom: `2px solid ${tab === k ? 'var(--accent)' : 'transparent'}` }}>{label}</button>
        ))}
      </div>

      {tab === 'outside' ? <OutsideBookings /> : !data ? <p style={muted}>Loading…</p> : tab === 'open' ? (
        <>
          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 14, marginBottom: 14 }}>Month
            <select className="form-input" value={month} onChange={(e) => setMonth(Number(e.target.value))}>{list.map((m, n) => <option key={m.label} value={n}>{m.label}</option>)}</select>
          </label>
          {data.priced === 0 ? (
            <div className="card" style={{ padding: 18 }}><p style={{ margin: '0 0 12px' }}>No instrument has a price yet. Open an instrument, choose Booking rules, and set a price per hour or a no-show fee.</p><button className="btn btn-primary" onClick={() => navigate('instruments')}>Open instruments</button></div>
          ) : data.groups.length === 0 ? <p style={muted}>Nothing to bill for {list[month].label}. Finished bookings of instruments with a price show up here.</p> : data.groups.map((g) => (
            <section key={g.account?._id ?? 'none'} className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '14px 16px' }}>
                <div style={{ flex: 1, minWidth: 180 }}><strong>{g.account?.name ?? 'Nobody set to pay yet'}</strong><div style={muted}>{g.account ? [g.account.code, g.account.kind === 'external' ? 'outside price' : 'lab price'].filter(Boolean).join(' · ') : 'Choose who pays to put these on a bill.'}</div></div>
                <strong style={{ fontSize: 17, fontVariantNumeric: 'tabular-nums' }}>{money(g.total)}</strong>
                {g.account ? (
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act(async () => { await createBill({ token: token!, account_id: g.account!._id, from, to }); setPicked('bills'); }, 'Bill made')}>Make bill</button>
                ) : data.accounts.some((a) => a.is_active) ? (
                  <select className="form-input" aria-label="Who pays for all of these" value="" disabled={busy} onChange={(e) => act(() => assign({ token: token!, booking_ids: g.lines.map((l) => l.booking_id), account_id: e.target.value as Id<'billing_accounts'> }), 'Account set')}>
                    <option value="" disabled>Charge all to…</option>{data.accounts.filter((a) => a.is_active).map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}
                  </select>
                ) : <button className="btn btn-secondary btn-sm" onClick={() => { setPicked('accounts'); setEditing('new'); }}>Add an account</button>}
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead><tr style={{ color: 'var(--text-muted)' }}><th style={cell}>Date</th><th style={cell}>Instrument</th><th style={cell}>Person</th><th style={num}>Hours</th><th style={num}>Per hour</th><th style={num}>Amount</th><th style={cell}>Charge to</th></tr></thead>
                  <tbody>{g.lines.map((l) => (
                    <tr key={l.booking_id}>
                      <td style={cell}>{new Date(l.start_time).toLocaleDateString(undefined, { dateStyle: 'medium' })}</td><td style={cell}>{l.instrument}</td><td style={cell}>{l.person}</td>
                      <td style={num}>{l.what === 'missed' ? 'missed' : l.hours}</td><td style={num}>{l.what === 'missed' ? '' : money(l.rate)}</td><td style={num}>{money(l.amount)}</td>
                      <td style={cell}><select className="form-input" aria-label={`Who pays for ${l.instrument}`} value={g.account?._id ?? ''} disabled={busy} onChange={(e) => act(() => assign({ token: token!, booking_ids: [l.booking_id], account_id: e.target.value as Id<'billing_accounts'> }), 'Account changed')} style={{ padding: '4px 8px', fontSize: 13 }}>
                        <option value="" disabled>Choose…</option>{data.accounts.filter((a) => a.is_active || a._id === g.account?._id).map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}</select></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          ))}
          <p style={muted}>Time is charged per quarter hour started. Marking a booking complete early lowers the charge. LabOS makes the bills; it does not collect payments.</p>
        </>
      ) : tab === 'bills' ? (
        data.bills.length === 0 ? <p style={muted}>No bills yet.</p> : (
          <>
            <button className="btn btn-secondary btn-sm" style={{ marginBottom: 12 }} onClick={() => downloadText(`labos-bills-${new Date().toISOString().slice(0, 10)}.csv`, billsCsv(data.bills))}>Download all as CSV</button>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {data.bills.map((b, n) => (
                <div key={b._id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderTop: n ? '1px solid var(--border)' : 'none', opacity: b.status === 'void' ? 0.6 : 1 }}>
                  <div style={{ flex: 1, minWidth: 200 }}><div style={{ fontWeight: 600 }}>{b.number} · {b.account_name}</div><div style={muted}>{new Date(b.from).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} · {b.lines.length} {b.lines.length === 1 ? 'booking' : 'bookings'}{b.account_code ? ` · ${b.account_code}` : ''}</div></div>
                  <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(b.total)}</strong>
                  <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 'var(--r-xl)', background: TONE[b.status] ? `var(--${TONE[b.status]}-bg, var(--surface2))` : 'var(--surface2)', color: TONE[b.status] ? `var(--${TONE[b.status]}-text)` : 'var(--text-muted)' }}>{LABEL[b.status]}</span>
                  <button className="btn btn-sm btn-secondary" onClick={() => print(b)}>Print / PDF</button>
                  {b.status === 'draft' && data.emails && b.email && <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => { if (confirm(`Email bill ${b.number} (${money(b.total)}) to ${b.email}?`)) void act(() => setStatus({ token: token!, id: b._id, status: 'sent', email: true }), 'Bill emailed'); }}>Email</button>}
                  {b.status === 'draft' && <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => act(() => setStatus({ token: token!, id: b._id, status: 'sent' }), 'Marked as sent')}>Mark sent</button>}
                  {(b.status === 'draft' || b.status === 'sent') && <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => { if (confirm(`Mark ${b.number} as paid? This can't be undone.`)) void act(() => setStatus({ token: token!, id: b._id, status: 'paid' }), 'Marked as paid'); }}>Mark paid</button>}
                  {(b.status === 'draft' || b.status === 'sent') && <button className="btn btn-sm btn-secondary" disabled={busy} style={{ color: 'var(--bad-text)' }} onClick={() => { if (confirm(`Take back ${b.number}? Its bookings go back to the To bill list.`)) void act(() => setStatus({ token: token!, id: b._id, status: 'void' }), 'Bill taken back'); }}>Take back</button>}
                </div>
              ))}
            </div>
          </>
        )
      ) : (
        <>
          {editing ? <AccountForm key={editing === 'new' ? 'new' : editing._id} account={editing === 'new' ? undefined : editing} people={data.people} onDone={() => setEditing(null)} /> : <button className="btn btn-primary" style={{ marginBottom: 14 }} onClick={() => setEditing('new')}>+ New account</button>}
          {data.accounts.length === 0 ? <p style={muted}>No accounts yet. Add one for each grant, fund or outside customer that pays for instrument time.</p> : (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {data.accounts.map((a, n) => (
                <div key={a._id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderTop: n ? '1px solid var(--border)' : 'none', opacity: a.is_active ? 1 : 0.6 }}>
                  <div style={{ flex: 1, minWidth: 220 }}><div style={{ fontWeight: 600 }}>{a.name}{!a.is_active && <span style={{ fontWeight: 400 }}> · closed</span>}</div>
                    <div style={muted}>{[a.code, a.kind === 'external' ? 'Outside customer' : a.people.length ? a.people.map((p) => data.people.find((x) => x._id === p)?.name).filter(Boolean).join(', ') : 'Open to everyone in the lab', a.contact, a.email].filter(Boolean).join(' · ')}</div></div>
                  <button className="btn btn-sm btn-secondary" onClick={() => setEditing(a)}>Edit</button>
                  <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => act(() => saveAccount({ token: token!, id: a._id, name: a.name, kind: a.kind as 'internal', code: a.code, contact: a.contact, email: a.email, people: a.people, is_active: !a.is_active }), a.is_active ? 'Account closed' : 'Account open again')}>{a.is_active ? 'Close' : 'Reopen'}</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
