import { useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { csvText } from '../../../convex/csv';
import { useAuth } from '../../context/AuthContext';
import { fromDay, toDay } from '../../lib/day';
import { downloadText } from './cartExport';
import { groupSpend, spendBuckets, sumOf, type SpendKey } from './spendMath';
import '../records/records.css';
import './spend.css';

const DAY = 86_400_000;
const money = (n: number, cents = false) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 });
const KEYS: [SpendKey, string][] = [['vendor', 'Vendor'], ['type', 'Type'], ['person', 'Person'], ['grant', 'Grant'], ['project', 'Project'], ['budget_code', 'Budget code']];
const TOP = 10;

type Preset = 'month' | 'quarter' | 'year' | 'twelve' | 'own';
const PRESETS: [Preset, string][] = [['month', 'This month'], ['quarter', 'Last 3 months'], ['year', 'This year'], ['twelve', 'Last 12 months'], ['own', 'Choose dates']];
/** Whole days; the last day is included. */
function rangeOf(p: Preset): { from: string; to: string } {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  const start = { month: new Date(y, m, 1), quarter: new Date(y, m - 2, 1), year: new Date(y, 0, 1), twelve: new Date(y, m - 11, 1), own: new Date(y, m, 1) }[p];
  return { from: toDay(start.getTime()), to: toDay(n.getTime()) };
}

