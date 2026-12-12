import React, { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { FunctionReturnType } from 'convex/server';
import { getToken } from '../../lib/convexClient';
import { reagentCartApi } from '../../lib/api';
import { errText } from '../../lib/errors';

/**
 * Reagent Cart, one request opened: repeat it every so often, ask the lab's vendors for quotes,
 * compare the prices they send and choose one. Quotes arrive live (convex/quotes.ts).
 */
export interface QuoteItem {
  id: string | number;
  name: string;
  vendor: string;
  unit_price: number | null;
  quantity: number;
  status: string;
  repeat_every?: number | null;
  repeat_unit?: string | null;
  next_reorder_at?: number | null;
}

const CLOSED = ['ordered', 'received', 'cancelled', 'rejected'];
const heading: React.CSSProperties = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--text-muted)', margin: '0 0 8px' };
const muted: React.CSSProperties = { fontSize: 12, color: 'var(--text-muted)' };
const input: React.CSSProperties = { padding: '6px 8px', fontSize: 12, border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'var(--surface)', color: 'var(--text)' };
const btn: React.CSSProperties = { padding: '6px 12px', fontSize: 12, border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'var(--surface2)', color: 'var(--text)', cursor: 'pointer', fontWeight: 600 };
const primary: React.CSSProperties = { ...btn, border: 'none', background: 'var(--accent-fill)', color: '#fff' };
const money = (n: number) => `$${n.toFixed(2)}`;
const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

// ── Repeat order ───────────────────────────────────────────────────────────

const PRESETS: { key: string; label: string; every: number; unit: string }[] = [
  { key: '1-week', label: 'Every week', every: 1, unit: 'week' },
  { key: '2-week', label: 'Every 2 weeks', every: 2, unit: 'week' },
  { key: '1-month', label: 'Every month', every: 1, unit: 'month' },
  { key: '3-month', label: 'Every 3 months', every: 3, unit: 'month' },
  { key: '6-month', label: 'Every 6 months', every: 6, unit: 'month' },
];

export function RepeatPicker({ item, onChanged }: { item: QuoteItem; onChanged: () => void }) {
  const setRepeat = useMutation(api.repeatOrders.setRepeat);
  const saved = item.repeat_every && item.repeat_unit ? `${item.repeat_every}-${item.repeat_unit}` : '';
  const [custom, setCustom] = useState(!!saved && !PRESETS.some((p) => p.key === saved));
  const [every, setEvery] = useState(String(item.repeat_every ?? 10));
  const [unit, setUnit] = useState(item.repeat_unit ?? 'day');
  const [error, setError] = useState('');
  const closed = ['cancelled', 'rejected'].includes(item.status);

  const save = async (n?: number, u?: string) => {
    setError('');
    try { await setRepeat({ token: getToken(), id: String(item.id) as Id<'reagent_cart'>, every: n, unit: u }); onChanged(); }
    catch (e) { setError(errText(e)); }
  };
  const pick = (key: string) => {
    if (key === 'custom') return setCustom(true);
    setCustom(false);
    const p = PRESETS.find((x) => x.key === key);
    void save(p?.every, p?.unit);
  };

  return (
    <div>
      <h4 style={heading}>Repeat order</h4>
      <select aria-label="Repeat this request" value={custom ? 'custom' : saved} disabled={closed} onChange={(e) => pick(e.target.value)} style={{ ...input, width: '100%' }}>
        <option value="">Don't repeat</option>
        {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        <option value="custom">Custom…</option>
      </select>
      {custom && (
        <form onSubmit={(e) => { e.preventDefault(); void save(Number(every), unit); }} style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12 }}>Every</span>
          <input aria-label="How many" type="number" min={1} max={365} step={1} required value={every} onChange={(e) => setEvery(e.target.value)} style={{ ...input, width: 64 }} />
          <select aria-label="Days, weeks or months" value={unit} onChange={(e) => setUnit(e.target.value)} style={input}>
            <option value="day">days</option><option value="week">weeks</option><option value="month">months</option>
          </select>
          <button type="submit" style={primary}>Save</button>
        </form>
      )}
      {item.next_reorder_at ? (
        <p style={{ ...muted, margin: '6px 0 0' }}>Next request on {date(item.next_reorder_at)}. A copy is added for approval, like one you type in.</p>
      ) : !closed && <p style={{ ...muted, margin: '6px 0 0' }}>Have this requested again on its own.</p>}
      {error && <p role="alert" style={{ fontSize: 12, color: 'var(--bad-text)', margin: '6px 0 0' }}>{error}</p>}
    </div>
  );
}

