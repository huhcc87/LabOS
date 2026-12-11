import { useState } from 'react';
import { useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';
import type { cartRow } from '../../lib/convexClient';
import { openPrint, poHtml, receiptHtml } from './cartExport';
import { statusOf } from './RequestDetails';
import '../records/records.css';
import './spend.css';

type Row = ReturnType<typeof cartRow>;
export interface Order { po: string; vendor: string; items: Row[]; total: number; date: string; received: boolean }
interface Props { orders: Order[]; onOpen: (id: string) => void; onReceive: (id: string) => void; canManage: boolean }

const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
const date = (d: string | number) => new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' });
const PAGE = 25;

/** One card per order: everything bought from one vendor in one go, with what has arrived. */
export function OrderList({ orders, onOpen, onReceive, canManage }: Props) {
  const [text, setText] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const needle = text.trim().toLowerCase();
  const list = orders.filter((o) => (!openOnly || !o.received) && (!needle || `${o.po} ${o.vendor} ${o.items.map((i) => `${i.name} ${i.catalog}`).join(' ')}`.toLowerCase().includes(needle)));
  return (
    <div>
      <div className="rec-head" style={{ marginBottom: 14 }}>
        <input className="form-input" type="search" aria-label="Search orders" placeholder="Search by order, vendor or item" value={text} onChange={(e) => setText(e.target.value)} style={{ maxWidth: 320 }} />
        <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Still to arrive</label>
      </div>
      {!list.length && <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>{orders.length ? 'No orders match.' : 'No orders yet. Approved requests become orders when you place them.'}</div>}
      {list.slice(0, shown).map((o) => <OrderCard key={o.po} o={o} onOpen={onOpen} onReceive={onReceive} canManage={canManage} />)}
      {list.length > shown && <button className="btn btn-secondary" onClick={() => setShown(shown + PAGE)}>Show more</button>}
    </div>
  );
}

function OrderCard({ o, onOpen, onReceive, canManage }: { o: Order } & Omit<Props, 'orders'>) {
  const { token } = useAuth();
  const [isOpen, setOpen] = useState(false);
  const more = useQuery(api.requestDetails.order, token && isOpen ? { token, po_number: o.po } : 'skip');
  const arrived = o.items.filter((i) => i.status === 'received').length;
  const waiting = o.items.filter((i) => i.is_backordered && i.status === 'ordered').length;
  const print = (html: string) => { if (!openPrint(html)) toast.error('Allow pop-ups to print.'); };
  return (
    <article className="card order">
      <div className="rec-head">
        <div style={{ flex: '1 1 220px' }}><h3 style={{ margin: 0, fontSize: 16 }}>{o.vendor}</h3><span className="rec-muted">{o.po}{o.date && `, ordered ${date(o.date)}`}</span></div>
        <span className="rec-pill" data-tone={o.received ? 'ok' : waiting ? 'warn' : 'info'}>{o.received ? 'Received' : waiting ? `${waiting} on back order` : arrived ? `${arrived} of ${o.items.length} received` : 'Ordered'}</span>
        <strong style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums' }}>{o.total ? money(o.total) : 'No price'}</strong>
      </div>
      <ul className="rec-list order-items">
        {o.items.map((i) => (
          <li key={i.id}>
            <button className="rec-link grow" onClick={() => onOpen(i.id)} style={{ fontSize: 14 }}>{i.name}</button>
            <span className="rec-muted">{[i.catalog, `× ${i.quantity}`, i.unit_price != null && money(i.unit_price * i.quantity), i.requested_by && `for ${i.requested_by}`].filter(Boolean).join(', ')}</span>
            <span className="rec-muted">{statusOf(i).text}{i.status === 'ordered' && i.expected_at ? `, expected ${date(i.expected_at)}` : ''}</span>
            {i.status === 'ordered' && <button className="rec-link" onClick={() => onReceive(i.id)} aria-label={`Receive ${i.name}`}>Receive</button>}
          </li>
        ))}
      </ul>
      <div className="rec-actions" style={{ marginTop: 10 }}>
        <button className="btn btn-sm btn-secondary" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{isOpen ? 'Hide files and deliveries' : 'Files and deliveries'}</button>
        <button className="btn btn-sm btn-secondary" onClick={() => print(poHtml(o.po, o.vendor, o.items))}>Print order</button>
        {!!more?.deliveries.length && <button className="btn btn-sm btn-secondary" onClick={() => print(receiptHtml(o.po, o.vendor, more.deliveries))}>Print what arrived</button>}
      </div>
      {isOpen && (!more ? <p className="rec-empty" style={{ marginTop: 12 }}>Loading…</p> : (
        <div className="rec" style={{ marginTop: 18, gap: 18 }}>
          <section><h3>Deliveries</h3>{!more.deliveries.length ? <p className="rec-empty">Nothing has arrived yet.</p> : <ul className="rec-list">{more.deliveries.map((d) => <li key={d.id}><span className="grow">{d.quantity} {d.unit} of {d.name}, lot {d.lot}{d.location ? `, in ${d.location}` : ''}</span><span className="rec-muted">{d.by}, {date(d.at)}</span></li>)}</ul>}</section>
          <section><h3>Files</h3>{!more.files.length ? <p className="rec-empty">No files. Open an item to add its confirmation or packing slip.</p> : <ul className="rec-list">{more.files.map((f) => <li key={f.id}><span className="grow">{f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer">{f.filename}</a> : f.filename}</span><span className="rec-muted">{f.name}</span></li>)}</ul>}</section>
          {canManage && <section><h3>Invoices</h3>{!more.invoices.length ? <p className="rec-empty">No invoice entered.</p> : <ul className="rec-list">{more.invoices.map((i) => <li key={i.id}><span className="grow">{i.number}{i.date ? `, ${date(i.date)}` : ''}</span><span>{money(i.amount)}</span></li>)}</ul>}{more.shipping > 0 && <p className="rec-muted" style={{ margin: '8px 0 0' }}>Shipping on this order: {money(more.shipping)}</p>}</section>}
        </div>
      ))}
    </article>
  );
}
