import { useId, useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { CustomFieldsEditor, useFieldDefs } from '../fields/CustomFields';
import { filledOnly, missingRequired, type CustomValue } from '../fields/customValues';
import { csvToTable, readFiles } from '../transfer/readFiles';
import { useAttach } from '../records/FileList';
import { downloadText } from './cartExport';
import { csvText } from '../../../convex/csv';
import { emptyItem, fillFrom, sheetToItems, SHEET_HEADINGS, type ItemDraft } from './requestSheet';
import '../records/records.css';

export interface RequestInput {
  name: string; vendor: string; catalog: string; size: string; quantity: number; unit_price?: number; url: string; type: string;
  project: string; grant: string; budget_code: string; requisition_number: string; urgency: 'normal' | 'urgent'; needed_by?: number; notes: string; custom_fields?: CustomValue[];
}
export interface RequestConfig { auto_approve_limit: number; can_manage: boolean; pi_approval_over?: number | null; required?: string[] }

const REQUIRED_WORDS: Record<string, string> = { type: 'type', grant: 'grant', project: 'project', budget_code: 'budget code', unit_price: 'price', supplier: 'vendor', catalog_number: 'catalog number' };
const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
const norm = (s: string) => s.trim().toLowerCase();

/** One or more items, with who pays and when it is needed shared between them. Fills itself in from what the lab bought before. */
export function RequestForm({ config, onSubmit, onCancel, initial }: {
  config: RequestConfig; onSubmit: (items: RequestInput[]) => Promise<string[]>; onCancel: () => void; initial?: Partial<ItemDraft>;
}) {
  const { token } = useAuth();
  const known = useQuery(api.requestDetails.known, token ? { token } : 'skip');
  const defs = useFieldDefs('requests');
  const attach = useAttach();
  const base = useId();
  const [items, setItems] = useState<ItemDraft[]>(() => [emptyItem(initial)]);
  const [pay, setPay] = useState({ project: '', grant: '', budget_code: '', requisition_number: '', urgency: 'normal', needed: '' });
  const [extra, setExtra] = useState<CustomValue[]>([]);
  const [typing, setTyping] = useState('');
  const [sheet, setSheet] = useState(false);
  const [pasted, setPasted] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const isRequired = (k: string) => config.required?.includes(k) ?? false;
  const mark = (k: string) => (isRequired(k) ? ' *' : '');
  const products = useMemo(() => {
    const t = norm(typing);
    return t.length < 2 ? [] : (known?.products ?? []).filter((p) => norm(`${p.name} ${p.catalog} ${p.vendor}`).includes(t)).slice(0, 25);
  }, [known, typing]);

  const patch = (key: string, p: Partial<ItemDraft>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...p } : i)));
  /** Choosing a product the lab knows fills in whatever is still empty. */
  const match = (key: string, field: 'name' | 'catalog', value: string) => {
    setTyping(value);
    const p = value.trim() ? known?.products.find((x) => norm(x[field]) === norm(value)) : undefined;
    setItems((all) => all.map((i) => {
      if (i.key !== key) return i;
      const next = { ...i, [field]: value };
      if (!p) return next;
      return { ...fillFrom(next, { name: p.name, vendor: p.vendor, catalog: p.catalog, size: p.size, type: p.type, url: p.url, price: p.unit_price === null ? '' : String(p.unit_price) }), [field]: value };
    }));
  };
  const known1 = (i: ItemDraft) => known?.products.find((p) => (i.catalog ? norm(p.catalog) === norm(i.catalog) : !!i.name && norm(p.name) === norm(i.name)));

  const addSheet = (r: ReturnType<typeof sheetToItems>) => {
    if (r.error) return setErr(r.error);
    setItems((all) => [...all.filter((i) => i.name.trim()), ...r.items]);
    setErr(r.skipped ? `${r.skipped} row${r.skipped === 1 ? ' has' : 's have'} no item name and ${r.skipped === 1 ? 'was' : 'were'} left out.` : '');
    setPasted(''); setSheet(false);
  };
  const openFile = async (f?: File) => {
    if (!f) return;
    const { tables, errors } = await readFiles([f]);
    if (errors.length && !tables.length) return setErr(errors[0]);
    addSheet(sheetToItems(tables[0] ?? null));
  };

  const total = items.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);
  const biggest = Math.max(0, ...items.map((i) => (Number(i.price) || 0) * (Number(i.quantity) || 0)));
  const problem = (): string => {
    for (const [n, i] of items.entries()) {
      const who = items.length > 1 ? `Item ${n + 1}: ` : '';
      if (!i.name.trim()) return `${who}enter the item name.`;
      if (!(Number(i.quantity) > 0)) return `${who}the quantity must be more than 0.`;
      if (i.price !== '' && !(Number(i.price) >= 0)) return `${who}the price can't be negative.`;
      if (i.url && !/^https?:\/\//i.test(i.url)) return `${who}the link must start with http:// or https://`;
      const have: Record<string, string> = { type: i.type, unit_price: i.price, supplier: i.vendor, catalog_number: i.catalog, grant: pay.grant, project: pay.project, budget_code: pay.budget_code };
      const missing = (config.required ?? []).filter((k) => !have[k]?.trim()).map((k) => REQUIRED_WORDS[k] ?? k);
      if (missing.length) return `${who}your lab also needs the ${missing.join(', ')}.`;
    }
    const gaps = missingRequired(defs, extra);
    return gaps.length ? `Fill in: ${gaps.join(', ')}.` : '';
  };
  const save = async () => {
    const p = problem();
    if (p) return setErr(p);
    setBusy(true); setErr('');
    try {
      const ids = await onSubmit(items.map((i) => ({
        name: i.name.trim(), vendor: i.vendor.trim(), catalog: i.catalog.trim(), size: i.size.trim(), type: i.type.trim(), quantity: Number(i.quantity), unit_price: i.price === '' ? undefined : Number(i.price), url: i.url.trim(), notes: i.notes.trim(),
        project: pay.project.trim(), grant: pay.grant.trim(), budget_code: pay.budget_code.trim(), requisition_number: pay.requisition_number.trim(), urgency: pay.urgency as 'normal' | 'urgent',
        needed_by: pay.needed ? new Date(`${pay.needed}T23:59:59`).getTime() : undefined, custom_fields: filledOnly(extra),
      })));
      for (const [n, i] of items.entries()) if (i.files.length && ids[n]) await attach('request', ids[n], i.files);
      onCancel();
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };

  const options = (id: string, list?: string[]) => <datalist id={`${base}-${id}`}>{list?.map((x) => <option key={x} value={x} />)}</datalist>;
  return (
    <div className="card" style={{ padding: 20, marginBottom: 16 }} role="region" aria-label="New request">
      <div className="rec-head" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>{items.length > 1 ? `New request, ${items.length} items` : 'New request'}</h2>
        <button type="button" className="btn btn-sm btn-secondary" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>Paste or open a spreadsheet</button>
      </div>
      {sheet && (
        <div style={{ padding: 14, borderRadius: 'var(--r-lg)', background: 'var(--surface2)', marginBottom: 16, display: 'grid', gap: 10 }}>
          <label htmlFor={`${base}-paste`} className="rec-label" style={{ margin: 0 }}>Copy the rows with their headings from Excel or Google Sheets and paste them here</label>
          <textarea id={`${base}-paste`} className="form-input" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={SHEET_HEADINGS.slice(0, 5).join('   ')} />
          <div className="rec-actions">
            <button type="button" className="btn btn-sm btn-primary" disabled={!pasted.trim()} onClick={() => addSheet(sheetToItems(csvToTable(pasted, 'pasted.csv')))}>Add these items</button>
            <label className="btn btn-sm btn-secondary" style={{ margin: 0 }}>Open a file<input type="file" accept=".csv,.tsv,.xlsx,.xls" style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} onChange={(e) => { void openFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => downloadText('request-template.csv', csvText(SHEET_HEADINGS, []))}>Get an empty template</button>
          </div>
        </div>
      )}

      {items.map((i, n) => {
        const id = (f: string) => `${base}-${i.key}-${f}`;
        const p = known1(i);
        return (
          <fieldset key={i.key} style={{ border: 0, margin: 0, padding: n ? '18px 0 0' : 0, marginTop: n ? 18 : 0, borderTop: n ? '1px solid var(--border)' : 0 }}>
            {items.length > 1 && (
              <legend style={{ float: 'left', width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
                Item {n + 1}<button type="button" className="rec-link" onClick={() => setItems(items.filter((x) => x.key !== i.key))} aria-label={`Remove item ${n + 1}`}>Remove</button>
              </legend>
            )}
            <div className="rec-form" style={{ clear: 'both' }}>
              <div className="wide"><label htmlFor={id('name')}>Item *</label><input id={id('name')} className="form-input" list={`${base}-products`} autoComplete="off" value={i.name} onChange={(e) => match(i.key, 'name', e.target.value)} autoFocus={n === items.length - 1} /></div>
              <div><label htmlFor={id('vendor')}>Vendor{mark('supplier')}</label><input id={id('vendor')} className="form-input" list={`${base}-vendors`} autoComplete="off" value={i.vendor} onChange={(e) => patch(i.key, { vendor: e.target.value })} /></div>
              <div><label htmlFor={id('cat')}>Catalog number{mark('catalog_number')}</label><input id={id('cat')} className="form-input" autoComplete="off" value={i.catalog} onChange={(e) => match(i.key, 'catalog', e.target.value)} /></div>
              <div><label htmlFor={id('qty')}>Quantity *</label><input id={id('qty')} className="form-input" type="number" min={1} step="any" value={i.quantity} onChange={(e) => patch(i.key, { quantity: e.target.value })} /></div>
              <div><label htmlFor={id('price')}>Price each ($){mark('unit_price')}</label><input id={id('price')} className="form-input" type="number" min={0} step="0.01" value={i.price} onChange={(e) => patch(i.key, { price: e.target.value })} /></div>
              <div><label htmlFor={id('size')}>Size or pack</label><input id={id('size')} className="form-input" value={i.size} onChange={(e) => patch(i.key, { size: e.target.value })} placeholder="500 mL" /></div>
              <div><label htmlFor={id('type')}>Type{mark('type')}</label><input id={id('type')} className="form-input" list={`${base}-types`} autoComplete="off" value={i.type} onChange={(e) => patch(i.key, { type: e.target.value })} placeholder="Antibody, enzyme…" /></div>
              {p && <p className="wide rec-muted" style={{ margin: 0 }}>{[p.in_stock !== null && p.in_stock > 0 && `You have ${p.in_stock} in stock`, p.unit_price !== null && `last price ${money(p.unit_price)}${p.vendor ? ` from ${p.vendor}` : ''}`].filter(Boolean).join(', ') || 'Your lab has asked for this before'}.</p>}
              <details className="wide" open={!!(i.url || i.notes || i.files.length) || undefined}>
                <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--accent)' }}>Link, note and files</summary>
                <div className="rec-form" style={{ marginTop: 10 }}>
                  <div className="wide"><label htmlFor={id('url')}>Product link</label><input id={id('url')} className="form-input" value={i.url} onChange={(e) => patch(i.key, { url: e.target.value })} placeholder="https://" /></div>
                  <div className="wide"><label htmlFor={id('notes')}>Note for the approver</label><input id={id('notes')} className="form-input" value={i.notes} onChange={(e) => patch(i.key, { notes: e.target.value })} /></div>
                  <div className="wide"><label htmlFor={id('files')}>Files, such as a quote (20 MB each)</label><input id={id('files')} type="file" multiple onChange={(e) => patch(i.key, { files: Array.from(e.target.files ?? []) })} /></div>
                </div>
              </details>
            </div>
          </fieldset>
        );
      })}
      <button type="button" className="btn btn-sm btn-secondary" style={{ marginTop: 14 }} onClick={() => setItems([...items, emptyItem({ vendor: items[items.length - 1]?.vendor })])}>+ Another item</button>

      <h3 style={{ fontSize: 15, margin: '24px 0 10px' }}>{items.length > 1 ? 'For all items' : 'Who pays and when'}</h3>
      <div className="rec-form">
        {([['grant', 'Grant', known?.grants], ['project', 'Project', known?.projects], ['budget_code', 'Budget code', known?.budget_codes], ['requisition_number', 'Requisition number', undefined]] as const).map(([k, label, list]) => (
          <div key={k}><label htmlFor={`${base}-${k}`}>{label}{mark(k)}</label><input id={`${base}-${k}`} className="form-input" list={list ? `${base}-${k}-list` : undefined} autoComplete="off" value={pay[k]} onChange={(e) => setPay({ ...pay, [k]: e.target.value })} />{options(`${k}-list`, list)}</div>
        ))}
        <div><label htmlFor={`${base}-urg`}>Urgency</label><select id={`${base}-urg`} className="form-select" value={pay.urgency} onChange={(e) => setPay({ ...pay, urgency: e.target.value })}><option value="normal">Normal</option><option value="urgent">Urgent</option></select></div>
        <div><label htmlFor={`${base}-need`}>Needed by</label><input id={`${base}-need`} className="form-input" type="date" value={pay.needed} onChange={(e) => setPay({ ...pay, needed: e.target.value })} /></div>
      </div>
      <div style={{ marginTop: 16 }}><CustomFieldsEditor target="requests" value={extra} onChange={setExtra} /></div>
      <datalist id={`${base}-products`}>{products.map((p, n) => <option key={n} value={p.name}>{[p.vendor, p.catalog, p.unit_price !== null && money(p.unit_price)].filter(Boolean).join(', ')}</option>)}</datalist>
      {options('vendors', known?.vendors)}{options('types', known?.types)}

      <p className="rec-muted" style={{ margin: '16px 0 0' }}>
        Total {money(total)}.{' '}
        {config.pi_approval_over != null && biggest > config.pi_approval_over ? `Over ${money(config.pi_approval_over)}: a manager and then the PI approve it.`
          : config.auto_approve_limit > 0 ? (items.every((i) => i.price !== '') && biggest <= config.auto_approve_limit ? `${money(config.auto_approve_limit)} or less per item is approved automatically.` : `Over ${money(config.auto_approve_limit)} or without a price goes to a manager.`)
          : 'A manager approves it before it is ordered.'}
      </p>
      {err && <p role="alert" style={{ color: 'var(--bad-text)', fontSize: 14, margin: '8px 0 0' }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Sending…' : items.length > 1 ? `Send ${items.length} requests` : 'Send request'}</button>
      </div>
    </div>
  );
}
