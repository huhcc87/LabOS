/** Add a supplier, or edit every detail of one: company, sales rep and their email / phone, category, status and notes. */
import { useState } from 'react';
import toast from 'react-hot-toast';
import { suppliersApi } from '../../lib/api';
import VendorNameInput from '../../components/VendorNameInput';
import type { SupplierRow } from './supplierSheet';

export type Supplier = SupplierRow & { id: string };

type Props = { supplier: Supplier | null; onClose: () => void; onSaved: () => void };

const TEXT_FIELDS = ['name', 'sales_rep_name', 'contact_email', 'contact_phone', 'website', 'category', 'subcategory', 'country', 'approval_status', 'priority', 'budget_tier', 'description', 'notes'] as const;
type Form = Record<(typeof TEXT_FIELDS)[number], string> & { rating: string };

const errText = (e: unknown) => (e as { data?: unknown })?.data ? String((e as { data: unknown }).data) : e instanceof Error ? e.message : 'Something went wrong';

const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 5 };
const two: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 };

export default function SupplierFormModal({ supplier, onClose, onSaved }: Props) {
  const [f, setF] = useState<Form>(() => ({
    ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, String(supplier?.[k] ?? '')])) as Form,
    approval_status: supplier?.approval_status ?? 'pending', priority: supplier?.priority ?? 'Medium', budget_tier: supplier?.budget_tier ?? 'Mid-market',
    rating: supplier?.rating !== undefined ? String(supplier.rating) : '',
  }));
  const [saving, setSaving] = useState(false);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { toast.error('Enter the company name'); return; }
    const rating = f.rating.trim() === '' ? undefined : Number(f.rating);
    if (rating !== undefined && !(rating >= 0 && rating <= 5)) { toast.error('Rating is 0 to 5'); return; }
    setSaving(true);
    try {
      const { rating: _r, ...text } = f;
      if (supplier) {
        // Every field is sent, so one emptied here is cleared.
        await suppliersApi.update(supplier.id, { ...text, ...(rating !== undefined ? { rating } : {}) });
      } else {
        const filled = Object.fromEntries(Object.entries(text).filter(([, v]) => v.trim()));
        await suppliersApi.create({ ...filled, ...(rating !== undefined ? { rating } : {}) });
      }
      toast.success(supplier ? 'Supplier updated' : 'Supplier added');
      onSaved();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="supplier-form-title" onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()}
        style={{ background: 'var(--surface)', borderRadius: 'var(--r-2xl)', padding: 28, width: 600, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.35)' }}>
        <h3 id="supplier-form-title" style={{ fontSize: 20, fontWeight: 700, marginBottom: 20 }}>{supplier ? `Edit ${supplier.name}` : 'Add Supplier'}</h3>
        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <label style={label}>Company Name *</label>
            {/* A vendor picked from the directory brings its website and category; the sales contact is the lab's own. */}
            <VendorNameInput placeholder="Start typing, e.g. Thermo Fisher" value={f.name}
              onChange={(name) => setF((p) => ({ ...p, name }))}
              onPick={(known) => setF((p) => ({ ...p, website: p.website || known.website, category: p.category || known.category }))} />
          </div>
          <fieldset style={{ border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: 12, margin: 0, display: 'grid', gap: 12 }}>
            <legend style={{ fontSize: 12, fontWeight: 700, padding: '0 6px' }}>Sales representative</legend>
            <div>
              <label style={label} htmlFor="sup-rep">Name</label>
              <input id="sup-rep" className="form-input" placeholder="e.g. Jordan Lee" value={f.sales_rep_name} onChange={set('sales_rep_name')} />
            </div>
            <div style={two}>
              <div>
                <label style={label} htmlFor="sup-email">Email</label>
                <input id="sup-email" className="form-input" type="email" placeholder="rep@vendor.com" value={f.contact_email} onChange={set('contact_email')} />
              </div>
              <div>
                <label style={label} htmlFor="sup-phone">Phone</label>
                <input id="sup-phone" className="form-input" type="tel" placeholder="+1 (800) 000-0000" value={f.contact_phone} onChange={set('contact_phone')} />
              </div>
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>The Reagent Cart sends quote requests to this email.</span>
          </fieldset>
          <div style={two}>
            <div><label style={label} htmlFor="sup-cat">Category</label><input id="sup-cat" className="form-input" placeholder="e.g. Chemicals & Reagents" value={f.category} onChange={set('category')} /></div>
            <div><label style={label} htmlFor="sup-sub">Subcategory</label><input id="sup-sub" className="form-input" placeholder="e.g. PCR reagents" value={f.subcategory} onChange={set('subcategory')} /></div>
          </div>
          <div style={two}>
            <div><label style={label} htmlFor="sup-web">Website</label><input id="sup-web" className="form-input" placeholder="https://..." value={f.website} onChange={set('website')} /></div>
            <div><label style={label} htmlFor="sup-country">Country</label><input id="sup-country" className="form-input" placeholder="e.g. USA" value={f.country} onChange={set('country')} /></div>
          </div>
          <div style={{ ...two, gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
            <div>
              <label style={label} htmlFor="sup-status">Status</label>
              <select id="sup-status" className="form-select" style={{ width: '100%' }} value={f.approval_status} onChange={set('approval_status')}>
                {[['approved', 'Approved'], ['pending', 'Pending'], ['review', 'Under review'], ['rejected', 'Rejected']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
            <div>
              <label style={label} htmlFor="sup-pri">Priority</label>
              <select id="sup-pri" className="form-select" style={{ width: '100%' }} value={f.priority} onChange={set('priority')}>
                {['High', 'Medium', 'Low', 'Specialty'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label style={label} htmlFor="sup-tier">Budget tier</label>
              <select id="sup-tier" className="form-select" style={{ width: '100%' }} value={f.budget_tier} onChange={set('budget_tier')}>
                {['Premium', 'Mid-market', 'Economy'].map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div><label style={label} htmlFor="sup-rating">Rating (0–5)</label><input id="sup-rating" className="form-input" type="number" min={0} max={5} step={0.5} value={f.rating} onChange={set('rating')} /></div>
          </div>
          <div><label style={label} htmlFor="sup-desc">Description</label><textarea id="sup-desc" className="form-input" rows={3} placeholder="What you buy from them…" value={f.description} onChange={set('description')} /></div>
          <div><label style={label} htmlFor="sup-notes">Notes</label><textarea id="sup-notes" className="form-input" rows={2} placeholder="Account number, discounts, shipping terms…" value={f.notes} onChange={set('notes')} /></div>
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 22 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving} style={{ flex: 1 }}>{saving ? 'Saving…' : supplier ? 'Save changes' : 'Add Supplier'}</button>
        </div>
      </form>
    </div>
  );
}
