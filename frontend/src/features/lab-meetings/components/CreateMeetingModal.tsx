import EmojiIcon from '../../../components/EmojiIcon';
import React, { useState } from 'react'
import type { Meeting, MeetingType } from '../types/meeting.types'
import { getMeetingTypeIcon, getMeetingTypeLabel } from '../utils/meetingUtils'
import { DEFAULT_REMINDERS, REMINDER_OPTIONS } from '../hooks/useMeetings'

interface Props {
  currentUserName: string
  onSave: (data: Omit<Meeting, 'id' | 'createdAt' | 'updatedAt' | 'agenda' | 'attendees' | 'actionItems' | 'progressReports' | 'minutes' | 'minutesPublished'>, attendeeNames: string[]) => void
  onClose: () => void
  editMeeting?: Meeting | null
  /** Pre-fills a new meeting from a template. */
  template?: { name: string; type: MeetingType; duration: number; description: string } | null
}

const TYPES: MeetingType[] = ['weekly', 'journal_club', 'lab_retreat', 'one_on_one', 'progress_report', 'special']

export default function CreateMeetingModal({ currentUserName, onSave, onClose, editMeeting, template }: Props) {
  const isEditMode = !!editMeeting
  const now = new Date()
  const localDate = (d: Date | string) => {
    const date = typeof d === 'string' ? new Date(d) : d
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  const defaultStart = new Date(now.getTime() + 24 * 3600000)
  const defaultEnd = new Date(defaultStart.getTime() + (template && !editMeeting ? template.duration : 120) * 60000)

  const [form, setForm] = useState({
    title: editMeeting?.title || template?.name || '',
    type: (editMeeting?.type || template?.type || 'weekly') as MeetingType,
    location: editMeeting?.location || '',
    zoomLink: editMeeting?.zoomLink || '',
    scheduledAt: editMeeting ? localDate(editMeeting.scheduledAt) : localDate(defaultStart),
    endTime: editMeeting ? localDate(editMeeting.endTime) : localDate(defaultEnd),
    description: editMeeting?.description || template?.description || '',
    isRecurring: editMeeting?.isRecurring || false,
    recurringPattern: (editMeeting?.recurringPattern || 'weekly') as 'weekly' | 'biweekly' | 'monthly',
    selectedAttendees: editMeeting?.attendees?.map(a => a.name) || (currentUserName ? [currentUserName] : []),
    tags: editMeeting?.tags?.join(', ') || '',
    reminders: editMeeting?.reminders ?? DEFAULT_REMINDERS,
  })
  const [error, setError] = useState('')
  const [newAttendee, setNewAttendee] = useState('')

  function set(key: string, value: unknown) { setForm(f => ({ ...f, [key]: value })) }

  function toggleAttendee(name: string) {
    setForm(f => ({
      ...f,
      selectedAttendees: f.selectedAttendees.includes(name) ? f.selectedAttendees.filter(n => n !== name) : [...f.selectedAttendees, name],
    }))
  }

  function handleSave() {
    if (!form.title.trim()) { setError('Meeting title is required'); return }
    if (!form.location.trim()) { setError('Location is required'); return }
    if (!form.scheduledAt || !form.endTime) { setError('Start and end time required'); return }
    if (new Date(form.scheduledAt) >= new Date(form.endTime)) { setError('End time must be after start time'); return }

    onSave({
      title: form.title.trim(),
      type: form.type,
      scheduledAt: new Date(form.scheduledAt).toISOString(),
      endTime: new Date(form.endTime).toISOString(),
      location: form.location.trim(),
      zoomLink: form.zoomLink.trim() || undefined,
      status: 'scheduled',
      organizer: currentUserName,
      organizerRole: 'pi',
      description: form.description.trim(),
      isRecurring: form.isRecurring,
      recurringPattern: form.isRecurring ? form.recurringPattern : undefined,
      tags: form.tags.split(',').map(t => t.trim()).filter(Boolean),
      reminders: form.reminders,
    }, form.selectedAttendees)
  }

  const inp: React.CSSProperties = {
    background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)',
    color: 'var(--text)', padding: '8px 10px', fontSize: 13, outline: 'none', width: '100%', boxSizing: 'border-box',
  }
  const lbl: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }

  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: '#00000066', zIndex: 200 }} />
      <div style={{
        position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
        background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-xl)', width: 'min(660px, 95vw)',
        maxHeight: '90vh', overflowY: 'auto', zIndex: 201, boxShadow: '0 24px 64px rgba(0,0,0,0.15)',
      }}>
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ color: 'var(--text)', fontSize: 17, fontWeight: 800, margin: 0 }}>
            {isEditMode ? <><EmojiIcon glyph="✏️" />{" Edit Meeting"}</> : <><EmojiIcon glyph="📅" />{" Schedule New Meeting"}</>}
          </h2>
          <button onClick={onClose} style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)', padding: '6px 10px', cursor: 'pointer', fontSize: 16 }}>✕</button>
        </div>
        <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Meeting type */}
          <div>
            <label style={lbl}>Meeting Type *</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {TYPES.map(t => (
                <button key={t} onClick={() => set('type', t)} style={{
                  background: form.type === t ? 'var(--accent-fill)' : 'var(--surface2)', border: 'none', borderRadius: 'var(--r-md)',
                  color: form.type === t ? '#fff' : '#64748b', padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: form.type === t ? 700 : 400,
                }}>
                  <EmojiIcon glyph={getMeetingTypeIcon(t)} /> {getMeetingTypeLabel(t)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label style={lbl}>Meeting Title *</label>
            <input style={inp} value={form.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Weekly Lab Meeting — Week 15" />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={lbl}>Start Date & Time *</label>
              <input type="datetime-local" style={inp} value={form.scheduledAt} onChange={e => set('scheduledAt', e.target.value)} />
            </div>
            <div>
              <label style={lbl}>End Date & Time *</label>
              <input type="datetime-local" style={inp} value={form.endTime} onChange={e => set('endTime', e.target.value)} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={lbl}>Location *</label>
              <input style={inp} value={form.location} onChange={e => set('location', e.target.value)} placeholder="Conference Room B / Zoom" />
            </div>
            <div>
              <label style={lbl}>Other video link (optional)</label>
              <input style={inp} value={form.zoomLink} onChange={e => set('zoomLink', e.target.value)} placeholder="https://zoom.us/j/..." />
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>A LabOS video call link is created automatically when you save. Open the meeting afterwards to copy it or send it by email or WhatsApp.</p>

          <div>
            <label style={lbl}>Description</label>
            <textarea style={{ ...inp, resize: 'vertical' as const }} rows={2} value={form.description} onChange={e => set('description', e.target.value)} placeholder="Brief description of this meeting's purpose..." />
          </div>

          {/* Recurring */}
          <div style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '12px 14px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={form.isRecurring} onChange={e => set('isRecurring', e.target.checked)} style={{ accentColor: 'var(--accent)', width: 16, height: 16 }} />
              <span style={{ color: 'var(--text)', fontSize: 13, fontWeight: 600 }}><EmojiIcon glyph="🔁" /> Recurring meeting</span>
            </label>
            {form.isRecurring && (
              <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                {(['weekly', 'biweekly', 'monthly'] as const).map(p => (
                  <button key={p} onClick={() => set('recurringPattern', p)} style={{
                    background: form.recurringPattern === p ? 'var(--accent-fill)' : 'var(--surface)', border: `1px solid ${form.recurringPattern === p ? 'var(--accent-fill)' : 'var(--border)'}`,
                    borderRadius: 'var(--r-sm)', color: form.recurringPattern === p ? '#fff' : '#64748b', padding: '5px 12px', cursor: 'pointer', fontSize: 12,
                  }}>{p.charAt(0).toUpperCase() + p.slice(1)}</button>
                ))}
              </div>
            )}
          </div>

          {/* Attendees */}
          <div>
            <label style={lbl}>Attendees</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              {form.selectedAttendees.length === 0 && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No attendees yet. Type a name below.</span>}
              {form.selectedAttendees.map(m => (
                <button key={m} onClick={() => toggleAttendee(m)} style={{
                  background: form.selectedAttendees.includes(m) ? 'var(--accent-light)' : 'var(--surface2)',
                  border: `1px solid ${form.selectedAttendees.includes(m) ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 20, color: form.selectedAttendees.includes(m) ? 'var(--accent)' : 'var(--text-muted)',
                  padding: '4px 12px', cursor: 'pointer', fontSize: 12,
                }}>
                  {form.selectedAttendees.includes(m) ? '✓ ' : ''}{m}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input style={inp} value={newAttendee} onChange={e => setNewAttendee(e.target.value)} placeholder="Add an attendee by name"
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); const n = newAttendee.trim(); if (n && !form.selectedAttendees.includes(n)) toggleAttendee(n); setNewAttendee('') } }} />
              <button type="button" onClick={() => { const n = newAttendee.trim(); if (n && !form.selectedAttendees.includes(n)) toggleAttendee(n); setNewAttendee('') }}
                style={{ border: '1px solid var(--border)', background: 'var(--surface2)', borderRadius: 'var(--r-md)', padding: '0 14px', cursor: 'pointer' }}>Add</button>
            </div>
          </div>

          <div>
            <label style={lbl}><EmojiIcon glyph="🔔" /> Remind attendees</label>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {REMINDER_OPTIONS.map(o => (
                <label key={o.minutes} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--text)', cursor: 'pointer' }}>
                  <input type="checkbox" style={{ accentColor: 'var(--accent)' }} checked={form.reminders.includes(o.minutes)}
                    onChange={e => set('reminders', e.target.checked ? [...form.reminders, o.minutes] : form.reminders.filter(x => x !== o.minutes))} />
                  {o.label}
                </label>
              ))}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Sent to the organizer and listed attendees (everyone if none are listed) in the notification bell.</div>
          </div>

          <div>
            <label style={lbl}>Tags (comma-separated)</label>
            <input style={inp} value={form.tags} onChange={e => set('tags', e.target.value)} placeholder="weekly, immunology, RNA-seq..." />
          </div>

          {error && <div style={{ color: 'var(--bad-text)', fontSize: 13, background: 'var(--bad-bg)', padding: '8px 12px', borderRadius: 'var(--r-sm)' }}>{error}</div>}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 4 }}>
            <button onClick={onClose} style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)', padding: '9px 18px', cursor: 'pointer', fontSize: 13 }}>Cancel</button>
            <button onClick={handleSave} style={{ background: 'var(--accent-fill)', border: 'none', borderRadius: 'var(--r-sm)', color: '#fff', padding: '9px 22px', cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
              {isEditMode ? <><EmojiIcon glyph="💾" />{" Save Changes"}</> : <><EmojiIcon glyph="📅" />{" Schedule Meeting"}</>}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
