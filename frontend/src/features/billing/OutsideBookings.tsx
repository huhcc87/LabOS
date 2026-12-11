import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { fmtClock, fmtWhen, useDatePrefs } from '../../lib/datePrefs';

const muted: React.CSSProperties = { fontSize: 13, color: 'var(--text-muted)' };
const TONE: Record<string, string> = { waiting: 'warn', approved: 'ok', declined: 'bad' };
const Chip = ({ text }: { text: string }) => (
  <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 'var(--r-xl)', background: TONE[text] ? `var(--${TONE[text]}-bg)` : 'var(--surface2)', color: TONE[text] ? `var(--${TONE[text]}-text)` : 'var(--text-muted)' }}>{text[0].toUpperCase() + text.slice(1)}</span>
);

/** Requests from people outside the lab, and the links they use to ask. */
export default function OutsideBookings() {
  const { token } = useAuth();
  const data = useQuery(api.outsideBooking.manage, token ? { token } : 'skip');
  const decide = useMutation(api.outsideBooking.decide);
  const create = useMutation(api.outsideBooking.createLink);
  const setLink = useMutation(api.outsideBooking.setLink);
  const [prefs] = useDatePrefs();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [form, setForm] = useState<{ name: string; days: number; ids: Id<'instruments'>[] } | null>(null);
  const [made, setMade] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data || !token) return <p style={muted}>Loading…</p>;

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); toast.success(done); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); toast.success('Link copied'); } catch { toast.error('Select the link and copy it.'); } };

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <section aria-label="Requests">
        <h2 style={{ fontSize: 17, margin: '0 0 10px' }}>Requests</h2>
        {data.requests.length === 0 ? <p style={muted}>No requests yet. Make a link below and send it to the people who may ask for time.</p> : (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {data.requests.map((r, n) => (
              <div key={r._id} style={{ padding: '14px 16px', borderTop: n ? '1px solid var(--border)' : 'none' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>{r.instrument}</strong><span>{fmtWhen(r.start_time, prefs)} to {r.end_time - r.start_time < 86_400_000 ? fmtClock(r.end_time, prefs.tz) : fmtWhen(r.end_time, prefs)}</span><Chip text={r.status} />
                </div>
                <div style={{ ...muted, margin: '4px 0' }}>{r.name}, {r.organisation} · <a href={`mailto:${r.email}`}>{r.email}</a></div>
                <div style={{ fontSize: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.purpose}</div>
                {r.note && <div style={{ ...muted, marginTop: 4 }}>Your answer: {r.note}</div>}
                {r.status === 'waiting' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                    <input className="form-input" aria-label="Note to the visitor" placeholder="Note to them (optional), e.g. come to room 12" maxLength={500} value={notes[r._id] ?? ''} onChange={(e) => setNotes({ ...notes, [r._id]: e.target.value })} style={{ flex: '1 1 240px' }} />
                    <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act(() => decide({ token, id: r._id, approve: true, note: notes[r._id] }), 'Approved and booked')}>Approve and book</button>
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(() => decide({ token, id: r._id, approve: false, note: notes[r._id] }), 'Request declined')}>Decline</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Booking links">
        <h2 style={{ fontSize: 17, margin: '0 0 4px' }}>Links for people outside the lab</h2>
        <p style={{ ...muted, margin: '0 0 12px' }}>Anyone with a link can see the instruments you choose, their outside price and when they are busy, and ask for time. They never see names, purposes or anything else in your lab, and nothing is booked until you approve it.</p>
        {made && (
          <div role="status" className="card" style={{ padding: 16, marginBottom: 14, background: 'var(--ok-bg)' }}>
            <strong>Copy this link now. It is shown only once.</strong>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <input className="form-input" readOnly aria-label="Booking link" value={made} onFocus={(e) => e.target.select()} style={{ flex: '1 1 260px' }} />
              <button className="btn btn-primary btn-sm" onClick={() => copy(made)}>Copy link</button><button className="btn btn-secondary btn-sm" onClick={() => setMade('')}>Done</button>
            </div>
          </div>
        )}
        {form ? (
          <form className="card" style={{ display: 'grid', gap: 12, padding: 16, marginBottom: 14 }} onSubmit={(e) => {
            e.preventDefault();
            void act(async () => { const r = await create({ token, name: form.name, days: form.days, instrument_ids: form.ids }); setMade(`${window.location.origin}/?book=${r.secret}`); setForm(null); }, 'Link made');
          }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
              <label style={{ flex: '2 1 220px' }}>Name<input className="form-input" required value={form.name} placeholder="Who gets it, e.g. University partners" onChange={(e) => setForm({ ...form, name: e.target.value })} style={{ width: '100%', marginTop: 4 }} /></label>
              <label style={{ flex: '1 1 140px' }}>Works for<select className="form-input" value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} style={{ width: '100%', marginTop: 4 }}>{[[30, '30 days'], [90, '3 months'], [180, '6 months'], [365, '1 year']].map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select></label>
            </div>
            <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend style={{ fontSize: 13, marginBottom: 6 }}>Instruments they may ask for</legend>
              <div style={{ display: 'flex', gap: '6px 16px', flexWrap: 'wrap', maxHeight: 180, overflow: 'auto', fontSize: 13 }}>
                {data.instruments.map((i) => <label key={i._id}><input type="checkbox" checked={form.ids.includes(i._id)} onChange={(e) => setForm({ ...form, ids: e.target.checked ? [...form.ids, i._id] : form.ids.filter((x) => x !== i._id) })} /> {i.name}{i.location ? ` (${i.location})` : ''}</label>)}
              </div>
            </fieldset>
            <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" disabled={busy || !form.ids.length}>Make link</button><button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button></div>
          </form>
        ) : <button className="btn btn-primary" style={{ marginBottom: 14 }} onClick={() => setForm({ name: '', days: 90, ids: [] })}>+ New link</button>}
        {data.links.length > 0 && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {data.links.map((l, n) => {
              const over = l.expires_at < Date.now();
              return (
                <div key={l._id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderTop: n ? '1px solid var(--border)' : 'none', opacity: l.is_active && !over ? 1 : 0.6 }}>
                  <div style={{ flex: 1, minWidth: 200 }}><div style={{ fontWeight: 600 }}>{l.name}</div><div style={muted}>{l.instruments.join(', ')} · {over ? 'ended' : l.is_active ? 'works until' : 'off, would end'} {new Date(l.expires_at).toLocaleDateString(undefined, { dateStyle: 'medium' })}</div></div>
                  {!over && <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => act(() => setLink({ token, id: l._id, is_active: !l.is_active }), l.is_active ? 'Link switched off' : 'Link works again')}>{l.is_active ? 'Switch off' : 'Switch on'}</button>}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
