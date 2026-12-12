import { Fragment, useEffect, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { errText } from '../lib/errors';

/**
 * Where a vendor's quote-request link (/?quote=<secret>) lands. No LabOS account needed: the vendor sees the item the lab
 * wants and sends a price, lead time and quote number (or says they can't quote it). They can change it until the lab orders.
 */
const muted: React.CSSProperties = { fontSize: 13, color: 'var(--text-muted)' };
const toDay = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const endOfDay = (d: string) => (d ? new Date(`${d}T23:59:59`).getTime() : undefined);

export default function VendorQuotePage({ link }: { link: string }) {
  const info = useQuery(api.quotes.page, { link });
  const answer = useMutation(api.quotes.answer);
  const [f, setF] = useState({ price: '', lead: '', number: '', until: '', note: '' });
  const [loaded, setLoaded] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Show what the vendor sent before, once, so they can change it.
  useEffect(() => {
    if (!info || loaded) return;
    const a = info.answer;
    setF({ price: a.unit_price?.toString() ?? '', lead: a.lead_time_days?.toString() ?? '', number: a.quote_number ?? '', until: toDay(a.valid_until), note: a.note ?? '' });
    setLoaded(true);
  }, [info, loaded]);

  const shell = (inner: React.ReactNode) => <main style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', padding: '32px 16px' }}><div style={{ maxWidth: 560, margin: '0 auto' }}>{inner}</div></main>;
  if (info === undefined) return shell(<p style={muted}>Opening…</p>);
  if (info === null) return shell(<div className="card" style={{ padding: 22 }}><h1 style={{ fontSize: 20, margin: '0 0 8px' }}>This quote link does not work</h1><p style={{ ...muted, margin: 0 }}>It is more than 30 days old or was mistyped. Reply to the lab's email instead.</p></div>);

  const send = async (decline: boolean) => {
    setBusy(true); setError(''); setDone('');
    try {
      await answer(decline
        ? { link, decline: true, note: f.note || undefined }
        : { link, unit_price: Number(f.price), lead_time_days: f.lead === '' ? undefined : Number(f.lead), quote_number: f.number || undefined, valid_until: endOfDay(f.until), note: f.note || undefined });
      setDone(decline ? `Thank you. ${info.lab || 'The lab'} knows you can't quote this item.` : `Thank you. ${info.lab || 'The lab'} has your quote. You can change it here until they order.`);
    } catch (e) { setError(errText(e)); }
    setBusy(false);
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setF({ ...f, [k]: e.target.value }); setDone(''); };
  const it = info.item;
  const rows: [string, string][] = [['Item', it.name], ['Catalog #', it.catalog], ['Size', it.size], ['Quantity', `${it.quantity}${it.unit ? ` ${it.unit}` : ''}`], ['CAS', it.cas]];

  return shell(
    <>
      <h1 style={{ fontSize: 26, letterSpacing: '-0.02em', margin: '0 0 4px' }}>Quote request</h1>
      <p style={{ ...muted, margin: '0 0 18px' }}>{info.lab} would like a quote from {info.vendor}.</p>
      <section className="card" style={{ padding: 18, marginBottom: 16 }}>
        <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0, fontSize: 14 }}>
          {rows.filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt style={muted}>{k}</dt><dd style={{ margin: 0, fontWeight: 600 }}>{v}</dd></Fragment>)}
        </dl>
      </section>
      {info.closed ? (
        <div className="card" style={{ padding: 18 }}>The lab has already ordered or closed this request, so it doesn't need quotes any more. Thank you.</div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void send(false); }} className="card" style={{ padding: 18, display: 'grid', gap: 14 }}>
          {info.status !== 'sent' && !done && <p role="status" style={{ ...muted, margin: 0 }}>{info.status === 'declined' ? "You said you can't quote this. Send a price below if that changed." : 'You already sent a quote. Change it below if you need to.'}</p>}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <label style={{ flex: '1 1 160px', fontSize: 13 }}>Price per unit (USD)<input className="form-input" type="number" inputMode="decimal" min={0.01} step={0.01} required value={f.price} onChange={set('price')} style={{ width: '100%', marginTop: 4 }} /></label>
            <label style={{ flex: '1 1 160px', fontSize: 13 }}>Lead time (days)<input className="form-input" type="number" inputMode="numeric" min={0} max={730} step={1} value={f.lead} onChange={set('lead')} style={{ width: '100%', marginTop: 4 }} /></label>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <label style={{ flex: '1 1 160px', fontSize: 13 }}>Quote number<input className="form-input" maxLength={60} value={f.number} onChange={set('number')} style={{ width: '100%', marginTop: 4 }} /></label>
            <label style={{ flex: '1 1 160px', fontSize: 13 }}>Valid until<input className="form-input" type="date" value={f.until} onChange={set('until')} style={{ width: '100%', marginTop: 4 }} /></label>
          </div>
          <label style={{ fontSize: 13 }}>Note (optional)<textarea className="form-input" maxLength={500} rows={3} value={f.note} onChange={set('note')} placeholder="Shipping, minimum order, substitutes…" style={{ width: '100%', marginTop: 4 }} /></label>
          {error && <p role="alert" style={{ fontSize: 13, color: 'var(--bad-text)', margin: 0 }}>{error}</p>}
          {done && <p role="status" style={{ fontSize: 13, color: 'var(--ok-text)', margin: 0 }}>{done}</p>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send quote'}</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { void send(true); }}>We can't quote this</button>
          </div>
        </form>
      )}
    </>,
  );
}
