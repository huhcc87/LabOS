import { useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import EmojiIcon from '../../components/EmojiIcon';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from '../../context/NavigationContext';
import { errText } from '../../lib/errors';
import { exportCSV, exportPDF } from '../../lib/export';
import { ItemForm } from './ItemForm';
import { StockDetails } from './StockDetails';
import { UseReport } from './UseReport';
import { amount, EMPTY, type StockDraft, type StockItem } from './stockItem';
import '../records/records.css';

const TONE = { ok: 'ok', low: 'warn', critical: 'bad' } as const;
const STATUS = { ok: 'In stock', low: 'Low', critical: 'Almost gone' } as const;
type ColumnKey = 'category' | 'catalog' | 'supplier' | 'quantity' | 'location' | 'expires' | 'cost' | 'updated' | 'status';
const COLUMNS: [ColumnKey, string][] = [['category', 'Type'], ['catalog', 'Catalog number'], ['supplier', 'Vendor'], ['quantity', 'In stock'], ['location', 'Location'], ['expires', 'Expires'], ['cost', 'Price each'], ['updated', 'Changed'], ['status', 'Status']];
const DEFAULT: ColumnKey[] = ['category', 'quantity', 'location', 'status'];
const SAVED = 'labos_stock_columns';
const PAGE = 200;
const NO_FILTER = { text: '', category: '', status: '', location: '', supplier: '', sds: '' };
const readColumns = (): ColumnKey[] => {
  try { const x: unknown = JSON.parse(localStorage.getItem(SAVED) ?? ''); if (Array.isArray(x)) return COLUMNS.map(([k]) => k).filter((k) => x.includes(k)); } catch { /* use the default */ }
  return DEFAULT;
};
const distinct = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b));

