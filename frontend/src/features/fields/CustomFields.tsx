import { useId, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { errText } from '../../lib/errors';
import { missingRequired, type CustomValue } from './customValues';

type FieldTarget = 'samples' | 'inventory' | 'requests';
const lbl: React.CSSProperties = { fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 };

export function useFieldDefs(target: FieldTarget) {
  const { token } = useAuth();
  return (useQuery(api.customFields.list, token ? { token } : 'skip') ?? []).filter((d) => d.target === target);
}

/** The lab's own fields plus anything brought over from another app, as inputs. Managers can add and remove fields here. */
export function CustomFieldsEditor({ target, value, onChange }: { target: FieldTarget; value: CustomValue[]; onChange: (v: CustomValue[]) => void }) {
  const { token } = useAuth();
  const canManage = usePermissions().atLeast('manager');
  const defs = useFieldDefs(target);
  const create = useMutation(api.customFields.create);
  const remove = useMutation(api.customFields.remove);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ label: '', kind: 'text', options: '', required: false });
  const base = useId();
  const extra = value.filter((x) => !defs.some((d) => d.label === x.label));
  const get = (label: string) => value.find((x) => x.label === label)?.value ?? '';
  const set = (label: string, v: string) => onChange(value.some((x) => x.label === label) ? value.map((x) => (x.label === label ? { label, value: v } : x)) : [...value, { label, value: v }]);
  const missing = missingRequired(defs, value);

  const add = async () => {
    try {
      await create({ token: token!, target, label: draft.label, kind: draft.kind, options: draft.options.split(','), required: draft.required });
      setDraft({ label: '', kind: 'text', options: '', required: false });
      setAdding(false);
    } catch (e) { toast.error(errText(e)); }
  };
  if (!defs.length && !extra.length && !canManage) return null;
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 12 }}>
      <legend style={{ ...lbl, padding: 0 }}>Your lab’s fields</legend>
      {defs.map((d) => {
        const id = `${base}-${d._id}`;
        return (
          <div key={d._id}>
            <label htmlFor={id} style={lbl}>{d.label}{d.required && <span style={{ color: 'var(--bad-text)' }}> (required)</span>}</label>
            <div style={{ display: 'flex', gap: 8 }}>
              {d.kind === 'choice' ? (
                <select id={id} className="form-select" style={{ flex: 1 }} value={get(d.label)} onChange={(e) => set(d.label, e.target.value)}>
                  <option value="">Choose…</option>
                  {[...new Set([...(d.options ?? []), get(d.label)])].filter(Boolean).map((o) => <option key={o}>{o}</option>)}
                </select>
              ) : <input id={id} className="form-input" style={{ flex: 1 }} type={d.kind} step="any" aria-invalid={missing.includes(d.label)} value={get(d.label)} onChange={(e) => set(d.label, e.target.value)} />}
              {canManage && <button type="button" className="btn btn-sm btn-secondary" aria-label={`Remove the field ${d.label}`} onClick={async () => { if (window.confirm(`Remove "${d.label}" from the form? Values already saved stay on their records.`)) { try { await remove({ token: token!, id: d._id }); } catch (e) { toast.error(errText(e)); } } }}>Remove</button>}
            </div>
          </div>
        );
      })}
      {extra.map((x, i) => (
        <div key={x.label}>
          <label htmlFor={`${base}-x${i}`} style={lbl}>{x.label}</label>
          <input id={`${base}-x${i}`} className="form-input" value={x.value} onChange={(e) => set(x.label, e.target.value)} />
        </div>
      ))}
      {canManage && !adding && <button type="button" className="btn btn-sm btn-secondary" style={{ justifySelf: 'start' }} onClick={() => setAdding(true)}>+ Add a field for the whole lab</button>}
      {adding && (
        <div style={{ display: 'grid', gap: 10, padding: 14, borderRadius: 'var(--r-lg)', background: 'var(--surface2)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 10 }}>
            <input className="form-input" aria-label="Field name" placeholder="Field name, e.g. Passage" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            <select className="form-select" aria-label="Kind of field" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
              <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="choice">Pick from a list</option>
            </select>
          </div>
          {draft.kind === 'choice' && <input className="form-input" aria-label="Choices" placeholder="Choices, separated by commas" value={draft.options} onChange={(e) => setDraft({ ...draft, options: e.target.value })} />}
          <label style={{ display: 'flex', gap: 8, fontSize: 13 }}><input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })} /> Must be filled in</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={add}>Add field</button>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

/** Read-only list of the extra fields that have a value. */
export function CustomFieldsList({ value }: { value: CustomValue[] }) {
  const filled = value.filter((x) => x.value);
  if (!filled.length) return null;
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14, margin: '0 0 20px' }}>
      {filled.map((x) => <div key={x.label}><dt style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>{x.label}</dt><dd style={{ margin: 0, fontSize: 14, fontWeight: 500, overflowWrap: 'anywhere' }}>{x.value}</dd></div>)}
    </dl>
  );
}
