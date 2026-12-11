import { useEffect, useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import { reagentCartApi } from '../lib/api';
import { cartRow } from '../lib/convexClient';
import { errText } from '../lib/errors';
import { useFind } from '../lib/find';
import { useAuth } from '../context/AuthContext';
import { AddRequestPanel, type Hit } from '../features/cart/AddRequestPanel';
import { InvoicePanel } from '../features/cart/CartPanels';
import { OrderList } from '../features/cart/OrderList';
import { RequestDetails, statusOf } from '../features/cart/RequestDetails';
import { RequestSettings } from '../features/cart/RequestSettings';
import { SpendView } from '../features/cart/SpendView';
import type { RequestConfig, RequestInput } from '../features/cart/RequestForm';
import { useNavigate } from '../context/NavigationContext';
import LabBanner from '../components/LabBanner';
import EmojiIcon from '../components/EmojiIcon';
import { cartCsv, downloadText } from '../features/cart/cartExport';
import { flagRequests } from '../features/cart/requestFlags';

type Status = 'pending' | 'approved' | 'rejected' | 'ordered' | 'received' | 'cancelled';

type RequestRow = ReturnType<typeof cartRow>;

/** The request pipeline, left to right. Rejected and cancelled requests sit under "Other". */
const STAGES: { key: string; label: string; match: (s: Status) => boolean }[] = [
  { key: 'new', label: 'New', match: (s) => s === 'pending' },
  { key: 'approved', label: 'Approved', match: (s) => s === 'approved' },
  { key: 'ordered', label: 'Ordered', match: (s) => s === 'ordered' },
  { key: 'received', label: 'Received', match: (s) => s === 'received' },
  { key: 'all', label: 'All', match: () => true },
  { key: 'other', label: 'Other', match: (s) => s === 'rejected' || s === 'cancelled' },
];

const money = (n: number | null) => (n == null ? '' : n.toLocaleString(undefined, { style: 'currency', currency: 'USD' }));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export default function RequestsPage() {
  const navigate = useNavigate();
  const { token } = useAuth();
  const live = useQuery(api.reagentCart.listAll, token ? { token } : 'skip');
  const cfg: RequestConfig = useQuery(api.reagentCart.config, token ? { token } : 'skip') ?? { auto_approve_limit: 0, can_manage: false };
  const rows = useMemo<RequestRow[]>(() => (live ?? []).map(cartRow), [live]);
  const loading = live === undefined;
  const [openId, setOpenId] = useState('');
  const [settings, setSettings] = useState<'' | 'approvals' | 'budgets'>('');
  const [stage, setStage] = useState('new');
  const [view, setView] = useState<'requests' | 'orders' | 'spend'>('requests');
  const [vendorFilter, setVendorFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<'' | 'add' | 'invoices'>('');
  const [addMenu, setAddMenu] = useState(false);
  const [groupMenu, setGroupMenu] = useState(false);
  const [notice, setNotice] = useState('');
  // Chemical Search hands over a name to request; open the Add panel with it filled in.
  // Read without removing: React runs state initializers twice in development, so removal happens in an effect.
  const [start] = useState<Partial<Hit> | undefined>(() => {
    try {
      const raw = sessionStorage.getItem('labos_request_prefill');
      return raw ? (JSON.parse(raw) as Partial<Hit>) : undefined;
    } catch { return undefined; }
  });
  useEffect(() => {
    try { sessionStorage.removeItem('labos_request_prefill'); } catch { /* ignore */ }
    if (start) setPanel('add');
  }, [start]);

  // The bell opens one request by its id; the assistant and other pages search by name.
  useFind('requests', (text) => {
    if (/^[a-z0-9]{28,40}$/.test(text)) setOpenId(text);
    else { setView('requests'); setStage('all'); setSearch(text); }
  });

  const counts = useMemo(() => Object.fromEntries(STAGES.map((s) => [s.key, rows.filter((r) => s.match(r.status)).length])), [rows]);
  const flags = useMemo(() => flagRequests(rows), [rows]);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const vendors = useMemo(() => Array.from(new Set(rows.map((r) => r.vendor).filter(Boolean))).sort(), [rows]);
  const visible = useMemo(() => {
    const match = STAGES.find((s) => s.key === stage)!.match;
    const needle = search.trim().toLowerCase();
    return rows.filter((r) => match(r.status) && (!flaggedOnly || flags.has(r.id)) && (vendorFilter === 'all' || r.vendor === vendorFilter)
      && (!needle || `${r.name} ${r.catalog} ${r.vendor} ${r.requested_by ?? ''}`.toLowerCase().includes(needle)));
  }, [rows, stage, vendorFilter, search, flaggedOnly, flags]);

  useEffect(() => { setSelected(new Set()); }, [stage, vendorFilter, search]);

  /** One order per PO number: everything bought from one vendor in one go. */
  const orders = useMemo(() => {
    const byPo = new Map<string, RequestRow[]>();
    for (const r of rows) if (r.po_number) byPo.set(r.po_number, [...(byPo.get(r.po_number) ?? []), r]);
    return [...byPo.entries()].map(([po, items]) => ({
      po, items, vendor: items[0].vendor || 'Unassigned',
      total: items.reduce((s, r) => s + (r.unit_price ?? 0) * r.quantity, 0),
      date: items.map((r) => r.ordered_at ?? r.captured_at).sort().pop() ?? '',
      received: items.every((r) => r.status === 'received'),
    })).sort((a, b) => b.date.localeCompare(a.date));
  }, [rows]);

  const exportCsv = () => downloadText(`requests-${new Date().toISOString().slice(0, 10)}.csv`, cartCsv(visible.map((r) => ({ ...r, vendor: r.vendor, catalog: r.catalog }))));

  const toggle = (id: string) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = visible.length > 0 && visible.every((r) => selected.has(r.id));
  const ids = [...selected];

  const run = async (fn: () => Promise<string | void>) => {
    setNotice(''); setGroupMenu(false);
    // With a request open, the line on the page is behind the window, so say it on top.
    try { const msg = await fn(); if (msg) (openId ? toast.success : setNotice)(msg); setSelected(new Set()); } catch (e) { (openId ? toast.error : setNotice)(errText(e)); }
  };
  const approve = (list: string[]) => run(async () => {
    let r = (await reagentCartApi.decide(list, 'approve')).data;
    const toPi = [...r.waiting_for_pi];
    if (r.blocked.length) {
      const names = r.blocked.map((b) => `${b.name} (${b.budgets.join(', ')})`).join('; ');
      if (window.confirm(`Over budget: ${names}.\n\nApprove anyway?`)) { r = (await reagentCartApi.decide(r.blocked.map((b) => b.id), 'approve', undefined, true)).data; toPi.push(...r.waiting_for_pi); }
    }
    if (toPi.length) return `${toPi.join(', ')}: you approved ${toPi.length === 1 ? 'it' : 'them'}. The PI has been asked too, because of the amount.`;
  });
  const reject = (list: string[]) => {
    const note = window.prompt('Reason for rejecting (optional):');
    if (note === null) return;
    void run(async () => { await reagentCartApi.decide(list, 'reject', note || undefined); });
  };
  const placeOrder = (list: string[]) => run(async () => {
    const r = (await reagentCartApi.checkout({ item_ids: list })).data as { ordered_count: number; skipped: number };
    return `${r.ordered_count} request${r.ordered_count === 1 ? '' : 's'} ordered${r.skipped ? `, ${r.skipped} skipped (only approved requests can be ordered)` : ''}.`;
  });
  /** Requests every inventory item at or under its minimum, skipping ones that already have an open request. */
  const reorderLow = () => run(async () => {
    const r = (await reagentCartApi.reorderLowStock()).data as { created: number; low: number };
    setStage('new');
    return r.low === 0 ? 'No inventory items are at or under their minimum.'
      : r.created === 0 ? 'Every low-stock item already has an open request.'
      : `${r.created} request${r.created === 1 ? '' : 's'} created for low-stock items.`;
  });
  const cancel = (id: string) => { if (window.confirm('Cancel this request? Its comments and files are removed too.')) { setOpenId(''); void run(async () => { await reagentCartApi.delete(id); }); } };
  const create = async (items: RequestInput[]) => {
    const ids = (await reagentCartApi.createMany(items)).data;
    setStage('new');
    toast.success(ids.length === 1 ? 'Request sent' : `${ids.length} requests sent`);
    return ids as string[];
  };
  const receive = (id: string) => { sessionStorage.setItem('labos_receive_order', id); navigate('receiving'); };

  const th: React.CSSProperties = { textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', padding: '8px 10px', whiteSpace: 'nowrap' };
  const td: React.CSSProperties = { padding: '12px 10px', fontSize: 13, verticalAlign: 'top', borderTop: '1px solid var(--border)' };
  const link: React.CSSProperties = { background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: 12, padding: 0 };

  return (
    <div>
      <LabBanner art="procurement" title="Requests" subtitle="Request what the lab needs, get it approved, order it, and receive it into inventory." />

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
        <div role="group" aria-label="View" style={{ display: 'flex', gap: 0 }}>
          {(cfg.can_manage ? ['requests', 'orders', 'spend'] as const : ['requests', 'orders'] as const).map((v, i, list) => (
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={view === v ? 'btn btn-primary' : 'btn btn-secondary'}
              style={{ padding: '6px 16px', borderRadius: i === 0 ? 'var(--r-sm) 0 0 var(--r-sm)' : i === list.length - 1 ? '0 var(--r-sm) var(--r-sm) 0' : 0 }}>
              {v === 'requests' ? 'Requests' : v === 'spend' ? 'Spend' : `Orders${orders.length ? ` ${orders.length}` : ''}`}
            </button>
          ))}
        </div>
        {view === 'requests' && <div role="tablist" aria-label="Request stages" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {STAGES.map((s) => (
            <button key={s.key} role="tab" aria-selected={stage === s.key} onClick={() => setStage(s.key)}
              className={stage === s.key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 14px' }}>
              {s.label}{counts[s.key] ? <span style={{ marginLeft: 6, opacity: 0.8 }}>{counts[s.key]}</span> : null}
            </button>
          ))}
        </div>}
        <div style={{ flex: 1 }} />
        {view === 'requests' && <button className="btn btn-secondary" onClick={exportCsv} disabled={!visible.length} title="Download the requests shown as a CSV file"><EmojiIcon glyph="⬇" /> Export</button>}
        {cfg.can_manage && view === 'orders' && <button className="btn btn-secondary" onClick={() => setPanel(panel === 'invoices' ? '' : 'invoices')}><EmojiIcon glyph="🧾" /> Invoices</button>}
        {cfg.can_manage && <button className="btn btn-secondary" onClick={() => setSettings('approvals')}><EmojiIcon glyph="⚙" /> Settings</button>}
        <div style={{ position: 'relative' }}>
          <button className="btn btn-primary" aria-haspopup="menu" aria-expanded={addMenu} onClick={() => setAddMenu((v) => !v)}>+ Add</button>
          {addMenu && (
            <div role="menu" className="card" style={{ position: 'absolute', right: 0, top: '110%', zIndex: 30, minWidth: 170, padding: 4 }}>
              <button role="menuitem" className="btn btn-secondary" style={{ width: '100%', border: 'none', textAlign: 'left' }} onClick={() => { setAddMenu(false); setPanel('add'); }}>Request</button>
              <button role="menuitem" className="btn btn-secondary" style={{ width: '100%', border: 'none', textAlign: 'left' }} onClick={() => { setAddMenu(false); navigate('inventory'); }}>Inventory item</button>
              <button role="menuitem" className="btn btn-secondary" style={{ width: '100%', border: 'none', textAlign: 'left' }} onClick={() => { setAddMenu(false); void reorderLow(); }}>Reorder low stock</button>
            </div>
          )}
        </div>
      </div>

      {notice && <div role="status" className="card" style={{ padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>{notice}</div>}
      {panel === 'add' && <AddRequestPanel config={cfg} onSubmit={create} onClose={() => setPanel('')} start={start} />}
      {panel === 'invoices' && view === 'orders' && <InvoicePanel onClose={() => setPanel('')} />}

      {view === 'spend' && cfg.can_manage && <SpendView onSettings={() => setSettings('budgets')} />}
      {view === 'orders' && <OrderList orders={orders} onOpen={setOpenId} onReceive={receive} canManage={cfg.can_manage} />}

      {view === 'requests' && <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {cfg.can_manage && (
          <div style={{ position: 'relative' }}>
            <button className="btn btn-secondary" disabled={!ids.length} aria-haspopup="menu" aria-expanded={groupMenu} onClick={() => setGroupMenu((v) => !v)}>
              Group actions{ids.length ? ` (${ids.length})` : ''}
            </button>
            {groupMenu && (
              <div role="menu" className="card" style={{ position: 'absolute', left: 0, top: '110%', zIndex: 30, minWidth: 190, padding: 4 }}>
                <button role="menuitem" className="btn btn-secondary" style={{ width: '100%', border: 'none', textAlign: 'left' }} onClick={() => void approve(ids)}>Approve</button>
                <button role="menuitem" className="btn btn-secondary" style={{ width: '100%', border: 'none', textAlign: 'left' }} onClick={() => reject(ids)}>Reject</button>
                <button role="menuitem" className="btn btn-secondary" style={{ width: '100%', border: 'none', textAlign: 'left' }} onClick={() => void placeOrder(ids)}>Place order</button>
              </div>
            )}
          </div>
        )}
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter by item, vendor, catalog or person"
          aria-label="Filter requests" style={{ padding: '8px 12px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', minWidth: 280 }} />
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} />
          Flagged only{flags.size ? ` (${flags.size})` : ''}
        </label>
        <select value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)} aria-label="Filter by vendor"
          style={{ padding: '8px 10px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }}>
          <option value="all">All vendors</option>
          {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </div>

      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 880 }}>
          <thead>
            <tr>
              <th style={th}>{cfg.can_manage && <input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(visible.map((r) => r.id)))} />}</th>
              <th style={th}>Item</th><th style={th}>Vendor</th><th style={{ ...th, textAlign: 'right' }}>Total</th>
              <th style={th}>Details</th><th style={th}>From</th><th style={th}>Updated</th><th style={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)' }}>Loading requests…</td></tr>}
            {!loading && visible.length === 0 && (
              <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: 36 }}>
                No requests here. Use <strong>+ Add</strong> to request something.
              </td></tr>
            )}
            {visible.map((r) => (
              <tr key={r.id}>
                <td style={td}>{cfg.can_manage && <input type="checkbox" aria-label={`Select ${r.name}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />}</td>
                <td style={td}>
                  <button style={{ ...link, fontSize: 14, fontWeight: 600, color: 'var(--text)', textAlign: 'left' }} onClick={() => setOpenId(r.id)}>{r.name}</button>
                  {(r.comment_count > 0 || r.file_count > 0) && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{[r.comment_count && `${r.comment_count} comment${r.comment_count === 1 ? '' : 's'}`, r.file_count && `${r.file_count} file${r.file_count === 1 ? '' : 's'}`].filter(Boolean).join(', ')}</div>}
                  {r.size && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.size}</div>}
                </td>
                <td style={td}>
                  <div>{r.vendor || '—'}</div>
                  {r.catalog && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.catalog}</div>}
                  {r.url && /^https?:\/\//i.test(r.url) && <a href={r.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>Product page</a>}
                </td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <div>{money(r.unit_price != null ? r.unit_price * r.quantity : null) || '—'}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>× {r.quantity}</div>
                </td>
                <td style={td}>
                  {r.grant && <div style={{ fontSize: 12 }}>Grant: {r.grant}</div>}
                  {r.project && <div style={{ fontSize: 12 }}>Project: {r.project}</div>}
                  {r.urgency === 'urgent' && <div style={{ fontSize: 12, color: 'var(--bad-text)', fontWeight: 600 }}>Urgent</div>}
                  {r.po_number && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.po_number}</div>}
                  {!!r.over_budget?.length && <div style={{ fontSize: 12, color: 'var(--bad-text)' }}>Over budget: {r.over_budget.join(', ')}</div>}
                  {flags.get(r.id)?.map((f) => (
                    <div key={f.kind} style={{ fontSize: 12, color: 'var(--warn-text)', display: 'flex', gap: 4, alignItems: 'baseline' }}><EmojiIcon glyph="⚠️" /> {f.text}</div>
                  ))}
                  {r.decision_note && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.decision_note}</div>}
                </td>
                <td style={td}>{r.requested_by || '—'}</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>{day(r.ordered_at ?? r.captured_at)}</td>
                <td style={td}>
                  <div style={{ marginBottom: 4 }}>{statusOf({ status: r.status, endorsed_by: r.waiting_for_pi ? 'yes' : undefined, is_backordered: r.is_backordered }).text}</div>
                  {r.status === 'pending' && (
                    <div style={{ display: 'flex', gap: 10 }}>
                      {r.can_decide && <button style={link} onClick={() => void approve([r.id])}>Approve</button>}
                      {r.can_decide && <button style={link} onClick={() => reject([r.id])}>Reject</button>}
                      <button style={link} onClick={() => cancel(r.id)}>Cancel</button>
                    </div>
                  )}
                  {r.status === 'approved' && cfg.can_manage && <button style={link} onClick={() => void placeOrder([r.id])}>Place order</button>}
                  {r.status === 'ordered' && (
                    <button style={link} onClick={() => receive(r.id)}>Receive</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>}
      {openId && <RequestDetails key={openId} id={openId} onClose={() => setOpenId('')} onOpen={setOpenId} onApprove={(id) => void approve([id])} onReject={(id) => reject([id])} onOrder={(id) => void placeOrder([id])} onCancelRequest={cancel} onReceive={receive} />}
      {settings && <RequestSettings start={settings} onClose={() => setSettings('')} />}
    </div>
  );
}
