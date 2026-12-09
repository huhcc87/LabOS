import EmojiIcon from '../../../components/EmojiIcon';
import React, { useEffect, useState } from 'react'
import type { Meeting, AgendaItem, ActionItem, AttendanceStatus, ActionItemStatus, ProgressReport } from '../types/meeting.types'
import { MeetingTypeBadge, MeetingStatusBadge } from './MeetingBadges'
import { formatMeetingDate, formatTime, formatMeetingDuration } from '../utils/meetingUtils'
import AgendaBuilder from './AgendaBuilder'
import AgendaItemForm from './AgendaItemForm'
import AttendanceSheet from './AttendanceSheet'
import MinutesEditor from './MinutesEditor'
import ProgressReportPanel from './ProgressReportPanel'
import ActionItemsPanel from './ActionItemsPanel'
import MeetingShare from './MeetingShare'

type DrawerTab = 'agenda' | 'attendance' | 'actions' | 'progress' | 'minutes'

interface Props {
  meeting: Meeting | null
  onClose: () => void
  isPiOrAdmin: boolean
  isManagerOrAbove: boolean
  currentUserName: string
  currentUserRole: string
  onApproveAgenda: (itemId: string) => void
  onRejectAgenda: (itemId: string, reason?: string) => void
  onReorderAgenda: (from: number, to: number) => void
  onAddAgendaItem: (item: Omit<AgendaItem, 'id' | 'meetingId' | 'submittedAt'>) => void
  onMarkAttendance: (userId: string, status: AttendanceStatus) => void
  onSaveMinutes: (text: string) => void
  onPublishMinutes: () => void
  onUpdateActionStatus: (id: string, status: ActionItemStatus) => void
  onDeleteAction: (id: string) => void
  meetingActionItems: ActionItem[]
  onSubmitProgressReport: (report: Omit<ProgressReport, 'id' | 'meetingId' | 'submittedAt' | 'status'>) => void
  onAcknowledgeReport: (reportId: string, comment: string) => void
  onEditAgenda?: (itemId: string, patch: Partial<AgendaItem>) => void
  onDeleteAgenda?: (itemId: string) => void
  onAddAttendee?: (name: string) => void
  onRemoveAttendee?: (userId: string) => void
  onAddActionItem: (item: Omit<ActionItem, 'id' | 'createdAt' | 'status'>) => void
  onEditActionItem: (id: string, patch: Partial<ActionItem>) => void
  onRemindNow?: () => void
  onEdit?: () => void
  onDelete?: () => void
  onCancel?: () => void
  onStartVideoCall?: () => void
}

