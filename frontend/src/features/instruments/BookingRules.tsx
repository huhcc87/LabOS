import { useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Doc } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { fromDay, toDay } from '../../lib/day';

const num = (s: string): number | null => (s.trim() === '' ? null : Number(s));
const text = (n?: number) => (n === undefined ? '' : String(n));
const row: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 };
const small: React.CSSProperties = { width: 84 };

/** What a manager decides for one instrument: who may book it, when it is blocked, check-in, and prices. */
export default function BookingRules({ instrument: i, onDone }: { instrument: Doc<'instruments'>; onDone: () => void }) {
  const { token } = useAuth();
  const save = useMutation(api.bookingQueue.setRules);
  const [f, setF] = useState({
    training: !!i.requires_training, retrain: text(i.retrain_months), calibration: !!i.block_when_calibration_due, due: toDay(i.next_calibration),
    checkIn: !!i.check_in_minutes, minutes: text(i.check_in_minutes ?? 15), rate: text(i.rate_per_hour), outside: text(i.external_rate_per_hour), fee: text(i.no_show_fee),
  });
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await save({
        token: token!, id: i._id, requires_training: f.training, retrain_months: f.training ? num(f.retrain) : null,
        block_when_calibration_due: f.calibration, next_calibration: f.due ? fromDay(f.due) : null,
        check_in_minutes: f.checkIn ? num(f.minutes) ?? 15 : null, rate_per_hour: num(f.rate), external_rate_per_hour: num(f.outside), no_show_fee: num(f.fee),
      });
      toast.success('Booking rules saved');
      onDone();
    } catch (err) { toast.error(errText(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} aria-label={`Booking rules for ${i.name}`} style={{ display: 'grid', gap: 12, padding: 14, marginBottom: 14, borderRadius: 'var(--r-lg)', background: 'var(--surface2)' }}>
      <div style={row}>
        <label style={row}><input type="checkbox" checked={f.training} onChange={(e) => setF({ ...f, training: e.target.checked })} /> Only trained people can book</label>
        {f.training && <label style={row}>Retrain every <input className="form-input" style={small} type="number" min={1} placeholder="never" value={f.retrain} onChange={(e) => setF({ ...f, retrain: e.target.value })} /> months</label>}
      </div>
      <div style={row}>
        <label style={row}><input type="checkbox" checked={f.calibration} onChange={(e) => setF({ ...f, calibration: e.target.checked })} /> Stop bookings when calibration is overdue</label>
        <label style={row}>Next calibration <input className="form-input" style={{ width: 160 }} type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
      </div>
      <div style={row}>
        <label style={row}><input type="checkbox" checked={f.checkIn} onChange={(e) => setF({ ...f, checkIn: e.target.checked })} /> Release the slot if nobody checks in</label>
        {f.checkIn && <label style={row}>within <input className="form-input" style={small} type="number" min={5} max={240} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /> minutes</label>}
      </div>
      <div style={row}>
        <label style={row}>Price per hour $<input className="form-input" style={small} type="number" min={0} step="0.01" placeholder="free" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
        <label style={row}>Outside users $<input className="form-input" style={small} type="number" min={0} step="0.01" value={f.outside} onChange={(e) => setF({ ...f, outside: e.target.value })} /></label>
        <label style={row}>No-show fee $<input className="form-input" style={small} type="number" min={0} step="0.01" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></label>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-sm btn-primary" disabled={busy}>Save rules</button>
        <button type="button" className="btn btn-sm btn-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
