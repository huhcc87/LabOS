import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from '../../context/NavigationContext';
import { errText } from '../../lib/errors';
import { openRecord } from '../../lib/find';
import { toDay } from '../../lib/day';
import { CustomFieldsEditor, CustomFieldsList } from '../fields/CustomFields';
import { filledOnly } from '../fields/customValues';
import { FileList } from '../records/FileList';
import { HistoryList, type HistoryLine } from '../records/HistoryList';
import '../records/records.css';

type Request = Doc<'reagent_cart'>;
const money = (n?: number | null) => (n == null ? '' : n.toLocaleString(undefined, { style: 'currency', currency: 'USD' }));
const date = (ms?: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
/** Midday, so the day stays the same in every time zone. */
const midday = (day: string) => (day ? new Date(`${day}T12:00`).getTime() : undefined);

export const statusOf = (r: { status: string; endorsed_by?: string; is_backordered?: boolean }): { text: string; tone: string } =>
  r.status === 'pending' ? (r.endorsed_by ? { text: 'Waiting for the PI', tone: 'warn' } : { text: 'Waiting for approval', tone: 'warn' })
    : r.status === 'ordered' && r.is_backordered ? { text: 'On back order', tone: 'warn' }
    : ({ approved: { text: 'Approved', tone: 'info' }, ordered: { text: 'Ordered', tone: 'info' }, received: { text: 'Received', tone: 'ok' }, rejected: { text: 'Not approved', tone: 'bad' } } as Record<string, { text: string; tone: string }>)[r.status] ?? { text: r.status, tone: '' };

const VERBS: Record<string, (h: HistoryLine) => string> = {
  request: () => 'asked for it', approve: () => 'approved it', endorse: () => 'approved it and passed it to the PI', reject: () => 'did not approve it', order: () => 'ordered it', update: () => 'changed it',
};

interface Props { id: string; onClose: () => void; onOpen: (id: string) => void; onApprove: (id: string) => void; onReject: (id: string) => void; onOrder: (id: string) => void; onCancelRequest: (id: string) => void; onReceive: (id: string) => void }

/** Everything about one request in one window. The lists stay live while it is open. */
export function RequestDetails({ id, onClose, onOpen, onApprove, onReject, onOrder, onCancelRequest, onReceive }: Props) {
  const { token } = useAuth();
  const navigate = useNavigate();
  const d = useQuery(api.requestDetails.detail, token ? { token, id: id as Id<'reagent_cart'> } : 'skip');
  const say = useMutation(api.requestDetails.comment);
  const unsay = useMutation(api.requestDetails.removeComment);
  const again = useMutation(api.requestDetails.again);
  const [editing, setEditing] = useState<'' | 'request' | 'order'>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { const r = await fn(); if (done) toast.success(done); return r; } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  if (!d) return <Modal isOpen onClose={onClose} title="Request" size="lg"><p className="rec-empty">Loading…</p></Modal>;
  const r = d.request, s = statusOf(r);
  const canEdit = (d.isMine || d.isManager) && !['ordered', 'received'].includes(r.status);
  const isSafe = !!r.url && /^https?:\/\//i.test(r.url);
  const facts: [string, React.ReactNode][] = [
    ['Vendor', r.supplier], ['Catalog number', r.catalog_number], ['Size', r.size ?? r.unit], ['Type', r.type], ['Quantity', r.quantity], ['Price each', money(r.unit_price)], ['Total', r.unit_price !== undefined && money(r.unit_price * r.quantity)],
    ['Asked by', `${d.requested_by}, ${date(r.imported_requested_at ?? r.created_at)}`], ['Approved by', d.approved_by && `${d.approved_by}, ${date(r.approved_at)}`], ['Passed on by', !d.approved_by && d.endorsed_by],
    ['Needed by', date(r.needed_by)], ['Urgency', r.urgency === 'urgent' && 'Urgent'], ['Grant', r.grant], ['Project', r.project], ['Budget code', r.budget_code], ['CAS number', r.cas],
    ['Product page', isSafe && <a href={r.url} target="_blank" rel="noopener noreferrer">Open</a>],
  ];
  const order: [string, React.ReactNode][] = [
    ['Order number', r.po_number], ['Ordered', date(r.ordered_at)], ['Requisition number', r.requisition_number], ['Confirmation number', r.confirmation_number], ['Tracking number', r.tracking_number], ['Shipping', money(r.shipping_cost)], ['Expected', date(r.expected_at)], ['Received', r.received_quantity ? `${r.received_quantity} of ${r.quantity}` : ''],
  ];
  const show = (rows: [string, React.ReactNode][]) => <dl className="rec-facts">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
  const send = async () => { const t = text; if (!t.trim()) return; if ((await run(() => say({ token: token!, id: r._id, text: t }).then(() => true)))) setText(''); };

  return (
    <Modal isOpen onClose={onClose} title={r.name} size="lg">
      <div className="rec">
        <div className="rec-head">
          <span className="rec-pill" data-tone={s.tone}>{s.text}</span>
          {r.decision_note && <span className="rec-muted">{r.decision_note}</span>}
          <span style={{ flex: 1 }} />
          <div className="rec-actions">
            {d.canDecide && <button className="btn btn-sm btn-primary" onClick={() => onApprove(id)}>Approve</button>}
            {d.canDecide && <button className="btn btn-sm btn-secondary" onClick={() => onReject(id)}>Don’t approve</button>}
            {r.status === 'approved' && d.isManager && <button className="btn btn-sm btn-primary" onClick={() => onOrder(id)}>Place order</button>}
            {r.status === 'ordered' && <button className="btn btn-sm btn-primary" onClick={() => onReceive(id)}>Receive</button>}
            {canEdit && <button className="btn btn-sm btn-secondary" aria-pressed={editing === 'request'} onClick={() => setEditing(editing === 'request' ? '' : 'request')}>Edit</button>}
            <button className="btn btn-sm btn-secondary" disabled={busy} onClick={async () => { const n = await run(() => again({ token: token!, id: r._id }), 'Asked for it again'); if (n) onOpen(n as string); }}>Request again</button>
            {canEdit && <button className="btn btn-sm btn-secondary" onClick={() => onCancelRequest(id)}>Cancel request</button>}
          </div>
        </div>

        <section aria-label="Details">
          {editing === 'request' ? <EditRequest r={r} onDone={() => setEditing('')} /> : <>{show(facts)}{r.notes && <p style={{ margin: '14px 0 0', whiteSpace: 'pre-wrap' }}>{r.notes}</p>}{!!r.custom_fields?.length && <div style={{ marginTop: 16 }}><CustomFieldsList value={r.custom_fields} /></div>}</>}
        </section>

        {(d.isManager || order.some(([, v]) => v)) && r.status !== 'rejected' && (
          <section>
            <h3>Order</h3>
            {editing === 'order' ? <EditOrder r={r} onDone={() => setEditing('')} /> : (
              <>
                {order.some(([, v]) => v) ? show(order) : <p className="rec-empty">Not ordered yet.</p>}
                {d.isManager && <button className="btn btn-sm btn-secondary" style={{ marginTop: 12 }} onClick={() => setEditing('order')}>Edit order details</button>}
              </>
            )}
            {d.received.length > 0 && (
              <ul className="rec-list" style={{ marginTop: 12 }}>
                {d.received.map((l) => <li key={l.id}><span className="grow">{l.quantity} {l.unit} received by {l.by}, lot {l.lot}{l.location ? `, in ${l.location}` : ''}{l.expiry_date ? `, expires ${date(l.expiry_date)}` : ''}</span><span className="rec-muted">{date(l.at)}</span><button className="rec-link" onClick={() => { onClose(); openRecord(navigate, 'inventory', l.name); }}>Open in stock</button></li>)}
              </ul>
            )}
          </section>
        )}

        <section>
          <h3>Comments</h3>
          {d.comments.length > 0 && (
            <ul className="rec-list rec-talk">
              {d.comments.map((c) => <li key={c.id} data-mine={c.isMine}><span className="rec-muted">{c.author}, {new Date(c.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>{c.isMine && <button className="rec-link" style={{ marginLeft: 10, padding: 0 }} aria-label="Remove my comment" onClick={() => void run(() => unsay({ token: token!, id: c.id }))}>Remove</button>}<p>{c.text}</p></li>)}
            </ul>
          )}
          <form className="rec-say" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <textarea className="form-input" rows={1} aria-label="Write a comment" placeholder="Write a comment" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />
            <button className="btn btn-primary" disabled={busy || !text.trim()}>Send</button>
          </form>
        </section>

        <section><h3>Files</h3><FileList kind="request" id={id} files={d.files} hint="Add the quote, order confirmation or packing slip." /></section>

        {d.past.length > 0 && (
          <section>
            <h3>Bought before</h3>
            <div className="rec-scroll"><table className="data-table"><thead><tr><th>Ordered</th><th>Vendor</th><th>Size</th><th style={{ textAlign: 'right' }}>Quantity</th><th style={{ textAlign: 'right' }}>Price each</th></tr></thead>
              <tbody>{d.past.map((p) => <tr key={p.id}><td>{date(p.at)}</td><td>{p.supplier}</td><td>{p.size}</td><td style={{ textAlign: 'right' }}>{p.quantity}</td><td style={{ textAlign: 'right' }}>{money(p.unit_price) || 'No price'}</td></tr>)}</tbody></table></div>
          </section>
        )}
        <section><h3>History</h3><HistoryList rows={d.history} verbs={VERBS} /></section>
      </div>
    </Modal>
  );
}

const TEXT_FIELDS: [keyof Request & string, string][] = [['name', 'Item'], ['supplier', 'Vendor'], ['catalog_number', 'Catalog number'], ['size', 'Size or pack'], ['type', 'Type'], ['grant', 'Grant'], ['project', 'Project'], ['budget_code', 'Budget code'], ['url', 'Product link'], ['notes', 'Note']];

function EditRequest({ r, onDone }: { r: Request; onDone: () => void }) {
  const { token } = useAuth();
  const update = useMutation(api.reagentCart.update);
  const [f, setF] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(TEXT_FIELDS.map(([k]) => [k, String(r[k] ?? '')])), quantity: String(r.quantity), unit_price: String(r.unit_price ?? ''), urgency: r.urgency ?? 'normal', needed: toDay(r.needed_by) }));
  const [extra, setExtra] = useState(r.custom_fields ?? []);
  const [err, setErr] = useState('');
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (f.url && !/^https?:\/\//i.test(f.url)) return setErr('The link must start with http:// or https://');
    // Send only what changed, so the history shows real changes.
    const out: Record<string, unknown> = {};
    for (const [k] of TEXT_FIELDS) if (f[k].trim() !== String(r[k] ?? '')) out[k] = f[k].trim();
    if (Number(f.quantity) !== r.quantity) out.quantity = Number(f.quantity);
    if (f.unit_price !== '' && Number(f.unit_price) !== r.unit_price) out.unit_price = Number(f.unit_price);
    if (f.urgency !== (r.urgency ?? 'normal')) out.urgency = f.urgency;
    if (f.needed && f.needed !== toDay(r.needed_by)) out.needed_by = midday(f.needed);
    const fields = filledOnly(extra);
    if (JSON.stringify(fields) !== JSON.stringify(r.custom_fields ?? [])) out.custom_fields = fields;
    if (!Object.keys(out).length) return onDone();
    try { await update({ token: token!, id: r._id, ...out }); toast.success('Saved'); onDone(); } catch (e) { setErr(errText(e)); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="rec-form">
        {TEXT_FIELDS.map(([k, label]) => <div key={k} className={['name', 'url', 'notes'].includes(k) ? 'wide' : undefined}><label htmlFor={`er-${k}`}>{label}</label><input id={`er-${k}`} className="form-input" value={f[k]} onChange={set(k)} required={k === 'name'} /></div>)}
        <div><label htmlFor="er-qty">Quantity</label><input id="er-qty" className="form-input" type="number" min={1} step="any" value={f.quantity} onChange={set('quantity')} /></div>
        <div><label htmlFor="er-price">Price each ($)</label><input id="er-price" className="form-input" type="number" min={0} step="0.01" value={f.unit_price} onChange={set('unit_price')} /></div>
        <div><label htmlFor="er-urg">Urgency</label><select id="er-urg" className="form-select" value={f.urgency} onChange={set('urgency')}><option value="normal">Normal</option><option value="urgent">Urgent</option></select></div>
        <div><label htmlFor="er-need">Needed by</label><input id="er-need" className="form-input" type="date" value={f.needed} onChange={set('needed')} /></div>
      </div>
      <div style={{ marginTop: 14 }}><CustomFieldsEditor target="requests" value={extra} onChange={setExtra} /></div>
      {r.status === 'approved' && <p className="rec-muted" style={{ marginTop: 12 }}>Changing the amount, price or who pays can send an approved request back for approval.</p>}
      {err && <p role="alert" style={{ color: 'var(--bad-text)' }}>{err}</p>}
      <div className="rec-actions" style={{ marginTop: 14 }}><button className="btn btn-sm btn-primary">Save</button><button type="button" className="btn btn-sm btn-secondary" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

function EditOrder({ r, onDone }: { r: Request; onDone: () => void }) {
  const { token } = useAuth();
  const setOrder = useMutation(api.requestDetails.setOrder);
  const [f, setF] = useState({ requisition_number: r.requisition_number ?? '', confirmation_number: r.confirmation_number ?? '', tracking_number: r.tracking_number ?? '', shipping: String(r.shipping_cost ?? ''), expected: toDay(r.expected_at), back: !!r.is_backordered });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      await setOrder({ token: token!, id: r._id, requisition_number: f.requisition_number, confirmation_number: f.confirmation_number, tracking_number: f.tracking_number, shipping_cost: f.shipping === '' ? null : Number(f.shipping), expected_at: f.expected === toDay(r.expected_at) ? r.expected_at ?? null : midday(f.expected) ?? null, is_backordered: f.back });
      toast.success('Saved'); onDone();
    } catch (e) { setErr(errText(e)); }
  };
  const input = (k: 'requisition_number' | 'confirmation_number' | 'tracking_number', label: string) => <div><label htmlFor={`eo-${k}`}>{label}</label><input id={`eo-${k}`} className="form-input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="rec-form">
        {input('requisition_number', 'Requisition number')}{input('confirmation_number', 'Confirmation number')}{input('tracking_number', 'Tracking number')}
        <div><label htmlFor="eo-ship">Shipping ($)</label><input id="eo-ship" className="form-input" type="number" min={0} step="0.01" value={f.shipping} onChange={(e) => setF({ ...f, shipping: e.target.value })} /></div>
        <div><label htmlFor="eo-exp">Expected on</label><input id="eo-exp" className="form-input" type="date" value={f.expected} onChange={(e) => setF({ ...f, expected: e.target.value })} /></div>
        {r.status === 'ordered' && <div className="wide"><label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, fontWeight: 500 }}><input type="checkbox" checked={f.back} onChange={(e) => setF({ ...f, back: e.target.checked })} /> On back order (whoever asked for it gets a message)</label></div>}
      </div>
      {err && <p role="alert" style={{ color: 'var(--bad-text)' }}>{err}</p>}
      <div className="rec-actions" style={{ marginTop: 14 }}><button className="btn btn-sm btn-primary">Save</button><button type="button" className="btn btn-sm btn-secondary" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
