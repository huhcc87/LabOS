import { useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { csvText } from '../../../convex/csv';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { fromDay, toDay } from '../../lib/day';
import { downloadText } from '../cart/cartExport';
import { amount } from './stockItem';
import '../records/records.css';

const money = (n: number | null) => (n === null ? '' : n.toLocaleString(undefined, { style: 'currency', currency: 'USD' }));
const SHOWN = 100;

/** What was used and added between two dates, and what that cost. */
export function UseReport({ onClose }: { onClose: () => void }) {
  const { token } = useAuth();
  const [range, setRange] = useState(() => { const n = new Date(); return { from: toDay(new Date(n.getFullYear(), n.getMonth() - 2, 1).getTime()), to: toDay(n.getTime()) }; });
  const [all, setAll] = useState(false);
  const from = fromDay(range.from), last = fromDay(range.to);
  const to = last && new Date(last).setDate(new Date(last).getDate() + 1);
  const rows = useQuery(api.stockRecords.useReport, token && from && to && to > from ? { token, from, to, include_all: all } : 'skip');
  const save = () => downloadText(`stock-use-${range.from}-to-${range.to}.csv`, csvText(['Item', 'Vendor', 'Catalog number', 'Type', 'Location', 'Unit', 'Used', 'Added', 'In stock now', 'Price each', 'Cost of what was used'],
    (rows ?? []).map((r) => [r.name, r.vendor, r.catalog, r.category, r.location, r.unit, r.used, r.received, r.on_hand, r.unit_cost, r.cost_used])));
  const right: React.CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  return (
    <Modal isOpen onClose={onClose} title="Stock used" size="xl">
      <div className="rec">
        <div className="rec-head">
          <input className="form-input" type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} style={{ width: 'auto' }} /><span>to</span>
          <input className="form-input" type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} style={{ width: 'auto' }} />
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also list items nobody touched</label>
          <span style={{ flex: 1 }} /><button className="btn btn-secondary" disabled={!rows?.length} onClick={save}>Export</button>
        </div>
        {!rows ? <p className="rec-empty">{from && to && to > from ? 'Loading…' : 'Choose a start date before the end date.'}</p> : !rows.length ? <p className="rec-empty">Nothing was used or added in this period.</p> : (
          <>
            <p style={{ margin: 0 }}>{rows.filter((r) => r.used > 0).length} {rows.filter((r) => r.used > 0).length === 1 ? 'item' : 'items'} used, worth <strong>{money(rows.reduce((s, r) => s + (r.cost_used ?? 0), 0))}</strong>. Items without a price are not in this amount.</p>
            <div className="rec-scroll"><table className="data-table"><thead><tr><th>Item</th><th>Vendor</th><th style={right}>Used</th><th style={right}>Added</th><th style={right}>In stock now</th><th style={right}>Cost of use</th></tr></thead>
              <tbody>{rows.slice(0, SHOWN).map((r) => <tr key={r.id}><td>{r.name}<div className="rec-muted">{r.catalog}</div></td><td>{r.vendor}</td><td style={right}>{amount(r.used, r.unit)}</td><td style={right}>{r.received}</td><td style={right}>{r.on_hand}</td><td style={right}>{money(r.cost_used)}</td></tr>)}</tbody></table></div>
            {rows.length > SHOWN && <p className="rec-muted" style={{ margin: 0 }}>The first {SHOWN} of {rows.length} are shown. Export to get them all.</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
