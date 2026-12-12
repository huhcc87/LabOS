import { useState, useEffect, useMemo } from 'react';
import { useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import { templatesApi, costsApi, aiApi } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from '../context/NavigationContext';
import EmojiIcon from '../components/EmojiIcon';
import LabBanner from '../components/LabBanner';
import StockImportTab from '../components/StockImportTab';
import { InventoryTab } from '../features/stock/InventoryTab';
import { amount, toItem } from '../features/stock/stockItem';
import { useFind } from '../lib/find';
import { localIso } from '../lib/day';

// Types
interface Template {
  id: number;
  name: string;
  type: string;
  description: string;
  content: string;
  lastUsed: string;
  usageCount: number;
  createdBy: string;
}

interface Expense {
  id: number;
  description: string;
  category: string;
  amount: number;
  date: string;
  vendor: string;
  status: 'pending' | 'approved' | 'rejected';
}

// Constants
const TEMPLATE_TYPES = ['Document', 'Spreadsheet', 'Protocol', 'Report', 'Form', 'Checklist'];
const EXPENSE_CATEGORIES = ['Reagents', 'Equipment', 'Consumables', 'Services', 'Maintenance', 'Software', 'Travel', 'Other'];

// Backend → frontend mappers
function mapTemplate(raw: any): Template {
  const typeMap: Record<string, string> = {
    protocol: 'Protocol', report: 'Report', form: 'Form', checklist: 'Checklist',
  };
  return {
    id: raw.id,
    name: raw.name ?? '',
    type: typeMap[raw.category] ?? 'Document',
    description: raw.description ?? '',
    content: raw.content ?? '',
    lastUsed: localIso(raw.updated_at).slice(0, 10) || 'Never',
    usageCount: raw.usage_count ?? 0,
    createdBy: raw.created_by?.full_name ?? 'Lab Team',
  };
}

function mapExpense(raw: any): Expense {
  const catMap: Record<string, string> = {
    reagents: 'Reagents', equipment: 'Equipment', maintenance: 'Maintenance',
    services: 'Services', personnel: 'Personnel', other: 'Other',
  };
  return {
    id: raw.id,
    description: raw.description ?? '',
    category: catMap[raw.category] ?? 'Other',
    amount: (raw.amount ?? 0) / 100,
    date: raw.date ?? '',
    vendor: raw.vendor ?? '',
    status: (raw.status ?? 'pending') as Expense['status'],
  };
}

export default function ResourcesHubPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'inventory' | 'import' | 'templates' | 'costs' | 'predictions'>('inventory');
  const [predictions, setPredictions] = useState<any[]>([]);
  const [predLoading, setPredLoading] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);

  // Compat shim so existing JSX showToast() calls continue to work
  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    if (type === 'success') toast.success(message);
    else toast.error(message);
  };

  // Loading states
  const [tplLoading, setTplLoading] = useState(false);
  const [costLoading, setCostLoading] = useState(false);

  // Inventory state
  const { token } = useAuth();
  const stock = useQuery(api.inventory.all, token ? { token } : 'skip');
  const inventory = useMemo(() => (stock ?? []).map(toItem), [stock]);
  const [stockText, setStockText] = useState('');
  useFind('inventory', text => { setActiveTab('inventory'); setStockText(text); });

  // Templates state
  const [templates, setTemplates] = useState<Template[]>([]);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null);
  const [viewingTemplate, setViewingTemplate] = useState<Template | null>(null);
  const [newTemplate, setNewTemplate] = useState({
    name: '', type: 'Document', description: '', content: ''
  });

  // Expenses state
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [budgetTotal, setBudgetTotal] = useState(100000);
  const [newExpense, setNewExpense] = useState({
    description: '', category: 'Reagents', amount: 0, date: new Date().toISOString().slice(0, 10), vendor: ''
  });

  // ── Loaders ────────────────────────────────────────────────────────────────

  async function loadTemplates() {
    setTplLoading(true);
    try {
      const r = await templatesApi.list(1, 200);
      setTemplates(r.data.items.map(mapTemplate));
    } catch {
      toast.error('Failed to load templates');
    } finally {
      setTplLoading(false);
    }
  }

  async function loadCosts() {
    setCostLoading(true);
    try {
      const r = await costsApi.list(1, 200);
      setExpenses(r.data.items.map(mapExpense));
    } catch {
      toast.error('Failed to load expenses');
    } finally {
      setCostLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'templates') loadTemplates();
    else if (activeTab === 'costs') loadCosts();
    else if (activeTab === 'predictions') {
      setPredLoading(true);
      aiApi.inventoryPredictions()
        .then(r => setPredictions(r.data))
        .catch(() => toast.error('Failed to load predictions'))
        .finally(() => setPredLoading(false));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // ── Template handlers ──────────────────────────────────────────────────────

  const handleCreateTemplate = async () => {
    if (!newTemplate.name) { showToast('Please enter template name', 'error'); return; }
    const catMap: Record<string, string> = {
      'Document': 'form', 'Spreadsheet': 'form', 'Protocol': 'protocol',
      'Report': 'report', 'Form': 'form', 'Checklist': 'checklist',
    };
    try {
      await templatesApi.create({
        name: newTemplate.name,
        category: catMap[newTemplate.type] ?? 'form',
        description: newTemplate.description,
        content: newTemplate.content,
      });
      setNewTemplate({ name: '', type: 'Document', description: '', content: '' });
      setShowTemplateModal(false);
      showToast('Template created!');
      await loadTemplates();
    } catch {
      showToast('Failed to create template', 'error');
    }
  };

  const handleUpdateTemplate = async () => {
    if (!editingTemplate) return;
    const catMap: Record<string, string> = {
      'Document': 'form', 'Spreadsheet': 'form', 'Protocol': 'protocol',
      'Report': 'report', 'Form': 'form', 'Checklist': 'checklist',
    };
    try {
      await templatesApi.update(editingTemplate.id, {
        name: editingTemplate.name,
        category: catMap[editingTemplate.type] ?? 'form',
        description: editingTemplate.description,
        content: editingTemplate.content,
      });
      setEditingTemplate(null);
      showToast('Template updated!');
      await loadTemplates();
    } catch {
      showToast('Failed to update template', 'error');
    }
  };

  const handleDeleteTemplate = async (template: Template) => {
    try {
      await templatesApi.delete(template.id);
      showToast('Template deleted');
      await loadTemplates();
    } catch {
      showToast('Failed to delete template', 'error');
    }
  };

  const handleUseTemplate = (template: Template) => {
    setViewingTemplate(template);
    showToast('Template loaded!');
  };

  // ── Expense handlers ───────────────────────────────────────────────────────

  const handleCreateExpense = async () => {
    if (!newExpense.description || !newExpense.amount) {
      showToast('Please fill required fields', 'error'); return;
    }
    try {
      await costsApi.create({
        description: newExpense.description,
        category: newExpense.category.toLowerCase(),
        amount: Math.round(newExpense.amount * 100),
        date: newExpense.date,
        vendor: newExpense.vendor,
        status: 'pending',
      });
      setNewExpense({ description: '', category: 'Reagents', amount: 0, date: new Date().toISOString().slice(0, 10), vendor: '' });
      setShowExpenseModal(false);
      showToast('Expense recorded!');
      await loadCosts();
    } catch {
      showToast('Failed to record expense', 'error');
    }
  };

  const handleUpdateExpense = async () => {
    if (!editingExpense) return;
    try {
      await costsApi.update(editingExpense.id, {
        description: editingExpense.description,
        category: editingExpense.category.toLowerCase(),
        amount: Math.round(editingExpense.amount * 100),
        date: editingExpense.date,
        vendor: editingExpense.vendor,
        status: editingExpense.status,
      });
      setEditingExpense(null);
      showToast('Expense updated!');
      await loadCosts();
    } catch {
      showToast('Failed to update expense', 'error');
    }
  };

  const handleDeleteExpense = async (expense: Expense) => {
    try {
      await costsApi.delete(expense.id);
      showToast('Expense deleted');
      await loadCosts();
    } catch {
      showToast('Failed to delete expense', 'error');
    }
  };

  const handleExpenseStatus = async (expense: Expense, status: Expense['status']) => {
    try {
      if (status === 'approved') await costsApi.approve(expense.id);
      else if (status === 'rejected') await costsApi.reject(expense.id);
      showToast(`Expense ${status}`);
      await loadCosts();
    } catch {
      showToast('Failed to update status', 'error');
    }
  };

  // ── Calculations ───────────────────────────────────────────────────────────

  const totalSpent = expenses.filter(e => e.status === 'approved').reduce((sum, e) => sum + e.amount, 0);
  const pendingAmount = expenses.filter(e => e.status === 'pending').reduce((sum, e) => sum + e.amount, 0);
  const budgetRemaining = budgetTotal - totalSpent;

  const spendingByCategory = EXPENSE_CATEGORIES.map(cat => ({
    category: cat,
    amount: expenses.filter(e => e.category === cat && e.status === 'approved').reduce((sum, e) => sum + e.amount, 0)
  })).filter(c => c.amount > 0).sort((a, b) => b.amount - a.amount);

  const statusColors: Record<string, { bg: string; text: string }> = {
    ok: { bg: 'rgba(34,197,94,0.15)', text: '#4ade80' },
    low: { bg: 'rgba(234,179,8,0.15)', text: '#fbbf24' },
    critical: { bg: 'rgba(239,68,68,0.15)', text: '#f87171' },
    pending: { bg: 'rgba(234,179,8,0.15)', text: '#eab308' },
    approved: { bg: 'rgba(34,197,94,0.15)', text: '#22c55e' },
    rejected: { bg: 'rgba(239,68,68,0.15)', text: '#ef4444' },
  };

  const tabs = [
    { key: 'inventory', label: 'Inventory', icon: '📦', count: inventory.length },
    { key: 'import', label: 'Import', icon: '📥', count: 0 },
    { key: 'templates', label: 'Templates', icon: '📄', count: templates.length },
    { key: 'costs', label: 'Cost Tracking', icon: '💰', count: expenses.length },
    { key: 'predictions', label: 'Reorder forecast', icon: '🔮', count: 0 },
  ];

  const modalStyle: React.CSSProperties = {
    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
    background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
  };

  const modalContentStyle: React.CSSProperties = {
    background: 'var(--surface)', borderRadius: 'var(--r-2xl)', padding: 24, width: 500, maxHeight: '90vh', overflow: 'auto'
  };

  const loadingPlaceholder = (label: string) => (
    <div style={{ textAlign: 'center', padding: 60, color: 'var(--text-muted)' }}>
      <div style={{ fontSize: 32, marginBottom: 12 }}><EmojiIcon glyph="⏳" /></div>
      <div style={{ fontSize: 14 }}>Loading {label}...</div>
    </div>
  );

  return (
    <div className="page" style={{ maxWidth: 1200, margin: '0 auto' }}>

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
        <LabBanner art="inventory" title="Resources" subtitle="Manage inventory, templates, and costs" style={{ flex: '1 1 280px', marginBottom: 0 }} />
        <button onClick={() => setShowHelpModal(true)} className="btn btn-secondary">
          <EmojiIcon glyph="❓" /> How to Use
        </button>
      </div>

      {/* More Tools Quick Access */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {[
          { icon: '📄', label: 'Documents', page: 'documents', color: '#6366f1' },
          { icon: '🏬', label: 'Supplier Directory', page: 'supplier-directory', color: '#06b6d4' },
          { icon: '🏪', label: 'Procurement', page: 'suppliers', color: '#f59e0b' },
        ].map(tool => (
          <button key={tool.page} onClick={() => navigate(tool.page)} style={{
            display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px',
            background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 20,
            color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', fontWeight: 500,
            transition: 'all 0.15s',
          }}
          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = tool.color; (e.currentTarget as HTMLButtonElement).style.color = tool.color; }}
          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--border)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; }}
          >
            <span><EmojiIcon glyph={tool.icon} /></span>
            <span>{tool.label}</span>
          </button>
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 24, borderBottom: '1px solid var(--border)' }}>
        {tabs.map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key as typeof activeTab)}
            style={{
              padding: '12px 20px', background: 'none', border: 'none', cursor: 'pointer',
              borderBottom: activeTab === tab.key ? '2px solid var(--accent)' : '2px solid transparent',
              color: activeTab === tab.key ? 'var(--accent)' : 'var(--text-muted)',
              fontWeight: activeTab === tab.key ? 600 : 400, fontSize: 14,
              display: 'flex', alignItems: 'center', gap: 8, marginBottom: -1
            }}
          >
            <span><EmojiIcon glyph={tab.icon} /></span>
            <span>{tab.label}</span>
            {tab.count > 0 && (
              <span style={{
                background: activeTab === tab.key ? 'var(--accent-fill)' : 'var(--surface2)',
                color: activeTab === tab.key ? 'white' : 'var(--text-muted)',
                padding: '2px 8px', borderRadius: 'var(--r-lg)', fontSize: 11
              }}>{tab.count}</span>
            )}
          </button>
        ))}
      </div>

      {activeTab === 'import' && (
        <div className="card" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
          <p style={{ flex: '1 1 300px', margin: 0, fontSize: 14, lineHeight: 1.5 }}>Moving your stock and orders here for good? Move Data In turns them into real LabOS items you can edit, reorder and undo. The files below stay as a read-only copy.</p>
          <button className="btn btn-primary" onClick={() => navigate('data-transfer')}>Open Move Data In</button>
        </div>
      )}
      {activeTab === 'import' && <StockImportTab />}

      {/* Inventory Tab */}
      {activeTab === 'inventory' && (stock === undefined ? loadingPlaceholder('inventory') : <InventoryTab items={inventory} text={stockText} onText={setStockText} />)}

      {/* Templates Tab */}
      {activeTab === 'templates' && (
        tplLoading ? loadingPlaceholder('templates') :
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
            <button className="btn btn-primary" onClick={() => setShowTemplateModal(true)}>+ New Template</button>
          </div>

          {templates.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 60 }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}><EmojiIcon glyph="📄" /></div>
              <h3 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>No Templates Yet</h3>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 20 }}>Create templates for documents, protocols, and reports</p>
              <button className="btn btn-primary" onClick={() => setShowTemplateModal(true)}>+ Create First Template</button>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
              {templates.map(t => (
                <div key={t.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600, padding: '2px 8px', background: 'rgba(59,130,246,0.15)', borderRadius: 'var(--r-md)' }}>{t.type}</span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Used {t.usageCount}x</span>
                  </div>
                  <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{t.name}</h3>
                  {t.description && <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{t.description}</p>}
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 12 }}>
                    Last used: {t.lastUsed} • By {t.createdBy}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={() => handleUseTemplate(t)}><EmojiIcon glyph="📋" /> Use</button>
                    <button className="btn btn-sm btn-secondary" onClick={() => setEditingTemplate(t)}><EmojiIcon glyph="✏️" /></button>
                    <button className="btn btn-sm" style={{ background: 'rgba(239,68,68,0.15)', color: 'var(--bad-text)', border: 'none' }} onClick={() => handleDeleteTemplate(t)}><EmojiIcon glyph="🗑️" /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Cost Tracking Tab */}
      {activeTab === 'costs' && (
        costLoading ? loadingPlaceholder('expenses') :
        <div>
          {/* Budget Stats */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 24 }}>
            {[
              { label: 'Total Budget', value: `$${budgetTotal.toLocaleString()}`, color: 'var(--text)', icon: '💵' },
              { label: 'Spent', value: `$${totalSpent.toLocaleString()}`, color: '#60a5fa', icon: '💳' },
              { label: 'Pending', value: `$${pendingAmount.toLocaleString()}`, color: '#fbbf24', icon: '⏳' },
              { label: 'Remaining', value: `$${budgetRemaining.toLocaleString()}`, color: budgetRemaining > 0 ? '#4ade80' : '#f87171', icon: '📊' },
            ].map(stat => (
              <div key={stat.label} className="card" style={{ textAlign: 'center', padding: 16 }}>
                <div style={{ fontSize: 24, marginBottom: 4 }}><EmojiIcon glyph={stat.icon} /></div>
                <div style={{ fontSize: 24, fontWeight: 700, color: stat.color }}>{stat.value}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{stat.label}</div>
              </div>
            ))}
          </div>

          {/* Budget Setting */}
          <div className="card" style={{ marginBottom: 24, padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <label style={{ fontSize: 14, fontWeight: 500 }}>Annual Budget:</label>
              <input
                type="number"
                className="form-input"
                style={{ width: 150 }}
                value={budgetTotal}
                onChange={e => setBudgetTotal(Number(e.target.value))}
              />
              <div style={{ flex: 1, height: 8, background: 'var(--surface2)', borderRadius: 'var(--r-xs)', overflow: 'hidden' }}>
                <div style={{
                  height: '100%',
                  width: `${Math.min(100, (totalSpent / budgetTotal) * 100)}%`,
                  background: totalSpent > budgetTotal ? '#ef4444' : totalSpent > budgetTotal * 0.8 ? '#fbbf24' : '#4ade80',
                  borderRadius: 'var(--r-xs)'
                }} />
              </div>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{((totalSpent / budgetTotal) * 100).toFixed(1)}% used</span>
            </div>
          </div>

          {spendingByCategory.length > 0 && (
            <div className="card" style={{ marginBottom: 24 }}>
              <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>Spending by Category</h3>
              {spendingByCategory.map(c => (
                <div key={c.category} style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontWeight: 500, fontSize: 13 }}>{c.category}</span>
                    <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>${c.amount.toLocaleString()}</span>
                  </div>
                  <div style={{ height: 6, background: 'var(--surface2)', borderRadius: 3 }}>
                    <div style={{ height: '100%', width: `${(c.amount / totalSpent) * 100}%`, background: 'var(--accent-fill)', borderRadius: 3 }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <h3 style={{ fontSize: 16, fontWeight: 600 }}>Expenses</h3>
            <button className="btn btn-primary" onClick={() => setShowExpenseModal(true)}>+ Add Expense</button>
          </div>

          {expenses.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 60 }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}><EmojiIcon glyph="💰" /></div>
              <h3 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>No Expenses Recorded</h3>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 20 }}>Track your lab spending and expenses</p>
              <button className="btn btn-primary" onClick={() => setShowExpenseModal(true)}>+ Record First Expense</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {expenses.map(exp => (
                <div key={exp.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                    <div style={{ width: 48, height: 48, borderRadius: 'var(--r-xl)', background: 'var(--surface2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                      <EmojiIcon glyph="💳" />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                        <h4 style={{ fontSize: 14, fontWeight: 600 }}>{exp.description}</h4>
                        <span style={{ padding: '2px 8px', borderRadius: 'var(--r-lg)', fontSize: 10, fontWeight: 500, background: statusColors[exp.status]?.bg, color: statusColors[exp.status]?.text }}>
                          {exp.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {exp.category} • {exp.vendor || 'No vendor'} • {exp.date}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--accent)' }}>${exp.amount.toLocaleString()}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {exp.status === 'pending' && (
                        <>
                          <button className="btn btn-sm" style={{ background: 'rgba(34,197,94,0.15)', color: 'var(--ok-text)', border: 'none' }} onClick={() => handleExpenseStatus(exp, 'approved')}>✓ Approve</button>
                          <button className="btn btn-sm" style={{ background: 'rgba(239,68,68,0.15)', color: 'var(--bad-text)', border: 'none' }} onClick={() => handleExpenseStatus(exp, 'rejected')}>✕ Reject</button>
                        </>
                      )}
                      <button className="btn btn-sm btn-secondary" onClick={() => setEditingExpense(exp)}><EmojiIcon glyph="✏️" /></button>
                      <button className="btn btn-sm" style={{ background: 'rgba(239,68,68,0.15)', color: 'var(--bad-text)', border: 'none' }} onClick={() => handleDeleteExpense(exp)}><EmojiIcon glyph="🗑️" /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add/Edit Template Modal */}
      {(showTemplateModal || editingTemplate) && (
        <div style={modalStyle} onClick={() => { setShowTemplateModal(false); setEditingTemplate(null); }}>
          <div style={{ ...modalContentStyle, width: 600 }} onClick={e => e.stopPropagation()}>
            <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 20 }}>{editingTemplate ? 'Edit Template' : 'Create Template'}</h3>
            <div style={{ display: 'grid', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Template Name *</label>
                  <input type="text" className="form-input" placeholder="e.g., Experiment Report"
                    value={editingTemplate ? editingTemplate.name : newTemplate.name}
                    onChange={e => editingTemplate ? setEditingTemplate({ ...editingTemplate, name: e.target.value }) : setNewTemplate({ ...newTemplate, name: e.target.value })} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Type</label>
                  <select className="form-select" style={{ width: '100%' }}
                    value={editingTemplate ? editingTemplate.type : newTemplate.type}
                    onChange={e => editingTemplate ? setEditingTemplate({ ...editingTemplate, type: e.target.value }) : setNewTemplate({ ...newTemplate, type: e.target.value })}>
                    {TEMPLATE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Description</label>
                <input type="text" className="form-input" placeholder="Brief description..."
                  value={editingTemplate ? editingTemplate.description : newTemplate.description}
                  onChange={e => editingTemplate ? setEditingTemplate({ ...editingTemplate, description: e.target.value }) : setNewTemplate({ ...newTemplate, description: e.target.value })} />
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Template Content</label>
                <textarea className="form-input" rows={8} placeholder="Enter template content here..."
                  value={editingTemplate ? editingTemplate.content : newTemplate.content}
                  onChange={e => editingTemplate ? setEditingTemplate({ ...editingTemplate, content: e.target.value }) : setNewTemplate({ ...newTemplate, content: e.target.value })} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
              <button className="btn btn-secondary" onClick={() => { setShowTemplateModal(false); setEditingTemplate(null); }} style={{ flex: 1 }}>Cancel</button>
              <button className="btn btn-primary" onClick={editingTemplate ? handleUpdateTemplate : handleCreateTemplate} style={{ flex: 1 }}>
                {editingTemplate ? 'Save Changes' : 'Create Template'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* View Template Modal */}
      {viewingTemplate && (
        <div style={modalStyle} onClick={() => setViewingTemplate(null)}>
          <div style={{ ...modalContentStyle, width: 600 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
              <div>
                <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>{viewingTemplate.name}</h3>
                <span style={{ fontSize: 12, color: 'var(--accent)' }}>{viewingTemplate.type}</span>
              </div>
              <button onClick={() => setViewingTemplate(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 24, color: 'var(--text-muted)' }}>×</button>
            </div>
            <div style={{ background: 'var(--surface2)', borderRadius: 'var(--r-md)', padding: 16, marginBottom: 16, whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6, maxHeight: 400, overflow: 'auto' }}>
              {viewingTemplate.content || 'No content in this template'}
            </div>
            <div style={{ display: 'flex', gap: 12 }}>
              <button className="btn btn-secondary" onClick={() => setViewingTemplate(null)} style={{ flex: 1 }}>Close</button>
              <button className="btn btn-primary" onClick={() => {
                navigator.clipboard.writeText(viewingTemplate.content);
                showToast('Template copied to clipboard!');
              }} style={{ flex: 1 }}><EmojiIcon glyph="📋" /> Copy Content</button>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Expense Modal */}
      {(showExpenseModal || editingExpense) && (
        <div style={modalStyle} onClick={() => { setShowExpenseModal(false); setEditingExpense(null); }}>
          <div style={modalContentStyle} onClick={e => e.stopPropagation()}>
            <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 20 }}>{editingExpense ? 'Edit Expense' : 'Add Expense'}</h3>
            <div style={{ display: 'grid', gap: 16 }}>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Description *</label>
                <input type="text" className="form-input" placeholder="e.g., PCR reagents purchase"
                  value={editingExpense ? editingExpense.description : newExpense.description}
                  onChange={e => editingExpense ? setEditingExpense({ ...editingExpense, description: e.target.value }) : setNewExpense({ ...newExpense, description: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Category</label>
                  <select className="form-select" style={{ width: '100%' }}
                    value={editingExpense ? editingExpense.category : newExpense.category}
                    onChange={e => editingExpense ? setEditingExpense({ ...editingExpense, category: e.target.value }) : setNewExpense({ ...newExpense, category: e.target.value })}>
                    {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Amount ($) *</label>
                  <input type="number" className="form-input" min="0" step="0.01"
                    value={editingExpense ? editingExpense.amount : newExpense.amount}
                    onChange={e => editingExpense ? setEditingExpense({ ...editingExpense, amount: Number(e.target.value) }) : setNewExpense({ ...newExpense, amount: Number(e.target.value) })} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Date</label>
                  <input type="date" className="form-input"
                    value={editingExpense ? editingExpense.date : newExpense.date}
                    onChange={e => editingExpense ? setEditingExpense({ ...editingExpense, date: e.target.value }) : setNewExpense({ ...newExpense, date: e.target.value })} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Vendor</label>
                  <input type="text" className="form-input" placeholder="e.g., Thermo Fisher"
                    value={editingExpense ? editingExpense.vendor : newExpense.vendor}
                    onChange={e => editingExpense ? setEditingExpense({ ...editingExpense, vendor: e.target.value }) : setNewExpense({ ...newExpense, vendor: e.target.value })} />
                </div>
              </div>
              {editingExpense && (
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Status</label>
                  <select className="form-select" style={{ width: '100%' }}
                    value={editingExpense.status}
                    onChange={e => setEditingExpense({ ...editingExpense, status: e.target.value as Expense['status'] })}>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
              <button className="btn btn-secondary" onClick={() => { setShowExpenseModal(false); setEditingExpense(null); }} style={{ flex: 1 }}>Cancel</button>
              <button className="btn btn-primary" onClick={editingExpense ? handleUpdateExpense : handleCreateExpense} style={{ flex: 1 }}>
                {editingExpense ? 'Save Changes' : 'Add Expense'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI Predictions Tab */}
      {activeTab === 'predictions' && (
        predLoading ? loadingPlaceholder('predictions') : (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
              <span style={{ fontSize: 28 }}><EmojiIcon glyph="🔮" /></span>
              <div>
                <h2 style={{ fontSize: 18, fontWeight: 700 }}>Reorder forecast</h2>
                <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Worked out from the use recorded in LabOS over the last 90 days: counts you lowered and lots you used.</p>
              </div>
            </div>
            {predictions.length === 0 ? (
              <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 40, marginBottom: 12 }}><EmojiIcon glyph="📊" /></div>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Nothing to reorder</div>
                <div style={{ fontSize: 13 }}>No item is at its minimum or expected to run out in the next 30 days.</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                {predictions.map((p: any) => (
                  <div key={p.item_id} className="card" style={{ padding: 16, borderLeft: `4px solid var(${p.urgency === 'critical' ? '--bad-text' : p.urgency === 'high' ? '--warn-text' : '--ok-text'})` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{p.item_name}</div>
                        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>
                          Current stock: <strong>{amount(p.current_quantity, p.unit)}</strong> · Minimum: {p.reorder_threshold ?? 'not set'}
                        </div>
                        <div style={{ fontSize: 13 }}>
                          {p.current_quantity <= 0 ? <strong>Out of stock</strong>
                            : p.days_until_stockout !== null ? <>Runs out in about <strong>{p.days_until_stockout} days</strong> ({p.basis})</>
                            : 'At its minimum. Not enough use recorded yet to say when it runs out.'}
                        </div>
                        {p.recommended_order_quantity && (
                          <div style={{ marginTop: 8, fontSize: 13, color: 'var(--accent)', fontWeight: 600 }}>
                            Suggested order: {amount(p.recommended_order_quantity, p.unit)}
                          </div>
                        )}
                      </div>
                      <span style={{
                        fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 20,
                        background: `var(${p.urgency === 'critical' ? '--bad-bg' : p.urgency === 'high' ? '--warn-bg' : '--ok-bg'})`,
                        color: `var(${p.urgency === 'critical' ? '--bad-text' : p.urgency === 'high' ? '--warn-text' : '--ok-text'})`,
                        textTransform: 'uppercase', letterSpacing: '0.05em',
                      }}>
                        {p.urgency}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      )}

      {/* How to Use Modal */}
      {showHelpModal && (
        <div style={modalStyle} onClick={() => setShowHelpModal(false)}>
          <div style={{ ...modalContentStyle, width: 600 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ fontSize: 20, fontWeight: 700 }}>How to Use Resources</h3>
              <button onClick={() => setShowHelpModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 24, color: 'var(--text-muted)' }}>×</button>
            </div>
            <div style={{ display: 'grid', gap: 20 }}>
              <div>
                <h4 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}><EmojiIcon glyph="📦" /> Inventory</h4>
                <ul style={{ fontSize: 13, color: 'var(--text-muted)', paddingLeft: 20, margin: 0, lineHeight: 1.8 }}>
                  <li>Add items with name, category, quantity, and location</li>
                  <li>Set minimum stock levels for low stock alerts</li>
                  <li>Use +/- buttons to quickly adjust quantities</li>
                  <li>Filter by category or stock status</li>
                  <li>Status auto-updates based on min stock level</li>
                </ul>
              </div>
              <div>
                <h4 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}><EmojiIcon glyph="📄" /> Templates</h4>
                <ul style={{ fontSize: 13, color: 'var(--text-muted)', paddingLeft: 20, margin: 0, lineHeight: 1.8 }}>
                  <li>Create reusable templates for documents and protocols</li>
                  <li>Choose template type (Document, Protocol, Report, etc.)</li>
                  <li>Click "Use" to view and copy template content</li>
                  <li>Track how often each template is used</li>
                </ul>
              </div>
              <div>
                <h4 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}><EmojiIcon glyph="💰" /> Cost Tracking</h4>
                <ul style={{ fontSize: 13, color: 'var(--text-muted)', paddingLeft: 20, margin: 0, lineHeight: 1.8 }}>
                  <li>Set your annual budget at the top</li>
                  <li>Record expenses with category, amount, and vendor</li>
                  <li>Approve or reject pending expenses</li>
                  <li>View spending breakdown by category</li>
                </ul>
              </div>
            </div>
            <button className="btn btn-primary" onClick={() => setShowHelpModal(false)} style={{ marginTop: 24, width: '100%' }}>Got it!</button>
          </div>
        </div>
      )}
    </div>
  );
}
