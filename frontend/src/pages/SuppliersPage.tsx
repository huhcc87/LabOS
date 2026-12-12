import { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import { suppliersApi } from '../lib/api';
import EmojiIcon from '../components/EmojiIcon';
import LabBanner from '../components/LabBanner';
import { usePermissions } from '../hooks/usePermissions';
import { exportToXlsx } from '../lib/exportXlsx';
import { readFiles } from '../features/transfer/readFiles';
import SupplierFormModal, { type Supplier } from '../features/suppliers/SupplierFormModal';
import EmailPoDialog, { type PoNotice } from '../features/suppliers/EmailPoDialog';
import UniversityDetailsModal from '../features/suppliers/UniversityDetailsModal';
import { directoryRows, fromSheet, toSheetRows } from '../features/suppliers/supplierSheet';
import { poNumberOf, type UniversityDetails } from '../../convex/poText';

// ── Types ────────────────────────────────────────────────────────────────────

/** A purchase order as the server stores it (adapted: _id → id). */
interface PurchaseOrder {
  id: string;
  supplier_id?: string;
  status: string;
  total_amount?: number;
  currency: string;
  urgency?: string;
  project_code?: string;
  expected_delivery?: string;
  po_number?: string;
  notes?: string;
  items?: string;
  last_emailed_to?: string;
  last_emailed_at?: number;
}

const PO_STATUSES = ['all', 'draft', 'pending_approval', 'approved', 'ordered', 'shipped', 'received', 'cancelled'];

const PRIORITY_COLORS: Record<string, { bg: string; text: string }> = {
  High:     { bg: 'rgba(239,68,68,0.15)',   text: '#f87171' },
  Medium:   { bg: 'rgba(234,179,8,0.15)',   text: '#fbbf24' },
  Low:      { bg: 'rgba(34,197,94,0.15)',   text: '#4ade80' },
  Specialty:{ bg: 'rgba(139,92,246,0.15)',  text: '#a78bfa' },
};

const APPROVAL_COLORS: Record<string, { bg: string; text: string }> = {
  approved: { bg: 'rgba(34,197,94,0.15)',   text: '#4ade80' },
  pending:  { bg: 'rgba(234,179,8,0.15)',   text: '#fbbf24' },
  review:   { bg: 'rgba(59,130,246,0.15)',  text: '#60a5fa' },
  rejected: { bg: 'rgba(239,68,68,0.15)',   text: '#f87171' },
};

const PO_STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  draft:            { bg: 'rgba(148,163,184,0.15)', text: '#94a3b8' },
  pending_approval: { bg: 'rgba(234,179,8,0.15)',   text: '#fbbf24' },
  approved:         { bg: 'rgba(59,130,246,0.15)',  text: '#60a5fa' },
  ordered:          { bg: 'rgba(139,92,246,0.15)',  text: '#a78bfa' },
  shipped:          { bg: 'rgba(6,182,212,0.15)',   text: '#22d3ee' },
  received:         { bg: 'rgba(34,197,94,0.15)',   text: '#4ade80' },
  cancelled:        { bg: 'rgba(239,68,68,0.15)',   text: '#f87171' },
};

const URGENCY_COLORS: Record<string, { bg: string; text: string }> = {
  urgent:   { bg: 'rgba(234,179,8,0.15)',   text: '#fbbf24' },
  critical: { bg: 'rgba(239,68,68,0.15)',   text: '#f87171' },
};

const DIRECTORY = directoryRows();
const errText = (e: unknown) => (e as { data?: unknown })?.data ? String((e as { data: unknown }).data) : e instanceof Error ? e.message : 'Something went wrong';
const fieldLabel: React.CSSProperties = { fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 5 };
const th: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' };
const td: React.CSSProperties = { padding: '12px 14px', fontSize: 12, color: 'var(--text-muted)' };
const EMPTY_ORDER = { supplier_id: '', urgency: 'normal', project_code: '', expected_delivery: '', items: '', total: '', notes: '', ship_to: '' };

// ── Component ─────────────────────────────────────────────────────────────────

