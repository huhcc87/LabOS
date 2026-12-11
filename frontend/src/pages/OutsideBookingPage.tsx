import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { errText } from '../lib/errors';
import { detectTimeZone } from '../lib/datePrefs';

/**
 * Where an outside booking link (/?book=<secret>) lands. No LabOS account needed: choose an instrument, see when it is
 * busy, ask for a time. The lab decides. References to the visitor's own requests stay in this browser.
 */
const keyFor = (link: string) => `labos.outside.${link.slice(0, 12)}`;
const load = (link: string): string[] => { try { const r = JSON.parse(localStorage.getItem(keyFor(link)) ?? '[]'); return Array.isArray(r) ? r.filter((x) => typeof x === 'string').slice(0, 20) : []; } catch { return []; } };
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const span = (b: { start_time: number; end_time: number }) => `${clock(b.start_time)} to ${day(b.start_time) === day(b.end_time) ? '' : `${day(b.end_time)}, `}${clock(b.end_time)}`;
const muted: React.CSSProperties = { fontSize: 13, color: 'var(--text-muted)' };
const ANSWER: Record<string, [string, string]> = {
  waiting: ['Waiting for the lab', 'warn'], approved: ['Approved', 'ok'], declined: ['Declined', 'bad'], withdrawn: ['Withdrawn by you', ''], cancelled: ['Cancelled by the lab', 'bad'],
};

function MyRequest({ code }: { code: string }) {
  const r = useQuery(api.outsideBooking.requestStatus, { ref: code });
  const withdraw = useMutation(api.outsideBooking.withdraw);
  const [error, setError] = useState('');
  if (!r) return null;
  const [label, tone] = ANSWER[r.status] ?? [r.status, ''];
  return (
    <li style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--border)' }}>
      <span style={{ flex: 1, minWidth: 180 }}><strong>{r.instrument}</strong><br /><span style={muted}>{day(r.start_time)}, {span(r)}</span>{r.note && <><br /><span style={{ fontSize: 13 }}>From the lab: {r.note}</span></>}{error && <><br /><span role="alert" style={{ fontSize: 13, color: 'var(--bad-text)' }}>{error}</span></>}</span>
      <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 'var(--r-xl)', background: tone ? `var(--${tone}-bg)` : 'var(--surface2)', color: tone ? `var(--${tone}-text)` : 'var(--text-muted)' }}>{label}</span>
      {r.status === 'waiting' && <button className="btn btn-secondary btn-sm" onClick={() => { withdraw({ ref: code }).catch((e) => setError(errText(e))); }}>Withdraw</button>}
    </li>
  );
}

