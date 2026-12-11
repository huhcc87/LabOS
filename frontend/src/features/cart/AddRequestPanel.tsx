import { useState } from 'react';
import { reagentCartApi, inventoryApi } from '../../lib/api';
import { useNavigate } from '../../context/NavigationContext';
import { VENDOR_SEARCHES, vendorSearchUrl } from '../../data/vendorSearch';
import { RequestForm, type RequestConfig, type RequestInput } from './RequestForm';
import { VendorResults } from './VendorResults';

interface PastRow { name: string; vendor: string; catalog: string; size: string; unit_price: number | null }
const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

export interface Hit { name: string; vendor: string; catalog: string; size: string; unit_price?: number; source: string; notes?: string; url?: string; exact?: boolean }

/** Look the item up in what the lab already has and on vendor sites, or go straight to the form. */
export function AddRequestPanel({ config, onSubmit, onClose, start }: { config: RequestConfig; onSubmit: (items: RequestInput[]) => Promise<string[]>; onClose: () => void; start?: Partial<Hit> }) {
  const [q, setQ] = useState('');
  const [vendor, setVendor] = useState('');
  const [catalog, setCatalog] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [form, setForm] = useState(!!start);
  const [prefill, setPrefill] = useState<Partial<Hit>>(start ?? {});
  const [busy, setBusy] = useState(false);
  // Vendor-site results arrive separately, so the lab's own matches never wait on the web.
  const [webTerm, setWebTerm] = useState('');
  const navigate = useNavigate();

  const search = async () => {
    const term = q.trim();
    if (!term) return;
    setBusy(true);
    setWebTerm(term);
    try {
      const [inv, past] = await Promise.all([inventoryApi.list(1, 8, term), reagentCartApi.list()]);
      const fromInventory: Hit[] = ((inv.data as { items: any[] }).items ?? []).map((i) => ({
        name: i.name, vendor: i.supplier ?? '', catalog: i.catalog_number ?? '', size: i.unit ?? '', unit_price: i.cost_per_unit ?? undefined, source: 'Your inventory',
      }));
      const needle = term.toLowerCase();
      const seen = new Set<string>();
      const fromHistory: Hit[] = ((past.data as PastRow[]) ?? [])
        .filter((r) => `${r.name} ${r.catalog} ${r.vendor}`.toLowerCase().includes(needle))
        .filter((r) => { const k = `${r.vendor}|${r.catalog}|${r.name}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .slice(0, 8)
        .map((r) => ({ name: r.name, vendor: r.vendor, catalog: r.catalog, size: r.size, unit_price: r.unit_price ?? undefined, source: 'Request history' }));
      setHits([...fromInventory, ...fromHistory]);
    } finally { setBusy(false); }
  };

  const pick = (h: Partial<Hit>) => { setPrefill(h); setForm(true); };
  const lookupSpecific = () => pick({ vendor: vendor.trim(), catalog: catalog.trim() });

  if (form) {
    return (
      <div>
        <RequestForm key={JSON.stringify(prefill)} config={config} onCancel={onClose} onSubmit={onSubmit}
          initial={{ name: prefill.name ?? '', vendor: prefill.vendor ?? '', catalog: prefill.catalog ?? '', size: prefill.size ?? '', price: prefill.unit_price != null ? String(prefill.unit_price) : '', notes: prefill.notes ?? '', url: prefill.url ?? '' }} />
      </div>
    );
  }

  const field: React.CSSProperties = { padding: '9px 12px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, width: '100%', boxSizing: 'border-box' };
  return (
    <div className="card" style={{ padding: 20, marginBottom: 16 }} role="region" aria-label="Add request">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Add request</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={() => pick({})}>Skip search, or add several items</button>
          <button className="btn btn-secondary" onClick={onClose} aria-label="Close">Close</button>
        </div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void search(); }} style={{ display: 'flex', gap: 8 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} style={field} aria-label="Search products" placeholder="Search by product name, vendor or catalog number" autoFocus />
        <button className="btn btn-primary" type="submit" disabled={busy || !q.trim()}>Search</button>
      </form>

      {hits && (
        <div style={{ marginTop: 14 }}>
          <h3 style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--text-muted)' }}>From vendor sites</h3>
          <VendorResults term={webTerm} onRequest={pick} />

          <h3 style={{ margin: '18px 0 6px', fontSize: 13, color: 'var(--text-muted)' }}>In your lab</h3>
          {hits.length === 0 && <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Nothing matched in your inventory or past requests.</p>}
          {hits.map((h, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: '1px solid var(--border)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{h.name}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{[h.vendor, h.catalog && `Cat. ${h.catalog}`, h.size, h.unit_price != null && money(h.unit_price)].filter(Boolean).join(' · ')}</div>
              </div>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{h.source}</span>
              <button className="btn btn-primary" onClick={() => pick(h)}>Request</button>
            </div>
          ))}
          <button className="btn btn-secondary" style={{ marginTop: 10 }} onClick={() => pick({ name: q.trim() })}>Not listed? Request “{q.trim()}”</button>
          <div style={{ marginTop: 14, fontSize: 12, color: 'var(--text-muted)' }}>Search “{q.trim()}” on a vendor's site:</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {VENDOR_SEARCHES.slice(0, 8).map((v) => (
              <a key={v.name} className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} href={vendorSearchUrl(v, q)} target="_blank" rel="noopener noreferrer">{v.name}</a>
            ))}
            <button className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => navigate('chemical-search')}>More…</button>
          </div>
        </div>
      )}

      <div style={{ margin: '18px 0 10px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>OR</div>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>Request a specific item</div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>Enter both the vendor and the catalog number.</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8 }}>
        <input value={vendor} onChange={(e) => setVendor(e.target.value)} style={field} aria-label="Vendor" placeholder="Vendor" />
        <input value={catalog} onChange={(e) => setCatalog(e.target.value)} style={field} aria-label="Catalog number" placeholder="Catalog number" />
        <button className="btn btn-secondary" disabled={!vendor.trim() || !catalog.trim()} onClick={lookupSpecific}>Continue</button>
      </div>
    </div>
  );
}
