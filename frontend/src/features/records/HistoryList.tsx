import { useState } from 'react';
import './records.css';

export interface HistoryLine { at: number; who: string; action: string; note?: string; quantity?: number; lot?: string; changes: { field: string; from: unknown; to: unknown }[] }

const FIELD: Record<string, string> = {
  unit_price: 'price each', cost_per_unit: 'price each', catalog_number: 'catalog number', supplier: 'vendor', budget_code: 'budget code', needed_by: 'needed by', expected_at: 'expected date',
  requisition_number: 'requisition number', confirmation_number: 'confirmation number', tracking_number: 'tracking number', shipping_cost: 'shipping', is_backordered: 'back order',
  minimum_quantity: 'minimum', maximum_quantity: 'most to keep', auto_reorder: 'automatic requests', expiry_date: 'expiry date', sds_url: 'safety sheet', url: 'link', cas: 'CAS number', category: 'type',
};
const DATES = new Set(['needed_by', 'expected_at', 'expiry_date']);
const show = (field: string, v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'empty';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (DATES.has(field) && typeof v === 'number') return new Date(v).toLocaleDateString(undefined, { dateStyle: 'medium' });
  return typeof v === 'object' ? 'new values' : String(v);
};
const FIRST = 6;

/** `verbs` turns a logged action into the words this record uses, e.g. approve → "approved it". */
export function HistoryList({ rows, verbs }: { rows: HistoryLine[]; verbs: Record<string, (h: HistoryLine) => string> }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="rec-empty">Nothing recorded yet.</p>;
  return (
    <>
      <ol className="rec-list">
        {(all ? rows : rows.slice(0, FIRST)).map((h, i) => (
          <li key={`${h.at}-${i}`}>
            <span className="grow">
              <strong style={{ fontWeight: 600 }}>{h.who}</strong> {verbs[h.action]?.(h) ?? 'changed it'}{h.note ? `: ${h.note}` : ''}
              {h.changes.map((c) => <span key={c.field} className="rec-muted" style={{ display: 'block' }}>{FIELD[c.field] ?? c.field.replace(/_/g, ' ')}: {show(c.field, c.from)} to {show(c.field, c.to)}</span>)}
            </span>
            <time className="rec-muted" dateTime={new Date(h.at).toISOString()}>{new Date(h.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
          </li>
        ))}
      </ol>
      {rows.length > FIRST && <button className="rec-link" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</button>}
    </>
  );
}
