import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionArgs } from 'convex/server';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';

export type Rule = FunctionArgs<typeof api.alertRules.save>['rule'];
export const KINDS: { kind: Rule['kind']; label: string; help: string; days?: number }[] = [
  { kind: 'stock_low', label: 'Stock is low', help: 'An item is at or under its minimum.' },
  { kind: 'stock_expiry', label: 'Stock expires soon', help: 'A reagent or one of its lots is close to its expiry date.', days: 30 },
  { kind: 'sample_expiry', label: 'Samples expire soon', help: 'A sample you still have is close to its expiry date.', days: 30 },
  { kind: 'calibration', label: 'Calibration is due', help: 'An instrument’s next calibration date is close.', days: 14 },
  { kind: 'freezer', label: 'Freezer alarm', help: 'A sensor reads outside its limits or stops reporting. The message lists the samples at risk.' },
];
const EMAIL = [{ v: 'none', label: 'Bell only' }, { v: 'instant', label: 'Bell and email right away' }, { v: 'daily', label: 'Bell, and one email each morning' }] as const;
const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
const lbl: React.CSSProperties = { display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 };
const check: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 };

/** Make or change one rule. The panel beside it shows what the rule matches right now. */
export default function RuleForm({ id, start, people, emails, onDone }: {
  id?: Id<'alert_rules'>; start: Rule; people: { _id: Id<'users'>; name: string; role: string }[]; emails: boolean; onDone: () => void;
}) {
  const { token } = useAuth();
  const save = useMutation(api.alertRules.save);
  const [rule, setRule] = useState<Rule>(start);
  const [busy, setBusy] = useState(false);
  const set = (more: Partial<Rule>) => setRule((r) => ({ ...r, ...more }));
  const info = KINDS.find((k) => k.kind === rule.kind)!;
  const found = useQuery(api.alertRules.preview, token ? { token, rule } : 'skip');
  const pick = (kind: Rule['kind']) => {
    const next = KINDS.find((k) => k.kind === kind)!;
    set({ kind, days: next.days, below: undefined, draft_order: undefined, critical_only: undefined, name: KINDS.some((k) => k.label === rule.name) || !rule.name ? next.label : rule.name, ...(kind === 'freezer' && rule.email === 'daily' ? { email: 'instant' as const } : {}) });
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await save({ token: token!, id, rule }); toast.success(id ? 'Rule saved' : 'Rule added'); onDone(); } catch (err) { toast.error(errText(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="card" aria-label={id ? `Edit ${start.name}` : 'New rule'} style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 22, marginBottom: 18 }}>
      <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
        <label style={lbl}>Tell us when
          <select className="form-select" value={rule.kind} onChange={(e) => pick(e.target.value as Rule['kind'])}>{KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select>
          <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>{info.help}</span>
        </label>
        {info.days !== undefined && <label style={lbl}>How many days before<input className="form-input" type="number" min={0} max={730} required value={rule.days ?? ''} onChange={(e) => set({ days: num(e.target.value) })} /></label>}
        {rule.kind === 'stock_low' && <label style={lbl}>Minimum for items that have none of their own<input className="form-input" type="number" min={0} step="any" placeholder="Skip those items" value={rule.below ?? ''} onChange={(e) => set({ below: num(e.target.value) })} /></label>}
        <label style={lbl}>Only things that mention (optional)<input className="form-input" maxLength={80} placeholder="For example: antibody, Freezer 2" value={rule.contains ?? ''} onChange={(e) => set({ contains: e.target.value || undefined })} /></label>
        {rule.kind === 'stock_low' && <label style={check}><input type="checkbox" checked={!!rule.draft_order} onChange={(e) => set({ draft_order: e.target.checked })} /> Draft an order for each item. A manager still approves it.</label>}
        {rule.kind === 'freezer' && <label style={check}><input type="checkbox" checked={!!rule.critical_only} onChange={(e) => set({ critical_only: e.target.checked })} /> Critical alarms only</label>}
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Who to tell</legend>
          <div style={{ display: 'grid', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
            {people.map((p) => <label key={p._id} style={check}><input type="checkbox" checked={rule.user_ids.includes(p._id)} onChange={(e) => set({ user_ids: e.target.checked ? [...rule.user_ids, p._id] : rule.user_ids.filter((u) => u !== p._id) })} /> {p.name} <span style={{ color: 'var(--text-muted)' }}>{p.role}</span></label>)}
          </div>
        </fieldset>
        <label style={lbl}>How
          <select className="form-select" value={rule.email} onChange={(e) => set({ email: e.target.value as Rule['email'] })}>{EMAIL.filter((m) => rule.kind !== 'freezer' || m.v !== 'daily').map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}</select>
          {rule.email !== 'none' && !emails && <span style={{ fontWeight: 400, color: 'var(--warn-text)' }}>Email isn’t set up for LabOS yet, so this will show in the bell only until it is.</span>}
        </label>
        <label style={lbl}>Rule name<input className="form-input" required maxLength={80} value={rule.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" disabled={busy}>{id ? 'Save rule' : 'Add rule'}</button>
          <button type="button" className="btn btn-secondary" onClick={onDone}>Cancel</button>
        </div>
      </div>
      <section aria-label="What it matches now" aria-live="polite" style={{ padding: 14, borderRadius: 'var(--r-lg)', background: 'var(--surface2)', alignSelf: 'start' }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{found === undefined ? 'Checking…' : rule.kind === 'freezer' ? `${found.total} ${found.total === 1 ? 'sensor' : 'sensors'} watched` : found.total ? `${found.total} ${found.total === 1 ? 'match' : 'matches'} right now` : 'Nothing matches right now'}</h3>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 380, overflowY: 'auto', fontSize: 13 }}>
          {found?.items.map((i) => <li key={i.key} style={{ padding: '7px 0', borderTop: '1px solid var(--border)' }}><strong>{i.name}</strong><div style={{ color: 'var(--text-muted)' }}>{i.detail}</div></li>)}
        </ul>
      </section>
    </form>
  );
}
