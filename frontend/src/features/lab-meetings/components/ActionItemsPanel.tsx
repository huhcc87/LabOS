import EmojiIcon from '../../../components/EmojiIcon';
import React, { useState } from 'react'
import type { ActionItem, ActionItemStatus } from '../types/meeting.types'
import { ActionStatusBadge, PriorityBadge } from './MeetingBadges'
import { getPriorityColor } from '../utils/meetingUtils'
import ActionItemForm from './ActionItemForm'

interface Props {
  items: ActionItem[]
  isPiOrAdmin: boolean
  isManagerOrAbove: boolean
  currentUserName: string
  onUpdateStatus: (id: string, status: ActionItemStatus) => void
  onDelete: (id: string) => void
  /** Meetings a new item can be filed under. */
  meetings: Array<{ id: string; title: string }>
  people: string[]
  onAdd: (item: Omit<ActionItem, 'id' | 'createdAt' | 'status'>) => void
  onEdit: (id: string, patch: Partial<ActionItem>) => void
}

export default function ActionItemsPanel({ items, isPiOrAdmin, isManagerOrAbove, currentUserName, onUpdateStatus, onDelete, meetings, people, onAdd, onEdit }: Props) {
  const [filter, setFilter] = useState<'all' | ActionItemStatus>('all')
  const [filterAssignee, setFilterAssignee] = useState<'all' | 'mine'>('all')
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const canAdd = isPiOrAdmin || isManagerOrAbove

  const filtered = items.filter(i => {
    if (filter !== 'all' && i.status !== filter) return false
    if (filterAssignee === 'mine' && i.assignedToName !== currentUserName) return false
    return true
  })

  const counts = items.reduce((acc, i) => { acc[i.status] = (acc[i.status] || 0) + 1; return acc }, {} as Record<string, number>)
  const overdue = items.filter(i => i.status === 'overdue').length
  const open = items.filter(i => i.status === 'open' || i.status === 'in_progress').length
  const done = items.filter(i => i.status === 'completed').length
  const completion = items.length > 0 ? Math.round((done / items.length) * 100) : 0

  return (
    <div>
      {/* Summary row */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        {[
          { label: 'Open', count: open, color: '#f59e0b' },
          { label: 'Done', count: done, color: '#22c55e' },
          { label: 'Overdue', count: overdue, color: '#ef4444' },
          { label: 'Completion', count: `${completion}%`, color: '#6366f1' },
        ].map(s => (
          <div key={s.label} style={{ flex: 1, minWidth: 80, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '10px 14px', textAlign: 'center' }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.count}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        {(['all', 'open', 'in_progress', 'completed', 'overdue', 'cancelled'] as const).map(s => (
          <button key={s} onClick={() => setFilter(s)} style={{
            background: filter === s ? 'var(--accent-fill)' : 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)',
            color: filter === s ? '#fff' : '#64748b', padding: '5px 12px', cursor: 'pointer', fontSize: 12, fontWeight: filter === s ? 600 : 400,
          }}>
            {s === 'all' ? `All (${items.length})` : `${s.replace('_', ' ')} (${counts[s] || 0})`}
          </button>
        ))}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          {(['all', 'mine'] as const).map(a => (
            <button key={a} onClick={() => setFilterAssignee(a)} style={{
              background: filterAssignee === a ? 'var(--accent-light)' : 'transparent', border: '1px solid var(--border)',
              borderRadius: 'var(--r-sm)', color: filterAssignee === a ? 'var(--accent)' : 'var(--text-muted)', padding: '5px 10px', cursor: 'pointer', fontSize: 12,
            }}>
              {a === 'all' ? 'All members' : 'My items'}
            </button>
          ))}
        </div>
      </div>

      {canAdd && !adding && (
        <button onClick={() => { setAdding(true); setEditingId(null) }} style={{ background: 'var(--accent-fill)', border: 'none', borderRadius: 'var(--r-sm)', color: '#fff', padding: '7px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, marginBottom: 14 }}>
          + New action item
        </button>
      )}
      {adding && (
        <ActionItemForm meetings={meetings} people={people} currentUserName={currentUserName}
          onSubmit={d => { onAdd(d); setAdding(false) }} onCancel={() => setAdding(false)} />
      )}

      {/* Items */}
      {filtered.length === 0
        ? <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)', background: 'var(--surface2)', borderRadius: 'var(--r-md)' }}>No action items match your filter</div>
        : filtered.map(item => {
          const isOverdue = item.status === 'overdue' || (item.status !== 'completed' && item.status !== 'cancelled' && new Date(item.dueDate) < new Date())
          const canEdit = isPiOrAdmin || isManagerOrAbove || item.assignedToName === currentUserName
          const dueDate = new Date(item.dueDate)
          const daysUntilDue = Math.ceil((dueDate.getTime() - Date.now()) / 86400000)

          if (editingId === item.id) {
            return (
              <ActionItemForm key={item.id} meetings={meetings} people={people} currentUserName={currentUserName} editItem={item}
                onSubmit={d => { onEdit(item.id, { title: d.title, description: d.description, assignedTo: d.assignedTo, assignedToName: d.assignedToName, dueDate: d.dueDate, priority: d.priority, notes: d.notes }); setEditingId(null) }}
                onCancel={() => setEditingId(null)} />
            )
          }

          return (
            <div key={item.id} style={{
              background: 'var(--surface)', border: `1px solid ${isOverdue && item.status !== 'completed' ? '#fecaca' : 'var(--border)'}`,
              borderLeft: `4px solid ${getPriorityColor(item.priority)}`,
              borderRadius: 'var(--r-md)', padding: '12px 14px', marginBottom: 10,
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                    <ActionStatusBadge status={item.status} />
                    <PriorityBadge priority={item.priority} />
                    {isOverdue && item.status !== 'completed' && <span style={{ color: 'var(--bad-text)', fontSize: 11, fontWeight: 700 }}>OVERDUE</span>}
                  </div>
                  <div style={{ color: 'var(--text)', fontSize: 14, fontWeight: 600, marginBottom: 4,
                    textDecoration: item.status === 'completed' ? 'line-through' : 'none' }}>
                    {item.title}
                  </div>
                  {item.description && <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 6 }}>{item.description}</div>}
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}><EmojiIcon glyph="👤" /> {item.assignedToName} <span style={{ color: 'var(--text-muted)' }}>({item.assignedToRole})</span></span>
                    <span style={{ color: isOverdue && item.status !== 'completed' ? 'var(--bad-text)' : 'var(--text-muted)', fontSize: 12, fontWeight: isOverdue ? 700 : 400 }}>
                      <EmojiIcon glyph="📅" /> Due: {dueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      {item.status !== 'completed' && item.status !== 'cancelled' && (
                        <span> ({daysUntilDue < 0 ? `${Math.abs(daysUntilDue)}d overdue` : daysUntilDue === 0 ? 'today' : `${daysUntilDue}d left`})</span>
                      )}
                    </span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}><EmojiIcon glyph="📋" /> {item.meetingTitle}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>by {item.assignedBy}</span>
                  </div>
                  {item.notes && <div style={{ marginTop: 6, color: 'var(--text-muted)', fontSize: 12, fontStyle: 'italic' }}>Note: {item.notes}</div>}
                  {item.completedAt && <div style={{ color: 'var(--ok-text)', fontSize: 11, marginTop: 4 }}>✓ Completed {new Date(item.completedAt).toLocaleDateString()}</div>}
                </div>
                {canEdit && item.status !== 'cancelled' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
                    {item.status !== 'completed' && (
                      <button onClick={() => onUpdateStatus(item.id, 'completed')}
                        style={{ background: 'var(--ok-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--ok-text)', padding: '5px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                        ✓ Done
                      </button>
                    )}
                    {item.status === 'open' && (
                      <button onClick={() => onUpdateStatus(item.id, 'in_progress')}
                        style={{ background: 'var(--info-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--accent)', padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
                        <EmojiIcon glyph="▶" /> Start
                      </button>
                    )}
                    <button onClick={() => { setEditingId(item.id); setAdding(false) }}
                      style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)', padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
                      ✎ Edit
                    </button>
                    {isPiOrAdmin && (
                      <button onClick={() => onDelete(item.id)}
                        style={{ background: 'var(--bad-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--bad-text)', padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        })
      }
    </div>
  )
}
