import { useEffect, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import EmojiIcon from '../../components/EmojiIcon';
import { PICK_KEY } from './instrumentQr';
import BookingCalendar, { fmtMin } from './BookingCalendar';
import BookingRules from './BookingRules';
import { REPEATS, repeatSlots } from './repeat';
import { downloadIcs, googleCalendarUrl } from './calendarLinks';
import { DATE_FORMATS, allTimeZones, dayIn, detectTimeZone, fmtClock, fmtDay, fmtWhen, timeIn, tzLabel, useDatePrefs, zonedToUtc } from '../../lib/datePrefs';

const input: React.CSSProperties = { padding: '8px 10px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', boxSizing: 'border-box' };
const lbl: React.CSSProperties = { fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 3 };

export const OTHER = '__other__';
/** Common lab instruments, so adding one is a pick from a list. */
export const PRESETS = ['PCR Thermocycler', 'qPCR / Real-time PCR System', 'Centrifuge', 'Ultracentrifuge', 'Microscope (Fluorescence)', 'Confocal Microscope', 'Plate Reader', 'Flow Cytometer', 'Gel Imager', 'NanoDrop Spectrophotometer', 'Biosafety Cabinet', 'CO2 Incubator', 'Shaking Incubator', 'Autoclave', '-80 °C Freezer', 'Water Bath', 'Sequencer', 'Mass Spectrometer', 'HPLC'];

/** Active = can be booked. Not used = switched off by a manager. */
export const statusOf = (i: { bookable: boolean; status: string }) =>
  i.bookable ? { text: 'Active', color: '#15803d', bg: 'rgba(34,197,94,0.14)' }
    : i.status === 'not_used' ? { text: 'Not used', color: '#475569', bg: 'rgba(100,116,139,0.16)' }
    : i.status === 'maintenance' ? { text: 'Under repair', color: '#b91c1c', bg: 'rgba(220,38,38,0.12)' } // set by a problem report in Maintenance
    : { text: i.status.replace(/_/g, ' '), color: '#b45309', bg: 'rgba(245,158,11,0.14)' };

interface Confirmation { instrument: string; location?: string; start_time: number; end_time: number; reminders: boolean; pending?: boolean; booked: number; skipped: { start_time: number; reason: string }[] }
/** Check-in opens this long before the start (same as convex/bookingQueue.ts). */
const CHECK_IN_EARLY_MS = 15 * 60_000;

/** Instruments and bookings on one screen: pick an instrument, choose a time, confirm. */
export default function InstrumentBooking() {
  const { token } = useAuth();
  const [prefs, setPrefs] = useDatePrefs();
  const when = (ms: number) => fmtWhen(ms, prefs);
  const today = () => dayIn(Date.now(), prefs.tz);
  const zones = allTimeZones();
  const data = useQuery(api.instrumentBooking.overview, token ? { token } : 'skip');
  const book = useMutation(api.instrumentBooking.book);
  const cancel = useMutation(api.instrumentBooking.cancel);
  const complete = useMutation(api.instrumentBooking.complete);
  const setReminder = useMutation(api.instrumentBooking.setReminder);
  const addInstrument = useMutation(api.instruments.create);

  // A scanned instrument QR (INST-<id>) opens this page with that instrument already picked.
  const [picked, setPicked] = useState<Id<'instruments'> | null>(() => {
    try { return (sessionStorage.getItem(PICK_KEY) || null) as Id<'instruments'> | null; } catch { return null; }
  });
  useEffect(() => { try { sessionStorage.removeItem(PICK_KEY); } catch { /* ignore */ } }, []);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []); // so Check in appears on time
  const [date, setDate] = useState(today());
  // Lab, person and room start filled in; the booker can type over them.
  const [labName, setLabName] = useState<string | null>(null);
  const [personName, setPersonName] = useState<string | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [toDate, setToDate] = useState(''); // empty = same day as the start
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('10:00');
  const [purpose, setPurpose] = useState('');
  const [account, setAccount] = useState<Id<'billing_accounts'> | ''>(''); // who pays, when the lab bills instrument time
  const [remind, setRemind] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Confirmation | null>(null);
  const [adding, setAdding] = useState<{ preset: string; name: string; location: string } | null>(null);
  const setActive = useMutation(api.instrumentBooking.setActive);
  const decide = useMutation(api.instrumentBooking.decide);
  const setHours = useMutation(api.instrumentBooking.setHours);
  const removeDuplicates = useMutation(api.instrumentBooking.removeDuplicates);
  const notes = useQuery(api.instrumentBooking.notes, token ? { token } : 'skip');
  const addNote = useMutation(api.instrumentBooking.addNote);
  const removeNote = useMutation(api.instrumentBooking.removeNote);
  const checkIn = useMutation(api.bookingQueue.checkIn);
  const joinWaitlist = useMutation(api.bookingQueue.joinWaitlist);
  const leaveWaitlist = useMutation(api.bookingQueue.leaveWaitlist);
  const [every, setEvery] = useState(0); // days between repeats, 0 = once
  const [until, setUntil] = useState('');
  const [rulesFor, setRulesFor] = useState<Id<'instruments'> | null>(null);
  const [cancelling, setCancelling] = useState<Id<'bookings'> | null>(null); // a repeating booking: this date, or the later ones too?
  const [hours, setHoursDraft] = useState<{ start: string; end: string } | null>(null);

  const instruments = data?.instruments ?? [];
  const bookings = data?.bookings ?? [];
  const current = instruments.find((i) => i._id === picked);
  const itsBookings = bookings.filter((b) => b.instrument_id === picked);
  const mine = bookings.filter((b) => b.mine);

  const waiting = data?.waitlist ?? [];
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const start = date && from ? zonedToUtc(date, from, prefs.tz) : NaN;
  const end = date && to ? zonedToUtc(toDate || date, to, prefs.tz) : NaN;
  const taken = itsBookings.find((b) => b.start_time < end && b.end_time > start);
  const later = repeatSlots({ start: date, end: toDate || date, from, to }, every, until, prefs.tz);

  const submit = async () => {
    if (!token || !picked) return;
    setBusy(true);
    try {
      setDone(await book({
        token, instrument_id: picked, start_time: start, end_time: end, purpose, remind_every_2_days: remind, account_id: account || undefined,
        start_min: mins(from), end_min: mins(to),
        lab_name: labName ?? data?.lab, person_name: personName ?? data?.person, room: room ?? current?.location,
        when_text: `${when(start)} to ${when(end)}`,
        repeats: later.length ? later.map((r) => ({ ...r, when_text: `${when(r.start_time)} to ${when(r.end_time)}` })) : undefined,
      }));
      setPurpose(''); setEvery(0); setUntil('');
    } catch (e) { toast.error(errText(e)); setDone(null); } finally { setBusy(false); }
  };

  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast.success(ok); } catch (e) { toast.error(errText(e)); } };

  const saveInstrument = async () => {
    if (!token || !adding) return;
    const name = adding.preset === OTHER ? adding.name.trim() : adding.preset;
    if (!name) return toast.error('Enter the instrument name.');
    await act(async () => { await addInstrument({ token, name, location: adding.location.trim() || undefined, status: 'active' }); setAdding(null); }, 'Instrument added');
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Loading…</div>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20, alignItems: 'start' }}>
      {/* 1. Pick an instrument */}
      <section aria-label="Instruments">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>1. Choose an instrument</h3>
          <div style={{ display: 'flex', gap: 6 }}>
            {data.can_manage && data.duplicates > 0 && <button className="btn btn-secondary btn-sm" onClick={() => act(async () => { const r = await removeDuplicates({ token: token! }); toast(`${r.removed} duplicate${r.removed === 1 ? '' : 's'} removed`); }, 'Cleaned up')}>Merge {data.duplicates} duplicate{data.duplicates === 1 ? '' : 's'}</button>}
            {data.can_add_instrument && <button className="btn btn-secondary btn-sm" onClick={() => setAdding(adding ? null : { preset: PRESETS[0], name: '', location: '' })}>+ Add instrument</button>}
          </div>
        </div>
        {adding && (
          <div className="card" style={{ padding: 12, marginBottom: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select aria-label="Instrument type" value={adding.preset} onChange={(e) => setAdding({ ...adding, preset: e.target.value })} style={{ ...input, flex: 1, minWidth: 160 }}>
              {PRESETS.map((p) => <option key={p}>{p}</option>)}
              <option value={OTHER}>Other…</option>
            </select>
            {adding.preset === OTHER && <input aria-label="Instrument name" placeholder="Name" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} style={{ ...input, flex: 1, minWidth: 140 }} />}
            <input aria-label="Instrument location" placeholder="Location" value={adding.location} onChange={(e) => setAdding({ ...adding, location: e.target.value })} style={{ ...input, flex: 1, minWidth: 120 }} />
            <button className="btn btn-primary btn-sm" onClick={saveInstrument}>Save</button>
          </div>
        )}
        {instruments.length === 0 && (
          <div className="card" style={{ padding: 16, marginBottom: 10, textAlign: 'center', color: 'var(--text-muted)' }}>No instruments yet. {data.can_add_instrument ? 'Press "+ Add instrument" to add one.' : 'Ask your lab admin or PI to add them.'}</div>
        )}
        {(
          <>
            <select aria-label="Instrument" value={picked ?? ''} onChange={(e) => {
              if (e.target.value === '__add__') { setAdding({ preset: OTHER, name: '', location: '' }); return; } // not in the list: type it yourself
              setPicked((e.target.value || null) as Id<'instruments'> | null); setDone(null);
            }} style={{ ...input, marginBottom: 10 }}>
              <option value="">Select an instrument…</option>
              {instruments.map((i) => <option key={i._id} value={i._id} disabled={!i.bookable}>{i.name}{i.location ? ` (${i.location})` : ''} — {statusOf(i).text}</option>)}
              {data.can_add_instrument && <option value="__add__">Other: my instrument isn't listed (add it)</option>}
            </select>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {instruments.map((i, n) => {
                const st = statusOf(i);
                const inUse = bookings.find((b) => b.instrument_id === i._id && b.start_time <= now && b.end_time > now);
                const next = bookings.find((b) => b.instrument_id === i._id && b.start_time > now);
                return (
                  <div key={i._id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 12px', flexWrap: 'wrap', borderTop: n ? '1px solid var(--border)' : 'none', background: picked === i._id ? 'rgba(0,113,188,0.08)' : undefined }}>
                    <button type="button" disabled={!i.bookable} onClick={() => { setPicked(i._id); setDone(null); }} title={i.bookable ? 'Book this instrument' : undefined}
                      style={{ flex: 1, minWidth: 160, background: 'none', border: 0, padding: 0, textAlign: 'left', color: 'var(--text)', cursor: i.bookable ? 'pointer' : 'default' }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{i.name}</div>
                      <div style={{ fontSize: 11, color: inUse ? 'var(--warn-text)' : 'var(--text-muted)' }}>
                        {i.requires_training && !i.trained ? <span style={{ color: 'var(--warn-text)' }}>You need training for this one · </span> : null}
                        {i.calibration_overdue ? <span style={{ color: 'var(--bad-text)' }}>Calibration overdue · </span> : null}
                        {[i.location, inUse ? `In use until ${fmtClock(inUse.end_time, prefs.tz)} · ${inUse.person_name ?? inUse.user_name}` : i.bookable ? 'Free now' : '', next && `next booked ${when(next.start_time)}`].filter(Boolean).join(' · ')}
                      </div>
                    </button>
                    <span style={{ padding: '2px 9px', borderRadius: 'var(--r-xl)', fontSize: 11, fontWeight: 700, color: st.color, background: st.bg }}>{st.text}</span>
                    {data.can_manage && (
                      <button className="btn btn-secondary btn-sm" onClick={() => act(() => setActive({ token: token!, id: i._id, active: !i.bookable }), i.bookable ? 'Marked not used' : 'Marked active')}>{i.bookable ? 'Mark not used' : 'Mark active'}</button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* 2. Choose time and confirm, same page */}
      <section aria-label="Book" className="card" style={{ padding: 16 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>2. Pick a time and confirm</h3>
        {!current ? <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Choose an instrument on the left.</div> : (
          <>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>{current.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>Working hours {fmtMin(current.work_start_min)} to {fmtMin(current.work_end_min)}. Other times need admin / PI approval.</span>
              {data.can_manage && !hours && <button type="button" className="btn btn-sm btn-secondary" onClick={() => setHoursDraft({ start: `${String(Math.floor(current.work_start_min / 60)).padStart(2, '0')}:${String(current.work_start_min % 60).padStart(2, '0')}`, end: `${String(Math.floor(current.work_end_min / 60)).padStart(2, '0')}:${String(current.work_end_min % 60).padStart(2, '0')}` })}>Set hours</button>}
              {data.can_manage && rulesFor !== current._id && <button type="button" className="btn btn-sm btn-secondary" onClick={() => setRulesFor(current._id)}>Booking rules</button>}
              {data.can_manage && hours && (
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <input aria-label="Working hours start" type="time" value={hours.start} onChange={(e) => setHoursDraft({ ...hours, start: e.target.value })} style={{ ...input, width: 110 }} />
                  <input aria-label="Working hours end" type="time" value={hours.end} onChange={(e) => setHoursDraft({ ...hours, end: e.target.value })} style={{ ...input, width: 110 }} />
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => { const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); act(async () => { await setHours({ token: token!, id: current._id, start_min: m(hours.start), end_min: m(hours.end) }); setHoursDraft(null); }, 'Working hours saved'); }}>Save</button>
                </span>
              )}
            </div>
            {data.can_manage && rulesFor === current._id && <BookingRules key={current._id} instrument={current} onDone={() => setRulesFor(null)} />}
            {(!current.trained || current.calibration_overdue) && (
              <div role="note" style={{ fontSize: 13, lineHeight: 1.5, padding: '10px 14px', marginBottom: 12, borderRadius: 'var(--r-md)', background: 'var(--surface2)' }}>
                {!current.trained && <div>Only trained people can book this. Ask a manager or your PI to record your training under Safety &amp; Quality.</div>}
                {current.calibration_overdue && <div>Calibration is overdue, so it can’t be booked until a manager records a new date.</div>}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginBottom: 10 }}>
              <div style={{ flex: 2, minWidth: 200 }}>
                <label style={lbl} htmlFor="bk-tz">Time zone</label>
                <select id="bk-tz" value={prefs.auto ? '__auto__' : prefs.tz} onChange={(e) => { setDone(null); if (e.target.value === '__auto__') setPrefs({ auto: true }); else setPrefs({ auto: false, tz: e.target.value }); }} style={input}>
                  <option value="__auto__">Auto-detect: {tzLabel(detectTimeZone())}</option>
                  {zones.map((z) => <option key={z} value={z}>{tzLabel(z)}</option>)}
                </select>
              </div>
              <div style={{ flex: 1, minWidth: 130 }}>
                <label style={lbl} htmlFor="bk-fmt">Date format</label>
                <select id="bk-fmt" value={prefs.format} onChange={(e) => setPrefs({ format: e.target.value as typeof prefs.format })} style={input}>
                  {DATE_FORMATS.map((f) => <option key={f}>{f}</option>)}
                </select>
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>Booking {fmtDay(date, prefs.format)} {from} to {fmtDay(toDate || date, prefs.format)} {to} ({prefs.tz}).</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              <div><label style={lbl} htmlFor="bk-lab">Lab name</label><input id="bk-lab" value={labName ?? data.lab} onChange={(e) => setLabName(e.target.value)} placeholder="Lab name" style={input} /></div>
              <div><label style={lbl} htmlFor="bk-person">Person name</label><input id="bk-person" value={personName ?? data.person} onChange={(e) => setPersonName(e.target.value)} placeholder="Your name" style={input} /></div>
              <div style={{ gridColumn: '1 / -1' }}><label style={lbl} htmlFor="bk-room">Room number</label><input id="bk-room" value={room ?? current.location ?? ''} onChange={(e) => setRoom(e.target.value)} placeholder="e.g. Room 214" style={input} /></div>
              <div><label style={lbl} htmlFor="bk-date">From date</label><input id="bk-date" type="date" min={today()} value={date} onChange={(e) => { setDate(e.target.value); setDone(null); }} style={input} /></div>
              <div><label style={lbl} htmlFor="bk-from">From time</label><input id="bk-from" type="time" value={from} onChange={(e) => { setFrom(e.target.value); setDone(null); }} style={input} /></div>
              <div><label style={lbl} htmlFor="bk-todate">To date</label><input id="bk-todate" type="date" min={date} value={toDate || date} onChange={(e) => { setToDate(e.target.value); setDone(null); }} style={input} /></div>
              <div><label style={lbl} htmlFor="bk-to">To time</label><input id="bk-to" type="time" value={to} onChange={(e) => { setTo(e.target.value); setDone(null); }} style={input} /></div>
            </div>
            {/* Quick lengths: set the end from the start in one click */}
            <div role="group" aria-label="Quick length" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', alignSelf: 'center' }}>Length:</span>
              {[[30, '30 min'], [60, '1 h'], [120, '2 h'], [240, '4 h'], [480, 'Full day']].map(([mins, label]) => (
                <button key={label} type="button" className="btn btn-sm btn-secondary" onClick={() => {
                  const end = zonedToUtc(date, from, prefs.tz) + (mins as number) * 60_000;
                  const endDay = dayIn(end, prefs.tz);
                  setToDate(endDay === date ? '' : endDay);
                  setTo(timeIn(end, prefs.tz)); setDone(null);
                }}>{label}</button>
              ))}
            </div>
            <label style={lbl} htmlFor="bk-purpose">What for? (optional)</label>
            <input id="bk-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. qPCR plate, 96 wells" style={{ ...input, marginBottom: 10 }} />
            {data.accounts.length > 0 && !!(current.rate_per_hour || current.no_show_fee) && <>
              <label style={lbl} htmlFor="bk-account">Charge to{current.rate_per_hour ? ` ($${current.rate_per_hour} per hour)` : ''}</label>
              <select id="bk-account" value={account} onChange={(e) => setAccount(e.target.value as Id<'billing_accounts'> | '')} style={{ ...input, marginBottom: 10 }}>
                <option value="">{data.accounts.find((a) => a.mine)?.name ?? 'Not sure, the manager decides'}</option>
                {data.accounts.filter((a) => a._id !== data.accounts.find((x) => x.mine)?._id).map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}
              </select>
            </>}
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
              <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} /> Reminder: notify me every 2 days until the booking starts
            </label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', marginBottom: 12 }}>
              <div style={{ flex: 1, minWidth: 150 }}>
                <label style={lbl} htmlFor="bk-repeat">Repeat</label>
                <select id="bk-repeat" value={every} onChange={(e) => { setEvery(Number(e.target.value)); setDone(null); }} style={input}>
                  {REPEATS.map((r) => <option key={r.days} value={r.days}>{r.label}</option>)}
                </select>
              </div>
              {every > 0 && <div style={{ flex: 1, minWidth: 150 }}><label style={lbl} htmlFor="bk-until">Until</label><input id="bk-until" type="date" min={date} value={until} onChange={(e) => setUntil(e.target.value)} style={input} /></div>}
              {every > 0 && until && <span style={{ fontSize: 12, color: 'var(--text-muted)', paddingBottom: 10 }}>{later.length + 1} {later.length ? 'dates' : 'date'}</span>}
            </div>
            {taken && !done ? (
              <div role="note" style={{ fontSize: 13, lineHeight: 1.5, padding: '12px 14px', borderRadius: 'var(--r-md)', background: 'var(--surface2)' }}>
                <div style={{ marginBottom: 10 }}>{taken.person_name ?? taken.user_name} has it from {when(taken.start_time)} to {fmtClock(taken.end_time, prefs.tz)}. Pick another time, or wait for this one. If it frees up before it starts, it is booked for you.</div>
                {taken.mine ? <span style={{ color: 'var(--text-muted)' }}>This is your own booking.</span> : <button className="btn btn-primary btn-sm" onClick={() => act(() => joinWaitlist({ token: token!, instrument_id: current._id, start_time: start, end_time: end, purpose, when_text: `${when(start)} to ${when(end)}`, start_min: mins(from), end_min: mins(to) }), 'You are on the waitlist')}>Join the waitlist</button>}
              </div>
            ) : <button className="btn btn-primary" onClick={submit} disabled={busy || !current.trained || current.calibration_overdue || (every > 0 && !until)} style={{ width: '100%' }}>{busy ? 'Booking…' : later.length ? `Confirm ${later.length + 1} bookings` : 'Confirm booking'}</button>}

            {done && (
              <div role="status" style={{ marginTop: 12, padding: 12, borderRadius: 'var(--r-md)', background: 'rgba(34,197,94,0.12)', color: 'var(--text)', fontSize: 13 }}>
                <strong>{done.pending ? `⏳ Waiting for approval: ${done.instrument}` : `✓ Booked: ${done.instrument}`}</strong><br />
                {personName ?? data.person}{(labName ?? data.lab) ? ` · ${labName ?? data.lab}` : ''}<br />
                From {when(done.start_time)} to {when(done.end_time)}{done.location ? ` · ${done.location}` : ''}<br />
                {done.booked > 1 && <>{done.booked} dates booked.<br /></>}
                {done.skipped.length > 0 && <div style={{ margin: '6px 0' }}><strong>Not booked:</strong><ul style={{ margin: '4px 0 0 18px' }}>{done.skipped.map((s) => <li key={s.start_time}>{when(s.start_time)}: {s.reason}</li>)}</ul></div>}
                {done.pending ? 'This is outside working hours, so an admin or PI must approve it. You will be notified.' : done.reminders ? `You will get a reminder every 2 days until it starts${data.emails ? ', and an email with a calendar invite' : ''}.` : 'No reminders set.'}
                {!done.pending && (() => {
                  const ev = { title: `${done.instrument} (LabOS booking)`, details: `Booked by ${personName ?? data.person}${purpose ? ` for ${purpose}` : ''}`, location: done.location, start: done.start_time, end: done.end_time };
                  return <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <a className="btn btn-sm btn-secondary" href={googleCalendarUrl(ev)} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => downloadIcs(ev)}>Download .ics (Outlook / Apple)</button>
                  </div>;
                })()}
              </div>
            )}

            <h4 style={{ margin: '16px 0 6px', fontSize: 13 }}>Already booked</h4>
            {itsBookings.length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Nothing yet. Any time is free.</div> : itsBookings.map((b) => (
              <div key={b._id} style={{ fontSize: 12, padding: '4px 0', borderTop: '1px solid var(--border)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ flex: 1 }}>{when(b.start_time)} to {fmtClock(b.end_time, prefs.tz)} · {b.person_name ?? b.user_name}{b.room ? ` · ${b.room}` : ''}{b.purpose ? ` · ${b.purpose}` : ''}</span>
                {b.can_cancel && <>
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (confirm('Mark this booking complete? The instrument becomes free for others.')) act(() => complete({ token: token!, id: b._id }), 'Booking completed'); }}>Complete</button>
                  <button className="btn btn-sm btn-secondary" onClick={() => { if (confirm('Cancel this booking?')) act(() => cancel({ token: token!, id: b._id }), 'Booking cancelled'); }}>Cancel</button>
                </>}
              </div>
            ))}
          </>
        )}
      </section>

      {/* 3. Calendar of the picked instrument; click days to set the from/to dates */}
      <section aria-label="Calendar" className="card" style={{ padding: 16 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>3. Calendar and notes</h3>
        {!current ? <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Choose an instrument to see when it is free.</div> : (
          <BookingCalendar key={current._id} bookings={itsBookings} from={date} to={toDate || date}
            notes={(notes ?? []).filter((n) => !n.instrument_id || n.instrument_id === current._id)}
            onAddNote={(day, text) => act(() => addNote({ token: token!, date: day, text, instrument_id: current._id }), 'Note added')}
            onDeleteNote={(id) => act(() => removeNote({ token: token!, id: id as Id<'calendar_notes'> }), 'Note deleted')}
            // First click sets the start day; a later day then sets the end day; another click starts over.
            onPick={(day) => { if (!toDate && day > date) setToDate(day); else { setDate(day); setToDate(''); } setDone(null); }} />
        )}
      </section>

      {/* Out-of-hours requests waiting for an admin / PI */}
      {data.can_manage && bookings.some((b) => b.can_decide) && (
        <section aria-label="Approvals" style={{ gridColumn: '1 / -1' }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Waiting for your approval</h3>
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {bookings.filter((b) => b.can_decide).map((b, n) => (
              <div key={b._id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px', flexWrap: 'wrap', borderTop: n ? '1px solid var(--border)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontWeight: 600 }}>{instruments.find((i) => i._id === b.instrument_id)?.name ?? 'Instrument'} · {b.person_name ?? b.user_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{when(b.start_time)} to {fmtClock(b.end_time, prefs.tz)}{b.purpose ? ` · ${b.purpose}` : ''}</div>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => act(() => decide({ token: token!, id: b._id, approve: true }), 'Approved')}>Approve</button>
                <button className="btn btn-secondary btn-sm" onClick={() => act(() => decide({ token: token!, id: b._id, approve: false }), 'Declined')}>Decline</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {waiting.some((w) => w.mine) && (
        <section aria-label="Waiting for" style={{ gridColumn: '1 / -1' }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Waiting for a slot</h3>
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {waiting.filter((w) => w.mine).map((w, n) => (
              <div key={w._id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px', flexWrap: 'wrap', borderTop: n ? '1px solid var(--border)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontWeight: 600 }}>{instruments.find((i) => i._id === w.instrument_id)?.name ?? 'Instrument'}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{when(w.start_time)} to {fmtClock(w.end_time, prefs.tz)} · {w.place === 1 ? 'You are next in line' : `Number ${w.place} in line`}</div>
                </div>
                <button className="btn btn-secondary btn-sm" onClick={() => act(() => leaveWaitlist({ token: token!, id: w._id }), 'Left the waitlist')}>Stop waiting</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* My bookings with the reminder switch */}
      <section aria-label="My bookings" style={{ gridColumn: '1 / -1' }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>My bookings</h3>
        {mine.length === 0 ? <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>You have no upcoming bookings.</div> : (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {mine.map((b, n) => (
              <div key={b._id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px', flexWrap: 'wrap', borderTop: n ? '1px solid var(--border)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontWeight: 600 }}>{instruments.find((i) => i._id === b.instrument_id)?.name ?? 'Instrument'}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{when(b.start_time)} to {fmtClock(b.end_time, prefs.tz)}{[b.room, b.lab_name, b.purpose, b.series_id && 'repeats'].filter(Boolean).map((x) => ` · ${x}`).join('')}</div>
                  {(() => { const m = instruments.find((i) => i._id === b.instrument_id)?.check_in_minutes; return m && !b.checked_in_at && b.status === 'confirmed' ? <div style={{ fontSize: 12, color: 'var(--warn-text)' }}>Check in within {m} minutes of the start, or it is released.</div> : null; })()}
                </div>
                <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={!!b.remind_every_2_days} disabled={b.start_time <= Date.now()} onChange={(e) => act(() => setReminder({ token: token!, id: b._id, on: e.target.checked }), e.target.checked ? 'Reminders on' : 'Reminders off')} />
                  Remind every 2 days
                </label>
                <button className="btn btn-primary btn-sm" onClick={() => { if (confirm('Mark this booking complete? The instrument becomes free for others.')) act(() => complete({ token: token!, id: b._id }), 'Booking completed'); }}>Mark complete</button>
                {b.checked_in_at ? <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ok-text)' }}>Checked in</span>
                  : b.status === 'confirmed' && now >= b.start_time - CHECK_IN_EARLY_MS && <button className="btn btn-primary btn-sm" onClick={() => act(() => checkIn({ token: token!, id: b._id }), 'Checked in')}>Check in</button>}
                {cancelling === b._id ? <>
                  <button className="btn btn-secondary btn-sm" onClick={() => { setCancelling(null); act(() => cancel({ token: token!, id: b._id }), 'Booking cancelled'); }}>Cancel this date</button>
                  <button className="btn btn-secondary btn-sm" onClick={() => { setCancelling(null); act(() => cancel({ token: token!, id: b._id, later_too: true }), 'Later bookings cancelled'); }}>This and all later dates</button>
                  <button className="btn btn-secondary btn-sm" onClick={() => setCancelling(null)}>Keep</button>
                </> : <button className="btn btn-secondary btn-sm" onClick={() => { if (b.series_id) setCancelling(b._id); else if (confirm('Cancel this booking?')) act(() => cancel({ token: token!, id: b._id }), 'Booking cancelled'); }}>Cancel</button>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