// ── Vendor quotes ──────────────────────────────────────────────────────────

type Quote = FunctionReturnType<typeof api.quotes.forRequest>[number];

export function VendorQuotes({ item, onChanged, onOpenSuppliers }: { item: QuoteItem; onChanged: () => void; onOpenSuppliers: () => void }) {
  const requestId = String(item.id) as Id<'reagent_cart'>;
  const quotes = useQuery(api.quotes.forRequest, { token: getToken(), request_id: requestId });
  const remove = useMutation(api.quotes.remove);
  const [panel, setPanel] = useState<'' | 'ask' | 'hand'>('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const open = !CLOSED.includes(item.status);

  const choose = async (q: Quote) => {
    if (q.unit_price === null) return;
    if (!confirm(`Use ${q.vendor} at ${money(q.unit_price)} per unit for this request? If the price changes on an approved request, it may need approval again.`)) return;
    setError('');
    try { await reagentCartApi.update(item.id, { vendor: q.vendor, unit_price: q.unit_price }); setNotice(`Now buying from ${q.vendor}.`); onChanged(); }
    catch (e) { setError(errText(e)); }
  };
  const drop = async (q: Quote) => {
    if (!confirm(`Remove the quote from ${q.vendor}?`)) return;
    try { await remove({ token: getToken(), id: q.id }); setNotice(`Quote from ${q.vendor} removed.`); } catch (e) { setError(errText(e)); }
  };

  return (
    <div>
      <h4 style={heading}>Vendor quotes</h4>
      {quotes === undefined ? <p style={muted}>Loading quotes…</p> : <QuoteChart item={item} quotes={quotes} canChoose={open} onChoose={choose} onRemove={open ? drop : undefined} />}
      {notice && <p role="status" style={{ fontSize: 12, color: 'var(--ok-text)', margin: '6px 0 0' }}>{notice}</p>}
      {error && <p role="alert" style={{ fontSize: 12, color: 'var(--bad-text)', margin: '6px 0 0' }}>{error}</p>}
      {open && (
        <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
          <button style={panel === 'ask' ? primary : btn} aria-expanded={panel === 'ask'} onClick={() => setPanel(panel === 'ask' ? '' : 'ask')}>Ask vendors for quotes</button>
          <button style={panel === 'hand' ? primary : btn} aria-expanded={panel === 'hand'} onClick={() => setPanel(panel === 'hand' ? '' : 'hand')}>Add a quote</button>
        </div>
      )}
      {open && panel === 'ask' && <AskVendors requestId={requestId} quotes={quotes ?? []} onDone={(m) => { setNotice(m); setPanel(''); }} onOpenSuppliers={onOpenSuppliers} />}
      {open && panel === 'hand' && <AddByHand requestId={requestId} onDone={(m) => { setNotice(m); setPanel(''); }} />}
    </div>
  );
}

/** Quoted unit prices as bars on one scale (lowest first), with the price on the request now for reference. */
function QuoteChart({ item, quotes, canChoose, onChoose, onRemove }: {
  item: QuoteItem; quotes: Quote[]; canChoose: boolean; onChoose: (q: Quote) => void; onRemove?: (q: Quote) => void;
}) {
  const priced = quotes.filter((q) => q.status === 'answered' && q.unit_price !== null);
  const waiting = quotes.filter((q) => q.status === 'sent');
  const declined = quotes.filter((q) => q.status === 'declined');
  const now = item.unit_price;
  if (!priced.length) {
    return (
      <p style={{ ...muted, margin: 0 }}>
        {waiting.length ? `Waiting for ${waiting.map((q) => q.vendor).join(', ')}. Quotes show here as soon as a vendor answers.` : 'No quotes yet. Ask your vendors, or add one you got by phone or email.'}
        {declined.length > 0 && <><br />Can't quote: {declined.map((q) => q.vendor + (q.note ? ` (${q.note})` : '')).join(', ')}.</>}
      </p>
    );
  }
  const max = Math.max(...priced.map((q) => q.unit_price!), now ?? 0);
  const low = Math.min(...priced.map((q) => q.unit_price!));
  const saving = now !== null && now > low ? (now - low) * (item.quantity || 1) : 0;
  const isCurrent = (q: Quote) => q.vendor === item.vendor && q.unit_price === now;
  const bar = (price: number, best: boolean) => (
    <div style={{ height: 10, background: 'color-mix(in srgb, var(--text-muted) 12%, transparent)', borderRadius: 4 }}>
      <div style={{ width: `${Math.max(4, (price / max) * 100)}%`, height: '100%', borderRadius: '0 4px 4px 0', background: best ? 'var(--accent-fill)' : 'color-mix(in srgb, var(--text-muted) 45%, transparent)' }} />
    </div>
  );
  return (
    <>
      {saving > 0 && (
        <p style={{ margin: '0 0 8px', padding: '6px 8px', borderRadius: 'var(--r-sm)', fontSize: 12, fontWeight: 700, background: 'var(--ok-bg)', color: 'var(--ok-text)' }}>
          The lowest quote saves {money(saving)} on this request ({item.quantity} × {money(now! - low)}).
        </p>
      )}
      <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 2px', fontSize: 12 }}>
        <caption style={{ ...muted, textAlign: 'left', paddingBottom: 4 }}>Price per unit, USD. Lowest first.</caption>
        <thead style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          <tr><th>Vendor and details</th><th>Price per unit</th><th>Price</th><th>Action</th></tr>
        </thead>
        <tbody>
          {now !== null && !priced.some(isCurrent) && (
            <tr title={`On the request now: ${item.vendor || 'no vendor'}, ${money(now)} per unit`}>
              <td style={{ padding: '4px 6px 4px 0', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>Now{item.vendor ? `: ${item.vendor}` : ''}</td>
              <td style={{ width: '50%' }}>{bar(now, false)}</td>
              <td style={{ padding: '0 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text-muted)' }}>{money(now)}</td>
              <td />
            </tr>
          )}
          {priced.map((q) => {
            const best = q.unit_price === low;
            const details = [q.lead_time_days !== null ? `${q.lead_time_days} day${q.lead_time_days === 1 ? '' : 's'}` : '', q.quote_number ? `#${q.quote_number}` : '', q.valid_until ? `until ${date(q.valid_until)}` : ''].filter(Boolean).join(' · ');
            return (
              <tr key={q.id} className="quote-row" title={`${q.vendor}: ${money(q.unit_price!)} per unit${details ? ` · ${details}` : ''}${q.note ? ` · ${q.note}` : ''}${q.by_hand ? ' · typed in by hand' : ''}`}>
                <td style={{ padding: '4px 6px 4px 0', whiteSpace: 'nowrap', fontWeight: best ? 700 : 400 }}>
                  {q.vendor}{best && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 'var(--r-xl)', background: 'var(--ok-bg)', color: 'var(--ok-text)' }}>Lowest</span>}
                  {details && <div style={{ ...muted, fontSize: 11, fontWeight: 400 }}>{details}</div>}
                </td>
                <td style={{ width: '50%' }}>{bar(q.unit_price!, best)}</td>
                <td style={{ padding: '0 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: best ? 700 : 400 }}>{money(q.unit_price!)}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  {isCurrent(q) ? <span style={muted}>Chosen</span> : canChoose && <button onClick={() => onChoose(q)} style={{ ...(best ? primary : btn), padding: '2px 8px', fontSize: 11 }}>Choose</button>}
                  {onRemove && <button onClick={() => onRemove(q)} aria-label={`Remove the quote from ${q.vendor}`} style={{ marginLeft: 4, padding: '0 4px', fontSize: 13, border: 'none', background: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>×</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(waiting.length > 0 || declined.length > 0) && (
        <p style={{ ...muted, margin: '6px 0 0' }}>
          {waiting.length > 0 && <>Still waiting for {waiting.map((q) => q.vendor).join(', ')}. </>}
          {declined.length > 0 && <>Can't quote: {declined.map((q) => q.vendor + (q.note ? ` (${q.note})` : '')).join(', ')}.</>}
        </p>
      )}
    </>
  );
}

function AskVendors({ requestId, quotes, onDone, onOpenSuppliers }: { requestId: Id<'reagent_cart'>; quotes: Quote[]; onDone: (m: string) => void; onOpenSuppliers: () => void }) {
  const vendors = useQuery(api.quotes.vendors, { token: getToken() });
  const send = useMutation(api.quotes.send);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asked = new Set(quotes.filter((q) => q.status === 'sent' && q.email).map((q) => q.email!.toLowerCase()));
  if (vendors === undefined) return <p style={{ ...muted, marginTop: 8 }}>Loading vendors…</p>;
  if (!vendors.length) {
    return (
      <div style={{ marginTop: 8, padding: 10, border: '1px dashed var(--border)', borderRadius: 'var(--r-sm)', fontSize: 12 }}>
        None of your vendors has a sales email yet. Add the email on the Suppliers page and every vendor gets the request in one click.
        <div style={{ marginTop: 6 }}><button style={btn} onClick={onOpenSuppliers}>Open Suppliers</button></div>
      </div>
    );
  }
  const chosen = vendors.filter((v) => !off.has(v.id));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await send({ token: getToken(), request_id: requestId, supplier_ids: chosen.map((v) => v.id), message: message.trim() || undefined });
      onDone(r.sent ? `Quote request emailed to ${r.sent} vendor${r.sent === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped} already asked)` : ''}. Their prices show here when they answer.` : 'Every vendor you chose was already asked and hasn\'t answered yet.');
    } catch (err) { setError(errText(err)); }
    setBusy(false);
  };
  return (
    <form onSubmit={submit} style={{ marginTop: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', display: 'grid', gap: 6 }}>
      <span style={muted}>
        Each vendor gets an email with a private link to send their price. No account needed.{' '}
        <button type="button" onClick={onOpenSuppliers} style={{ border: 'none', background: 'none', padding: 0, color: 'var(--accent)', cursor: 'pointer', fontSize: 12, textDecoration: 'underline' }}>Change vendors or emails</button>
      </span>
      <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'grid', gap: 2, maxHeight: 160, overflowY: 'auto' }}>
        <legend style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Vendors to ask</legend>
        {vendors.map((v) => (
          <label key={v.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
            <input type="checkbox" checked={!off.has(v.id)} onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(v.id); else n.add(v.id); setOff(n); }} />
            <span>{v.name} <span style={muted}>{v.email}{asked.has(v.email.toLowerCase()) ? ' · already asked' : ''}</span></span>
          </label>
        ))}
      </fieldset>
      <textarea aria-label="Note for the vendors (optional)" placeholder="Note for the vendors (optional), e.g. delivery address or grant pricing" maxLength={1000} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} style={{ ...input, resize: 'vertical' }} />
      {error && <p role="alert" style={{ fontSize: 12, color: 'var(--bad-text)', margin: 0 }}>{error}</p>}
      <button type="submit" disabled={busy || !chosen.length} style={{ ...primary, opacity: busy || !chosen.length ? 0.6 : 1 }}>{busy ? 'Sending…' : `Email ${chosen.length} vendor${chosen.length === 1 ? '' : 's'}`}</button>
    </form>
  );
}

function AddByHand({ requestId, onDone }: { requestId: Id<'reagent_cart'>; onDone: (m: string) => void }) {
  const add = useMutation(api.quotes.addByHand);
  const [f, setF] = useState({ vendor: '', price: '', lead: '', number: '' });
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await add({ token: getToken(), request_id: requestId, vendor: f.vendor, unit_price: Number(f.price), lead_time_days: f.lead === '' ? undefined : Number(f.lead), quote_number: f.number || undefined });
      onDone(`Quote from ${f.vendor.trim()} added.`);
    } catch (err) { setError(errText(err)); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={submit} style={{ marginTop: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
      <input aria-label="Vendor" placeholder="Vendor" required maxLength={120} value={f.vendor} onChange={set('vendor')} style={input} />
      <input aria-label="Price per unit (USD)" placeholder="Price per unit ($)" type="number" min={0.01} step={0.01} required value={f.price} onChange={set('price')} style={input} />
      <input aria-label="Lead time in days" placeholder="Lead time (days)" type="number" min={0} max={730} step={1} value={f.lead} onChange={set('lead')} style={input} />
      <input aria-label="Quote number" placeholder="Quote #" maxLength={60} value={f.number} onChange={set('number')} style={input} />
      {error && <p role="alert" style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--bad-text)', margin: 0 }}>{error}</p>}
      <button type="submit" style={{ ...primary, gridColumn: '1 / -1' }}>Add quote</button>
    </form>
  );
}