export default function OutsideBookingPage({ link }: { link: string }) {
  const info = useQuery(api.outsideBooking.page, { link });
  const ask = useMutation(api.outsideBooking.request);
  const [mine, setMine] = useState(() => load(link));
  const [picked, setPicked] = useState<Id<'instruments'> | null>(null);
  const [f, setF] = useState({ name: '', email: '', organisation: '', purpose: '', date: '', from: '09:00', to: '10:00' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const shell = (inner: React.ReactNode) => <main style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', padding: '32px 16px' }}><div style={{ maxWidth: 640, margin: '0 auto' }}>{inner}</div></main>;
  const myList = mine.length > 0 && <section className="card" style={{ padding: '14px 18px', marginTop: 18 }}><h2 style={{ fontSize: 16, margin: '0 0 8px' }}>Your requests</h2><ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{mine.map((r) => <MyRequest key={r} code={r} />)}</ul></section>;
  if (info === undefined) return shell(<p style={muted}>Opening…</p>);
  if (info === null) return shell(<><div className="card" style={{ padding: 22 }}><h1 style={{ fontSize: 20, margin: '0 0 8px' }}>This booking link does not work</h1><p style={{ ...muted, margin: 0 }}>It has ended or was switched off. Ask the lab for a new one.</p></div>{myList}</>);

  const current = info.instruments.find((i) => i._id === (picked ?? (info.instruments.length === 1 ? info.instruments[0]._id : null)));
  const start = f.date ? new Date(`${f.date}T${f.from}`).getTime() : NaN;
  let end = f.date ? new Date(`${f.date}T${f.to}`).getTime() : NaN;
  const overnight = end <= start;
  if (overnight) { const d = new Date(end); d.setDate(d.getDate() + 1); end = d.getTime(); }
  const busyTimes = info.busy.filter((b) => b.instrument_id === current?._id);
  const clash = busyTimes.find((b) => b.start_time < end && b.end_time > start);
  const dayStart = f.date ? new Date(`${f.date}T00:00`).getTime() : 0;
  const shown = f.date ? busyTimes.filter((b) => b.start_time < dayStart + 86_400_000 && b.end_time > dayStart) : busyTimes.slice(0, 8);
  const hours = (end - start) / 3_600_000;
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!current) return;
    setBusy(true); setError('');
    try {
      const { ref } = await ask({ link, instrument_id: current._id, name: f.name, email: f.email, organisation: f.organisation, purpose: f.purpose, start_time: start, end_time: end, tz: detectTimeZone() });
      const next = [ref, ...mine].slice(0, 20);
      try { localStorage.setItem(keyFor(link), JSON.stringify(next)); } catch { /* private window: the list lasts until the tab closes */ }
      setMine(next); setSent(true); setF({ ...f, purpose: '', date: '' });
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const field = (k: keyof typeof f, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label style={{ flex: '1 1 180px', minWidth: 0, fontSize: 13 }}>{label}<input className="form-input" required value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setSent(false); }} style={{ width: '100%', marginTop: 4 }} {...more} /></label>
  );

  return shell(
    <>
      <h1 style={{ fontSize: 26, letterSpacing: '-0.02em', margin: '0 0 4px' }}>Book an instrument</h1>
      <p style={{ ...muted, margin: '0 0 18px' }}>{info.lab}. Ask for a time and the lab will answer. Nothing is booked until they approve it.</p>
      {info.instruments.length === 0 ? <div className="card" style={{ padding: 18 }}>No instrument is open for booking right now. Please check again later.</div> : (
        <form onSubmit={submit} className="card" style={{ padding: 18, display: 'grid', gap: 16 }}>
          <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 8 }}>
            <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Instrument</legend>
            {info.instruments.map((i) => (
              <label key={i._id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', borderRadius: 'var(--r-md)', border: `1px solid ${current?._id === i._id ? 'var(--accent)' : 'var(--border)'}`, cursor: 'pointer' }}>
                <input type="radio" name="instrument" required checked={current?._id === i._id} onChange={() => { setPicked(i._id); setSent(false); }} />
                <span style={{ flex: 1 }}><strong>{i.name}</strong>{(i.model || i.location) && <><br /><span style={muted}>{[i.model, i.location].filter(Boolean).join(' · ')}</span></>}</span>
                <span style={{ fontSize: 13, textAlign: 'right' }}>{i.rate ? `$${i.rate.toFixed(2)} / hour` : 'Ask for the price'}{i.no_show_fee ? <><br /><span style={muted}>${i.no_show_fee.toFixed(2)} if missed</span></> : null}</span>
              </label>
            ))}
          </fieldset>
          {current && (
            <>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{field('date', 'Date', { type: 'date', min: today })}{field('from', 'From', { type: 'time' })}{field('to', 'To', { type: 'time' })}</div>
              <div style={{ fontSize: 13 }}>
                <strong>{f.date ? `Busy on ${day(dayStart)}` : 'Busy times coming up'}:</strong> {shown.length ? shown.map((b) => `${f.date ? '' : `${day(b.start_time)}, `}${span(b)}`).join('; ') : 'none'}
                <div style={muted}>Times are in your time zone ({detectTimeZone().replace(/_/g, ' ')}).</div>
                {f.date && overnight && <div style={muted}>Ends the next day.</div>}
                {clash && <div role="alert" style={{ color: 'var(--bad-text)', marginTop: 4 }}>That time is taken. Choose another one.</div>}
                {f.date && !clash && hours > 0 && !!current.rate && <div style={{ marginTop: 4 }}>About <strong>${(hours * current.rate).toFixed(2)}</strong> for {Number(hours.toFixed(2))} {hours === 1 ? 'hour' : 'hours'}.</div>}
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{field('name', 'Your name', { maxLength: 80, autoComplete: 'name' })}{field('email', 'Email', { type: 'email', maxLength: 200, autoComplete: 'email' })}{field('organisation', 'Organisation', { maxLength: 120, autoComplete: 'organization' })}</div>
              <label style={{ fontSize: 13 }}>What do you need it for?<textarea className="form-input" required maxLength={1000} rows={3} value={f.purpose} onChange={(e) => { setF({ ...f, purpose: e.target.value }); setSent(false); }} style={{ width: '100%', marginTop: 4 }} /></label>
              {error && <div role="alert" style={{ color: 'var(--bad-text)', fontSize: 14 }}>{error}</div>}
              <button className="btn btn-primary" disabled={busy || !!clash}>{busy ? 'Sending…' : 'Ask for this time'}</button>
              <p style={{ ...muted, margin: 0 }}>The lab sees your name, email, organisation and purpose, and uses them to answer and bill you.</p>
            </>
          )}
        </form>
      )}
      {sent && <div role="status" style={{ marginTop: 14, padding: 14, borderRadius: 'var(--r-md)', background: 'var(--ok-bg)', color: 'var(--ok-text)', fontSize: 14 }}>Sent. {info.emails ? 'The lab will email you its answer. You can also check it below in this browser.' : 'The answer will appear below. Open this link again in this browser to check it.'}</div>}
      {myList}
    </>,
  );
}