/** What the lab ordered in a period: how much, when, and on what. Managers only. */
export function SpendView({ onSettings }: { onSettings?: () => void }) {
  const { token } = useAuth();
  const [preset, setPreset] = useState<Preset>('twelve');
  const [range, setRange] = useState(() => rangeOf('twelve'));
  const [key, setKey] = useState<SpendKey>('vendor');
  const [all, setAll] = useState(false);
  const from = fromDay(range.from) ?? 0, last = fromDay(range.to) ?? 0;
  const to = new Date(new Date(last).setDate(new Date(last).getDate() + 1)).getTime();
  const isValid = from > 0 && to > from;
  const lines = useQuery(api.requestDetails.spend, token && isValid ? { token, from, to } : 'skip');
  const before = useQuery(api.requestDetails.spend, token && isValid ? { token, from: from - (to - from), to: from } : 'skip');
  const budgets = useQuery(api.procurement.listBudgets, token ? { token } : 'skip');

  const pick = (p: Preset) => { setPreset(p); if (p !== 'own') setRange(rangeOf(p)); };
  const buckets = lines ? spendBuckets(lines, from, to) : [];
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const peak = buckets.findIndex((b) => b.total === max && b.total > 0);
  const groups = lines ? groupSpend(lines, key) : [];
  const total = lines ? sumOf(lines) : 0, shipping = lines?.reduce((s, l) => s + l.shipping, 0) ?? 0;
  const noPrice = lines?.filter((l) => !l.hasPrice).length ?? 0;
  const past = before ? sumOf(before) : 0;
  const days = Math.round((to - from) / DAY);

  const exportCsv = () => downloadText(`spend-${range.from}-to-${range.to}.csv`, csvText(['Date', 'Item', 'Quantity', 'Total', 'Shipping', 'Vendor', 'Type', 'Person', 'Grant', 'Project', 'Budget code', 'Order number', 'Status'],
    (lines ?? []).map((l) => [toDay(l.at), l.name, l.quantity, l.hasPrice ? l.total.toFixed(2) : '', l.shipping ? l.shipping.toFixed(2) : '', l.vendor, l.type, l.person, l.grant, l.project, l.budget_code, l.po_number, l.status])));

  return (
    <div className="spend">
      <div className="spend-filters">
        <select className="form-select" aria-label="Period" value={preset} onChange={(e) => pick(e.target.value as Preset)} style={{ width: 'auto' }}>{PRESETS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        {preset === 'own' && <><input className="form-input" type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} style={{ width: 'auto' }} /><span>to</span><input className="form-input" type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} style={{ width: 'auto' }} /></>}
        <span style={{ flex: 1 }} />
        {onSettings && <button className="btn btn-secondary" onClick={onSettings}>Budgets</button>}
        <button className="btn btn-secondary" disabled={!lines?.length} onClick={exportCsv}>Export</button>
      </div>
      {!isValid ? <p className="rec-empty">Choose a start date before the end date.</p> : !lines ? <p className="rec-empty">Loading…</p> : (
        <>
          <div className="card" style={{ padding: 22 }}>
            <div className="spend-top">
              <div>
                <div className="rec-muted">Ordered</div>
                <div className="spend-hero">{money(total)}</div>
                <div className="rec-muted" style={{ marginTop: 6 }}>{before ? (past ? `${money(Math.abs(total - past))} ${total >= past ? 'more' : 'less'} than the ${days} days before` : `Nothing was ordered in the ${days} days before`) : ' '}</div>
              </div>
              <div><div className="rec-muted">Items</div><div className="spend-side">{lines.length.toLocaleString()}</div></div>
              <div><div className="rec-muted">Shipping, not included</div><div className="spend-side">{money(shipping)}</div></div>
            </div>
            {lines.length > 0 && (
              <figure style={{ margin: '22px 0 0' }}>
                <figcaption className="rec-muted">Amount ordered per {days <= 70 ? 'week' : 'month'}</figcaption>
                <div className="spend-plot">
                  {buckets.map((b, i) => (
                    <button type="button" key={b.title} className="spend-col" aria-label={`${b.title}: ${money(b.total)}, ${b.count} items`}>
                      {i === peak && <span className="spend-peak" style={{ bottom: 'calc(100% - 16px)' }} aria-hidden="true">{money(b.total)}</span>}
                      <i style={{ height: b.total ? `${Math.max(1.5, (b.total / max) * 88)}%` : 0 }} />
                      <span className="spend-tip" aria-hidden="true"><b>{money(b.total, true)}</b>{b.title}, {b.count} {b.count === 1 ? 'item' : 'items'}</span>
                    </button>
                  ))}
                </div>
                <div className="spend-axis" aria-hidden="true">{buckets.map((b) => <span key={b.title}>{b.label}</span>)}</div>
              </figure>
            )}
            {noPrice > 0 && <p className="rec-muted" style={{ margin: '14px 0 0' }}>{noPrice} {noPrice === 1 ? 'item has' : 'items have'} no price and {noPrice === 1 ? 'is' : 'are'} counted as $0.</p>}
          </div>

          <div className="card" style={{ padding: 22 }}>
            <div className="rec-head" style={{ marginBottom: 16 }}>
              <h2 style={{ fontSize: 17, margin: 0 }}>Where it went</h2>
              <select className="form-select" aria-label="Group by" value={key} onChange={(e) => { setKey(e.target.value as SpendKey); setAll(false); }} style={{ width: 'auto' }}>{KEYS.map(([k, t]) => <option key={k} value={k}>By {t.toLowerCase()}</option>)}</select>
            </div>
            {!groups.length ? <p className="rec-empty">Nothing was ordered in this period.</p> : (
              <dl className="spend-bars">
                {(all ? groups : groups.slice(0, TOP)).map((g) => [
                  <dt key={`${g.name}-n`} title={`${g.count} ${g.count === 1 ? 'item' : 'items'}`}>{g.name}</dt>,
                  <dd key={`${g.name}-b`} className="track" aria-hidden="true"><div className="bar" style={{ width: `${(g.total / Math.max(1, groups[0].total)) * 100}%` }} /></dd>,
                  <dd key={`${g.name}-v`} className="num">{money(g.total)}</dd>,
                ])}
              </dl>
            )}
            {groups.length > TOP && <button className="rec-link" style={{ marginTop: 10 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${groups.length}`}</button>}
          </div>
        </>
      )}

      <div className="card" style={{ padding: 22 }}>
        <h2 style={{ fontSize: 17, margin: '0 0 4px' }}>Budgets</h2>
        <p className="rec-muted" style={{ margin: '0 0 12px' }}>All approved, ordered and received requests that use the budget, whatever period is chosen above.</p>
        {!budgets ? <p className="rec-empty">Loading…</p> : !budgets.length ? <p className="rec-empty">No budgets yet. Name a budget like a grant, project or budget code and requests that use it are counted here.</p> : (
          <ul className="rec-list">
            {budgets.map((b) => {
              const part = b.amount > 0 ? b.spent / b.amount : 0;
              return (
                <li key={b._id} style={{ display: 'block' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 6, flexWrap: 'wrap' }}><span style={{ fontWeight: 600 }}>{b.name}</span><span>{money(b.spent)} of {money(b.amount)}, {b.spent > b.amount ? <strong style={{ color: 'var(--bad-text)' }}>{money(b.spent - b.amount)} over</strong> : `${money(b.amount - b.spent)} left`}</span></div>
                  <div className="spend-meter" data-tone={part > 1 ? 'bad' : part >= 0.85 ? 'warn' : undefined}><i style={{ width: `${Math.min(100, part * 100)}%` }} /></div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
