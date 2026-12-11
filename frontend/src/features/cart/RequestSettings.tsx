import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { errText } from '../../lib/errors';
import '../records/records.css';

const DETAILS: [string, string][] = [['type', 'Type'], ['grant', 'Grant'], ['project', 'Project'], ['budget_code', 'Budget code'], ['unit_price', 'Price'], ['supplier', 'Vendor'], ['catalog_number', 'Catalog number']];
type Tab = 'approvals' | 'budgets' | 'vendors';
const TABS: [Tab, string][] = [['approvals', 'Approvals'], ['budgets', 'Budgets'], ['vendors', 'Vendor names']];

/** For managers: who approves what, who looks after which budget, and one spelling per vendor. */
export function RequestSettings({ onClose, start = 'approvals' }: { onClose: () => void; start?: Tab }) {
  const [tab, setTab] = useState<Tab>(start);
  return (
    <Modal isOpen onClose={onClose} title="Request settings" size="lg">
      <div role="tablist" aria-label="Settings" className="rec-actions" style={{ marginBottom: 20 }}>
        {TABS.map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} className={`btn btn-sm ${tab === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab(k)}>{t}</button>)}
      </div>
      {tab === 'approvals' ? <Approvals /> : tab === 'budgets' ? <Budgets /> : <Vendors />}
    </Modal>
  );
}

function Approvals() {
  const { token } = useAuth();
  const isPi = usePermissions().atLeast('pi');
  const rules = useQuery(api.requestRules.get, token ? { token } : 'skip');
  const save = useMutation(api.requestRules.save);
  const [f, setF] = useState<{ auto: string; pi: string; required: string[]; notify: Id<'users'>[] } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!rules) return <p className="rec-empty">Loading…</p>;
  const now = f ?? { auto: rules.auto_approve_limit ? String(rules.auto_approve_limit) : '', pi: rules.pi_approval_over === null ? '' : String(rules.pi_approval_over), required: rules.required, notify: rules.notify };
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const submit = async () => {
    setBusy(true);
    try {
      await save({ token: token!, auto_approve_limit: Number(now.auto) || 0, required: now.required, notify: now.notify, ...(isPi ? { pi_approval_over: now.pi === '' ? null : Number(now.pi) } : {}) });
      setF(null); toast.success('Saved');
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const check: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, padding: '5px 0' };
  return (
    <form className="rec" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <section>
        <h3>Who approves</h3>
        <div className="rec-form">
          <div><label htmlFor="rs-auto">Approve automatically up to ($)</label><input id="rs-auto" className="form-input" type="number" min={0} step="0.01" value={now.auto} placeholder="Off" onChange={(e) => setF({ ...now, auto: e.target.value })} /><p className="rec-muted" style={{ margin: '6px 0 0' }}>Larger requests go to a manager or to whoever looks after the budget.</p></div>
          <div><label htmlFor="rs-pi">The PI must also approve over ($)</label><input id="rs-pi" className="form-input" type="number" min={0} step="0.01" value={now.pi} placeholder="Off" disabled={!isPi} onChange={(e) => setF({ ...now, pi: e.target.value })} /><p className="rec-muted" style={{ margin: '6px 0 0' }}>{isPi ? 'A manager approves first, then the request waits for the PI.' : 'Only the PI can change this.'}</p></div>
        </div>
      </section>
      <section>
        <h3>Who hears about new requests</h3>
        <p className="rec-muted" style={{ margin: '0 0 6px' }}>Nobody ticked means every manager. When a budget has an owner, the owner hears instead.</p>
        {rules.leaders.map((u) => <label key={u.id} style={check}><input type="checkbox" checked={now.notify.includes(u.id)} onChange={() => setF({ ...now, notify: flip(now.notify, u.id) })} /> {u.name}</label>)}
      </section>
      <section>
        <h3>Every request must have</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          {DETAILS.map(([k, t]) => <label key={k} style={check}><input type="checkbox" checked={now.required.includes(k)} onChange={() => setF({ ...now, required: flip(now.required, k) })} /> {t}</label>)}
        </div>
      </section>
      <div><button className="btn btn-primary" disabled={busy || !f}>{busy ? 'Saving…' : 'Save'}</button></div>
    </form>
  );
}

function Budgets() {
  const { token } = useAuth();
  const budgets = useQuery(api.procurement.listBudgets, token ? { token } : 'skip');
  const people = useQuery(api.requestRules.people, token ? { token } : 'skip');
  const create = useMutation(api.procurement.createBudget);
  const own = useMutation(api.procurement.setBudgetOwner);
  const [f, setF] = useState({ name: '', amount: '', period: 'Annual' });
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); toast.success('Saved'); return true; } catch (e) { toast.error(errText(e)); return false; } };
  const add = async () => {
    if (!f.name.trim() || !(Number(f.amount) > 0)) return toast.error('Enter a name and an amount above 0.');
    if (await run(() => create({ token: token!, name: f.name.trim(), amount: Number(f.amount), period: f.period }))) setF({ name: '', amount: '', period: 'Annual' });
  };
  if (!budgets || !people) return <p className="rec-empty">Loading…</p>;
  return (
    <div className="rec">
      <section>
        <p className="rec-muted" style={{ margin: '0 0 10px' }}>A request counts against a budget when its grant, project or budget code has the same name. The owner of a budget can approve requests on it, except their own.</p>
        {!budgets.length ? <p className="rec-empty">No budgets yet.</p> : (
          <ul className="rec-list">
            {budgets.map((b) => (
              <li key={b._id} style={{ alignItems: 'center' }}>
                <span className="grow"><strong style={{ fontWeight: 600 }}>{b.name}</strong><br /><span className="rec-muted">${b.amount.toLocaleString()}, {b.period.toLowerCase()}</span></span>
                <select className="form-select" aria-label={`Who looks after ${b.name}`} style={{ width: 'auto', minWidth: 180 }} value={b.owner_id ?? ''} onChange={(e) => void run(() => own({ token: token!, id: b._id, owner_id: (e.target.value || null) as Id<'users'> | null }))}>
                  <option value="">No owner</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3>Add a budget</h3>
        <form className="rec-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <div><label htmlFor="rb-name">Grant, project or code</label><input id="rb-name" className="form-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label htmlFor="rb-amount">Amount ($)</label><input id="rb-amount" className="form-input" type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div><label htmlFor="rb-period">Period</label><select id="rb-period" className="form-select" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })}>{['Annual', 'Quarterly', 'Monthly', 'Award period'].map((p) => <option key={p}>{p}</option>)}</select></div>
          <div style={{ alignSelf: 'end' }}><button className="btn btn-primary">Add</button></div>
        </form>
      </section>
    </div>
  );
}

function Vendors() {
  const { token } = useAuth();
  const data = useQuery(api.vendorNames.list, token ? { token } : 'skip');
  const merge = useMutation(api.vendorNames.merge);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ from: '', to: '' });
  const join = async (from: string[], to: string) => {
    if (!window.confirm(`Change ${from.map((x) => `“${x}”`).join(', ')} to “${to}” on every stock item and request? There is no undo button.`)) return;
    setBusy(true);
    try { const n = await merge({ token: token!, from, to }); toast.success(`${n} ${n === 1 ? 'record' : 'records'} changed`); setF({ from: '', to: '' }); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  if (!data) return <p className="rec-empty">Loading…</p>;
  const uses = (v: { items: number; requests: number }) => `${v.items} in stock, ${v.requests} requested`;
  return (
    <div className="rec">
      <section>
        <h3>Likely the same vendor</h3>
        {!data.groups.length ? <p className="rec-empty">No double spellings found.</p> : (
          <ul className="rec-list">
            {data.groups.map((g) => (
              <li key={g[0].name} style={{ alignItems: 'center' }}>
                <span className="grow">{g.map((v) => <span key={v.name} style={{ display: 'block' }}>{v.name} <span className="rec-muted">{uses(v)}</span></span>)}</span>
                <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => void join(g.slice(1).map((v) => v.name), g[0].name)}>Use “{g[0].name}” for all</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3>Join two names yourself</h3>
        <form className="rec-form" onSubmit={(e) => { e.preventDefault(); if (f.from && f.to.trim()) void join([f.from], f.to.trim()); }}>
          <div><label htmlFor="rv-from">Change</label><select id="rv-from" className="form-select" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}><option value="">Choose a vendor</option>{data.vendors.map((v) => <option key={v.name}>{v.name}</option>)}</select></div>
          <div><label htmlFor="rv-to">To</label><input id="rv-to" className="form-input" list="rv-names" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /><datalist id="rv-names">{data.vendors.map((v) => <option key={v.name} value={v.name} />)}</datalist></div>
          <div style={{ alignSelf: 'end' }}><button className="btn btn-primary" disabled={busy || !f.from || !f.to.trim() || f.from === f.to.trim()}>Change</button></div>
        </form>
      </section>
    </div>
  );
}
