import { useState, useEffect } from 'react';
import { suppliersApi, inventoryApi } from '../lib/api';
import { EmptyState } from '../components/EmptyState';
import EmojiIcon from '../components/EmojiIcon';
import LabBanner from '../components/LabBanner';
import { itemsText, poNumberOf } from '../../convex/poText';

// ─── Types ───────────────────────────────────────────────────────────────────
interface VendorItem {
  id: string;
  name: string;
  catalog: string;
  category: string;
  unit: string;
  vendors: { name: string; price: number; leadDays: number; inStock: boolean; lastOrdered?: string }[];
}

interface PurchaseOrder {
  id: string;
  vendor: string;
  items: { name: string; qty: number; price: number }[];
  status: 'draft' | 'pending_approval' | 'approved' | 'ordered' | 'shipped' | 'received' | 'delivered' | 'cancelled';
  grantCode?: string;
  total: number;
  createdDate: string;
  eta?: string;
}

interface VendorScore {
  name: string;
  logo: string;
  deliveryScore: number;
  qualityScore: number;
  priceScore: number;
  supportScore: number;
  orders: number;
  onTimeRate: number;
}

// ─── Data (empty — populate from your database) ──────────────────────────────
const ITEMS: VendorItem[] = [];
const ORDERS: PurchaseOrder[] = [];
const VENDOR_SCORES: VendorScore[] = [];

const STATUS_META: Record<PurchaseOrder['status'], { label: string; color: string; bg: string }> = {
  draft:            { label: 'Draft',            color: '#9ca3af', bg: 'rgba(107,114,128,0.15)' },
  pending_approval: { label: 'Pending Approval', color: '#fbbf24', bg: 'rgba(234,179,8,0.15)' },
  approved:         { label: 'Approved',         color: '#60a5fa', bg: 'rgba(59,130,246,0.15)' },
  ordered:          { label: 'Ordered',          color: '#818cf8', bg: 'rgba(99,102,241,0.15)' },
  shipped:          { label: 'Shipped',          color: '#22d3ee', bg: 'rgba(6,182,212,0.15)' },
  received:         { label: 'Received',         color: '#4ade80', bg: 'rgba(34,197,94,0.15)' },
  delivered:        { label: 'Delivered',        color: '#4ade80', bg: 'rgba(34,197,94,0.15)' },
  cancelled:        { label: 'Cancelled',        color: '#f87171', bg: 'rgba(239,68,68,0.15)' },
};
const statusMeta = (s: string) => STATUS_META[s as PurchaseOrder['status']] ?? { label: s.replace(/_/g, ' '), color: '#9ca3af', bg: 'rgba(107,114,128,0.15)' };

