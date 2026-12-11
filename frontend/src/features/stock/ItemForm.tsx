import { useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { CustomFieldsEditor, useFieldDefs } from '../fields/CustomFields';
import { missingRequired } from '../fields/customValues';
import { CATEGORIES, changedFields, EMPTY, toFields, UNITS, type StockDraft } from './stockItem';
import '../records/records.css';

const HAZARDS = ['Flammable', 'Corrosive', 'Toxic', 'Oxidizer', 'Biohazard', 'Radioactive', 'Irritant', 'Cryogenic'];
const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov';

async function findSafety(name: string): Promise<{ cas: string; sds_url: string }> {
  const r = await fetch(`${PUBCHEM}/rest/pug/compound/name/${encodeURIComponent(name)}/property/MolecularFormula/JSON`);
  const cid = r.ok ? (await r.json()).PropertyTable?.Properties?.[0]?.CID : undefined;
  if (!cid) throw new Error('PubChem has no compound with this name');
  const names: string[] = (await (await fetch(`${PUBCHEM}/rest/pug/compound/cid/${cid}/synonyms/JSON`)).json()).InformationList?.Information?.[0]?.Synonym ?? [];
  return { cas: names.find((s) => /^\d{2,7}-\d{2}-\d$/.test(s)) ?? '', sds_url: `${PUBCHEM}/compound/${cid}#section=Safety-and-Hazards` };
}

/** Add, edit or copy a stock item. Without `id` it adds a new one. */
export function ItemForm({ id, start = EMPTY, categories, locations, onClose }: { id?: Id<'inventory'>; start?: StockDraft; categories: string[]; locations: string[]; onClose: () => void }) {
  const { token } = useAuth();
  const create = useMutation(api.inventory.create);
  const update = useMutation(api.inventory.update);
  const defs = useFieldDefs('inventory');
  const [d, setD] = useState<StockDraft>(start);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<StockDraft>) => setD((x) => ({ ...x, ...p }));

  const save = async () => {
    if (!d.name.trim()) return setErr('Enter the item name.');
    if ([d.quantity, d.minStock, d.maxStock, d.cost].some((n) => !Number.isFinite(n) || n < 0)) return setErr('Amounts and prices can’t be negative.');
    if (d.sds_url && !/^https?:\/\//i.test(d.sds_url)) return setErr('The safety sheet link must start with http:// or https://');
    const missing = missingRequired(defs, d.customFields);
    if (missing.length) return setErr(`Fill in: ${missing.join(', ')}.`);
    setBusy(true);
    try {
      if (id) await update({ token: token!, id, ...changedFields(start, d) }); else await create({ token: token!, ...toFields(d) });
      toast.success(id ? 'Saved' : 'Added to stock');
      onClose();
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const look = async () => {
    if (!d.name.trim()) return setErr('Enter the chemical name first.');
    try { set(await findSafety(d.name.trim())); setErr(''); toast.success('Filled in from PubChem'); } catch (e) { setErr(errText(e)); }
  };
  const text = (k: 'name' | 'catalog' | 'supplier' | 'location' | 'barcode' | 'cas' | 'sds_url' | 'notes' | 'category' | 'unit', label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false) => (
    <div className={wide ? 'wide' : undefined}><label htmlFor={`it-${k}`}>{label}</label><input id={`it-${k}`} className="form-input" autoComplete="off" {...more} value={d[k]} onChange={(e) => set({ [k]: e.target.value })} /></div>
  );
  const number = (k: 'quantity' | 'minStock' | 'maxStock' | 'cost', label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div><label htmlFor={`it-${k}`}>{label}</label><input id={`it-${k}`} className="form-input" type="number" min={0} step="any" {...more} value={d[k] || (k === 'maxStock' || k === 'cost' ? '' : d[k])} onChange={(e) => set({ [k]: Number(e.target.value) })} /></div>
  );
  return (
    <Modal isOpen onClose={onClose} title={id ? 'Edit item' : 'Add to stock'} size="lg">
      <form className="rec" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="rec-form">
          {text('name', 'Item name *', { autoFocus: true }, true)}
          {text('supplier', 'Vendor')}{text('catalog', 'Catalog number')}{text('category', 'Type', { list: 'it-categories' })}{text('location', 'Where it is kept', { list: 'it-locations', placeholder: 'Freezer A, shelf 2' })}
          {number('quantity', 'In stock')}{text('unit', 'Counted in', { list: 'it-units' })}{number('cost', 'Price each ($)')}
          <div><label htmlFor="it-expires">Expiry date</label><input id="it-expires" type="date" className="form-input" value={d.expires} onChange={(e) => set({ expires: e.target.value })} /></div>
        </div>
        <section>
          <h3>Ordering more</h3>
          <div className="rec-form">
            {number('minStock', 'Low at or below')}{number('maxStock', 'Most you keep', { placeholder: 'Not set' })}
            <div className="wide"><label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, fontWeight: 500 }}><input type="checkbox" checked={d.autoReorder} onChange={(e) => set({ autoReorder: e.target.checked })} /> Request more automatically when it runs low</label>
              <p className="rec-muted" style={{ margin: '4px 0 0' }}>{d.maxStock > 0 ? `The request fills stock up to ${d.maxStock}.` : 'The request fills stock up to twice the low level.'} It still needs the usual approval.</p></div>
          </div>
        </section>
        <section>
          <h3>Safety and labels</h3>
          <div className="rec-form">
            {text('cas', 'CAS number')}
            <div><label htmlFor="it-hazards">Hazard</label><select id="it-hazards" className="form-select" value={d.hazards} onChange={(e) => set({ hazards: e.target.value })}><option value="">None</option>{[...new Set([...HAZARDS, d.hazards])].filter(Boolean).map((h) => <option key={h}>{h}</option>)}</select></div>
            {text('barcode', 'Barcode')}
            {text('sds_url', 'Safety sheet link', { placeholder: 'https://' }, true)}
            <div className="wide"><button type="button" className="btn btn-sm btn-secondary" onClick={() => void look()}>Look up on PubChem</button></div>
          </div>
        </section>
        {text('notes', 'Notes')}
        <CustomFieldsEditor target="inventory" value={d.customFields} onChange={(customFields) => set({ customFields })} />
        <datalist id="it-categories">{[...new Set([...CATEGORIES, ...categories])].map((c) => <option key={c} value={c} />)}</datalist>
        <datalist id="it-locations">{locations.map((c) => <option key={c} value={c} />)}</datalist>
        <datalist id="it-units">{UNITS.map((c) => <option key={c} value={c} />)}</datalist>
        {err && <p role="alert" style={{ color: 'var(--bad-text)', margin: 0 }}>{err}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : id ? 'Save' : 'Add item'}</button></div>
      </form>
    </Modal>
  );
}
