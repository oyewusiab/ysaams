import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bell,
  Check,
  CheckCheck,
  ClipboardCheck,
  Clock,
  ExternalLink,
  RefreshCw,
  X
} from 'lucide-react'
import { DuplicateApprovalRequest, UserNotification } from '../../types/database'
import { participantDuplicateService } from '../../services/participantDuplicateService'
import { supabase } from '../../lib/supabase'
import { env } from '../../lib/env'
import { formatLagosTimestampDisplay } from '../../lib/timezone'

export interface NotificationCenterProps {
  userId: string
  canApproveDuplicateRequests: boolean
  onOpenApprovalRequest: (requestId?: string) => void
}

function formatRequestTypeLabel(raw?: string | null): string {
  if (!raw) return 'Duplicate Reconciliation'
  switch (raw) {
    case 'unit_clerk':
      return 'Unit Duplicate Reconciliation'
    case 'cross_unit':
      return 'Cross-Unit Duplicate Escalation'
    case 'stake_escalation':
      return 'Stake Duplicate Reconciliation Escalation'
    default:
      return raw.replace(/_/g, ' ')
  }
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  userId,
  canApproveDuplicateRequests,
  onOpenApprovalRequest
}) => {
  const [notifications, setNotifications] = useState<UserNotification[]>([])
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [markingId, setMarkingId] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState(false)
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all')

  const containerRef = useRef<HTMLDivElement>(null)
  const instanceIdRef = useRef(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  )

  const loadNotificationsAndQueue = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    try {
      const [notifRows, approvalRows] = await Promise.all([
        participantDuplicateService.listUserNotifications().catch(() => [] as UserNotification[]),
        canApproveDuplicateRequests
          ? participantDuplicateService
              .listDuplicateApprovalRequests()
              .catch(() => [] as DuplicateApprovalRequest[])
          : Promise.resolve([] as DuplicateApprovalRequest[])
      ])

      // Strict client-side defense-in-depth: only render notifications belonging to this user
      const owned = (Array.isArray(notifRows) ? notifRows : []).filter(
        (n) => !n.recipient_user_id || n.recipient_user_id === userId
      )
      setNotifications(owned)

      const actionablePending = (Array.isArray(approvalRows) ? approvalRows : []).filter(
        (r) =>
          r.status === 'pending' &&
          r.requested_by !== userId &&
          r.can_approve !== false
      ).length
      setPendingApprovalCount(actionablePending)
    } finally {
      setLoading(false)
    }
  }, [userId, canApproveDuplicateRequests])

  useEffect(() => {
    let mounted = true
    void loadNotificationsAndQueue()

    const handleCustomUpdate = () => {
      if (mounted) void loadNotificationsAndQueue()
    }
    const handleVisibility = () => {
      if (mounted && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void loadNotificationsAndQueue()
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('ysaams:notifications-updated', handleCustomUpdate)
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }

    // Optional Realtime subscription on user_notifications scoped to this user
    let channel: any = null
    const canSubscribeRealtime =
      typeof supabase?.channel === 'function' &&
      (env.isConfigured ||
        Boolean((supabase.channel as any)?._isMockFunction) ||
        Boolean((supabase.channel as any)?.mock))
    if (canSubscribeRealtime) {
      try {
        channel = supabase
          .channel(`user-notifications-${userId}-${instanceIdRef.current}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'user_notifications',
              filter: `recipient_user_id=eq.${userId}`
            },
            () => {
              if (mounted) void loadNotificationsAndQueue()
            }
          )
          .subscribe()
      } catch {
        // Non-blocking fallback to polling
      }
    }

    const interval = setInterval(() => {
      if (!mounted) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void loadNotificationsAndQueue()
    }, 30000)

    return () => {
      mounted = false
      clearInterval(interval)
      if (typeof window !== 'undefined') {
        window.removeEventListener('ysaams:notifications-updated', handleCustomUpdate)
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
      if (channel && typeof supabase?.removeChannel === 'function') {
        try {
          supabase.removeChannel(channel)
        } catch {
          // Non-blocking cleanup
        }
      }
    }
  }, [userId, loadNotificationsAndQueue])

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!isOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  const unreadCount = notifications.filter((n) => !n.is_read).length
  const visibleNotifications =
    filterMode === 'unread' ? notifications.filter((n) => !n.is_read) : notifications

  const handleMarkRead = async (notif: UserNotification) => {
    if (notif.is_read) return
    setMarkingId(notif.id)
    try {
      await participantDuplicateService.markUserNotificationRead(notif.id)
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notif.id
            ? { ...item, is_read: true, read_at: new Date().toISOString() }
            : item
        )
      )
    } catch {
      // Non-blocking; will resync on next load
    } finally {
      setMarkingId(null)
    }
  }

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return
    setMarkingAll(true)
    try {
      await participantDuplicateService.markAllUserNotificationsRead()
      const nowIso = new Date().toISOString()
      setNotifications((prev) =>
        prev.map((item) => (item.is_read ? item : { ...item, is_read: true, read_at: nowIso }))
      )
    } catch {
      // Non-blocking
    } finally {
      setMarkingAll(false)
    }
  }

  const handleOpenNotification = async (notif: UserNotification) => {
    if (!notif.is_read) {
      await handleMarkRead(notif)
    }
    const requestId =
      (typeof notif.metadata?.request_id === 'string' && notif.metadata.request_id) ||
      (notif.entity_type === 'participant_duplicate_approval_request' && notif.entity_id) ||
      undefined
    setIsOpen(false)
    onOpenApprovalRequest(requestId || undefined)
  }

  return (
    <div ref={containerRef} className="relative flex items-center gap-2">
      {canApproveDuplicateRequests && (
        <button
          type="button"
          onClick={() => onOpenApprovalRequest()}
          data-testid="header-pending-approvals-btn"
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
            pendingApprovalCount > 0
              ? 'bg-amber-950/70 border-amber-600/70 text-amber-200 hover:bg-amber-900/70'
              : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
          }`}
          title="Open Pending Approvals workspace"
        >
          <ClipboardCheck className="w-3.5 h-3.5 text-amber-400" />
          <span>Pending Approvals</span>
          <span
            data-testid="header-pending-approvals-count"
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono ${
              pendingApprovalCount > 0
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {pendingApprovalCount}
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          const next = !isOpen
          setIsOpen(next)
          if (next) void loadNotificationsAndQueue()
        }}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={isOpen}
        aria-haspopup="true"
        data-testid="notification-bell-btn"
        className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-semibold transition cursor-pointer"
      >
        <Bell className={`w-4 h-4 ${unreadCount > 0 ? 'text-emerald-400' : 'text-slate-400'}`} />
        <span className="hidden sm:inline">Notifications</span>
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="min-w-5 h-5 px-1 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-extrabold font-mono inline-flex items-center justify-center"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="region"
          aria-label="Leadership Notifications"
          data-testid="notification-panel"
          className="absolute right-0 top-full mt-2 w-[360px] max-w-[92vw] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl z-50 overflow-hidden text-xs"
        >
          <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-white flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-emerald-400" />
                <span>Notifications</span>
                {unreadCount > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-700 text-emerald-300 font-mono">
                    {unreadCount} unread
                  </span>
                )}
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadNotificationsAndQueue()}
                disabled={loading}
                aria-label="Refresh notifications"
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close notifications"
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="px-4 py-2 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  filterMode === 'unread'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Unread ({unreadCount})
              </button>
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={markingAll}
                className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold disabled:opacity-50 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-800">
            {visibleNotifications.length === 0 ? (
              <div className="p-6 text-center text-slate-400">
                {filterMode === 'unread'
                  ? 'No unread notifications.'
                  : 'You have no notifications yet.'}
              </div>
            ) : (
              visibleNotifications.map((notif) => {
                const meta = notif.metadata || {}
                const requestTypeLabel =
                  meta.request_type_label || formatRequestTypeLabel(meta.request_type)
                const requesterName = meta.requested_by_name || meta.reviewed_by_name || null
                const requesterRole = meta.requested_by_role
                  ? String(meta.requested_by_role).replace(/_/g, ' ')
                  : null
                const unitLabel = meta.unit_name || null
                const submittedDate = meta.submitted_at || notif.created_at
                const shortDescription = meta.short_description || notif.message
                const actionRequired =
                  meta.action_required ||
                  (notif.notification_type === 'duplicate_approval_requested'
                    ? 'Review and approve or reject this request.'
                    : null)

                return (
                  <div
                    key={notif.id}
                    data-testid={`notification-item-${notif.id}`}
                    className={`p-3.5 space-y-1.5 transition ${
                      notif.is_read ? 'bg-slate-900/50 text-slate-400' : 'bg-slate-900 text-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {!notif.is_read && (
                          <span
                            className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                            aria-label="Unread notification"
                          />
                        )}
                        <span className="font-bold text-white truncate">{notif.title}</span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-indigo-300 shrink-0">
                        {requestTypeLabel}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-300 leading-relaxed">
                      {shortDescription}
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
                      {requesterName && (
                        <span>
                          Leader: <strong className="text-slate-200">{requesterName}</strong>
                          {requesterRole ? ` (${requesterRole})` : ''}
                        </span>
                      )}
                      {unitLabel && (
                        <span>
                          Unit: <strong className="text-slate-200">{unitLabel}</strong>
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatLagosTimestampDisplay(submittedDate)}
                      </span>
                    </div>

                    {actionRequired && (
                      <div className="text-[10px] font-semibold text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-lg px-2 py-1">
                        Action Required: {actionRequired}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenNotification(notif)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        <span>Open Request</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>

                      {!notif.is_read && (
                        <button
                          type="button"
                          disabled={markingId === notif.id}
                          onClick={() => void handleMarkRead(notif)}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Mark read</span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {canApproveDuplicateRequests && (
            <div className="px-4 py-2.5 bg-slate-950 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  onOpenApprovalRequest()
                }}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>Go to Pending Approvals Workspace</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
