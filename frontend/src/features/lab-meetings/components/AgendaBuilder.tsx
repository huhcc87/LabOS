import EmojiIcon from '../../../components/EmojiIcon';
import React, { useState } from 'react'
import type { Meeting, AgendaItem } from '../types/meeting.types'
import { AgendaStatusBadge } from './MeetingBadges'

interface Props {
  meeting: Meeting
  isPiOrAdmin: boolean
  onApprove: (itemId: string) => void
  onReject: (itemId: string, reason?: string) => void
  onReorder: (fromIdx: number, toIdx: number) => void
  currentUserName?: string
  onEdit?: (itemId: string, patch: Partial<AgendaItem>) => void
  onDelete?: (itemId: string) => void
}

const CATEGORIES: Array<[AgendaItem['category'], string]> = [
  ['research_update', 'Research'], ['journal_club', 'Journal Club'], ['lab_business', 'Lab Business'],
  ['training', 'Training'], ['guest_speaker', 'Guest Speaker'], ['other', 'Other'],
]

export default function AgendaBuilder({ meeting, isPiOrAdmin, onApprove, onReject, onReorder, currentUserName, onEdit, onDelete }: Props) {
  const [editId, setEditId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Pick<AgendaItem, 'title' | 'description' | 'presenter' | 'durationMinutes' | 'category' | 'slideLink'>>({ title: '', description: '', presenter: '', durationMinutes: 15, category: 'other', slideLink: '' })
  const [rejectTarget, setRejectTarget] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [dragging, setDragging] = useState<number | null>(null)

  const approved = meeting.agenda.filter(a => a.status === 'approved' || a.status === 'presented' || a.status === 'deferred').sort((a, b) => a.order - b.order)
  const pending = meeting.agenda.filter(a => a.status === 'pending_approval')
  const rejected = meeting.agenda.filter(a => a.status === 'rejected')
  const allApproved = meeting.agenda.filter(a => a.status === 'approved')

  const totalMins = allApproved.reduce((s, a) => s + a.durationMinutes, 0)
  const scheduledMins = (new Date(meeting.endTime).getTime() - new Date(meeting.scheduledAt).getTime()) / 60000

  const catColor: Record<string, string> = {
    research_update: '#6366f1', journal_club: '#8b5cf6', lab_business: '#0ea5e9',
    training: '#10b981', guest_speaker: '#f59e0b', other: '#94a3b8',
  }
  const catLabel: Record<string, string> = {
    research_update: 'Research', journal_club: 'Journal Club', lab_business: 'Lab Business',
    training: 'Training', guest_speaker: 'Guest Speaker', other: 'Other',
  }

  const canChange = (item: AgendaItem) => isPiOrAdmin || (item.status === 'pending_approval' && item.submittedBy === currentUserName)
  function startEdit(item: AgendaItem) {
    setEditId(item.id)
    setDraft({ title: item.title, description: item.description, presenter: item.presenter, durationMinutes: item.durationMinutes, category: item.category, slideLink: item.slideLink ?? '' })
  }
  function saveEdit() {
    if (!editId || !draft.title.trim()) return
    onEdit?.(editId, { ...draft, title: draft.title.trim(), durationMinutes: Math.max(1, Number(draft.durationMinutes) || 1), slideLink: draft.slideLink.trim() || undefined })
    setEditId(null)
  }

  const field: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '6px 8px', fontSize: 12, width: '100%', boxSizing: 'border-box', color: 'var(--text)' }

  // Called as a function, not rendered as a component, so inputs keep focus while typing.
  function renderRow(item: AgendaItem, idx: number) {
    if (editId === item.id) {
      return (
        <div key={item.id} style={{ background: 'var(--surface)', border: '1px solid var(--accent-light)', borderRadius: 'var(--r-md)', padding: 12, marginBottom: 8, display: 'grid', gap: 8 }}>
          <input aria-label="Title" style={field} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="Title" autoFocus />
          <textarea aria-label="Description" style={{ ...field, resize: 'vertical' }} rows={2} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="Description" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
            <input aria-label="Presenter" style={field} value={draft.presenter} onChange={e => setDraft({ ...draft, presenter: e.target.value })} placeholder="Presenter" />
            <input aria-label="Minutes" type="number" min={1} style={field} value={draft.durationMinutes} onChange={e => setDraft({ ...draft, durationMinutes: Number(e.target.value) })} />
            <select aria-label="Category" style={field} value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value as AgendaItem['category'] })}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <input aria-label="Slides link" style={field} value={draft.slideLink} onChange={e => setDraft({ ...draft, slideLink: e.target.value })} placeholder="Slides link (optional)" />
          </div>
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button onClick={() => setEditId(null)} style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)', padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}>Cancel</button>
            <button onClick={saveEdit} disabled={!draft.title.trim()} style={{ background: 'var(--accent-fill)', border: 'none', borderRadius: 'var(--r-sm)', color: '#fff', padding: '5px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>Save</button>
          </div>
        </div>
      )
    }
    return (
      <div
        key={item.id}
        draggable={isPiOrAdmin && item.status === 'approved'}
        onDragStart={() => setDragging(idx)}
        onDragOver={e => { e.preventDefault() }}
        onDrop={() => {
          // dragging/idx index the approved list; the stored agenda also holds pending and rejected items.
          if (dragging !== null && dragging !== idx && approved[dragging] && approved[idx]) {
            onReorder(meeting.agenda.findIndex(a => a.id === approved[dragging].id), meeting.agenda.findIndex(a => a.id === approved[idx].id))
          }
          setDragging(null)
        }}
        style={{
          background: dragging === idx ? 'var(--surface2)' : 'var(--surface)',
          border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '12px 14px', marginBottom: 8,
          cursor: isPiOrAdmin && item.status === 'approved' ? 'grab' : 'default',
          transition: 'box-shadow 0.1s',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          {isPiOrAdmin && item.status === 'approved' && (
            <span style={{ color: 'var(--text-muted)', fontSize: 16, marginTop: 2, userSelect: 'none' }}>⠿</span>
          )}
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4, alignItems: 'center' }}>
              <span style={{ background: catColor[item.category] + '22', color: catColor[item.category], fontSize: 10, padding: '1px 6px', borderRadius: 3, fontWeight: 600 }}>
                {catLabel[item.category]}
              </span>
              <AgendaStatusBadge status={item.status} />
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}><EmojiIcon glyph="⏱" /> {item.durationMinutes} min</span>
            </div>
            <div style={{ color: 'var(--text)', fontSize: 13, fontWeight: 600, marginBottom: 2 }}>
              {item.order > 0 && <span style={{ color: 'var(--text-muted)', marginRight: 4 }}>{item.order}.</span>}
              {item.title}
            </div>
            {item.description && <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 4 }}>{item.description}</div>}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}><EmojiIcon glyph="👤" /> {item.presenter} <span style={{ color: 'var(--text-muted)' }}>({item.presenterRole})</span></span>
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>Submitted by {item.submittedBy}</span>
              {item.slideLink && <a href={item.slideLink} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} style={{ color: 'var(--accent)', fontSize: 11 }}><EmojiIcon glyph="🔗" /> Slides</a>}
            </div>
            {item.piNotes && <div style={{ marginTop: 6, padding: '6px 10px', background: 'var(--warn-bg)', borderRadius: 'var(--r-sm)', color: 'var(--warn-text)', fontSize: 12 }}><EmojiIcon glyph="💬" /> PI: {item.piNotes}</div>}
          </div>
          {canChange(item) && (onEdit || onDelete) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
              {onEdit && <button onClick={() => startEdit(item)} style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)', padding: '4px 10px', cursor: 'pointer', fontSize: 12 }}>✎ Edit</button>}
              {onDelete && <button onClick={() => { if (window.confirm(`Remove "${item.title}" from the agenda?`)) onDelete(item.id) }} style={{ background: 'var(--bad-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--bad-text)', padding: '4px 10px', cursor: 'pointer', fontSize: 12 }}><EmojiIcon glyph="🗑" /></button>}
            </div>
          )}
          {isPiOrAdmin && item.status === 'pending_approval' && (
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button onClick={() => onApprove(item.id)} style={{ background: 'var(--ok-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--ok-text)', padding: '5px 12px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>✓ Approve</button>
              <button onClick={() => setRejectTarget(item.id)} style={{ background: 'var(--bad-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--bad-text)', padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}>✕ Reject</button>
            </div>
          )}
        </div>
        {rejectTarget === item.id && (
          <div style={{ marginTop: 10, padding: '10px 12px', background: 'var(--warn-bg)', border: '1px solid #fed7aa', borderRadius: 'var(--r-md)' }}>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} placeholder="Optional reason for rejection..."
              rows={2} style={{ width: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '6px 8px', fontSize: 12, resize: 'vertical', boxSizing: 'border-box' }} />
            <div style={{ display: 'flex', gap: 6, marginTop: 6, justifyContent: 'flex-end' }}>
              <button onClick={() => { setRejectTarget(null); setRejectReason('') }} style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)', padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}>Cancel</button>
              <button onClick={() => { onReject(item.id, rejectReason || undefined); setRejectTarget(null); setRejectReason('') }}
                style={{ background: '#ef4444', border: 'none', borderRadius: 'var(--r-sm)', color: '#fff', padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}>Confirm Reject</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div>
      {/* Time budget */}
      <div style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '10px 14px', marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 12, fontWeight: 600 }}>AGENDA TIME BUDGET</span>
          <span style={{ color: totalMins > scheduledMins ? 'var(--bad-text)' : 'var(--ok-text)', fontSize: 12, fontWeight: 700 }}>{totalMins}/{scheduledMins} min</span>
        </div>
        <div style={{ height: 6, background: 'var(--surface3)', borderRadius: 3, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${Math.min((totalMins / scheduledMins) * 100, 100)}%`, background: totalMins > scheduledMins ? '#ef4444' : 'var(--accent-fill)', borderRadius: 3, transition: 'width 0.3s' }} />
        </div>
        {totalMins > scheduledMins && <div style={{ color: 'var(--bad-text)', fontSize: 11, marginTop: 4 }}><EmojiIcon glyph="⚠" /> Agenda exceeds meeting duration by {totalMins - scheduledMins} min</div>}
      </div>

      {/* Pending approval (PI sees first) */}
      {pending.length > 0 && isPiOrAdmin && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: 'var(--warn-text)', fontSize: 12, fontWeight: 700, marginBottom: 8, padding: '6px 10px', background: 'var(--warn-bg)', borderRadius: 'var(--r-sm)' }}>
            <EmojiIcon glyph="⏳" /> {pending.length} item{pending.length > 1 ? 's' : ''} awaiting your approval
          </div>
          {pending.map((item, i) => renderRow(item, i))}
        </div>
      )}

      {/* Approved agenda */}
      <div style={{ color: 'var(--text-muted)', fontSize: 12, fontWeight: 700, marginBottom: 8 }}>APPROVED AGENDA</div>
      {approved.length === 0
        ? <div style={{ color: 'var(--text-muted)', fontSize: 13, textAlign: 'center', padding: '24px', background: 'var(--surface2)', borderRadius: 'var(--r-md)' }}>No approved agenda items yet</div>
        : approved.map((item, i) => renderRow(item, i))
      }

      {/* Rejected */}
      {rejected.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 12, fontWeight: 700, marginBottom: 8 }}>REJECTED / NOT INCLUDED</div>
          {rejected.map((item, i) => renderRow(item, i))}
        </div>
      )}
    </div>
  )
}