export default function SuppliersPage() {
  const isManager = usePermissions().atLeast('manager');
  const [activeTab, setActiveTab] = useState<'suppliers' | 'orders'>('suppliers');

  // ── Suppliers state ──────────────────────────────────────────────────────
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [suppLoading, setSuppLoading] = useState(false);
  const [suppSearch, setSuppSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [stats, setStats] = useState({ total: 0, approved: 0, preferred: 0 });
  const [allCategories, setAllCategories] = useState<string[]>([]);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  // null = closed, 'new' = add, a supplier = edit it
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // ── Orders state ─────────────────────────────────────────────────────────
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [openOrderStats, setOpenOrderStats] = useState(0);
  const [newOrder, setNewOrder] = useState(EMPTY_ORDER);
  const [emailing, setEmailing] = useState<PurchaseOrder | null>(null);
  const [poNotice, setPoNotice] = useState<PoNotice | undefined>();
  const [university, setUniversity] = useState<UniversityDetails | null>(null);
  const [showUniversity, setShowUniversity] = useState(false);
  const [emailOnCreate, setEmailOnCreate] = useState(true);
  const uniRecipients = university ? [university.email, university.cc].filter(Boolean).join(', ') : '';

  useEffect(() => {
    suppliersApi.purchasingContact().then(setUniversity).catch(() => { /* none saved yet */ });
  }, []);

  // The whole list, whatever the filters: PO vendor names, the PO supplier picker, the stats and categories.
  const [allSuppliers, setAllSuppliers] = useState<Supplier[]>([]);
  const supplierById = (id?: string) => allSuppliers.find(s => s.id === id) ?? null;

  // ── Loaders ───────────────────────────────────────────────────────────────

  async function loadSuppliers() {
    setSuppLoading(true);
    try {
      const extra: Record<string, string> = {};
      if (categoryFilter) extra.category = categoryFilter;
      if (statusFilter) extra.approval_status = statusFilter;
      const filteredNow = !!(suppSearch || categoryFilter || statusFilter);
      const [shown, all] = await Promise.all([
        suppliersApi.list(1, 5000, suppSearch, extra),
        filteredNow ? suppliersApi.list(1, 5000) : null,
      ]);
      const everyone = (all ?? shown).data.items as Supplier[];
      setSuppliers(shown.data.items);
      setAllSuppliers(everyone);
      setStats({
        total: everyone.length,
        approved: everyone.filter(s => s.approval_status === 'approved').length,
        preferred: everyone.filter(s => (s.rating ?? 0) >= 4).length,
      });
      setAllCategories([...new Set(everyone.map(s => s.category).filter((c): c is string => !!c))].sort());
    } catch {
      toast.error('Failed to load suppliers');
    } finally {
      setSuppLoading(false);
    }
  }

  async function loadOrders() {
    setOrdersLoading(true);
    try {
      const status = orderStatusFilter === 'all' ? '' : orderStatusFilter;
      const r = await suppliersApi.listOrders(1, 200, status);
      setOrders(r.data.items);
      setOpenOrderStats(r.data.items.filter((o: PurchaseOrder) => !['received', 'cancelled'].includes(o.status)).length);
    } catch {
      toast.error('Failed to load purchase orders');
    } finally {
      setOrdersLoading(false);
    }
  }

  useEffect(() => {
    loadSuppliers();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppSearch, categoryFilter, statusFilter]);

  useEffect(() => {
    if (activeTab === 'orders') loadOrders();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, orderStatusFilter]);

  // ── Supplier handlers ─────────────────────────────────────────────────────

  const handleDeleteSupplier = async (s: Supplier) => {
    if (!window.confirm(`Delete ${s.name} from your supplier list? This can't be undone. Purchase orders that name it are kept.`)) return;
    try {
      await suppliersApi.delete(s.id);
      toast.success(`${s.name} removed`);
      setSelectedSupplier(null);
      await loadSuppliers();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const reportImport = (r: { added: number; updated: number; unchanged: number; problems: string[]; problem_count: number }) => {
    const parts = [r.added && `${r.added} added`, r.updated && `${r.updated} updated`, r.unchanged && `${r.unchanged} already in your list`].filter(Boolean);
    toast.success(parts.join(', ') || 'Nothing to change', { duration: 6000 });
    if (r.problem_count) toast.error(`${r.problem_count} row${r.problem_count === 1 ? '' : 's'} skipped: ${r.problems.slice(0, 3).join(' ')}`, { duration: 10000 });
  };

  const addDirectory = async () => {
    if (!window.confirm(`Add the ${DIRECTORY.length} vendors from the LabOS directory to your supplier list? Companies already in your list are left as they are. Each gets its website, category and description; add your sales rep, email and phone when you have them.`)) return;
    setBulkBusy(true);
    try {
      reportImport(await suppliersApi.importMany(DIRECTORY, false));
      await loadSuppliers();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBulkBusy(false);
    }
  };

  const download = async () => {
    try {
      // The whole list, whatever the filters on screen show.
      const all = (await suppliersApi.list(1, 5000)).data.items as Supplier[];
      if (!all.length) { toast.error('Your supplier list is empty'); return; }
      exportToXlsx(toSheetRows(all), `suppliers-${new Date().toISOString().slice(0, 10)}`);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBulkBusy(true);
    try {
      const { tables, errors } = await readFiles([file]);
      if (!tables.length) throw new Error(errors[0] ?? 'No rows found in that file.');
      const rows = fromSheet(tables[0]);
      if (!rows.length) throw new Error('No rows with a company name.');
      if (!window.confirm(`Upload ${rows.length} supplier${rows.length === 1 ? '' : 's'} from ${file.name}? New companies are added. For companies already in your list, filled-in cells replace what's there; blank cells keep it.`)) return;
      reportImport(await suppliersApi.importMany(rows as never, true));
      await loadSuppliers();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBulkBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  // ── Order handlers ────────────────────────────────────────────────────────

  const handleCreateOrder = async () => {
    if (!newOrder.supplier_id) { toast.error('Select a supplier'); return; }
    const total = newOrder.total.trim() === '' ? undefined : Number(newOrder.total);
    if (total !== undefined && !(total >= 0)) { toast.error('Check the total'); return; }
    const po_number = `PO-${Date.now().toString().slice(-8)}`;
    let id: string;
    try {
      id = String((await suppliersApi.createOrder({ ...newOrder, total, po_number })).data);
    } catch (e) {
      toast.error(errText(e));
      return;
    }
    // Created: show its PDF, and email it to the university if asked. A failed email never undoes the PO.
    let notice: PoNotice = { ok: true, text: `${po_number} created.` };
    if (emailOnCreate && university) {
      try {
        await suppliersApi.emailOrder(id, uniRecipients, university.name, '');
        notice = { ok: true, text: `${po_number} created and its PDF emailed to ${uniRecipients}. You get a copy.` };
      } catch (e) {
        notice = { ok: false, text: `${po_number} created, but it wasn't emailed: ${errText(e)}` };
      }
    }
    setShowNewOrder(false);
    setNewOrder(EMPTY_ORDER);
    setPoNotice(notice);
    setEmailing({ id, supplier_id: newOrder.supplier_id, status: 'draft', currency: 'USD', po_number });
    await loadOrders();
  };

  const openNewOrder = (supplier_id = '') => {
    setNewOrder({ ...EMPTY_ORDER, supplier_id, ship_to: university?.ship_to ?? '' });
    setShowNewOrder(true);
  };

  const handleOrderAction = async (order: PurchaseOrder, action: string) => {
    try {
      if (action === 'submit') {
        await suppliersApi.updateOrder(order.id, { status: 'pending_approval' });
        toast.success('Submitted for approval');
      } else if (action === 'approve') {
        await suppliersApi.approveOrder(order.id);
        toast.success('Order approved');
      } else if (action === 'ordered') {
        await suppliersApi.updateOrder(order.id, { status: 'ordered' });
        toast.success('Marked as ordered');
      } else if (action === 'receive') {
        await suppliersApi.receiveOrder(order.id);
        toast.success('Order received!');
      } else if (action === 'cancel') {
        await suppliersApi.updateOrder(order.id, { status: 'cancelled' });
        toast.success('Order cancelled');
      }
      await loadOrders();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const startOrder = (s: Supplier) => {
    setSelectedSupplier(null);
    setActiveTab('orders');
    openNewOrder(s.id);
  };

  // ── Helpers ───────────────────────────────────────────────────────────────

  const Badge = ({ label, colors }: { label: string; colors: { bg: string; text: string } }) => (
    <span style={{
      padding: '3px 10px', borderRadius: 'var(--r-xl)', fontSize: 11, fontWeight: 600,
      background: colors.bg, color: colors.text, textTransform: 'capitalize', whiteSpace: 'nowrap',
    }}>{label}</span>
  );

  const Stars = ({ n }: { n: number }) => (
    <span style={{ fontSize: 12, letterSpacing: 1 }} aria-label={`${n} of 5`}>
      {[1,2,3,4,5].map(i => (
        <span key={i} style={{ color: i <= n ? 'var(--warn-text)' : 'var(--border)' }}>★</span>
      ))}
    </span>
  );

  const modalStyle: React.CSSProperties = {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16,
  };
  const modalBox: React.CSSProperties = {
    background: 'var(--surface)', borderRadius: 'var(--r-2xl)', padding: 28,
    width: 540, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto',
    boxShadow: '0 20px 60px rgba(0,0,0,0.35)',
  };

  const filtered = !!(suppSearch || categoryFilter || statusFilter);

  return (
    <div className="page" style={{ maxWidth: 1300, margin: '0 auto' }}>

      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <LabBanner art="inventory" title="Suppliers & Procurement" subtitle="Your lab's vendors, sales reps and purchase orders" style={{ flex: 1, minWidth: 0 }} />
      </div>

      {/* Stats row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14, marginBottom: 28 }}>
        {[
          { icon: '🏭', label: 'Total Suppliers', value: stats.total, color: '#60a5fa' },
          { icon: '✅', label: 'Approved',         value: stats.approved, color: '#4ade80' },
          { icon: '⭐', label: 'Rated 4+',         value: stats.preferred, color: '#fbbf24' },
          { icon: '📋', label: 'Open POs',         value: openOrderStats, color: '#a78bfa' },
        ].map(s => (
          <div key={s.label} className="card" style={{ textAlign: 'center', padding: 16 }}>
            <div style={{ fontSize: 26, marginBottom: 4 }}><EmojiIcon glyph={s.icon} /></div>
            <div style={{ fontSize: 26, fontWeight: 700, color: s.color }}>{s.value}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--border)', marginBottom: 24 }}>
        {(['suppliers', 'orders'] as const).map(tab => (
          <button key={tab} role="tab" aria-selected={activeTab === tab} onClick={() => setActiveTab(tab)} style={{
            padding: '11px 22px', background: 'none', border: 'none', cursor: 'pointer',
            borderBottom: activeTab === tab ? '2px solid var(--accent)' : '2px solid transparent',
            color: activeTab === tab ? 'var(--accent)' : 'var(--text-muted)',
            fontWeight: activeTab === tab ? 600 : 400, fontSize: 14, marginBottom: -1,
          }}>
            {tab === 'suppliers' ? <><EmojiIcon glyph="🏭" />{" Suppliers"}</> : <><EmojiIcon glyph="📋" />{" Purchase Orders"}</>}
          </button>
        ))}
      </div>

      {/* ── SUPPLIERS TAB ──────────────────────────────────────────────────── */}
      {activeTab === 'suppliers' && (
        <div>
          {/* Toolbar */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="form-input"
              placeholder="Search suppliers..."
              aria-label="Search suppliers"
              style={{ flex: 1, minWidth: 200 }}
              value={suppSearch}
              onChange={e => setSuppSearch(e.target.value)}
            />
            <select className="form-select" aria-label="Category" style={{ minWidth: 170 }}
              value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
              <option value="">All Categories</option>
              {allCategories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <select className="form-select" aria-label="Status" style={{ minWidth: 150 }}
              value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="">All Status</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="review">Under Review</option>
              <option value="rejected">Rejected</option>
            </select>
            {filtered && (
              <button className="btn btn-secondary" onClick={() => { setSuppSearch(''); setCategoryFilter(''); setStatusFilter(''); }}>
                Clear
              </button>
            )}
            <button className="btn btn-primary" onClick={() => setEditing('new')}>+ Add Supplier</button>
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn btn-sm btn-secondary" onClick={download} disabled={bulkBusy}><EmojiIcon glyph="⬇️" /> Download Excel</button>
            {isManager && (
              <>
                <button className="btn btn-sm btn-secondary" onClick={() => fileInput.current?.click()} disabled={bulkBusy}><EmojiIcon glyph="⬆️" /> Upload Excel</button>
                <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" hidden onChange={e => upload(e.target.files?.[0])} />
                <button className="btn btn-sm btn-secondary" onClick={addDirectory} disabled={bulkBusy}><EmojiIcon glyph="📚" /> Add all {DIRECTORY.length} directory vendors</button>
              </>
            )}
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {bulkBusy ? 'Working…' : isManager ? 'Edit the downloaded file and upload it to add or update many suppliers at once.' : 'Managers can upload a spreadsheet or add the whole directory.'}
            </span>
          </div>

          {suppLoading && !suppliers.length ? (
            <div style={{ textAlign: 'center', padding: 60, color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}><EmojiIcon glyph="⏳" /></div>
              <div>Loading suppliers...</div>
            </div>
          ) : suppliers.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 60 }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}><EmojiIcon glyph="🏭" /></div>
              {/* Filters only explain an empty list when the lab has suppliers at all. */}
              <h3 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>{stats.total > 0 ? 'No Suppliers Found' : 'Your lab has no suppliers yet'}</h3>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 20, maxWidth: 520, marginInline: 'auto' }}>
                {stats.total > 0 && filtered
                  ? 'Try clearing your filters'
                  : "Each lab keeps its own list. Add the vendors you buy from, with your sales rep's email, and the Reagent Cart can ask all of them for a quote in one click."}
              </p>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                <button className="btn btn-primary" onClick={() => setEditing('new')}>+ Add Supplier</button>
                {isManager && stats.total === 0 && <button className="btn btn-secondary" onClick={addDirectory} disabled={bulkBusy}>Add all {DIRECTORY.length} directory vendors</button>}
              </div>
            </div>
          ) : (
            <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
                <caption style={{ textAlign: 'left', padding: '10px 14px', fontSize: 12, color: 'var(--text-muted)' }}>
                  {suppliers.length} supplier{suppliers.length === 1 ? '' : 's'}{filtered ? ` of ${stats.total}` : ''}
                </caption>
                <thead>
                  <tr style={{ background: 'var(--surface2)' }}>
                    {['Company', 'Sales rep', 'Phone', 'Category', 'Status', 'Actions'].map(h => <th key={h} scope="col" style={th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map(s => (
                    <tr key={s.id} style={{ borderTop: '1px solid var(--border)', cursor: 'pointer' }} onClick={() => setSelectedSupplier(s)}>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{s.name}</div>
                        {s.website && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</div>}
                      </td>
                      <td style={td}>
                        <div style={{ color: 'var(--text)' }}>{s.sales_rep_name || '—'}</div>
                        {s.contact_email && <a href={`mailto:${s.contact_email}`} onClick={e => e.stopPropagation()} style={{ fontSize: 11, color: 'var(--accent)' }}>{s.contact_email}</a>}
                      </td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        {s.contact_phone ? <a href={`tel:${s.contact_phone.replace(/[^\d+]/g, '')}`} onClick={e => e.stopPropagation()} style={{ color: 'var(--text)' }}>{s.contact_phone}</a> : '—'}
                      </td>
                      <td style={{ ...td, maxWidth: 180 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.category || '—'}</div>
                        {s.subcategory && <div style={{ fontSize: 11, marginTop: 2, opacity: 0.7, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.subcategory}</div>}
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <Badge label={s.approval_status === 'review' ? 'under review' : s.approval_status || 'pending'} colors={APPROVAL_COLORS[s.approval_status ?? ''] ?? APPROVAL_COLORS.pending} />
                      </td>
                      <td style={{ padding: '12px 14px' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="btn btn-sm btn-secondary" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}>Edit</button>
                          <button className="btn btn-sm btn-primary" aria-label={`New purchase order for ${s.name}`} onClick={() => startOrder(s)}>+ PO</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── PURCHASE ORDERS TAB ───────────────────────────────────────────── */}
      {activeTab === 'orders' && (
        <div>
          {/* Status filter pills */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: 6, flex: 1, flexWrap: 'wrap' }}>
              {PO_STATUSES.map(s => (
                <button key={s} onClick={() => setOrderStatusFilter(s)} aria-pressed={orderStatusFilter === s} style={{
                  padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 500,
                  border: orderStatusFilter === s ? '1.5px solid var(--accent-fill)' : '1px solid var(--border)',
                  background: orderStatusFilter === s ? 'var(--accent-fill)' : 'var(--surface2)',
                  color: orderStatusFilter === s ? 'white' : 'var(--text-muted)',
                  cursor: 'pointer', textTransform: 'capitalize',
                }}>
                  {s.replace('_', ' ')}
                </button>
              ))}
            </div>
            <button className="btn btn-secondary" onClick={() => setShowUniversity(true)}><EmojiIcon glyph="🏛️" /> University details</button>
            <button className="btn btn-primary" onClick={() => openNewOrder()}>+ New PO</button>
          </div>
          <p style={{ fontSize: 12, color: university ? 'var(--text-muted)' : 'var(--warn-text)', margin: '-8px 0 16px' }}>
            {university
              ? `POs go to ${university.name} (${uniRecipients})${university.institution ? `, ${university.institution}` : ''}.`
              : isManager ? 'Add your university purchasing / HR email under University details so new POs are emailed there as a PDF.'
                : 'No university purchasing email saved yet. A lab manager can add it under University details.'}
          </p>

          {ordersLoading && !orders.length ? (
            <div style={{ textAlign: 'center', padding: 60, color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}><EmojiIcon glyph="⏳" /></div>
              <div>Loading orders...</div>
            </div>
          ) : orders.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 60 }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}><EmojiIcon glyph="📋" /></div>
              <h3 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>No Purchase Orders</h3>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 20 }}>
                {orderStatusFilter !== 'all' ? 'No orders with this status' : 'Create your first purchase order'}
              </p>
              <button className="btn btn-primary" onClick={() => openNewOrder()}>+ New PO</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {orders.map(order => {
                const colors = PO_STATUS_COLORS[order.status] ?? PO_STATUS_COLORS.draft;
                const urgColors = order.urgency ? URGENCY_COLORS[order.urgency] : undefined;
                const vendor = supplierById(order.supplier_id);
                return (
                  <div key={order.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: 16, padding: 16, flexWrap: 'wrap' }}>
                    <div style={{ flex: '1.5 1 240px', minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontSize: 14 }}>{poNumberOf(order, order.id)}</span>
                        <Badge label={order.status.replace('_', ' ')} colors={colors} />
                        {urgColors && <Badge label={order.urgency!} colors={urgColors} />}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {vendor?.name ?? (order.supplier_id ? 'Supplier no longer in your list' : 'No supplier')}
                        {order.project_code && ` • ${order.project_code}`}
                      </div>
                      {order.last_emailed_to && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          Emailed to {order.last_emailed_to}{order.last_emailed_at ? ` on ${new Date(order.last_emailed_at).toLocaleDateString()}` : ''}
                        </div>
                      )}
                    </div>

                    <div style={{ textAlign: 'right', minWidth: 90 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--accent)' }}>
                        {order.total_amount !== undefined ? `$${order.total_amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—'}
                      </div>
                    </div>

                    <div style={{ minWidth: 110, fontSize: 12, color: 'var(--text-muted)' }}>
                      {order.expected_delivery
                        ? <><span style={{ fontSize: 10, display: 'block', marginBottom: 1 }}>Needed by</span>{order.expected_delivery}</>
                        : '—'}
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                      {order.status !== 'cancelled' && (
                        <button className="btn btn-sm btn-secondary" onClick={() => { setPoNotice(undefined); setEmailing(order); }}><EmojiIcon glyph="📄" /> PDF & email</button>
                      )}
                      {order.status === 'draft' && (
                        <button className="btn btn-sm btn-primary" onClick={() => handleOrderAction(order, 'submit')}>Submit</button>
                      )}
                      {order.status === 'pending_approval' && (
                        <button className="btn btn-sm" style={{ background: 'rgba(34,197,94,0.15)', color: 'var(--ok-text)', border: 'none' }} onClick={() => handleOrderAction(order, 'approve')}>✓ Approve</button>
                      )}
                      {order.status === 'approved' && (
                        <button className="btn btn-sm btn-primary" onClick={() => handleOrderAction(order, 'ordered')}>Mark Ordered</button>
                      )}
                      {['ordered', 'shipped'].includes(order.status) && (
                        <button className="btn btn-sm" style={{ background: 'rgba(34,197,94,0.15)', color: 'var(--ok-text)', border: 'none' }} onClick={() => handleOrderAction(order, 'receive')}>✓ Received</button>
                      )}
                      {!['received', 'cancelled'].includes(order.status) && (
                        <button className="btn btn-sm" aria-label={`Cancel ${poNumberOf(order, order.id)}`} style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--bad-text)', border: 'none' }} onClick={() => handleOrderAction(order, 'cancel')}>✕</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── SUPPLIER DETAIL MODAL ─────────────────────────────────────────── */}
      {selectedSupplier && (
        <div style={modalStyle} onClick={() => setSelectedSupplier(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="supplier-detail-title" style={{ ...modalBox, width: 600 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
              <h2 id="supplier-detail-title" style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{selectedSupplier.name}</h2>
              <button aria-label="Close" onClick={() => setSelectedSupplier(null)} style={{ background: 'none', border: 'none', fontSize: 24, cursor: 'pointer', color: 'var(--text-muted)' }}>×</button>
            </div>

            <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
              <Badge label={selectedSupplier.approval_status ?? 'pending'} colors={APPROVAL_COLORS[selectedSupplier.approval_status ?? ''] ?? APPROVAL_COLORS.pending} />
              {selectedSupplier.priority && <Badge label={selectedSupplier.priority} colors={PRIORITY_COLORS[selectedSupplier.priority] ?? PRIORITY_COLORS.Medium} />}
              {selectedSupplier.budget_tier && <Badge label={selectedSupplier.budget_tier} colors={{ bg: 'rgba(99,102,241,0.15)', text: '#818cf8' }} />}
            </div>

            <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, margin: '0 0 20px' }}>
              {[
                { label: 'Sales rep', value: selectedSupplier.sales_rep_name },
                { label: 'Email', value: selectedSupplier.contact_email, href: selectedSupplier.contact_email && `mailto:${selectedSupplier.contact_email}` },
                { label: 'Phone', value: selectedSupplier.contact_phone, href: selectedSupplier.contact_phone && `tel:${selectedSupplier.contact_phone.replace(/[^\d+]/g, '')}` },
                { label: 'Website', value: selectedSupplier.website, href: /^https?:\/\//i.test(selectedSupplier.website ?? '') ? selectedSupplier.website : undefined, external: true },
                { label: 'Category', value: selectedSupplier.category },
                { label: 'Subcategory', value: selectedSupplier.subcategory },
                { label: 'Country', value: selectedSupplier.country },
              ].filter(r => r.value).map(row => (
                <div key={row.label}>
                  <dt style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 3 }}>{row.label}</dt>
                  <dd style={{ fontSize: 13, margin: 0, overflowWrap: 'anywhere' }}>
                    {row.href ? <a href={row.href} {...(row.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})} style={{ color: 'var(--accent)' }}>{row.value}</a> : row.value}
                  </dd>
                </div>
              ))}
            </dl>
            {!selectedSupplier.contact_email && (
              <p style={{ fontSize: 12, color: 'var(--warn-text)', marginTop: 0 }}>No email yet: add your sales rep's email so the Reagent Cart can ask this vendor for quotes.</p>
            )}

            {[['About', selectedSupplier.description], ['Notes', selectedSupplier.notes]].filter(([, v]) => v).map(([k, v]) => (
              <div key={k} style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 3 }}>{k}</div>
                <p style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--text-muted)', margin: 0 }}>{v}</p>
              </div>
            ))}

            {selectedSupplier.rating !== undefined && <Stars n={selectedSupplier.rating} />}

            <div style={{ display: 'flex', gap: 10, marginTop: 24, flexWrap: 'wrap' }}>
              <button className="btn btn-secondary" onClick={() => { setEditing(selectedSupplier); setSelectedSupplier(null); }} style={{ flex: 1 }}>Edit</button>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => startOrder(selectedSupplier)}><EmojiIcon glyph="📋" /> Create PO</button>
              {isManager && (
                <button aria-label={`Delete ${selectedSupplier.name}`} style={{ background: 'rgba(239,68,68,0.12)', color: 'var(--bad-text)', border: 'none', borderRadius: 'var(--r-md)', padding: '8px 14px', cursor: 'pointer', fontSize: 13 }}
                  onClick={() => handleDeleteSupplier(selectedSupplier)}>
                  <EmojiIcon glyph="🗑️" /> Delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── ADD / EDIT SUPPLIER ───────────────────────────────────────────── */}
      {editing && (
        <SupplierFormModal supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); loadSuppliers(); }} />
      )}

      {/* ── EMAIL A PO ────────────────────────────────────────────────────── */}
      {emailing && (
        <EmailPoDialog orderId={emailing.id} poNumber={poNumberOf(emailing, emailing.id)} supplier={supplierById(emailing.supplier_id)}
          university={university} canEditUniversity={isManager} onEditUniversity={() => setShowUniversity(true)} notice={poNotice}
          onClose={() => setEmailing(null)} onSent={() => { setEmailing(null); loadOrders(); }} />
      )}

      {/* ── UNIVERSITY DETAILS ────────────────────────────────────────────── */}
      {showUniversity && (
        <UniversityDetailsModal details={university} canEdit={isManager} onClose={() => setShowUniversity(false)}
          onSaved={(d) => { setUniversity(d); setShowUniversity(false); }} />
      )}

      {/* ── NEW PO MODAL ──────────────────────────────────────────────────── */}
      {showNewOrder && (
        <div style={modalStyle} onClick={() => setShowNewOrder(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="new-po-title" style={modalBox} onClick={e => e.stopPropagation()}>
            <h3 id="new-po-title" style={{ fontSize: 20, fontWeight: 700, marginBottom: 20 }}>New Purchase Order</h3>
            <div style={{ display: 'grid', gap: 14 }}>
              <div>
                <label style={fieldLabel} htmlFor="po-supplier">Supplier *</label>
                <select id="po-supplier" className="form-select" style={{ width: '100%' }}
                  value={newOrder.supplier_id} onChange={e => setNewOrder({ ...newOrder, supplier_id: e.target.value })}>
                  <option value="">Select supplier…</option>
                  {allSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label style={fieldLabel} htmlFor="po-items">Items</label>
                <textarea id="po-items" className="form-input" rows={4} placeholder={'One per line, e.g.\n2 × Taq polymerase, cat# M0273S, $95.00 each'}
                  value={newOrder.items} onChange={e => setNewOrder({ ...newOrder, items: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
                <div>
                  <label style={fieldLabel} htmlFor="po-total">Total (USD)</label>
                  <input id="po-total" className="form-input" type="number" min={0} step="0.01" placeholder="0.00"
                    value={newOrder.total} onChange={e => setNewOrder({ ...newOrder, total: e.target.value })} />
                </div>
                <div>
                  <label style={fieldLabel} htmlFor="po-urgency">Urgency</label>
                  <select id="po-urgency" className="form-select" style={{ width: '100%' }}
                    value={newOrder.urgency} onChange={e => setNewOrder({ ...newOrder, urgency: e.target.value })}>
                    <option value="normal">Normal</option>
                    <option value="urgent">Urgent</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
                <div>
                  <label style={fieldLabel} htmlFor="po-project">Grant / account</label>
                  <input id="po-project" className="form-input" placeholder="e.g. R01 CA123456"
                    value={newOrder.project_code} onChange={e => setNewOrder({ ...newOrder, project_code: e.target.value })} />
                </div>
                <div>
                  <label style={fieldLabel} htmlFor="po-date">Needed by</label>
                  <input id="po-date" type="date" className="form-input"
                    value={newOrder.expected_delivery} onChange={e => setNewOrder({ ...newOrder, expected_delivery: e.target.value })} />
                </div>
              </div>
              <div>
                <label style={fieldLabel} htmlFor="po-notes">Notes</label>
                <textarea id="po-notes" className="form-input" rows={2} placeholder="Quote number, special instructions…"
                  value={newOrder.notes} onChange={e => setNewOrder({ ...newOrder, notes: e.target.value })} />
              </div>
              <div>
                <label style={fieldLabel} htmlFor="po-ship">Ship to</label>
                <textarea id="po-ship" className="form-input" rows={2} placeholder={'Building, room\nStreet, City, State ZIP'}
                  value={newOrder.ship_to} onChange={e => setNewOrder({ ...newOrder, ship_to: e.target.value })} />
              </div>
              {university ? (
                <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
                  <input type="checkbox" checked={emailOnCreate} onChange={e => setEmailOnCreate(e.target.checked)} style={{ marginTop: 3 }} />
                  <span>Email the PO PDF to {university.name} ({uniRecipients}) when it's created</span>
                </label>
              ) : (
                <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: 0 }}>
                  You'll see the PO PDF next, ready to download or email. {isManager ? 'Save University details to have new POs emailed there automatically.' : ''}
                </p>
              )}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 22 }}>
              <button className="btn btn-secondary" onClick={() => setShowNewOrder(false)} style={{ flex: 1 }}>Cancel</button>
              <button className="btn btn-primary" onClick={handleCreateOrder} style={{ flex: 1 }}>Create PO</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
