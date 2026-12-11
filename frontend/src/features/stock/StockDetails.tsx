import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from '../../context/NavigationContext';
import { errText } from '../../lib/errors';
import { openRecord } from '../../lib/find';
import { LOT_PREFIX, printLabels } from '../../lib/labelPrint';
import { CustomFieldsList } from '../fields/CustomFields';
import { FileList } from '../records/FileList';
import { HistoryList, type HistoryLine } from '../records/HistoryList';
import { statusOf } from '../cart/RequestDetails';
import { amount, toItem, type StockItem } from './stockItem';
import '../records/records.css';

const money = (n?: number | null) => (n ? n.toLocaleString(undefined, { style: 'currency', currency: 'USD' }) : '');
const date = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
const VERBS: Record<string, (h: HistoryLine) => string> = {
  consume: (h) => `used ${h.quantity ?? ''}${h.lot ? ` from lot ${h.lot}` : ''}`, receive: (h) => `received ${h.quantity ?? ''}${h.lot ? `, lot ${h.lot}` : ''}`, update: () => 'changed it',
};

/** Everything about one stock item: lots, files, what was bought and who changed what. */
export function StockDetails({ id, onClose, onEdit, onCopy, onRequest }: { id: StockItem['id']; onClose: () => void; onEdit: (i: StockItem) => void; onCopy: (i: StockItem) => void; onRequest: (i: StockItem) => void }) {
  const { token } = useAuth();
  const navigate = useNavigate();
  const consume = useMutation(api.receiving.consume);
  const d = useQuery(api.stockRecords.detail, token ? { token, id } : 'skip');
  if (!d) return <Modal isOpen onClose={onClose} title="Stock item" size="lg"><p className="rec-empty">Loading…</p></Modal>;
  const i = toItem(d.item);
  const code = i.barcode || i.catalog;
  const perDay = d.used_90_days / 90;
  const inLots = d.lots.reduce((n, l) => n + l.quantity_remaining, 0);
  const useOne = async (lot_id: Id<'inventory_lots'>) => { try { await consume({ token: token!, lot_id, quantity: 1 }); } catch (e) { toast.error(errText(e)); } };
  const facts: [string, React.ReactNode][] = [
    ['In stock', amount(i.quantity, i.unit)], ['Low at or below', i.minStock], ['Most you keep', i.maxStock], ['Used in 90 days', d.used_90_days && amount(d.used_90_days, i.unit)], ['Lasts about', perDay > 0 && i.quantity > 0 && `${Math.round(i.quantity / perDay)} days at this pace`],
    ['Where it is kept', i.location], ['Vendor', i.supplier], ['Catalog number', i.catalog], ['Type', i.category], ['Price each', money(i.cost)], ['Value in stock', money(i.cost * i.quantity)], ['Expires', i.expires && date(d.item.expiry_date)],
    ['CAS number', i.cas], ['Hazard', i.hazards], ['Barcode', i.barcode], ['Added by', d.item.added_by], ['Orders more by itself', i.autoReorder && 'Yes'],
    ['Safety sheet', /^https?:\/\//i.test(i.sds_url) && <a href={i.sds_url} target="_blank" rel="noopener noreferrer">Open</a>],
  ];
  const label = (title: string, sub: string, c: string) => { if (!printLabels([{ title, sub, code: c }])) toast.error('Allow pop-ups to print labels.'); };
  return (
    <Modal isOpen onClose={onClose} title={i.name} size="lg">
      <div className="rec">
        <div className="rec-head">
          <span className="rec-pill" data-tone={i.status === 'ok' ? 'ok' : i.status === 'low' ? 'warn' : 'bad'}>{i.status === 'ok' ? 'In stock' : i.status === 'low' ? 'Running low' : i.quantity > 0 ? 'Almost gone' : 'Out of stock'}</span>
          <span style={{ flex: 1 }} />
          <div className="rec-actions">
            <button className="btn btn-sm btn-primary" onClick={() => onRequest(i)}>Request more</button>
            <button className="btn btn-sm btn-secondary" onClick={() => onEdit(i)}>Edit</button>
            <button className="btn btn-sm btn-secondary" onClick={() => onCopy(i)}>Copy as new item</button>
            {code && <button className="btn btn-sm btn-secondary" onClick={() => label(i.name, [i.supplier, i.location].filter(Boolean).join(', '), code)}>Print label</button>}
          </div>
        </div>
        <section aria-label="Details">
          <dl className="rec-facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {i.notes && <p style={{ margin: '14px 0 0', whiteSpace: 'pre-wrap' }}>{i.notes}</p>}
          {i.customFields.length > 0 && <div style={{ marginTop: 16 }}><CustomFieldsList value={i.customFields} /></div>}
        </section>
        {d.lots.length > 0 && (
          <section>
            <h3>Lots</h3>
            <div className="rec-scroll"><table className="data-table"><thead><tr><th>Lot</th><th style={{ textAlign: 'right' }}>Left</th><th>Kept in</th><th>Expires</th><th>Received</th><th /></tr></thead>
              <tbody>{d.lots.map((l) => <tr key={l._id}><td>{l.lot_number}</td><td style={{ textAlign: 'right' }}>{l.quantity_remaining} of {l.quantity_received}</td><td>{l.location}</td><td style={{ color: l.expiry_date && l.expiry_date < Date.now() ? 'var(--bad-text)' : undefined }}>{date(l.expiry_date)}</td><td>{date(l.received_at)}</td><td><button className="rec-link" onClick={() => label(i.name, `Lot ${l.lot_number}${l.expiry_date ? `, expires ${date(l.expiry_date)}` : ''}`, `${LOT_PREFIX}${l._id}`)} aria-label={`Print a label for lot ${l.lot_number}`}>Label</button>{l.quantity_remaining >= 1 && <button className="rec-link" style={{ marginLeft: 12 }} onClick={() => void useOne(l._id)} aria-label={`Use one from lot ${l.lot_number}`}>Use one</button>}</td></tr>)}</tbody></table></div>
            {inLots > i.quantity && <p className="rec-muted" style={{ margin: '8px 0 0' }}>The lots add up to {amount(inLots, i.unit)}, more than the {i.quantity} in stock: some was used without naming its lot.</p>}
          </section>
        )}
        <section><h3>Files</h3><FileList kind="inventory" id={id} files={d.files} hint="Add the data sheet, certificate of analysis or safety sheet." /></section>
        {d.orders.length > 0 && (
          <section>
            <h3>Requests for this item</h3>
            <ul className="rec-list">{d.orders.map((o) => <li key={o.id}>{o.isOpenable ? <button className="rec-link grow" onClick={() => openRecord(navigate, 'requests', o.id)}>{date(o.at)}{o.supplier && `, ${o.supplier}`}</button> : <span className="grow">{date(o.at)}{o.supplier && `, ${o.supplier}`}</span>}<span className="rec-muted">× {o.quantity}{o.unit_price ? `, ${money(o.unit_price)} each` : ''}</span><span className="rec-muted">{statusOf(o).text}</span></li>)}</ul>
          </section>
        )}
        <section><h3>History</h3><HistoryList rows={d.history} verbs={VERBS} /></section>
      </div>
    </Modal>
  );
}
