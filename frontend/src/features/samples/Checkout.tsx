/** Taking samples out of the freezer and bringing them back: the form, the card for one sample, and the list of what is out. */
import { useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { localDateTime } from '../../lib/useLabSamples';
import { returnTimes, span, useOut, type OutSample } from './useOut';

const box: React.CSSProperties = { padding: 14, borderRadius: 'var(--r-lg)', background: 'var(--surface2)', display: 'grid', gap: 10, fontSize: 14 };
const row: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };

async function run(work: () => Promise<unknown>, done: string, after?: () => void) {
  try { await work(); toast.success(done); after?.(); } catch (e) { toast.error(errText(e)); }
}

/** Return time as one tap, or an exact time. */
function DuePicker({ onPick, busy }: { onPick: (at: number) => void; busy?: boolean }) {
  const [exact, setExact] = useState('');
  const [times] = useState(() => returnTimes(new Date()));
  return (
    <div style={row}>
      {times.map((t) => <button key={t.label} type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => onPick(t.at)}>{t.label}</button>)}
      <label style={{ ...row, fontSize: 13 }}>or until
        <input type="datetime-local" className="form-input" style={{ width: 210 }} value={exact} min={localDateTime(new Date())} onChange={(e) => setExact(e.target.value)} />
      </label>
      {exact && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onPick(new Date(exact).getTime())}>Use this time</button>}
    </div>
  );
}

/** Check out one sample or a whole selection. */
export function CheckOutForm({ ids, onDone }: { ids: string[]; onDone?: () => void }) {
  const { token } = useAuth();
  const checkOut = useMutation(api.sampleCheckout.checkOut);
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const take = async (due_at: number) => {
    setBusy(true);
    await run(() => checkOut({ token: token!, ids, due_at, purpose }), ids.length > 1 ? `${ids.length} samples checked out` : `${ids[0]} checked out`, onDone);
    setBusy(false);
  };
  return (
    <section aria-label="Check out" style={box}>
      <strong>{ids.length > 1 ? `Take ${ids.length} samples out` : 'Take it out'}</strong>
      <input className="form-input" aria-label="What for" placeholder="What for? (optional)" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={300} />
      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Bring back within: choosing a time checks it out. Its freezer position stays reserved.</span>
      <DuePicker onPick={take} busy={busy} />
    </section>
  );
}

function ReturnForm({ o, onDone }: { o: OutSample; onDone?: () => void }) {
  const { token } = useAuth();
  const putBack = useMutation(api.sampleCheckout.putBack);
  const moreTime = useMutation(api.sampleCheckout.moreTime);
  const [thawed, setThawed] = useState(o.place !== null); // out of a freezer, so it most likely thawed
  const [left, setLeft] = useState(o.quantity);
  const [extend, setExtend] = useState(false);
  const id = { token: token!, sample_id: o.sample_id };
  return (
    <>
      <div style={row}>
        <label style={{ ...row, fontSize: 13 }}><input type="checkbox" checked={thawed} onChange={(e) => setThawed(e.target.checked)} /> It thawed (thaw {o.thaws + 1})</label>
        <label style={{ ...row, fontSize: 13 }}>Amount left <input className="form-input" style={{ width: 90 }} value={left} onChange={(e) => setLeft(e.target.value)} /> {o.unit}</label>
      </div>
      <div style={row}>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => run(() => putBack({ ...id, thawed, left: left !== o.quantity ? left : undefined }), `${o.sample_id} is back`, onDone)}>{o.place ? 'Put back' : 'Returned'}</button>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => { if (confirm(`Mark ${o.sample_id} as used up? This frees its freezer position.`)) run(() => putBack({ ...id, used_up: true }), `${o.sample_id} marked used up`, onDone); }}>Used up</button>
        <button type="button" className="btn btn-sm btn-secondary" aria-expanded={extend} onClick={() => setExtend(!extend)}>More time</button>
      </div>
      {extend && <DuePicker onPick={(due_at) => run(() => moreTime({ ...id, due_at }), 'Return time changed', () => setExtend(false))} />}
    </>
  );
}

const Due = ({ o }: { o: OutSample }) => (
  <span style={{ fontWeight: 600, color: o.overdue ? 'var(--bad-text)' : 'var(--text-muted)' }}>{o.overdue ? `Late by ${span(Date.now() - o.due_at)}` : `Due back in ${span(o.due_at - Date.now())}`}</span>
);

/** One sample: who has it and how to bring it back, or the form to take it out. */
export function CheckoutCard({ sampleId, status, onDone }: { sampleId: string; status: string; onDone?: () => void }) {
  const { token } = useAuth();
  const o = useOut(token).find((x) => x.sample_id === sampleId);
  const [open, setOpen] = useState(false);
  if (o) return (
    <section aria-label="Checked out" style={box}>
      <div style={row}><strong>Out with {o.mine ? 'you' : o.person}</strong><Due o={o} /></div>
      {(o.purpose || o.place) && <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{[o.purpose, o.place && `Goes back to ${o.place}`].filter(Boolean).join(' · ')}</span>}
      <ReturnForm key={o._id} o={o} onDone={onDone} />
    </section>
  );
  if (['not collected', 'shipped', 'consumed', 'disposed'].includes(status.toLowerCase())) return null;
  return open ? <CheckOutForm ids={[sampleId]} onDone={() => { setOpen(false); onDone?.(); }} />
    : <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>Check out</button>;
}

/** What is out of storage now, late ones first. Nothing is shown when everything is in its place. */
export function OutNow() {
  const { token } = useAuth();
  const out = useOut(token);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!out.length) return null;
  const late = out.filter((o) => o.overdue).length;
  return (
    <section aria-label="Samples checked out" className="card" style={{ padding: 0, marginBottom: 16, overflow: 'hidden' }}>
      <h3 style={{ margin: 0, padding: '12px 14px', fontSize: 14 }}>{out.length} {out.length === 1 ? 'sample is' : 'samples are'} checked out{late > 0 && <span style={{ color: 'var(--bad-text)' }}> · {late} late</span>}</h3>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        {out.map((o) => (
          <div key={o._id} style={{ borderTop: '1px solid var(--border)', padding: '10px 14px', display: 'grid', gap: 10 }}>
            <div style={{ ...row, fontSize: 13 }}>
              <strong style={{ color: 'var(--accent)' }}>{o.sample_id}</strong>
              <span>{o.mine ? 'You' : o.person}{o.purpose ? ` · ${o.purpose}` : ''}</span>
              <Due o={o} />
              <button type="button" className="btn btn-sm btn-secondary" style={{ marginLeft: 'auto' }} aria-expanded={openId === o._id} onClick={() => setOpenId(openId === o._id ? null : o._id)}>{openId === o._id ? 'Close' : 'Bring back'}</button>
            </div>
            {openId === o._id && <ReturnForm o={o} onDone={() => setOpenId(null)} />}
          </div>
        ))}
      </div>
    </section>
  );
}
