import EmojiIcon from '../../../components/EmojiIcon';
import React from 'react'
import type { Meeting } from '../types/meeting.types'
import { formatMeetingDate, formatTime, getDaysUntil, getMeetingTypeColor, getMeetingTypeIcon } from '../utils/meetingUtils'
import { MeetingTypeBadge } from './MeetingBadges'

interface Props {
  meeting: Meeting
  onClick: () => void
  onSubmitTopic: () => void
  onSubmitReport: () => void
  isPiOrAdmin: boolean
}

export default function NextMeetingBanner({ meeting: m, onClick, onSubmitTopic, onSubmitReport, isPiOrAdmin }: Props) {
  const days = getDaysUntil(m.scheduledAt)
  const color = getMeetingTypeColor(m.type)
  const approved = m.agenda.filter(a => a.status === 'approved')
  const pending = m.agenda.filter(a => a.status === 'pending_approval')

  return (
    <div style={{
      background: `linear-gradient(135deg, ${color}18 0%, #f8fafc 100%)`,
      border: `1px solid ${color}44`, borderLeft: `5px solid ${color}`,
      borderRadius: 'var(--r-xl)', padding: '18px 22px', marginBottom: 24,
      display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center',
    }}>
      <div style={{ flex: 1, minWidth: 240 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 22 }}><EmojiIcon glyph={getMeetingTypeIcon(m.type)} /></span>
          <span style={{ color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Next Meeting</span>
          <MeetingTypeBadge type={m.type} />
        </div>
        <h2 style={{ color: 'var(--text)', fontSize: 18, fontWeight: 800, margin: '0 0 6px' }}>{m.title}</h2>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 13 }}><EmojiIcon glyph="📅" /> {formatMeetingDate(m.scheduledAt)}</span>
          <span style={{ color: 'var(--text-muted)', fontSize: 13 }}><EmojiIcon glyph="🕐" /> {formatTime(m.scheduledAt)}</span>
          <span style={{ color: 'var(--text-muted)', fontSize: 13 }}><EmojiIcon glyph="📍" /> {m.location}</span>
          {m.zoomLink && <span style={{ color: color, fontSize: 13 }}><EmojiIcon glyph="🎥" /> Zoom available</span>}
        </div>
      </div>

      {/* Countdown */}
      <div style={{ textAlign: 'center', background: 'var(--surface)', border: `1px solid ${color}33`, borderRadius: 'var(--r-lg)', padding: '12px 20px' }}>
        <div style={{ fontSize: 32, fontWeight: 900, color: days <= 1 ? 'var(--bad-text)' : days <= 3 ? 'var(--warn-text)' : color, lineHeight: 1 }}>
          {days === 0 ? 'Today' : days === 1 ? '1' : days}
        </div>
        {days > 1 && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>days away</div>}
      </div>

      {/* Agenda quick view */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg)', padding: '12px 16px', minWidth: 180 }}>
        <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 600, marginBottom: 6 }}>AGENDA</div>
        {approved.slice(0, 3).map((a, i) => (
          <div key={a.id} style={{ color: 'var(--text)', fontSize: 12, padding: '2px 0', borderBottom: i < Math.min(approved.length, 3) - 1 ? '1px solid var(--border)' : 'none' }}>
            <span style={{ color: 'var(--text-muted)', marginRight: 4 }}>{a.order}.</span>{a.title.length > 38 ? a.title.slice(0, 38) + '…' : a.title}
          </div>
        ))}
        {approved.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>No agenda items yet</div>}
        {approved.length > 3 && <div style={{ color: 'var(--accent)', fontSize: 11, marginTop: 4 }}>+{approved.length - 3} more items</div>}
        {pending.length > 0 && isPiOrAdmin && (
          <div style={{ color: 'var(--warn-text)', fontSize: 11, marginTop: 4, fontWeight: 600 }}><EmojiIcon glyph="⏳" /> {pending.length} awaiting approval</div>
        )}
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <button onClick={onClick} style={{ background: color, border: 'none', borderRadius: 'var(--r-md)', color: '#fff', padding: '8px 16px', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          View Meeting
        </button>
        <button onClick={onSubmitTopic} style={{ background: 'var(--surface)', border: `1px solid ${color}`, borderRadius: 'var(--r-md)', color: color, padding: '8px 16px', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          + Add Agenda Topic
        </button>
        {!isPiOrAdmin && (
          <button onClick={onSubmitReport} style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', color: 'var(--text-muted)', padding: '8px 16px', cursor: 'pointer', fontSize: 13 }}>
            <EmojiIcon glyph="📊" /> Progress Report
          </button>
        )}
      </div>
    </div>
  )
}