export default function MeetingDetailDrawer({
  meeting: m, onClose, isPiOrAdmin, isManagerOrAbove, currentUserName, currentUserRole,
  onApproveAgenda, onRejectAgenda, onReorderAgenda, onAddAgendaItem,
  onMarkAttendance, onSaveMinutes, onPublishMinutes,
  onUpdateActionStatus, onDeleteAction, meetingActionItems,
  onSubmitProgressReport, onAcknowledgeReport,
  onEditAgenda, onDeleteAgenda, onAddAttendee, onRemoveAttendee, onAddActionItem, onEditActionItem, onRemindNow,
  onEdit, onDelete, onCancel, onStartVideoCall,
}: Props) {
  const [tab, setTab] = useState<DrawerTab>('agenda')
  const [showAgendaForm, setShowAgendaForm] = useState(false)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [onClose])

  useEffect(() => { if (m) setTab('agenda') }, [m?.id])

  const TABS: { key: DrawerTab; label: string; icon: string; show: boolean }[] = [
    { key: 'agenda', label: 'Agenda', icon: '📋', show: true },
    { key: 'attendance', label: 'Attendance', icon: '👥', show: true },
    { key: 'actions', label: 'Actions', icon: '✓', show: true },
    { key: 'progress', label: 'Reports', icon: '📊', show: true },
    { key: 'minutes', label: 'Minutes', icon: '📝', show: true },
  ]

  const pendingCount = m?.agenda.filter(a => a.status === 'pending_approval').length || 0
  const overdueActions = meetingActionItems.filter(a => a.status === 'overdue').length

  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: '#00000077', zIndex: 100, opacity: m ? 1 : 0, pointerEvents: m ? 'auto' : 'none', transition: 'opacity 0.3s' }} />
      <div style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(760px, 98vw)',
        background: 'var(--surface)', borderLeft: '1px solid var(--border)', zIndex: 101, overflowY: 'auto',
        transform: m ? 'translateX(0)' : 'translateX(100%)', transition: 'transform 0.3s cubic-bezier(0.4,0,0.2,1)',
        boxShadow: '-8px 0 32px rgba(0,0,0,0.1)',
        display: 'flex', flexDirection: 'column',
      }}>
        {m && (
          <>
            {/* Sticky header */}
            <div style={{ position: 'sticky', top: 0, background: 'var(--surface)', borderBottom: '1px solid var(--border)', padding: '16px 20px', zIndex: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                    <MeetingTypeBadge type={m.type} />
                    <MeetingStatusBadge status={m.status} />
                    {isPiOrAdmin && pendingCount > 0 && (
                      <span style={{ background: 'var(--warn-bg)', color: 'var(--warn-text)', fontSize: 11, padding: '2px 8px', borderRadius: 'var(--r-xs)', fontWeight: 700 }}>
                        <EmojiIcon glyph="⏳" /> {pendingCount} pending approval
                      </span>
                    )}
                    {overdueActions > 0 && (
                      <span style={{ background: 'var(--bad-bg)', color: 'var(--bad-text)', fontSize: 11, padding: '2px 8px', borderRadius: 'var(--r-xs)', fontWeight: 700 }}>
                        <EmojiIcon glyph="⚠" /> {overdueActions} overdue
                      </span>
                    )}
                  </div>
                  <h2 style={{ color: 'var(--text)', fontSize: 17, fontWeight: 800, margin: 0, lineHeight: 1.3 }}>{m.title}</h2>
                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 5 }}>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}><EmojiIcon glyph="📅" /> {formatMeetingDate(m.scheduledAt)}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}><EmojiIcon glyph="🕐" /> {formatTime(m.scheduledAt)} – {formatTime(m.endTime)} ({formatMeetingDuration(m.scheduledAt, m.endTime)})</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}><EmojiIcon glyph="📍" /> {m.location}</span>
                  </div>
                  {m.status !== 'cancelled' && m.status !== 'completed' && <MeetingShare meeting={m} />}
                  {/* Video Meeting Buttons */}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    {/* Join LabOS Video Call */}
                    {onStartVideoCall && (
                      <button
                        onClick={onStartVideoCall}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 6,
                          background: 'var(--accent-fill)',
                          color: '#fff', fontSize: 13, fontWeight: 700,
                          padding: '8px 16px', borderRadius: 'var(--r-md)', border: 'none', cursor: 'pointer',
                          boxShadow: '0 2px 8px color-mix(in srgb, var(--accent) 30%, transparent)',
                        }}
                      >
                        <EmojiIcon glyph="🎥" /> Join LabOS Video Call
                      </button>
                    )}
                    {/* External Zoom Link */}
                    {m.zoomLink && (
                      <a
                        href={m.zoomLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 6,
                          background: '#22c55e', color: '#fff', fontSize: 13, fontWeight: 700,
                          padding: '8px 16px', borderRadius: 'var(--r-md)', textDecoration: 'none',
                          boxShadow: '0 2px 8px rgba(34,197,94,0.3)',
                        }}
                      >
                        <EmojiIcon glyph="🔗" /> Join External Link
                      </a>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end', flexShrink: 0 }}>
                  <button onClick={onClose} style={{ background: 'var(--surface2)', border: 'none', borderRadius: 'var(--r-md)', color: 'var(--text-muted)', padding: '8px 12px', cursor: 'pointer', fontSize: 16 }}>✕</button>
                  {/* Admin controls */}
                  {isPiOrAdmin && m.status !== 'cancelled' && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {onRemindNow && m.status === 'scheduled' && (
                        <button onClick={onRemindNow} title="Send a reminder to attendees now" style={{ background: 'var(--accent-light)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--accent)', padding: '6px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                          <EmojiIcon glyph="🔔" /> Remind now
                        </button>
                      )}
                      {onEdit && (
                        <button onClick={onEdit} style={{ background: 'var(--accent-fill)', border: 'none', borderRadius: 'var(--r-sm)', color: '#fff', padding: '6px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                          Edit
                        </button>
                      )}
                      {onCancel && m.status === 'scheduled' && (
                        <button onClick={onCancel} style={{ background: 'var(--warn-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--warn-text)', padding: '6px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                          Cancel
                        </button>
                      )}
                      {onDelete && (
                        <button onClick={onDelete} style={{ background: 'var(--bad-bg)', border: 'none', borderRadius: 'var(--r-sm)', color: 'var(--bad-text)', padding: '6px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                          Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Tabs */}
              <div style={{ display: 'flex', gap: 2, marginTop: 14, background: 'var(--surface2)', borderRadius: 'var(--r-md)', padding: 4 }}>
                {TABS.filter(t => t.show).map(t => (
                  <button key={t.key} onClick={() => setTab(t.key)} style={{
                    flex: 1, background: tab === t.key ? 'var(--surface)' : 'transparent',
                    border: 'none', borderRadius: 'var(--r-sm)', color: tab === t.key ? 'var(--text)' : 'var(--text-muted)',
                    padding: '7px 8px', cursor: 'pointer', fontSize: 12, fontWeight: tab === t.key ? 700 : 400,
                    boxShadow: tab === t.key ? '0 1px 4px rgba(0,0,0,0.08)' : 'none', transition: 'all 0.15s',
                  }}>
                    <EmojiIcon glyph={t.icon} /> {t.label}
                    {t.key === 'agenda' && isPiOrAdmin && pendingCount > 0 && (
                      <span style={{ marginLeft: 4, background: '#f59e0b', color: '#fff', fontSize: 10, padding: '1px 5px', borderRadius: 'var(--r-lg)' }}>{pendingCount}</span>
                    )}
                    {t.key === 'actions' && overdueActions > 0 && (
                      <span style={{ marginLeft: 4, background: '#ef4444', color: '#fff', fontSize: 10, padding: '1px 5px', borderRadius: 'var(--r-lg)' }}>{overdueActions}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Body */}
            <div style={{ padding: '20px', flex: 1 }}>
              {tab === 'agenda' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>{m.agenda.filter(a => a.status === 'approved').length} approved · {m.agenda.filter(a => a.status === 'pending_approval').length} pending</div>
                    <button onClick={() => setShowAgendaForm(true)} style={{ background: 'var(--accent-fill)', border: 'none', borderRadius: 'var(--r-md)', color: '#fff', padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                      + Submit Topic
                    </button>
                  </div>
                  {showAgendaForm && (
                    <div style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg)', padding: 16, marginBottom: 16 }}>
                      <AgendaItemForm
                        meetingTitle={m.title}
                        currentUserName={currentUserName}
                        currentUserRole={currentUserRole}
                        onSubmit={(data) => {
                          onAddAgendaItem({
                            ...data, presenterRole: currentUserRole, order: m.agenda.length + 1,
                            status: isPiOrAdmin ? 'approved' : 'pending_approval',
                            submittedBy: currentUserName, submittedByRole: currentUserRole,
                            ...(isPiOrAdmin ? { approvedBy: currentUserName, approvedAt: new Date().toISOString() } : {}),
                          })
                          setShowAgendaForm(false)
                        }}
                        onCancel={() => setShowAgendaForm(false)}
                      />
                    </div>
                  )}
                  <AgendaBuilder meeting={m} isPiOrAdmin={isPiOrAdmin} onApprove={onApproveAgenda} onReject={onRejectAgenda} onReorder={onReorderAgenda}
                    currentUserName={currentUserName} onEdit={onEditAgenda} onDelete={onDeleteAgenda} />
                </div>
              )}

              {tab === 'attendance' && (
                <AttendanceSheet meeting={m} isPiOrAdmin={isPiOrAdmin} isManagerOrAbove={isManagerOrAbove} onMark={onMarkAttendance} onAdd={onAddAttendee} onRemove={onRemoveAttendee} />
              )}

              {tab === 'actions' && (
                <ActionItemsPanel
                  items={meetingActionItems} isPiOrAdmin={isPiOrAdmin} isManagerOrAbove={isManagerOrAbove}
                  currentUserName={currentUserName}
                  onUpdateStatus={onUpdateActionStatus} onDelete={onDeleteAction}
                  meetings={[{ id: m.id, title: m.title }]} people={m.attendees.map(a => a.name)}
                  onAdd={onAddActionItem} onEdit={onEditActionItem}
                />
              )}

              {tab === 'progress' && (
                <ProgressReportPanel
                  reports={m.progressReports} isPiOrAdmin={isPiOrAdmin}
                  currentUserName={currentUserName} meetingTitle={m.title}
                  onSubmit={onSubmitProgressReport} onAcknowledge={onAcknowledgeReport}
                />
              )}

              {tab === 'minutes' && (
                <MinutesEditor meeting={m} isPiOrAdmin={isPiOrAdmin} onSave={onSaveMinutes} onPublish={onPublishMinutes} />
              )}
            </div>
          </>
        )}
      </div>
    </>
  )
}
