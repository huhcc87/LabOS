import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import LabBanner from '../components/LabBanner';
import RuleForm, { KINDS, type Rule } from '../features/alerts/RuleForm';
import { errText } from '../lib/errors';

const asRule = (r: Doc<'alert_rules'>): Rule => ({
  name: r.name, kind: r.kind as Rule['kind'], days: r.days, below: r.below, contains: r.contains, draft_order: r.draft_order, critical_only: r.critical_only,
  email: r.email as Rule['email'], user_ids: r.user_ids, is_active: r.is_active,
});
const HOW = { none: 'bell', instant: 'bell and email', daily: 'bell and morning email' };

/** Admin > Alerts: what the lab wants to be told about, and who gets told. */
export default function AlertRulesPage() {
  const { token } = useAuth();
  const data = useQuery(api.alertRules.list, token ? { token } : 'skip');
  const save = useMutation(api.alertRules.save);
  const remove = useMutation(api.alertRules.remove);
  const [editing, setEditing] = useState<{ id?: Id<'alert_rules'>; rule: Rule } | null>(null);
  const [busy, setBusy] = useState(false);

  const me = data?.people.find((p) => p._id === data.me);
  const fresh = (kind: Rule['kind']): Rule => {
    const k = KINDS.find((x) => x.kind === kind)!;
    return { name: k.label, kind, days: k.days, email: kind === 'freezer' ? 'instant' : 'none', user_ids: me ? [me._id] : [], is_active: true };
  };
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); toast.success(done); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const missing = KINDS.filter((k) => !data?.rules.some((r) => r.kind === k.kind));

  return (
    <div className="page">
      <LabBanner art="lab" title="Alerts" subtitle="Choose what LabOS watches and who it tells. Each thing is told once, and again only if it comes back." style={{ marginBottom: 18 }} />
      {editing ? <RuleForm key={editing.id ?? 'new'} id={editing.id} start={editing.rule} people={data?.people ?? []} emails={!!data?.emails} onDone={() => setEditing(null)} /> : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <button className="btn btn-primary" disabled={!data} onClick={() => setEditing({ rule: fresh(missing[0]?.kind ?? 'stock_low') })}>+ New rule</button>
          {data && me && missing.length > 1 && <button className="btn btn-secondary" disabled={busy} onClick={() => act(async () => { for (const k of missing) await save({ token: token!, rule: fresh(k.kind) }); }, `${missing.length} rules added. Change who gets told with Edit.`)}>Add the {missing.length} usual rules</button>}
        </div>
      )}
      {data === undefined ? <p style={{ color: 'var(--text-muted)' }}>Loading…</p> : data.rules.length === 0 ? (
        <p style={{ color: 'var(--text-muted)' }}>No rules yet. Until you add one, managers are still told about critical freezer alarms.</p>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {data.rules.map((r, n) => (
            <div key={r._id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderTop: n ? '1px solid var(--border)' : 'none', opacity: r.is_active ? 1 : 0.6 }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontWeight: 600 }}>{r.name}{!r.is_active && <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}> · off</span>}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  {[KINDS.find((k) => k.kind === r.kind)?.label, r.days !== undefined && `${r.days} days before`, r.contains && `only “${r.contains}”`, r.draft_order && 'drafts orders', `${r.user_ids.map((u) => data.people.find((p) => p._id === u)?.name ?? 'someone who left').join(', ')} by ${HOW[r.email as keyof typeof HOW]}`].filter(Boolean).join(' · ')}
                </div>
              </div>
              {r.matching > 0 && <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 'var(--r-xl)', background: 'var(--warn-bg)', color: 'var(--warn-text)' }}>{r.matching} now</span>}
              <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => act(() => save({ token: token!, id: r._id, rule: { ...asRule(r), is_active: !r.is_active } }), r.is_active ? 'Rule switched off' : 'Rule switched on')}>{r.is_active ? 'Turn off' : 'Turn on'}</button>
              <button className="btn btn-sm btn-secondary" onClick={() => setEditing({ id: r._id, rule: asRule(r) })}>Edit</button>
              <button className="btn btn-sm btn-secondary" disabled={busy} style={{ color: 'var(--bad-text)' }} onClick={() => { if (confirm(`Delete the rule “${r.name}”?`)) act(() => remove({ token: token!, id: r._id }), 'Rule deleted'); }}>Delete</button>
            </div>
          ))}
        </div>
      )}
      {data && !data.emails && <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 12 }}>Email isn’t set up for LabOS yet, so alerts show in the bell only.</p>}
    </div>
  );
}
