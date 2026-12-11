import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { fromDay, toDay } from '../../lib/day';
import { usePermissions } from '../../hooks/usePermissions';
import { Modal } from '../../components/Modal';

const CATEGORIES = ['Safety', 'Compliance', 'Technical', 'Equipment', 'Certification', 'Other'];
const STATUS: Record<string, { text: string; color: string; bg: string }> = {
  completed: { text: 'Trained', color: 'var(--ok-text)', bg: 'var(--ok-bg)' },
  in_progress: { text: 'In progress', color: 'var(--info-text)', bg: 'var(--surface2)' },
  expired: { text: 'Expired: retrain', color: 'var(--bad-text)', bg: 'var(--surface2)' },
};
const statusOf = (s: string) => STATUS[s] ?? { text: 'Required', color: 'var(--warn-text)', bg: 'var(--surface2)' };
const lbl: React.CSSProperties = { fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 };

interface Draft { id?: Id<'training'>; user_id: string; training_name: string; instrument_id: string; category: string; due: string; expires: string; notes: string }
const EMPTY: Draft = { user_id: '', training_name: '', instrument_id: '', category: 'Safety', due: '', expires: '', notes: '' };

/** Who is trained on what. Managers record it; for an instrument that needs training, this decides who can book. */
export default function TrainingTab() {
  const { token } = useAuth();
  const canManage = usePermissions().atLeast('manager');
  const rows = useQuery(api.training.list, token ? { token } : 'skip');
  const people = useQuery(api.users.names, token && canManage ? { token } : 'skip') ?? [];
  const instruments = useQuery(api.instrumentBooking.overview, token && canManage ? { token } : 'skip')?.instruments ?? [];
  const create = useMutation(api.training.create);
  const update = useMutation(api.training.update);
  const remove = useMutation(api.training.remove);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [filter, setFilter] = useState('');

  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast.success(ok); return true; } catch (e) { toast.error(errText(e)); return false; } };
  const save = async () => {
    if (!draft || !token) return;
    if (!draft.id && !draft.user_id) return toast.error('Choose a person.');
    if (!draft.training_name.trim()) return toast.error('Enter the training name.');
    const fields = {
      token, training_name: draft.training_name.trim(), category: draft.category, due_at: fromDay(draft.due), expires_at: fromDay(draft.expires),
      notes: draft.notes.trim() || undefined, instrument_id: (draft.instrument_id || undefined) as Id<'instruments'> | undefined,
    };
    const ok = await act(() => draft.id ? update({ ...fields, id: draft.id }) : create({ ...fields, user_id: draft.user_id as Id<'users'> }), draft.id ? 'Saved' : 'Training assigned');
    if (ok) setDraft(null);
  };

  if (!rows) return <div style={{ color: 'var(--text-muted)' }}>Loading…</div>;
  const shown = rows.filter((r) => !filter || r.status === filter);
  const count = (s: string) => rows.filter((r) => r.status === s).length;

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        {[['', `All ${rows.length}`], ['required', `Required ${count('required')}`], ['in_progress', `In progress ${count('in_progress')}`], ['completed', `Trained ${count('completed')}`], ['expired', `Expired ${count('expired')}`]].map(([key, text]) => (
          <button key={key} className={`btn btn-sm ${filter === key ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{text}</button>
        ))}
        {canManage && <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => setDraft(EMPTY)}>+ Assign training</button>}
      </div>

      {shown.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
          {rows.length ? 'Nothing matches this filter.' : canManage ? 'No training recorded yet. Press "+ Assign training" to start.' : 'No training recorded yet. A manager or PI adds it.'}
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {shown.map((r, n) => {
            const st = statusOf(r.status);
            return (
              <div key={r._id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderTop: n ? '1px solid var(--border)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontWeight: 600 }}>{r.user_name ?? 'Former member'} · {r.training_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {[r.instrument_name && `Instrument: ${r.instrument_name}`, r.category, r.status !== 'completed' && r.due_at && `Due ${toDay(r.due_at)}`,
                      r.completed_at && `Done ${toDay(r.completed_at)}${r.verified_by_name ? `, confirmed by ${r.verified_by_name}` : ''}`, r.expires_at && `Valid until ${toDay(r.expires_at)}`].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span style={{ padding: '3px 10px', borderRadius: 'var(--r-xl)', fontSize: 12, fontWeight: 700, color: st.color, background: st.bg }}>{st.text}</span>
                {canManage && <>
                  {r.status !== 'completed' && <button className="btn btn-sm btn-primary" onClick={() => act(() => update({ token: token!, id: r._id, status: 'completed', expires_at: undefined }), 'Marked as trained')}>Mark trained</button>}
                  <button className="btn btn-sm btn-secondary" onClick={() => setDraft({ id: r._id, user_id: r.user_id, training_name: r.training_name, instrument_id: r.instrument_id ?? '', category: r.category ?? 'Other', due: toDay(r.due_at), expires: toDay(r.expires_at), notes: r.notes ?? '' })}>Edit</button>
                  <button className="btn btn-sm btn-secondary" aria-label={`Delete ${r.training_name} for ${r.user_name ?? 'former member'}`} onClick={() => { if (confirm('Delete this training record?')) act(() => remove({ token: token!, id: r._id }), 'Deleted'); }}>Delete</button>
                </>}
              </div>
            );
          })}
        </div>
      )}

      <Modal isOpen={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit training' : 'Assign training'}>
        {draft && (
          <form onSubmit={(e) => { e.preventDefault(); save(); }} style={{ display: 'grid', gap: 14 }}>
            {!draft.id && <div><label style={lbl} htmlFor="tr-who">Person</label>
              <select id="tr-who" className="form-select" style={{ width: '100%' }} value={draft.user_id} onChange={(e) => setDraft({ ...draft, user_id: e.target.value })}>
                <option value="">Choose…</option>{people.map((p) => <option key={p._id} value={p._id}>{p.full_name}</option>)}
              </select></div>}
            <div><label style={lbl} htmlFor="tr-inst">Instrument (optional)</label>
              <select id="tr-inst" className="form-select" style={{ width: '100%' }} value={draft.instrument_id}
                onChange={(e) => { const i = instruments.find((x) => x._id === e.target.value); setDraft({ ...draft, instrument_id: e.target.value, training_name: draft.training_name || (i ? `${i.name} training` : ''), category: i ? 'Equipment' : draft.category }); }}>
                <option value="">Not tied to an instrument</option>{instruments.map((i) => <option key={i._id} value={i._id}>{i.name}{i.location ? ` (${i.location})` : ''}</option>)}
              </select></div>
            <div><label style={lbl} htmlFor="tr-name">Training name</label>
              <input id="tr-name" className="form-input" placeholder="e.g. Biosafety Level 2" value={draft.training_name} onChange={(e) => setDraft({ ...draft, training_name: e.target.value })} /></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
              <div><label style={lbl} htmlFor="tr-cat">Category</label>
                <select id="tr-cat" className="form-select" style={{ width: '100%' }} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
              <div><label style={lbl} htmlFor="tr-due">Due</label><input id="tr-due" type="date" className="form-input" value={draft.due} onChange={(e) => setDraft({ ...draft, due: e.target.value })} /></div>
              <div><label style={lbl} htmlFor="tr-exp">Valid until</label><input id="tr-exp" type="date" className="form-input" value={draft.expires} onChange={(e) => setDraft({ ...draft, expires: e.target.value })} /></div>
            </div>
            <div><label style={lbl} htmlFor="tr-notes">Notes</label><textarea id="tr-notes" className="form-input" rows={2} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDraft(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary">{draft.id ? 'Save' : 'Assign'}</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
