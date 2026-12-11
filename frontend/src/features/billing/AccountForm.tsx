import { useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';

const field: React.CSSProperties = { flex: '1 1 200px', minWidth: 0, fontSize: 13 };

/** Who pays: a grant or fund in the lab, or an outside customer. */
export default function AccountForm({ account: a, people, onDone }: { account?: Doc<'billing_accounts'>; people: { _id: Id<'users'>; name: string }[]; onDone: () => void }) {
  const { token } = useAuth();
  const save = useMutation(api.coreBilling.saveAccount);
  const [f, setF] = useState({ name: a?.name ?? '', kind: (a?.kind ?? 'internal') as 'internal' | 'external', code: a?.code ?? '', contact: a?.contact ?? '', email: a?.email ?? '', people: a?.people ?? [] as Id<'users'>[] });
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await save({ token: token!, id: a?._id, ...f, is_active: a?.is_active }); toast.success('Account saved'); onDone(); } catch (err) { toast.error(errText(err)); } finally { setBusy(false); }
  };
  const text = (k: 'name' | 'code' | 'contact' | 'email', label: string, placeholder: string, type = 'text') => (
    <label style={field}>{label}<input className="form-input" type={type} value={f[k]} placeholder={placeholder} required={k === 'name'} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ width: '100%', marginTop: 4 }} /></label>
  );
  return (
    <form onSubmit={submit} className="card" style={{ display: 'grid', gap: 14, padding: 18, marginBottom: 16 }}>
      <div role="radiogroup" aria-label="Kind of account" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 14 }}>
        <label><input type="radio" name="kind" checked={f.kind === 'internal'} onChange={() => setF({ ...f, kind: 'internal' })} /> In the lab (lab price)</label>
        <label><input type="radio" name="kind" checked={f.kind === 'external'} onChange={() => setF({ ...f, kind: 'external', people: [] })} /> Outside customer (outside price)</label>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {text('name', 'Name', f.kind === 'internal' ? 'e.g. NIH R01, Department fund' : 'e.g. Acme Biotech')}
        {text('code', 'Grant, fund or PO number (optional)', 'e.g. 12345-678')}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {text('contact', 'Contact person (optional)', 'Who handles the bill')}
        {text('email', 'Email for bills (optional)', 'billing@example.org', 'email')}
      </div>
      {f.kind === 'internal' && (
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 13, marginBottom: 6 }}>Who uses this account? Their bookings are billed here unless they pick another. Leave empty to let everyone in the lab choose it.</legend>
          <div style={{ display: 'flex', gap: '6px 16px', flexWrap: 'wrap', maxHeight: 140, overflow: 'auto', fontSize: 13 }}>
            {people.map((p) => <label key={p._id}><input type="checkbox" checked={f.people.includes(p._id)} onChange={(e) => setF({ ...f, people: e.target.checked ? [...f.people, p._id] : f.people.filter((x) => x !== p._id) })} /> {p.name}</label>)}
          </div>
        </fieldset>
      )}
      <div style={{ display: 'flex', gap: 8 }}><button className="btn btn-primary" disabled={busy}>Save account</button><button type="button" className="btn btn-secondary" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
