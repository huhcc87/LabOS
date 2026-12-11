import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import '../records/records.css';

type Kind = 'inventory' | 'samples' | 'orders';
type Pace = 'never' | 'weekly' | 'monthly';
const KINDS: [Kind, string, string][] = [['inventory', 'Inventory', 'Every stock item with its amount, place and price'], ['samples', 'Samples', 'Every sample with its place, status and extra fields'], ['orders', 'Requests and orders', 'What was ordered, received and invoiced, for checking against your finance records']];
const SHOWN = 10;

/** Copies of the lab's records as spreadsheet files: on a schedule, or right now. Managers only. */
export function BackupsPanel() {
  const { token } = useAuth();
  const d = useQuery(api.backups.overview, token ? { token } : 'skip');
  const save = useMutation(api.backups.save);
  const make = useMutation(api.backups.makeNow);
  const remove = useMutation(api.backups.remove);
  const [all, setAll] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); } catch (e) { toast.error(errText(e)); } };
  const drop = (id: Id<'lab_backups'>, name: string) => { if (window.confirm(`Delete the copy ${name}? This can't be undone.`)) void run(() => remove({ token: token!, id }), 'Copy deleted'); };
  if (!d) return null;
  return (
    <section style={{ marginTop: 36 }}>
      <h2 style={{ fontSize: 18, marginBottom: 6 }}>Copies of your records</h2>
      <p className="rec-muted" style={{ margin: '0 0 14px', maxWidth: 640 }}>Files that open in Excel or Google Sheets. The newest 15 of each kind are kept. The PI gets a message{d.hasEmail ? ' and an email' : ''} when a scheduled one is ready. Attached files are not inside these copies.</p>
      <div className="card" style={{ padding: '6px 20px' }}>
        <ul className="rec-list">
          {KINDS.map(([k, label, about]) => (
            <li key={k} style={{ alignItems: 'center' }}>
              <span className="grow"><strong style={{ fontWeight: 600 }}>{label}</strong><br /><span className="rec-muted">{about}</span></span>
              <select className="form-select" aria-label={`How often to copy: ${label}`} style={{ width: 'auto' }} value={d.plan[k]} onChange={(e) => void run(() => save({ token: token!, plan: { ...d.plan, [k]: e.target.value as Pace } }), 'Saved')}><option value="never">Never</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select>
              <button className="btn btn-sm btn-secondary" onClick={() => void run(() => make({ token: token!, kind: k }), 'Making the copy. It appears below in a moment.')} aria-label={`Copy ${label} now`}>Copy now</button>
            </li>
          ))}
        </ul>
      </div>
      {d.copies.length > 0 && (
        <div className="table-wrapper rec-scroll" style={{ marginTop: 14 }}>
          <table className="data-table"><thead><tr><th>File</th><th>Made</th><th style={{ textAlign: 'right' }}>Rows</th><th /></tr></thead>
            <tbody>{(all ? d.copies : d.copies.slice(0, SHOWN)).map((c) => (
              <tr key={c.id}><td>{c.url ? <a href={c.url} download={c.name}>{c.name}</a> : c.name}</td><td>{new Date(c.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{c.isAutomatic ? ', scheduled' : ''}</td><td style={{ textAlign: 'right' }}>{c.rows.toLocaleString()}</td><td style={{ textAlign: 'right' }}><button className="rec-link" onClick={() => drop(c.id, c.name)} aria-label={`Delete ${c.name}`}>Delete</button></td></tr>
            ))}</tbody></table>
        </div>
      )}
      {d.copies.length > SHOWN && <button className="rec-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${d.copies.length}`}</button>}
    </section>
  );
}