const INP: React.CSSProperties = { padding: '8px 12px', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', boxSizing: 'border-box' };

type Tab = 'compare' | 'orders' | 'vendors';

export default function VendorIntelligencePage() {
  const [tab, setTab] = useState<Tab>('compare');
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('all');
  const [cart, setCart] = useState<{ itemId: string; vendorName: string; qty: number }[]>([]);
  const [showCart, setShowCart] = useState(false);
  const [apiItems, setApiItems] = useState<VendorItem[]>(ITEMS);
  const [apiOrders, setApiOrders] = useState<PurchaseOrder[]>(ORDERS);
  const [apiVendorScores, setApiVendorScores] = useState<VendorScore[]>(VENDOR_SCORES);

  useEffect(() => {
    // Load purchase orders. Orders name their supplier by id and keep dates as epoch ms; both used to break this map
    // (a number has no .slice), which silently left the sample orders on screen.
    Promise.all([suppliersApi.listOrders(1, 100), suppliersApi.list(1, 2000, '')]).then(([res, sup]) => {
      const items = (res.data as any).items || [];
      const names = new Map<string, string>(((sup.data as any).items || []).map((s: any) => [String(s.id), s.name]));
      const day = (d: unknown) => typeof d === 'number' ? new Date(d).toISOString().slice(0, 10) : typeof d === 'string' ? d.slice(0, 10) : '';
      if (items.length > 0) setApiOrders(items.map((po: any) => ({
        id: poNumberOf(po, String(po.id ?? Date.now())),
        vendor: names.get(String(po.supplier_id)) || po.supplier_name || po.vendor || 'Unknown',
        // Items are text lines ("2 × Taq polymerase, …") or an older JSON list; itemsText reads both.
        items: (itemsText(po.items)?.split('\n') ?? []).map(line => {
          const m = line.match(/^(\d+(?:\.\d+)?)\s*×\s*(.*)$/);
          return { name: (m ? m[2] : line).slice(0, 60), qty: m ? Number(m[1]) : 1, price: 0 };
        }),
        status: po.status || 'draft',
        grantCode: po.project_code || po.grant_code || '',
        total: po.total_amount || 0,
        createdDate: day(po.created_at),
        eta: day(po.expected_delivery) || undefined,
      })));
    }).catch(() => {});

    // Load suppliers for vendor scoring
    suppliersApi.list(1, 100, '').then(res => {
      const items = (res.data as any).items || [];
      if (items.length > 0) setApiVendorScores(items.map((s: any) => ({
        name: s.name, logo: '🏢',
        deliveryScore: s.on_time_delivery_rate || 80,
        qualityScore: s.quality_rating ? s.quality_rating * 20 : 80,
        priceScore: 80,
        supportScore: 80,
        orders: s.total_orders || 0,
        onTimeRate: s.on_time_delivery_rate || 80,
      })));
    }).catch(() => {});

    // Load inventory items for compare tab
    inventoryApi.list(1, 100, '').then(res => {
      const items = (res.data as any).items || [];
      if (items.length > 0) setApiItems(items.map((it: any) => ({
        id: String(it.id), name: it.name, catalog: it.catalog_number || it.barcode || '', category: it.category || 'General',
        unit: it.unit || 'ea',
        vendors: [{ name: it.vendor || 'Unknown', price: it.unit_cost || 0, leadDays: it.lead_time_days || 5, inStock: (it.quantity || 0) > 0 }],
      })));
    }).catch(() => {});
  }, []);

  const categories = ['all', ...Array.from(new Set(apiItems.map(i => i.category)))];
  const filtered = apiItems.filter(i => {
    const q = search.toLowerCase();
    return (!q || i.name.toLowerCase().includes(q) || i.catalog.includes(q)) && (filterCat === 'all' || i.category === filterCat);
  });

  const addToCart = (itemId: string, vendorName: string) => {
    setCart(prev => {
      const ex = prev.find(c => c.itemId === itemId && c.vendorName === vendorName);
      if (ex) return prev.map(c => c.itemId === itemId && c.vendorName === vendorName ? { ...c, qty: c.qty + 1 } : c);
      return [...prev, { itemId, vendorName, qty: 1 }];
    });
  };

  const cartTotal = cart.reduce((sum, c) => {
    const item = apiItems.find(i => i.id === c.itemId);
    const vendor = item?.vendors.find(v => v.name === c.vendorName);
    return sum + (vendor?.price || 0) * c.qty;
  }, 0);

  const ScoreBar = ({ value, color }: { value: number; color: string }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: 1, height: 6, background: 'var(--surface2)', borderRadius: 3 }}>
        <div style={{ width: `${value}%`, height: '100%', background: color, borderRadius: 3 }} />
      </div>
      <span style={{ fontSize: 12, fontWeight: 600, color, width: 32, textAlign: 'right' }}>{value}</span>
    </div>
  );

  return (
    <div className="page" style={{ maxWidth: 1300, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <LabBanner art="inventory" title="Vendor Intelligence" subtitle="AI price comparison · PO management · Vendor scoring · Grant linkage" style={{ flex: 1, minWidth: 0 }} />
        </div>
        {cart.length > 0 && (
          <button onClick={() => setShowCart(!showCart)} style={{ padding: '8px 18px', border: 'none', borderRadius: 'var(--r-lg)', background: 'var(--primary)', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
            <EmojiIcon glyph="🛒" /> Cart ({cart.length} items) — ${cartTotal.toFixed(2)}
          </button>
        )}
      </div>

      {/* Cart panel */}
      {showCart && cart.length > 0 && (
        <div className="card" style={{ marginBottom: 20, borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)', background: 'color-mix(in srgb, var(--accent) 4%, transparent)' }}>
          <h4 style={{ fontWeight: 600, marginBottom: 12 }}>Purchase Cart</h4>
          {cart.map((c, idx) => {
            const item = apiItems.find(i => i.id === c.itemId);
            const vendor = item?.vendors.find(v => v.name === c.vendorName);
            return (
              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                <div>
                  <div style={{ fontWeight: 500, fontSize: 14 }}>{item?.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{c.vendorName} · ${vendor?.price} / {item?.unit}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <input type="number" value={c.qty} onChange={e => setCart(prev => prev.map((x, i) => i === idx ? { ...x, qty: parseInt(e.target.value) || 1 } : x))} style={{ width: 60, padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} min={1} />
                  <div style={{ fontWeight: 600, width: 80, textAlign: 'right' }}>${((vendor?.price || 0) * c.qty).toFixed(2)}</div>
                  <button onClick={() => setCart(prev => prev.filter((_, i) => i !== idx))} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--bad-text)', fontSize: 16 }}>×</button>
                </div>
              </div>
            );
          })}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
            <div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>Total: ${cartTotal.toFixed(2)}</div>
              <select style={{ ...INP, marginTop: 8, maxWidth: 220, fontSize: 12 }}>
                <option>Link to: NIH-R01-CA123456</option>
                <option>Link to: NSF-CAREER-789012</option>
                <option>Link to: DoD-Grant-101</option>
                <option>No grant linkage</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={{ padding: '8px 16px', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', background: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 13 }}>Save as Draft</button>
              <button style={{ padding: '8px 20px', border: 'none', borderRadius: 'var(--r-md)', background: 'var(--primary)', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Generate PO</button>
            </div>
          </div>
        </div>
      )}

      {/* Tab bar */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 20, borderBottom: '1px solid var(--border)' }}>
        {[{ key: 'compare' as Tab, label: "Price Comparison" }, { key: 'orders' as Tab, label: "Purchase Orders" }, { key: 'vendors' as Tab, label: "Vendor Scores" }].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ padding: '10px 18px', fontSize: 14, fontWeight: tab === t.key ? 600 : 400, border: 'none', background: 'none', cursor: 'pointer', color: tab === t.key ? 'var(--primary)' : 'var(--text-muted)', borderBottom: `2px solid ${tab === t.key ? 'var(--primary)' : 'transparent'}` }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Price Comparison ── */}
      {tab === 'compare' && (
        <div>
          <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
            <input style={{ ...INP, maxWidth: 300 }} placeholder="Search products..." value={search} onChange={e => setSearch(e.target.value)} />
            <select style={{ ...INP, maxWidth: 180 }} value={filterCat} onChange={e => setFilterCat(e.target.value)}>
              {categories.map(c => <option key={c} value={c}>{c === 'all' ? 'All Categories' : c}</option>)}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {filtered.length === 0 && (
              <EmptyState
                icon="🏪"
                title="No vendor items yet"
                description="Add inventory items with vendor pricing to compare suppliers and find the best deals."
              />
            )}
            {filtered.map(item => {
              const sorted = [...item.vendors].sort((a, b) => a.price - b.price);
              const bestPrice = sorted[0].price;
              return (
                <div key={item.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 2 }}>{item.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Cat#: {item.catalog} · {item.category} · Per {item.unit}</div>
                    </div>
                    <div style={{ padding: '4px 12px', borderRadius: 'var(--r-md)', background: 'rgba(34,197,94,0.12)', color: 'var(--ok-text)', fontSize: 12, fontWeight: 600 }}>
                      Best: ${bestPrice.toFixed(2)} / {item.unit}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
                    {sorted.map((v, i) => {
                      const savings = ((v.price - bestPrice) / bestPrice * 100);
                      return (
                        <div key={v.name} style={{ padding: 12, borderRadius: 'var(--r-lg)', border: `1px solid ${i === 0 ? 'rgba(34,197,94,0.4)' : 'var(--border)'}`, background: i === 0 ? 'rgba(34,197,94,0.04)' : 'var(--surface2)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{v.name}</span>
                            {i === 0 && <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 'var(--r-lg)', background: '#4ade80', color: '#000', fontWeight: 700 }}>BEST</span>}
                          </div>
                          <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>${v.price.toFixed(2)}</div>
                          {savings > 0 && <div style={{ fontSize: 11, color: 'var(--bad-text)', marginBottom: 6 }}>+{savings.toFixed(0)}% vs best</div>}
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
                            {v.inStock ? <span style={{ color: 'var(--ok-text)' }}>✓ In Stock</span> : <span style={{ color: 'var(--bad-text)' }}>✗ Out of Stock</span>}
                            {' · '}{v.leadDays}d lead time
                          </div>
                          {v.lastOrdered && <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 8 }}>Last ordered: {v.lastOrdered}</div>}
                          <button onClick={() => addToCart(item.id, v.name)} disabled={!v.inStock}
                            style={{ width: '100%', padding: '5px', fontSize: 12, border: 'none', borderRadius: 'var(--r-sm)', background: v.inStock ? 'var(--primary)' : 'var(--surface)', color: v.inStock ? '#fff' : 'var(--text-muted)', cursor: v.inStock ? 'pointer' : 'not-allowed', fontWeight: 600 }}>
                            {v.inStock ? '+ Add to Cart' : 'Out of Stock'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Orders ── */}
      {tab === 'orders' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
            <h3 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>Purchase Orders</h3>
            <button className="btn btn-primary">+ New PO</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {apiOrders.map(po => {
              const sm = statusMeta(po.status);
              return (
                <div key={po.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                        <span style={{ fontWeight: 700, fontSize: 15 }}>{po.id}</span>
                        <span style={{ padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, background: sm.bg, color: sm.color }}>{sm.label}</span>
                        {po.grantCode && <span style={{ padding: '2px 10px', borderRadius: 20, fontSize: 11, background: 'color-mix(in srgb, var(--accent) 12%, transparent)', color: 'var(--accent)' }}><EmojiIcon glyph="📝" /> {po.grantCode}</span>}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Vendor: {po.vendor} · Created: {po.createdDate}{po.eta ? ` · ETA: ${po.eta}` : ''}</div>
                    </div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--ok-text)' }}>${po.total.toFixed(2)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--text-muted)', flexWrap: 'wrap', marginBottom: 12 }}>
                    {po.items.map((item, i) => (
                      <span key={i} style={{ padding: '3px 10px', borderRadius: 20, background: 'var(--surface2)' }}>{item.name} ×{item.qty}</span>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {po.status === 'pending_approval' && (
                      <button style={{ padding: '5px 12px', fontSize: 12, border: 'none', borderRadius: 'var(--r-sm)', background: '#22c55e', color: '#fff', cursor: 'pointer', fontWeight: 600 }}>Approve PO</button>
                    )}
                    <button style={{ padding: '5px 12px', fontSize: 12, border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><EmojiIcon glyph="⬇" /> Download PO</button>
                    <button style={{ padding: '5px 12px', fontSize: 12, border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>Track Delivery</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Vendor Scores ── */}
      {tab === 'vendors' && (
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>Vendor Performance Scorecard</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
            {apiVendorScores.sort((a, b) => (b.deliveryScore + b.qualityScore + b.priceScore + b.supportScore) - (a.deliveryScore + a.qualityScore + a.priceScore + a.supportScore)).map((v, rank) => {
              const overall = Math.round((v.deliveryScore + v.qualityScore + v.priceScore + v.supportScore) / 4);
              return (
                <div key={v.name} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 28 }}>{v.logo}</span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{v.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{v.orders} orders · {v.onTimeRate}% on time</div>
                      </div>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 28, fontWeight: 700, color: overall >= 90 ? 'var(--ok-text)' : overall >= 75 ? 'var(--warn-text)' : 'var(--bad-text)' }}>{overall}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Overall</div>
                      {rank === 0 && <div style={{ fontSize: 10, color: 'var(--warn-text)', fontWeight: 700 }}><EmojiIcon glyph="🥇" /> TOP</div>}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {[
                      { label: 'Delivery Speed', value: v.deliveryScore, color: '#60a5fa' },
                      { label: 'Product Quality', value: v.qualityScore, color: '#4ade80' },
                      { label: 'Price Value', value: v.priceScore, color: '#fbbf24' },
                      { label: 'Support', value: v.supportScore, color: '#818cf8' },
                    ].map(metric => (
                      <div key={metric.label}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)', marginBottom: 3 }}>
                          <span>{metric.label}</span>
                        </div>
                        <ScoreBar value={metric.value} color={metric.color} />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

}