export function InventoryTab({ items, text, onText }: { items: StockItem[]; text: string; onText: (t: string) => void }) {
  const { token } = useAuth();
  const navigate = useNavigate();
  const update = useMutation(api.inventory.update);
  const remove = useMutation(api.inventory.remove);
  const [f, setF] = useState(NO_FILTER);
  const [columns, setColumns] = useState<ColumnKey[]>(readColumns);
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState<StockItem['id'] | null>(null);
  const [form, setForm] = useState<{ id?: StockItem['id']; start: StockDraft } | null>(null);
  const [report, setReport] = useState(false);

  const lists = useMemo(() => ({ categories: distinct(items.map((i) => i.category)), locations: distinct(items.map((i) => i.location)), suppliers: distinct(items.map((i) => i.supplier)) }), [items]);
  const needle = text.trim().toLowerCase();
  const list = items.filter((i) => (!f.category || i.category === f.category) && (!f.status || i.status === f.status) && (!f.location || i.location === f.location) && (!f.supplier || i.supplier === f.supplier) && (!f.sds || (f.sds === 'yes') === !!i.sds_url)
    && (!needle || [i.name, i.category, i.catalog, i.location, i.supplier, i.cas, i.barcode].some((x) => x.toLowerCase().includes(needle))));
  const isFiltered = !!needle || Object.values(f).some(Boolean);
  const clear = () => { setF(NO_FILTER); onText(''); };

  const toggle = (k: ColumnKey) => {
    const next = COLUMNS.map(([x]) => x).filter((x) => (x === k ? !columns.includes(k) : columns.includes(x)));
    setColumns(next);
    try { localStorage.setItem(SAVED, JSON.stringify(next)); } catch { /* the choice lasts until the page closes */ }
  };
  // Only the count changes; every other field stays as it is.
  const step = async (i: StockItem, by: number) => { try { await update({ token: token!, id: i.id, quantity: Math.max(0, i.quantity + by) }); } catch (e) { toast.error(errText(e)); } };
  const drop = async (i: StockItem) => {
    if (!window.confirm(`Delete "${i.name}" from inventory? Its files go too. This cannot be undone.`)) return;
    try { await remove({ token: token!, id: i.id }); toast.success('Item deleted'); } catch (e) { toast.error(errText(e)); }
  };
  const request = (i: StockItem) => {
    sessionStorage.setItem('labos_request_prefill', JSON.stringify({ name: i.name, vendor: i.supplier, catalog: i.catalog, size: i.unit, ...(i.cost ? { unit_price: i.cost } : {}) }));
    navigate('requests');
  };
  const csv = () => exportCSV(list.map((i) => ({ Name: i.name, Type: i.category, Vendor: i.supplier, 'Catalog number': i.catalog, Quantity: i.quantity, Unit: i.unit, 'Low at or below': i.minStock, 'Most you keep': i.maxStock || '', Location: i.location, Expires: i.expires, 'Price each': i.cost || '', CAS: i.cas, Hazard: i.hazards, 'Safety sheet': i.sds_url, Barcode: i.barcode, Status: STATUS[i.status], Notes: i.notes, ...Object.fromEntries(i.customFields.map((x) => [x.label, x.value])) })), 'inventory');
  const pdf = () => exportPDF('Inventory Report', ['Name', 'Type', 'Vendor', 'Catalog number', 'In stock', 'Location', 'Status'], list.map((i) => [i.name, i.category, i.supplier, i.catalog, amount(i.quantity, i.unit), i.location, STATUS[i.status]]), 'inventory');

  const cell = (i: StockItem, k: ColumnKey): React.ReactNode => {
    if (k === 'quantity') return (
      <><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button className="btn btn-sm btn-secondary" style={{ padding: '3px 10px' }} aria-label={`Use one ${i.name}`} disabled={i.quantity <= 0} onClick={() => void step(i, -1)}>−</button>
        <span style={{ fontWeight: 500, minWidth: 60, textAlign: 'center', whiteSpace: 'nowrap' }}>{amount(i.quantity, i.unit)}</span>
        <button className="btn btn-sm btn-secondary" style={{ padding: '3px 10px' }} aria-label={`Add one ${i.name}`} onClick={() => void step(i, 1)}>+</button>
      </div>{i.minStock > 0 && <div className="rec-muted" style={{ fontSize: 12 }}>Low at {i.minStock}{i.autoReorder ? ', orders by itself' : ''}</div>}</>
    );
    if (k === 'status') return <span className="rec-pill" data-tone={TONE[i.status]}>{STATUS[i.status]}</span>;
    if (k === 'cost') return i.cost ? i.cost.toLocaleString(undefined, { style: 'currency', currency: 'USD' }) : '';
    return i[k];
  };
  const select = (k: 'category' | 'location' | 'supplier', label: string, values: string[]) => <select className="form-select" aria-label={label} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">{label}</option>{values.map((v) => <option key={v}>{v}</option>)}</select>;

  return (
    <div>
      <div className="rec-head" style={{ marginBottom: 16, gap: 8 }}>
        {([['', 'All', items.length], ['low', 'Low', items.filter((i) => i.status === 'low').length], ['critical', 'Almost gone', items.filter((i) => i.status === 'critical').length]] as const).map(([k, label, n]) => (
          <button key={label} className={`btn ${f.status === k ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={f.status === k} onClick={() => setF({ ...f, status: k })}>{label} <span style={{ marginLeft: 6, opacity: 0.8 }}>{n.toLocaleString()}</span></button>
        ))}
        <span style={{ flex: 1 }} />
        <button className="btn btn-secondary" onClick={() => setReport(true)}>Stock used</button>
        <button className="btn btn-secondary" disabled={!list.length} onClick={csv}><EmojiIcon glyph="⬇" /> CSV</button>
        <button className="btn btn-secondary" disabled={!list.length} onClick={pdf}><EmojiIcon glyph="⬇" /> PDF</button>
        <button className="btn btn-primary" onClick={() => setForm({ start: EMPTY })}>+ Add Item</button>
      </div>
      <div className="rec-filters">
        <input className="form-input" type="search" placeholder="Search stock" aria-label="Search stock" value={text} onChange={(e) => onText(e.target.value)} />
        {select('category', 'All types', lists.categories)}{select('location', 'All locations', lists.locations)}{select('supplier', 'All vendors', lists.suppliers)}
        <select className="form-select" aria-label="Safety sheet" value={f.sds} onChange={(e) => setF({ ...f, sds: e.target.value })}><option value="">Any safety sheet</option><option value="yes">Has a safety sheet</option><option value="no">No safety sheet</option></select>
        {isFiltered && <button className="btn btn-secondary" onClick={clear}>Clear</button>}
        <details style={{ position: 'relative', marginLeft: 'auto' }}>
          <summary className="btn btn-secondary" style={{ listStyle: 'none' }}>Columns</summary>
          <div className="card" style={{ position: 'absolute', right: 0, top: '110%', zIndex: 30, padding: 14, minWidth: 190, display: 'grid', gap: 8 }}>
            {COLUMNS.map(([k, t]) => <label key={k} style={{ display: 'flex', gap: 8, fontSize: 14 }}><input type="checkbox" checked={columns.includes(k)} onChange={() => toggle(k)} /> {t}</label>)}
          </div>
        </details>
      </div>

      {!items.length ? (
        <div className="card" style={{ textAlign: 'center', padding: 60 }}>
          <h3 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>Nothing in stock yet</h3>
          <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 20 }}>Add an item, or bring your list over from another app or a spreadsheet.</p>
          <div className="rec-actions" style={{ justifyContent: 'center' }}><button className="btn btn-primary" onClick={() => setForm({ start: EMPTY })}>+ Add Item</button><button className="btn btn-secondary" onClick={() => navigate('data-transfer')}>Move data in</button></div>
        </div>
      ) : !list.length ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}><p style={{ color: 'var(--text-muted)' }}>No items match.</p><button className="btn btn-secondary" onClick={clear}>Clear</button></div>
      ) : (
        <div className="table-wrapper rec-scroll">
          <table className="data-table">
            <thead><tr><th>Item</th>{COLUMNS.filter(([k]) => columns.includes(k)).map(([k, t]) => <th key={k}>{t}</th>)}<th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
            <tbody>
              {list.slice(0, shown).map((i) => (
                <tr key={i.id}>
                  <td style={{ minWidth: 170 }}><button className="rec-link" style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }} onClick={() => setOpenId(i.id)}>{i.name}</button><div className="rec-muted" style={{ fontSize: 12 }}>{[!columns.includes('supplier') && i.supplier, !columns.includes('catalog') && i.catalog].filter(Boolean).join(', ')}</div></td>
                  {COLUMNS.filter(([k]) => columns.includes(k)).map(([k]) => <td key={k}>{cell(i, k)}</td>)}
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="rec-link" onClick={() => request(i)} aria-label={`Request ${i.name}`}>Request</button>
                    <button className="rec-link" style={{ marginLeft: 12 }} onClick={() => setForm({ id: i.id, start: i })} aria-label={`Edit ${i.name}`}>Edit</button>
                    <button className="rec-link" style={{ marginLeft: 12, color: 'var(--bad-text)' }} onClick={() => void drop(i)} aria-label={`Delete ${i.name}`}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > shown && <div style={{ textAlign: 'center', marginTop: 12 }}><button className="btn btn-secondary" onClick={() => setShown(shown + PAGE)}>Show more ({(list.length - shown).toLocaleString()} left)</button></div>}

      {openId && <StockDetails id={openId} onClose={() => setOpenId(null)} onRequest={request} onEdit={(i) => { setOpenId(null); setForm({ id: i.id, start: i }); }} onCopy={(i) => { setOpenId(null); setForm({ start: { ...i, name: `${i.name} (copy)`, quantity: 0, expires: '', barcode: '' } }); }} />}
      {form && <ItemForm id={form.id} start={form.start} categories={lists.categories} locations={lists.locations} onClose={() => setForm(null)} />}
      {report && <UseReport onClose={() => setReport(false)} />}
    </div>
  );
}
