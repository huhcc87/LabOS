import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { parseScan } from './scanCode';
import { StatusChip } from '../../lib/sampleStatus';
import { LocationPicker, type Location } from './LocationPicker';
import { CheckoutCard } from '../samples/Checkout';
import { StockResult, type StockHits } from './StockResult';

/** Label fields that map onto the sample record; everything else is kept under "details". */
const MAPPED = ['name', 'type', 'owner', 'volume', 'expiry'];
const lbl: React.CSSProperties = { display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 };

interface Form { sample_id: string; name: string; type: string; owner: string; volume: string; expiry: string; notes: string }

/** Scan a printed label (camera, USB scanner or typed), then choose where to store the sample. */
export default function ScanStore({ initialCode }: { initialCode?: string }) {
  const { token, user } = useAuth();
  const t = token ?? undefined;
  const [code, setCode] = useState<string | null>(initialCode ? parseScan(initialCode) : null);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState('');
  const [moving, setMoving] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const result = useQuery(api.labels.lookup, code && token ? { token: t, code } : 'skip');
  // The same scan also covers stock: a lot label, an item barcode or an open order.
  const stock = useQuery(api.receiving.lookup, code && token ? { token: t, code } : 'skip') as StockHits | undefined;
  const stockOnly = !!result && !result.known && !!stock && stock.orders.length + stock.items.length + stock.lots.length > 0;
  const store = useMutation(api.labels.store);
  const unstore = useMutation(api.labels.unstore);
  const markCollected = useMutation(api.labels.markCollected);

  const reset = () => { setCode(null); setTyped(''); setMoving(false); setDone(null); setTypedError(''); };
  const accept = useCallback((text: string) => {
    const c = parseScan(text);
    if (!c) { setTypedError('Nothing to read. Scan again or type the code.'); return false; }
    setTypedError(''); setCode(c); setDone(null); setMoving(false); return true;
  }, []);

  return (
    <div style={{ maxWidth: 760 }}>
      {done && (
        <div role="status" style={{ padding: 14, borderRadius: 'var(--r-md)', background: 'var(--ok-bg)', color: 'var(--ok-text)', marginBottom: 16, fontWeight: 700 }}>
          Stored: {done}
          <button className="btn btn-sm btn-secondary" style={{ marginLeft: 12 }} onClick={reset}>Scan next</button>
        </div>
      )}

      {!code && !done && (
        <>
          <Camera onCode={accept} />
          <form onSubmit={e => { e.preventDefault(); accept(typed); }} style={{ marginTop: 16 }}>
            <label htmlFor="scan-input" style={lbl}>Or scan with a USB scanner, or type or paste any code</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input id="scan-input" className="form-input" style={{ flex: 1 }} value={typed} autoFocus placeholder="Any QR code or barcode text" onChange={e => setTyped(e.target.value)} />
              <button className="btn btn-primary" type="submit" disabled={!typed.trim()}>Find</button>
            </div>
            {typedError && <p role="alert" style={{ color: 'var(--bad-text)', fontSize: 13, margin: '6px 0 0' }}>{typedError}</p>}
          </form>
        </>
      )}

      {code && !done && (result === undefined || stock === undefined ? <p style={{ color: 'var(--text-muted)' }}>Looking up {code}…</p> : (
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 18, margin: 0 }}>{code}</h2>
            <button className="btn btn-sm btn-secondary" onClick={reset}>Scan another</button>
          </div>
          {result.known && result.sample && <SampleSummary sample={result.sample} onCollect={result.sample.status === 'not collected' ? async () => { try { await markCollected({ token: t, code }); toast.success('Marked collected'); } catch (e) { toast.error(errText(e)); } } : undefined} />}
          {result.known && result.sample && !moving && <div style={{ marginBottom: 12 }}><CheckoutCard key={result.sample.sample_id} sampleId={result.sample.sample_id} status={result.sample.status} onDone={reset} /></div>}
          {result.known && result.stored && !moving ? (
            <>
              <p style={{ margin: '12px 0', fontSize: 14 }}>{result.sample?.status === 'checked out' ? 'Its place is' : 'Already stored at'} <strong>{result.stored.path}</strong>.</p>
              <Details details={result.known ? result.details : {}} />
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button className="btn btn-secondary" onClick={() => setMoving(true)}>Move to another position</button>
                <button className="btn btn-secondary" onClick={async () => { try { await unstore({ token: t, code, reason: 'used_up' }); toast.success('Marked as used up'); reset(); } catch (e) { toast.error(errText(e)); } }}>Used up</button>
                <button className="btn btn-secondary" onClick={async () => { try { await unstore({ token: t, code, reason: 'discarded' }); toast.success('Marked as discarded'); reset(); } catch (e) { toast.error(errText(e)); } }}>Discard</button>
                <button className="btn btn-sm" style={{ background: 'var(--bad-bg)', color: 'var(--bad-text)', border: '1px solid transparent', fontWeight: 700 }}
                  onClick={async () => { try { await unstore({ token: t, code }); toast.success('Removed from storage'); reset(); } catch (e) { toast.error(errText(e)); } }}>
                  Remove from storage
                </button>
              </div>
            </>
          ) : stockOnly && stock ? (
            <div style={{ marginTop: 12 }}><StockResult code={code} hits={stock} onChanged={() => {}} /></div>
          ) : (
            <StoreForm
              code={code} token={t} defaultOwner={user?.full_name ?? ''}
              details={result.known ? result.details : {}} known={result.known}
              onSave={async (loc, form, extra) => {
                const [exp] = [form.expiry ? new Date(`${form.expiry}T00:00:00`).getTime() : undefined];
                await store({
                  token: t, code, ...loc,
                  sample: { sample_id: form.sample_id, label: form.name, sample_type: form.type, owner: form.owner, volume: form.volume, expiry_date: exp, notes: form.notes, details: extra },
                });
                const path = result.known && result.stored ? 'moved' : 'saved';
                setDone(`${code} ${path} — ${form.name || form.sample_id}`);
              }}
            />
          )}
          {result.known && result.history.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <h3 style={{ fontSize: 13, margin: '0 0 6px', color: 'var(--text-secondary)' }}>History</h3>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: 13 }}>
                {result.history.map(h => (
                  <li key={h.id} style={{ padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                    <strong>{h.event}</strong> · {h.description}
                    <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{h.user} · {new Date(h.at).toLocaleString()}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** What the Samples page knows about this tube: status, when and how it was collected, freezer reminder. */
function SampleSummary({ sample, onCollect }: { sample: { sample_id: string; status: string; collected_at: number; method: string; freeze_by: string }; onCollect?: () => void }) {
  const due = sample.freeze_by && sample.status !== 'stored' && !['shipped', 'disposed', 'consumed', 'not collected'].includes(sample.status)
    ? new Date(sample.freeze_by) : null;
  return (
    <div style={{ margin: '12px 0', padding: 12, borderRadius: 'var(--r-md)', background: 'var(--surface2)', fontSize: 14, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <StatusChip status={sample.status} />
        <span style={{ color: 'var(--text-muted)' }}>Sample {sample.sample_id}</span>
        {onCollect && <button className="btn btn-sm btn-primary" onClick={onCollect}>Mark collected now</button>}
      </div>
      <div style={{ color: 'var(--text-muted)' }}>
        {sample.status === 'not collected' ? 'Planned for' : 'Collected'} {new Date(sample.collected_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
        {sample.method ? ` · ${sample.method}` : ''}
      </div>
      {due && (
        <div role="alert" style={{ fontWeight: 700, color: due.getTime() < Date.now() ? 'var(--bad-text)' : 'var(--warn-text)' }}>
          {due.getTime() < Date.now() ? '!! Should already be in the freezer' : '! Put in the freezer by'} {due.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
      )}
    </div>
  );
}

/** Readable names for the keys a printed label saves. */
const DETAIL_NAMES: Record<string, string> = { date: 'Prep date', expiry: 'Expires', lot: 'Lot #', stamped: 'Printed', storage: 'Storage' };

function Details({ details }: { details: Record<string, string> }) {
  // Saved details come back in alphabetical order; the name reads best first.
  const entries = Object.entries(details).sort(([a], [b]) => Number(b === 'name') - Number(a === 'name'));
  if (!entries.length) return null;
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 14px', margin: 0, fontSize: 14 }}>
      {entries.map(([k, v]) => (<div key={k} style={{ display: 'contents' }}><dt style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>{DETAIL_NAMES[k] ?? k}</dt><dd style={{ margin: 0 }}>{v}</dd></div>))}
    </dl>
  );
}

function StoreForm({ code, token, defaultOwner, details, known, onSave }: {
  code: string; token: string | undefined; defaultOwner: string; details: Record<string, string>; known: boolean;
  onSave: (loc: Location, form: Form, extra: Record<string, string>) => Promise<void>;
}) {
  const [form, setForm] = useState<Form>({
    sample_id: code, name: details.name ?? '', type: details.type ?? '', owner: details.owner ?? defaultOwner,
    volume: details.volume ?? '', expiry: /^\d{4}-\d{2}-\d{2}$/.test(details.expiry ?? '') ? details.expiry : '', notes: '',
  });
  const [loc, setLoc] = useState<Location | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const extra = Object.fromEntries(Object.entries(details).filter(([k]) => !MAPPED.includes(k)));
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));
  const onLoc = useCallback((l: Location | null) => setLoc(l), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loc) return;
    setBusy(true); setError('');
    try { await onSave(loc, form, extra); } catch (err) { setError(errText(err)); setBusy(false); }
  };

  return (
    <form onSubmit={submit} style={{ marginTop: 14 }}>
      {!known && <p className="auth-note warn">This isn't a LabOS label (it may come from a supplier or another system), so there are no saved details yet. Fill them in and it is stored the same way.</p>}
      {known && Object.keys(details).length > 0 && (
        <div style={{ margin: '0 0 14px', padding: 12, borderRadius: 'var(--r-md)', background: 'var(--surface2)' }}><Details details={details} /></div>
      )}
      <h3 style={{ fontSize: 15, margin: '0 0 10px' }}>Where to store it</h3>
      <LocationPicker token={token} onChange={onLoc} />
      {error && <p role="alert" style={{ color: 'var(--bad-text)', fontSize: 13 }}>{error}</p>}
      <button className="btn btn-primary" type="submit" disabled={busy || !loc || !(form.name.trim() || form.sample_id.trim())} style={{ margin: '16px 0' }}>
        {busy ? 'Saving…' : 'Store sample'}
      </button>
      <details open={!known || !form.name.trim()} style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Sample details {known && form.name.trim() ? '(from the label, change if needed)' : ''}</summary>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 12 }}>
        <div><label style={lbl} htmlFor="ss-name">Name *</label><input id="ss-name" className="form-input" style={{ width: '100%' }} value={form.name} onChange={set('name')} /></div>
        <div><label style={lbl} htmlFor="ss-id">Sample ID</label><input id="ss-id" className="form-input" style={{ width: '100%' }} value={form.sample_id} onChange={set('sample_id')} /></div>
        <div><label style={lbl} htmlFor="ss-type">Type</label><input id="ss-type" className="form-input" style={{ width: '100%' }} value={form.type} onChange={set('type')} /></div>
        <div><label style={lbl} htmlFor="ss-owner">Owner</label><input id="ss-owner" className="form-input" style={{ width: '100%' }} value={form.owner} onChange={set('owner')} /></div>
        <div><label style={lbl} htmlFor="ss-vol">Volume</label><input id="ss-vol" className="form-input" style={{ width: '100%' }} value={form.volume} onChange={set('volume')} /></div>
        <div><label style={lbl} htmlFor="ss-exp">Expiry</label><input id="ss-exp" type="date" className="form-input" style={{ width: '100%' }} value={form.expiry} onChange={set('expiry')} /></div>
      </div>
      <div style={{ marginBottom: 12 }}><label style={lbl} htmlFor="ss-notes">Notes</label><textarea id="ss-notes" className="form-input" style={{ width: '100%', resize: 'vertical' }} rows={2} value={form.notes} onChange={set('notes')} /></div>
      </details>
    </form>
  );
}

/** Camera scanner using ZXing; stops itself after a successful read. */
function Camera({ onCode }: { onCode: (text: string) => boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const [on, setOn] = useState(false);
  const [error, setError] = useState('');

  const halt = useCallback(() => { stop.current?.(); stop.current = null; setOn(false); }, []);
  useEffect(() => halt, [halt]);

  const start = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) { setError('This browser can’t use the camera here. Camera scanning needs HTTPS (or localhost).'); return; }
    setOn(true);
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const controls = await new BrowserMultiFormatReader().decodeFromVideoDevice(undefined, video.current!, (result, _err, c) => {
        if (result && onCode(result.getText())) { c.stop(); setOn(false); stop.current = null; }
      });
      stop.current = () => controls.stop();
    } catch (e) {
      setOn(false);
      setError((e as Error)?.name === 'NotAllowedError' ? 'Camera permission was denied. Allow the camera in your browser, or type the code below.' : 'Could not start the camera. You can type the code below instead.');
    }
  };

  return (
    <div>
      {on && <video ref={video} muted playsInline style={{ width: '100%', maxWidth: 420, borderRadius: 'var(--r-md)', background: '#000', display: 'block', marginBottom: 10 }} aria-label="Camera preview" />}
      {on ? <button className="btn btn-secondary" onClick={halt}>Stop camera</button>
        : <button className="btn btn-primary" onClick={start}>Scan with camera</button>}
      {error && <p role="alert" style={{ color: 'var(--bad-text)', fontSize: 13, margin: '8px 0 0' }}>{error}</p>}
    </div>
  );
}
