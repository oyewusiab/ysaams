/**
 * ============================================================================
 * YSA Attendance Management System (YSA AMS)
 * Module: Executive Leadership Dashboard View (/la/dashboard)
 * Stake: Abeokuta, Nigeria, Obantoko Stake
 * ============================================================================
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Users,
  UserCheck,
  Calendar,
  Award,
  BarChart3,
  Building2,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Radio,
  ArrowUpRight,
  RefreshCw,
  BookOpen,
  ClipboardCheck,
  UserCog,
  FileText,
  Compass,
  Info,
  ChevronRight,
  Layers,
  Play,
  SlidersHorizontal
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import {
  ActivitySession,
  LeadershipRoute,
  ReportsLaunchRequest
} from '../../types/database'
import {
  executiveDashboardService,
  DashboardPeriodType,
  DashboardPeriodFilter,
  ExecutiveDashboardDataset,
  DashboardKpiComparison,
  DashboardUnitEngagementRow,
  DashboardOperationalAlert,
  EXECUTIVE_DASHBOARD_METRIC_DICTIONARY
} from '../../services/executiveDashboardService'
import {
  formatLagosDateDisplay,
  formatLagosTimestampDisplay,
  getLagosDate,
  getLagosGreeting
} from '../../lib/timezone'
import { humanizeErrorMessage } from '../../lib/errorUtils'
import { formatIdentityTitle } from '../../lib/identityTitle'
import { participantDuplicateService } from '../../services/participantDuplicateService'

export interface ExecutiveDashboardViewProps {
  onNavigateSubpath: (subpath: LeadershipRoute) => void
  onOpenReportWithOptions: (options: Omit<ReportsLaunchRequest, 'nonce'>) => void
  onOpenLiveMonitor?: (sessionId: string) => void
  fallbackSessions?: ActivitySession[]
  initialDataset?: ExecutiveDashboardDataset | null
}

const PERIOD_OPTIONS: readonly { id: DashboardPeriodType; label: string; shortLabel: string }[] = [
  { id: 'today', label: 'Today', shortLabel: 'Today' },
  { id: 'last_7_days', label: 'Last 7 days', shortLabel: '7 Days' },
  { id: 'last_30_days', label: 'Last 30 days', shortLabel: '30 Days' },
  { id: 'this_month', label: 'This month', shortLabel: 'This Month' },
  { id: 'previous_month', label: 'Previous month', shortLabel: 'Prev Month' },
  { id: 'this_year', label: 'This year', shortLabel: 'This Year' },
  { id: 'custom_range', label: 'Custom date range', shortLabel: 'Custom' }
] as const

const MiniSparkline: React.FC<{ values: number[]; colorClass?: string }> = ({
  values,
  colorClass = 'text-emerald-500'
}) => {
  if (!values || values.length < 2) return null
  const max = Math.max(1, ...values)
  const min = Math.min(0, ...values)
  const range = Math.max(1, max - min)
  const width = 76
  const height = 22
  const points = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * (width - 4) + 2
      const y = height - 3 - ((v - min) / range) * (height - 6)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`overflow-visible shrink-0 ${colorClass}`}
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  )
}

const ComparisonBadge: React.FC<{ comparison: DashboardKpiComparison }> = ({ comparison }) => {
  if (comparison.direction === 'unavailable') {
    return (
      <span className="inline-flex items-center text-[11px] text-slate-400">
        {comparison.comparisonLabel}
      </span>
    )
  }

  if (comparison.direction === 'up') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
        <TrendingUp className="w-3.5 h-3.5 shrink-0" />
        <span>
          {comparison.deltaPercentage !== null
            ? `+${comparison.deltaPercentage}%`
            : `+${comparison.deltaValue}`}
        </span>
        <span className="text-slate-400 font-normal">{comparison.comparisonLabel}</span>
      </span>
    )
  }

  if (comparison.direction === 'down') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-400">
        <TrendingDown className="w-3.5 h-3.5 shrink-0" />
        <span>
          {comparison.deltaPercentage !== null
            ? `${comparison.deltaPercentage}%`
            : `${comparison.deltaValue}`}
        </span>
        <span className="text-slate-400 font-normal">{comparison.comparisonLabel}</span>
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
      <Minus className="w-3 h-3 shrink-0" />
      <span>No change ({comparison.comparisonLabel})</span>
    </span>
  )
}

export const ExecutiveDashboardView: React.FC<ExecutiveDashboardViewProps> = ({
  onNavigateSubpath,
  onOpenReportWithOptions,
  onOpenLiveMonitor,
  initialDataset = null
}) => {
  const {
    user,
    roles,
    isStakeLeader,
    isStakePresident,
    isStakeWideAuthorizedYsaLeader,
    hasStakeWideReadAccess,
    canManageActivities,
    canManageMembers,
    canRecordManualAttendance,
    canAccessGatheringPlace,
    canAccessStakeUnits,
    canApproveDuplicateRequests,
    reportUnitFilter
  } = useAuth()

  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0)

  useEffect(() => {
    if (!canApproveDuplicateRequests || !user?.id) {
      setPendingApprovalsCount(0)
      return
    }
    let mounted = true
    const loadPending = async () => {
      try {
        const list = await participantDuplicateService.listDuplicateApprovalRequests()
        if (!mounted) return
        const actionable = (Array.isArray(list) ? list : []).filter(
          (r) =>
            r.status === 'pending' &&
            r.requested_by !== user.id &&
            r.can_approve !== false
        ).length
        setPendingApprovalsCount(actionable)
      } catch {
        // Non-blocking
      }
    }
    void loadPending()
    const onRefresh = () => void loadPending()
    if (typeof window !== 'undefined') {
      window.addEventListener('ysaams:notifications-updated', onRefresh)
    }
    return () => {
      mounted = false
      if (typeof window !== 'undefined') {
        window.removeEventListener('ysaams:notifications-updated', onRefresh)
      }
    }
  }, [canApproveDuplicateRequests, user?.id])

  const [periodFilter, setPeriodFilter] = useState<DashboardPeriodFilter>(() => ({
    periodType: 'this_month',
    customStartDate: getLagosDate(),
    customEndDate: getLagosDate()
  }))

  const [dataset, setDataset] = useState<ExecutiveDashboardDataset | null>(initialDataset)
  const [isLoading, setIsLoading] = useState<boolean>(!initialDataset)
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [trendMetricMode, setTrendMetricMode] = useState<'both' | 'records' | 'unique'>('both')
  const [unitGroupTab, setUnitGroupTab] = useState<'all' | 'wards' | 'branches'>('all')
  const [opsTab, setOpsTab] = useState<'active' | 'upcoming' | 'closed' | 'attention'>('active')
  const [showMetricDictionary, setShowMetricDictionary] = useState<boolean>(false)

  const loadDashboard = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setIsRefreshing(true)
      } else {
        setIsLoading(true)
      }
      setErrorMsg(null)

      try {
        const res = await executiveDashboardService.fetchExecutiveDashboardData({
          periodFilter,
          authorizedUnitIds: reportUnitFilter,
          hasStakeWideReadAccess,
          forceRefresh
        })
        setDataset(res)

        // Default Session Operations tab to the most actionable bucket
        if (res.sessionOperations.activeSessions.length > 0) {
          setOpsTab('active')
        } else if (res.sessionOperations.upcomingScheduledSessions.length > 0) {
          setOpsTab('upcoming')
        } else if (res.sessionOperations.sessionsRequiringAttention.length > 0) {
          setOpsTab('attention')
        } else {
          setOpsTab('closed')
        }
      } catch (err: any) {
        setErrorMsg(
          humanizeErrorMessage(
            err,
            'Unable to retrieve live dashboard metrics. Please check your connection and try again.'
          )
        )
      } finally {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    },
    [periodFilter, reportUnitFilter, hasStakeWideReadAccess]
  )

  useEffect(() => {
    void loadDashboard(false)
  }, [loadDashboard])

  const greeting = useMemo(() => getLagosGreeting(), [])
  const roleTitle = useMemo(
    () =>
      executiveDashboardService.formatRoleDisplayTitle(
        roles,
        isStakePresident,
        isStakeWideAuthorizedYsaLeader
      ),
    [roles, isStakePresident, isStakeWideAuthorizedYsaLeader]
  )

  const handleAlertAction = (alert: DashboardOperationalAlert) => {
    const target = alert.actionTarget
    if (!target) return

    if (target.route === 'reports') {
      onOpenReportWithOptions({
        section: target.reportSection || 'standard',
        adjustmentsSubtab: target.adjustmentsSubtab,
        selectedUnitIds: target.unitId ? [target.unitId] : undefined,
        selectedActivityIds: target.activityId ? [target.activityId] : undefined,
        selectedSessionIds: target.sessionId ? [target.sessionId] : undefined,
        periodType: periodFilter.periodType,
        startDate: dataset?.period.startDate,
        endDate: dataset?.period.endDate
      })
      return
    }
    onNavigateSubpath(target.route)
  }

  const handleUnitDrillDown = (unit: DashboardUnitEngagementRow) => {
    onOpenReportWithOptions({
      section: 'standard',
      selectedUnitIds: [unit.unitId],
      periodType: periodFilter.periodType,
      startDate: dataset?.period.startDate,
      endDate: dataset?.period.endDate
    })
  }

  const handleActivityDrillDown = (activityId: string) => {
    onOpenReportWithOptions({
      section: 'standard',
      selectedActivityIds: [activityId],
      periodType: periodFilter.periodType,
      startDate: dataset?.period.startDate,
      endDate: dataset?.period.endDate
    })
  }

  const handleSessionDrillDown = (sessionId: string) => {
    onOpenReportWithOptions({
      section: 'standard',
      selectedSessionIds: [sessionId],
      periodType: 'all_time'
    })
  }

  const maxTrendValue = useMemo(() => {
    if (!dataset || dataset.trend.length === 0) return 1
    return Math.max(
      1,
      ...dataset.trend.map((t) => Math.max(t.totalRecords, t.uniqueAttendees))
    )
  }, [dataset])

  const maxUnitRecords = useMemo(() => {
    if (!dataset || dataset.unitEngagement.allUnits.length === 0) return 1
    return Math.max(
      1,
      ...dataset.unitEngagement.allUnits.map((u) => u.totalAttendanceRecords)
    )
  }, [dataset])

  const maxActivityRecords = useMemo(() => {
    if (!dataset || dataset.activityPerformance.length === 0) return 1
    return Math.max(
      1,
      ...dataset.activityPerformance.map((a) => a.totalAttendanceRecords)
    )
  }, [dataset])

  return (
    <div className="space-y-6" data-testid="executive-dashboard-view">
      {/* =====================================================================
          SECTION A: WELCOME & CONTEXT HEADER + REPORTING PERIOD SELECTOR
         ===================================================================== */}
      <section
        aria-label="Executive Welcome and Reporting Context"
        className="bg-slate-950 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xs"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-950 text-emerald-300 border border-emerald-800"
                data-testid="dashboard-role-badge"
              >
                <span>{roleTitle}</span>
              </span>
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-slate-900 text-slate-300 border border-slate-800"
                data-testid="dashboard-scope-badge"
              >
                <Building2 className="w-3 h-3 text-emerald-400" />
                <span>
                  Scope:{' '}
                  <strong className="font-semibold text-white">
                    {dataset?.scope.scopeLabel ||
                      (hasStakeWideReadAccess
                        ? 'Stake-Wide (All 8 Units)'
                        : (user?.unitAssignments || [])
                            .map((assignment) => assignment.unitName)
                            .filter((unitName): unitName is string => Boolean(unitName))
                            .join(', ') || 'No Assigned Ward or Branch')}
                  </strong>
                </span>
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-slate-400 bg-slate-900 border border-slate-800 font-mono">
                <Clock className="w-3 h-3 text-emerald-400" />
                <span>Africa/Lagos (WAT)</span>
              </span>
            </div>

            <h1
              className="text-xl sm:text-2xl font-bold text-white tracking-tight"
              data-testid="dashboard-greeting-heading"
            >
              {greeting}, {formatIdentityTitle(user?.fullName, roles)}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Here&apos;s what&apos;s happening across your YSA activities and participation.
            </p>
          </div>

          {/* Right Context Controls: Last Updated, Dictionary Toggle, Refresh */}
          <div className="flex flex-wrap items-center gap-2 self-start lg:self-center">
            {dataset?.lastUpdatedIso && !errorMsg && (
              <span
                className="text-[11px] text-slate-400 bg-slate-900 border border-slate-800 px-2.5 py-1.5 rounded-xl flex items-center gap-1.5"
                data-testid="dashboard-last-updated"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>
                  Updated {formatLagosDateDisplay(getLagosDate(dataset.lastUpdatedIso))} at{' '}
                  {formatLagosTimestampDisplay(dataset.lastUpdatedIso)}
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowMetricDictionary((prev) => !prev)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 inline-flex items-center gap-1.5 transition cursor-pointer"
              aria-expanded={showMetricDictionary}
              data-testid="toggle-metric-dictionary-btn"
            >
              <Info className="w-3.5 h-3.5 text-emerald-400" />
              <span>Metric Definitions</span>
            </button>

            <button
              type="button"
              onClick={() => loadDashboard(true)}
              disabled={isLoading || isRefreshing}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white inline-flex items-center gap-1.5 transition cursor-pointer shadow-xs"
              aria-label="Refresh dashboard data"
              data-testid="dashboard-refresh-btn"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading || isRefreshing ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Reporting Period Selector Bar */}
        <div className="mt-5 pt-4 border-t border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Reporting Period:
            </span>
            <span
              className="text-xs font-semibold text-emerald-400"
              data-testid="dashboard-active-period-label"
            >
              {dataset?.period.periodLabel || 'This Month'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Reporting period selector">
            {PERIOD_OPTIONS.map((opt) => {
              const isSelected = periodFilter.periodType === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setPeriodFilter((prev) => ({
                      ...prev,
                      periodType: opt.id
                    }))
                  }
                  data-testid={`period-btn-${opt.id}`}
                  aria-pressed={isSelected}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Custom Date Range Inputs */}
        {periodFilter.periodType === 'custom_range' && (
          <div
            className="mt-3 pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-3"
            data-testid="custom-date-range-bar"
          >
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="dashboard-custom-start" className="text-slate-400 font-medium">
                Start Date (WAT):
              </label>
              <input
                id="dashboard-custom-start"
                type="date"
                value={periodFilter.customStartDate || ''}
                onChange={(e) =>
                  setPeriodFilter((prev) => ({ ...prev, customStartDate: e.target.value }))
                }
                className="px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="dashboard-custom-end" className="text-slate-400 font-medium">
                End Date (WAT):
              </label>
              <input
                id="dashboard-custom-end"
                type="date"
                value={periodFilter.customEndDate || ''}
                onChange={(e) =>
                  setPeriodFilter((prev) => ({ ...prev, customEndDate: e.target.value }))
                }
                className="px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white"
              />
            </div>
          </div>
        )}

        {/* Collapsible Metric Dictionary Panel */}
        {showMetricDictionary && (
          <div
            className="mt-4 pt-4 border-t border-slate-800 space-y-2.5"
            data-testid="metric-dictionary-panel"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Authoritative Metric Dictionary &amp; Calculation Rules
              </h3>
              <span className="text-[11px] text-slate-400">
                Registered members ≠ active participants • Check-ins ≠ unique people
              </span>
            </div>
            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-xs text-left text-slate-300">
                <thead className="bg-slate-900 uppercase text-[10px] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Metric</th>
                    <th className="px-3 py-2">Authoritative Source</th>
                    <th className="px-3 py-2">Verified Calculation</th>
                    <th className="px-3 py-2">Date Scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {EXECUTIVE_DASHBOARD_METRIC_DICTIONARY.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-3 py-2 font-semibold text-white whitespace-nowrap">
                        {entry.metric}
                      </td>
                      <td className="px-3 py-2 text-slate-400">{entry.authoritativeSource}</td>
                      <td className="px-3 py-2 text-slate-300">{entry.calculation}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            entry.dateScope === 'Current snapshot'
                              ? 'bg-slate-800 text-slate-300'
                              : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                          }`}
                        >
                          {entry.dateScope}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Live Active Session Banner (When a session is currently active in progress) */}
      {dataset && dataset.sessionOperations.activeSessions.length > 0 && (
        <div
          className="p-4 rounded-2xl bg-emerald-950/80 border border-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs"
          data-testid="active-session-live-banner"
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-900/70 text-emerald-300 rounded-xl border border-emerald-700/60">
              <Radio className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase font-bold text-emerald-300 tracking-wider">
                  Live Session in Progress ({dataset.sessionOperations.activeSessions.length})
                </span>
                <span className="text-[11px] font-mono text-emerald-400">
                  {dataset.sessionOperations.activeSessions[0].attendanceCount} check-in
                  {dataset.sessionOperations.activeSessions[0].attendanceCount === 1 ? '' : 's'}
                </span>
              </div>
              <h2 className="text-sm font-bold text-white mt-0.5">
                {dataset.sessionOperations.activeSessions[0].sessionTitle} •{' '}
                {dataset.sessionOperations.activeSessions[0].formattedDate} (
                {dataset.sessionOperations.activeSessions[0].startTime} WAT)
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {canRecordManualAttendance && (
              <button
                type="button"
                onClick={() => onNavigateSubpath('attendance')}
                className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
              >
                Manual Check-In
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const firstActive = dataset.sessionOperations.activeSessions[0]
                if (onOpenLiveMonitor) {
                  onOpenLiveMonitor(firstActive.id)
                } else {
                  onNavigateSubpath('activities')
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Open Live Monitor</span>
            </button>
          </div>
        </div>
      )}

      {/* Pending Approvals Callout for Authorized Approvers */}
      {canApproveDuplicateRequests && pendingApprovalsCount > 0 && (
        <div
          className="p-4 rounded-2xl bg-amber-950/60 border border-amber-700/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs"
          data-testid="dashboard-pending-approvals-banner"
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-900/70 text-amber-300 rounded-xl border border-amber-700/60">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-amber-300 tracking-wider">
                Approval Action Required
              </span>
              <h2 className="text-sm font-bold text-white mt-0.5">
                {pendingApprovalsCount} pending duplicate reconciliation{' '}
                {pendingApprovalsCount === 1 ? 'request awaits' : 'requests await'} your review
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenReportWithOptions({
                section: 'adjustments',
                adjustmentsSubtab: 'reconciliation',
                reconciliationTab: 'pending'
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>Review Pending Approvals</span>
          </button>
        </div>
      )}

      {/* Error State (Never silently replaces failed queries with 0) */}
      {errorMsg && (
        <div
          role="alert"
          data-testid="dashboard-error-state"
          className="p-5 bg-red-950/70 border border-red-800 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-white">
                Dashboard Metrics Temporarily Unavailable
              </h3>
              <p className="text-xs text-red-200 mt-1">{errorMsg}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => loadDashboard(true)}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shrink-0 cursor-pointer"
          >
            Retry Loading
          </button>
        </div>
      )}

      {/* Loading Skeleton State */}
      {isLoading && !dataset && !errorMsg && (
        <div
          className="space-y-6"
          data-testid="dashboard-loading-skeleton"
          aria-busy="true"
          aria-label="Loading executive dashboard metrics"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="bg-slate-950 border border-slate-800 rounded-2xl p-4 h-32 animate-pulse flex flex-col justify-between"
              >
                <div className="h-3 w-24 bg-slate-800 rounded" />
                <div className="h-7 w-16 bg-slate-800 rounded" />
                <div className="h-2.5 w-32 bg-slate-800 rounded" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =====================================================================
          SECTION B: EXECUTIVE KPI CARDS (6 AUTHORITATIVE METRICS)
         ===================================================================== */}
      {dataset && !errorMsg && (
        <>
          <section aria-label="Executive Key Performance Indicators">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              {/* KPI 1: Registered YSAs (Current Snapshot) */}
              <div
                onClick={() => onNavigateSubpath('members')}
                className="bg-slate-950 border border-slate-800 hover:border-emerald-700/60 rounded-2xl p-4 flex flex-col justify-between transition cursor-pointer group"
                data-testid="kpi-card-registered-ysas"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Registered YSAs
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wider bg-slate-900 text-slate-400 border border-slate-800">
                    Snapshot
                  </span>
                </div>
                <div className="my-2">
                  <div
                    className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight"
                    data-testid="kpi-value-registered-ysas"
                  >
                    {dataset.kpis.registeredYsas.value.toLocaleString()}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Enrolled member census profiles
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-900 flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    Across {dataset.kpis.registeredYsas.activeUnitsCount} active unit
                    {dataset.kpis.registeredYsas.activeUnitsCount === 1 ? '' : 's'}
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 transition" />
                </div>
              </div>

              {/* KPI 2: Unique YSAs Reached (Selected Period) */}
              <div
                onClick={() =>
                  onOpenReportWithOptions({
                    section: 'standard',
                    periodType: periodFilter.periodType,
                    startDate: dataset.period.startDate,
                    endDate: dataset.period.endDate
                  })
                }
                className="bg-slate-950 border border-slate-800 hover:border-emerald-700/60 rounded-2xl p-4 flex flex-col justify-between transition cursor-pointer group"
                data-testid="kpi-card-unique-ysas"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Unique YSAs Reached
                  </span>
                  <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                </div>
                <div className="my-2 flex items-end justify-between gap-2">
                  <div>
                    <div
                      className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight"
                      data-testid="kpi-value-unique-ysas"
                    >
                      {dataset.kpis.uniqueYsasReached.value.toLocaleString()}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {dataset.kpis.uniqueYsasReached.memberAttendees} members •{' '}
                      {dataset.kpis.uniqueYsasReached.visitorAttendees} visitors
                    </p>
                  </div>
                  <MiniSparkline values={dataset.kpis.uniqueYsasReached.sparkline} />
                </div>
                <div className="pt-2 border-t border-slate-900">
                  <ComparisonBadge comparison={dataset.kpis.uniqueYsasReached.comparison} />
                </div>
              </div>

              {/* KPI 3: Total Attendance Records (Selected Period) */}
              <div
                onClick={() =>
                  onOpenReportWithOptions({
                    section: 'standard',
                    periodType: periodFilter.periodType,
                    startDate: dataset.period.startDate,
                    endDate: dataset.period.endDate
                  })
                }
                className="bg-slate-950 border border-slate-800 hover:border-emerald-700/60 rounded-2xl p-4 flex flex-col justify-between transition cursor-pointer group"
                data-testid="kpi-card-attendance-records"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Attendance Records
                  </span>
                  <ClipboardCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                </div>
                <div className="my-2 flex items-end justify-between gap-2">
                  <div>
                    <div
                      className="text-2xl sm:text-3xl font-extrabold text-emerald-400 tracking-tight"
                      data-testid="kpi-value-attendance-records"
                    >
                      {dataset.kpis.totalAttendanceRecords.value.toLocaleString()}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {dataset.kpis.totalAttendanceRecords.memberCheckIns} member •{' '}
                      {dataset.kpis.totalAttendanceRecords.visitorCheckIns} visitor check-ins
                    </p>
                  </div>
                  <MiniSparkline values={dataset.kpis.totalAttendanceRecords.sparkline} />
                </div>
                <div className="pt-2 border-t border-slate-900">
                  <ComparisonBadge comparison={dataset.kpis.totalAttendanceRecords.comparison} />
                </div>
              </div>

              {/* KPI 4: Sessions Held (Selected Period) */}
              <div
                onClick={() => onNavigateSubpath('activities')}
                className="bg-slate-950 border border-slate-800 hover:border-emerald-700/60 rounded-2xl p-4 flex flex-col justify-between transition cursor-pointer group"
                data-testid="kpi-card-sessions-held"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Sessions Held
                  </span>
                  <Calendar className="w-4 h-4 text-emerald-400 shrink-0" />
                </div>
                <div className="my-2">
                  <div
                    className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight"
                    data-testid="kpi-value-sessions-held"
                  >
                    {dataset.kpis.sessionsHeld.value.toLocaleString()}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {dataset.kpis.sessionsHeld.closedCount} closed •{' '}
                    {dataset.kpis.sessionsHeld.activeNowCount} active
                    {dataset.kpis.sessionsHeld.scheduledDraftCount > 0
                      ? ` • ${dataset.kpis.sessionsHeld.scheduledDraftCount} draft`
                      : ''}
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-900">
                  <ComparisonBadge comparison={dataset.kpis.sessionsHeld.comparison} />
                </div>
              </div>

              {/* KPI 5: Active Activities (Selected Period) */}
              <div
                onClick={() => onNavigateSubpath('activities')}
                className="bg-slate-950 border border-slate-800 hover:border-emerald-700/60 rounded-2xl p-4 flex flex-col justify-between transition cursor-pointer group"
                data-testid="kpi-card-active-activities"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Active Activities
                  </span>
                  <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
                </div>
                <div className="my-2">
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight"
                      data-testid="kpi-value-active-activities"
                    >
                      {dataset.kpis.activeActivities.value}
                    </span>
                    <span className="text-xs text-slate-400">
                      / {dataset.kpis.activeActivities.totalConfiguredActivities} configured
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Programmes with held sessions in period
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-900">
                  <ComparisonBadge comparison={dataset.kpis.activeActivities.comparison} />
                </div>
              </div>

              {/* KPI 6: Average Attendance per Held Session */}
              <div
                onClick={() =>
                  onOpenReportWithOptions({
                    section: 'standard',
                    periodType: periodFilter.periodType,
                    startDate: dataset.period.startDate,
                    endDate: dataset.period.endDate
                  })
                }
                className="bg-slate-950 border border-slate-800 hover:border-emerald-700/60 rounded-2xl p-4 flex flex-col justify-between transition cursor-pointer group"
                data-testid="kpi-card-average-attendance"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Avg / Held Session
                  </span>
                  <Award className="w-4 h-4 text-emerald-400 shrink-0" />
                </div>
                <div className="my-2">
                  <div
                    className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight"
                    data-testid="kpi-value-average-attendance"
                  >
                    {dataset.kpis.averageAttendancePerSession.value !== null
                      ? dataset.kpis.averageAttendancePerSession.value
                      : '—'}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {dataset.kpis.averageAttendancePerSession.heldSessionsDenominator > 0
                      ? `Check-ins ÷ ${dataset.kpis.averageAttendancePerSession.heldSessionsDenominator} held session${
                          dataset.kpis.averageAttendancePerSession.heldSessionsDenominator === 1
                            ? ''
                            : 's'
                        }`
                      : 'No held sessions in period'}
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-900">
                  <ComparisonBadge
                    comparison={dataset.kpis.averageAttendancePerSession.comparison}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* =====================================================================
              SECTION C & G: ATTENDANCE & ENGAGEMENT ANALYTICS + NEEDS ATTENTION
             ===================================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Section C: Attendance and Engagement Analytics (8 cols on desktop) */}
            <section
              aria-label="Attendance and Engagement Analytics"
              className="lg:col-span-8 bg-slate-950 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
              data-testid="dashboard-attendance-analytics-section"
            >
              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                        Attendance &amp; Engagement Trend
                      </h2>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-900 text-slate-300 border border-slate-800 capitalize">
                        {dataset.period.aggregationGranularity} aggregation
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Actual check-in records versus distinct unique attendees during{' '}
                      {dataset.period.periodLabel}
                    </p>
                  </div>

                  {/* Chart Legend & Mode Toggle */}
                  <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-xs self-start">
                    <button
                      type="button"
                      onClick={() => setTrendMetricMode('both')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        trendMetricMode === 'both'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Combined
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrendMetricMode('records')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        trendMetricMode === 'records'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Check-Ins
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrendMetricMode('unique')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        trendMetricMode === 'unique'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Unique People
                    </button>
                  </div>
                </div>

                {/* Legend */}
                <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-[11px] text-slate-400">
                  <div className="flex flex-wrap items-center gap-4">
                    {(trendMetricMode === 'both' || trendMetricMode === 'records') && (
                      <>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                          <span>Member Check-Ins ({dataset.kpis.totalAttendanceRecords.memberCheckIns})</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-teal-400" />
                          <span>Visitor Check-Ins ({dataset.kpis.totalAttendanceRecords.visitorCheckIns})</span>
                        </span>
                      </>
                    )}
                    {(trendMetricMode === 'both' || trendMetricMode === 'unique') && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-indigo-400" />
                        <span>Unique Attendees ({dataset.kpis.uniqueYsasReached.value})</span>
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">
                    {dataset.trend.length} active{' '}
                    {dataset.period.aggregationGranularity === 'daily'
                      ? 'day(s)'
                      : dataset.period.aggregationGranularity === 'weekly'
                      ? 'week(s)'
                      : 'month(s)'}{' '}
                    with held sessions
                  </span>
                </div>

                {/* Trend Bars / Empty State */}
                {dataset.trend.length > 0 ? (
                  <div className="space-y-3 pt-1 max-h-[340px] overflow-y-auto pr-1">
                    {dataset.trend.map((pt) => {
                      const memberPct = Math.round((pt.memberRecords / maxTrendValue) * 100)
                      const visitorPct = Math.round((pt.visitorRecords / maxTrendValue) * 100)
                      const uniquePct = Math.round((pt.uniqueAttendees / maxTrendValue) * 100)

                      return (
                        <div
                          key={pt.bucketKey}
                          className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/80 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-white">{pt.label}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-950 text-slate-400 border border-slate-800">
                                {pt.sessionsHeld} session{pt.sessionsHeld === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 font-mono text-[11px]">
                              {(trendMetricMode === 'both' || trendMetricMode === 'records') && (
                                <span className="text-emerald-400 font-bold">
                                  {pt.totalRecords} check-in{pt.totalRecords === 1 ? '' : 's'}
                                  <span className="text-slate-400 font-normal ml-1">
                                    ({pt.memberRecords}M / {pt.visitorRecords}V)
                                  </span>
                                </span>
                              )}
                              {(trendMetricMode === 'both' || trendMetricMode === 'unique') && (
                                <span className="text-indigo-300 font-semibold">
                                  {pt.uniqueAttendees} unique
                                </span>
                              )}
                            </div>
                          </div>

                          {(trendMetricMode === 'both' || trendMetricMode === 'records') && (
                            <div
                              className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden flex"
                              title={`Total check-ins: ${pt.totalRecords} (${pt.memberRecords} members, ${pt.visitorRecords} visitors)`}
                            >
                              <div
                                className="bg-emerald-500 h-full transition-all duration-300"
                                style={{
                                  width: `${pt.memberRecords > 0 ? Math.max(2, memberPct) : 0}%`
                                }}
                              />
                              <div
                                className="bg-teal-400 h-full transition-all duration-300"
                                style={{
                                  width: `${pt.visitorRecords > 0 ? Math.max(2, visitorPct) : 0}%`
                                }}
                              />
                            </div>
                          )}

                          {(trendMetricMode === 'both' || trendMetricMode === 'unique') && (
                            <div
                              className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden flex"
                              title={`Unique attendees: ${pt.uniqueAttendees}`}
                            >
                              <div
                                className="bg-indigo-400 h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${pt.uniqueAttendees > 0 ? Math.max(2, uniquePct) : 0}%`
                                }}
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div
                    className="py-12 px-4 text-center bg-slate-900/40 border border-slate-800/80 rounded-xl my-2"
                    data-testid="trend-empty-state"
                  >
                    <Calendar className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                    <h3 className="text-xs font-bold text-white">
                      No Held Sessions or Attendance Records in Selected Period
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-1 max-w-md mx-auto">
                      No active or closed sessions with check-in records were found for{' '}
                      <strong>{dataset.period.periodLabel}</strong>. Select a broader reporting
                      period above or schedule a new activity session.
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  Prior equivalent period ({dataset.period.previousPeriodLabel}):{' '}
                  <strong className="text-slate-200">
                    {dataset.kpis.totalAttendanceRecords.comparison.previousValue ?? 0} check-ins
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onOpenReportWithOptions({
                      section: 'standard',
                      periodType: periodFilter.periodType,
                      startDate: dataset.period.startDate,
                      endDate: dataset.period.endDate
                    })
                  }
                  className="text-emerald-400 hover:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Open Full Attendance Register</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>

            {/* Section G: Leadership Attention and Alerts ("Needs Attention") (4 cols on desktop) */}
            <section
              aria-label="Needs Attention"
              className="lg:col-span-4 bg-slate-950 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
              data-testid="dashboard-needs-attention-section"
            >
              <div>
                <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                      Needs Attention
                    </h2>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      dataset.alerts.length > 0
                        ? 'bg-amber-950 text-amber-300 border border-amber-800'
                        : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                    }`}
                    data-testid="needs-attention-count-badge"
                  >
                    {dataset.alerts.length}{' '}
                    {dataset.alerts.length === 1 ? 'item' : 'items'}
                  </span>
                </div>

                {dataset.alerts.length > 0 ? (
                  <div className="space-y-3 mt-4 max-h-[380px] overflow-y-auto pr-1">
                    {dataset.alerts.map((alert) => {
                      const badgeStyle =
                        alert.severity === 'attention'
                          ? 'bg-amber-950/90 border-amber-800/80 text-amber-300'
                          : alert.severity === 'governance'
                          ? 'bg-blue-950/90 border-blue-800/80 text-blue-300'
                          : 'bg-slate-900 border-slate-800 text-slate-300'

                      return (
                        <div
                          key={alert.id}
                          data-testid={`dashboard-alert-${alert.id}`}
                          className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-xs font-bold text-white leading-snug">
                              {alert.title}
                            </h3>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] uppercase font-bold border shrink-0 ${badgeStyle}`}
                            >
                              {alert.severity}
                            </span>
                          </div>

                          <div className="space-y-1 text-[11px] leading-relaxed">
                            <p className="text-slate-300">
                              <strong className="text-slate-200">What happened:</strong>{' '}
                              {alert.whatHappened}
                            </p>
                            <p className="text-slate-400">
                              <strong className="text-slate-300">Why it matters:</strong>{' '}
                              {alert.whyItMatters}
                            </p>
                          </div>

                          {alert.actionTarget && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => handleAlertAction(alert)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                              >
                                <span>{alert.availableActionLabel}</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div
                    className="py-12 px-4 text-center bg-slate-900/40 border border-slate-800/80 rounded-xl mt-4"
                    data-testid="needs-attention-clear-state"
                  >
                    <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                    <h3 className="text-xs font-bold text-white">
                      All Operational Checks Clear
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-1">
                      No overdue sessions, unscheduled programmes, or pending governance actions
                      require immediate attention.
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 text-[11px] text-slate-400">
                Alerts reflect verified information in your authorized scope.
              </div>
            </section>
          </div>

          {/* =====================================================================
              SECTION D & E: UNIT ENGAGEMENT OVERVIEW + PROGRAMME PERFORMANCE
             ===================================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Section D: Unit Engagement Overview (7 cols on desktop) */}
            <section
              aria-label="Unit Engagement Overview"
              className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
              data-testid="dashboard-unit-engagement-section"
            >
              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                        Unit Engagement Overview
                      </h2>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {hasStakeWideReadAccess
                        ? 'Comparative participation across Abeokuta Nigeria Obantoko Stake Wards & Branches'
                        : 'Participation metrics for your authorized unit scope'}
                    </p>
                  </div>

                  {/* Ward / Branch Filter Pill */}
                  <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-xs self-start">
                    <button
                      type="button"
                      onClick={() => setUnitGroupTab('all')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        unitGroupTab === 'all'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      All ({dataset.unitEngagement.allUnits.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnitGroupTab('wards')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        unitGroupTab === 'wards'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Wards ({dataset.unitEngagement.wards.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnitGroupTab('branches')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        unitGroupTab === 'branches'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Branches ({dataset.unitEngagement.branches.length})
                    </button>
                  </div>
                </div>

                {/* Unit Engagement Comparative Table & Bars */}
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-xs text-left text-slate-300">
                    <thead className="bg-slate-900/90 uppercase text-[10px] text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-3 py-2.5">Ward / Branch</th>
                        <th className="px-3 py-2.5 text-right" title="Current active member census snapshot">
                          Reg. YSAs
                          <span className="block text-[9px] font-normal text-slate-500 lowercase">
                            (snapshot)
                          </span>
                        </th>
                        <th className="px-3 py-2.5 text-right" title="Distinct people reached in selected period">
                          Unique Attendees
                        </th>
                        <th className="px-3 py-2.5 text-right" title="Total valid check-in records in selected period">
                          Check-Ins
                        </th>
                        <th className="px-3 py-2.5 text-right" title="Held sessions with >= 1 attendee from this unit">
                          Sessions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {(unitGroupTab === 'wards'
                        ? dataset.unitEngagement.wards
                        : unitGroupTab === 'branches'
                        ? dataset.unitEngagement.branches
                        : dataset.unitEngagement.allUnits
                      ).map((u) => {
                        const barPct = Math.round(
                          (u.totalAttendanceRecords / maxUnitRecords) * 100
                        )
                        return (
                          <tr
                            key={u.unitId}
                            onClick={() => handleUnitDrillDown(u)}
                            data-testid={`unit-engagement-row-${u.unitId}`}
                            className="hover:bg-slate-900/70 transition cursor-pointer group"
                          >
                            <td className="px-3 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-white group-hover:text-emerald-400 transition">
                                    {u.unitName}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9px] uppercase font-semibold ${
                                      u.unitType === 'ward'
                                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-800/80'
                                        : 'bg-slate-800 text-slate-300'
                                    }`}
                                  >
                                    {u.unitType}
                                  </span>
                                </div>
                                {u.totalAttendanceRecords === 0 && (
                                  <span className="text-[10px] text-slate-500">0 check-ins</span>
                                )}
                              </div>
                              <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden mt-1.5">
                                <div
                                  className="bg-emerald-500 h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${
                                      u.totalAttendanceRecords > 0 ? Math.max(3, barPct) : 0
                                    }%`
                                  }}
                                />
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                              {u.registeredYsas}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold text-white">
                              {u.uniqueAttendees}
                              {u.visitorAttendees > 0 && (
                                <span className="block text-[9px] text-teal-400 font-normal">
                                  incl. {u.visitorAttendees} vis
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-400">
                              {u.totalAttendanceRecords}
                              {u.totalAttendanceRecords > 0 && (
                                <span className="block text-[9px] text-slate-400 font-normal">
                                  {u.shareOfPeriodAttendancePct}% share
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                              {u.heldSessionsAttended}
                            </td>
                          </tr>
                        )
                      })}

                      {dataset.unitEngagement.allUnits.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                            No authorized units available in current scope.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>
                  Click any unit row to inspect its detailed attendance register for{' '}
                  {dataset.period.periodLabel}.
                </span>
                {dataset.unitEngagement.unassignedVisitorRecords > 0 && (
                  <span className="font-mono text-teal-400">
                    +{dataset.unitEngagement.unassignedVisitorRecords} stake-wide visitor check-in(s)
                  </span>
                )}
              </div>
            </section>

            {/* Section E: Programme and Activity Performance (5 cols on desktop) */}
            <section
              aria-label="Programme and Activity Performance"
              className="lg:col-span-5 bg-slate-950 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
              data-testid="dashboard-activity-performance-section"
            >
              <div>
                <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                        Programme &amp; Activity Performance
                      </h2>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Attendance distribution, held sessions and averages by activity
                    </p>
                  </div>
                </div>

                {dataset.activityPerformance.length > 0 ? (
                  <div className="space-y-3 mt-4 max-h-[410px] overflow-y-auto pr-1">
                    {dataset.activityPerformance.map((act) => {
                      const widthPct = Math.round(
                        (act.totalAttendanceRecords / maxActivityRecords) * 100
                      )
                      return (
                        <div
                          key={act.activityId}
                          onClick={() => handleActivityDrillDown(act.activityId)}
                          data-testid={`activity-perf-row-${act.activityId}`}
                          className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 hover:border-emerald-700/60 transition cursor-pointer space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h3 className="text-xs font-bold text-white">
                                  {act.activityTitle}
                                </h3>
                                <span className="px-1.5 py-0.2 rounded text-[9px] uppercase font-semibold bg-slate-950 text-emerald-300 border border-slate-800">
                                  {act.category}
                                </span>
                                {act.isSkillAcquisition && act.configuredClassesCount > 0 && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-emerald-950 text-emerald-300 border border-emerald-800">
                                    {act.configuredClassesCount} classes
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {act.sessionsHeldCount} session
                                {act.sessionsHeldCount === 1 ? '' : 's'} held
                                {act.averageAttendancePerSession !== null
                                  ? ` • Avg ${act.averageAttendancePerSession} / session`
                                  : ' • No sessions held in period'}
                              </p>
                            </div>

                            <div className="text-right shrink-0 font-mono">
                              <div className="text-sm font-bold text-emerald-400">
                                {act.totalAttendanceRecords}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {act.uniqueAttendees} unique
                              </div>
                            </div>
                          </div>

                          <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                            <div
                              className="bg-emerald-500 h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${
                                  act.totalAttendanceRecords > 0 ? Math.max(4, widthPct) : 0
                                }%`
                              }}
                            />
                          </div>

                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span>
                              {act.mostRecentSessionDate
                                ? `Last held: ${formatLagosDateDisplay(act.mostRecentSessionDate)}`
                                : act.scheduledUpcomingCount > 0
                                ? `${act.scheduledUpcomingCount} upcoming scheduled`
                                : 'No sessions recorded'}
                            </span>
                            {act.totalAttendanceRecords > 0 && (
                              <span className="font-mono text-slate-300">
                                {act.shareOfAttendancePct}% of period check-ins
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="py-12 px-4 text-center bg-slate-900/40 border border-slate-800/80 rounded-xl mt-4">
                    <BookOpen className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                    <h3 className="text-xs font-bold text-white">No Activities Configured</h3>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Create an activity template to begin scheduling sessions and tracking
                      programme participation.
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  {dataset.kpis.activeActivities.activitiesWithAttendanceCount} programme
                  {dataset.kpis.activeActivities.activitiesWithAttendanceCount === 1 ? '' : 's'} with
                  recorded check-ins
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateSubpath('activities')}
                  className="text-emerald-400 hover:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Manage Programmes</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          </div>

          {/* =====================================================================
              SECTION F & H: SESSION OPERATIONS PANEL + QUICK ACTIONS
             ===================================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Section F: Session Operations Panel (7 cols on desktop) */}
            <section
              aria-label="Session Operations"
              className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
              data-testid="dashboard-session-operations-section"
            >
              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <Radio className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                        Session Operations
                      </h2>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Live, upcoming, recently closed and review-flagged activity sessions (WAT)
                    </p>
                  </div>

                  {/* Operational Role-Gated Quick Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    {canManageActivities && (
                      <button
                        type="button"
                        onClick={() => onNavigateSubpath('activities')}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                        data-testid="ops-start-session-btn"
                      >
                        <Play className="w-3 h-3" />
                        <span>Start / Schedule Session</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigateSubpath('reports')}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 rounded-xl text-xs font-semibold transition cursor-pointer"
                    >
                      View Attendance
                    </button>
                  </div>
                </div>

                {/* Operational Sub-Tabs */}
                <div className="flex flex-wrap gap-1.5 mt-4 pb-2 border-b border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => setOpsTab('active')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                      opsTab === 'active'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                    }`}
                  >
                    <span>Currently Active</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/25">
                      {dataset.sessionOperations.activeSessions.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpsTab('upcoming')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                      opsTab === 'upcoming'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                    }`}
                  >
                    <span>Upcoming Scheduled</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/25">
                      {dataset.sessionOperations.upcomingScheduledSessions.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpsTab('closed')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                      opsTab === 'closed'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                    }`}
                  >
                    <span>Recently Closed</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/25">
                      {dataset.sessionOperations.recentlyClosedSessions.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpsTab('attention')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                      opsTab === 'attention'
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                    }`}
                  >
                    <span>Requiring Attention</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/25">
                      {dataset.sessionOperations.sessionsRequiringAttention.length}
                    </span>
                  </button>
                </div>

                {/* Operational Sessions List */}
                {(() => {
                  const list =
                    opsTab === 'active'
                      ? dataset.sessionOperations.activeSessions
                      : opsTab === 'upcoming'
                      ? dataset.sessionOperations.upcomingScheduledSessions
                      : opsTab === 'attention'
                      ? dataset.sessionOperations.sessionsRequiringAttention
                      : dataset.sessionOperations.recentlyClosedSessions

                  if (list.length === 0) {
                    return (
                      <div className="py-10 px-4 text-center bg-slate-900/40 border border-slate-800/80 rounded-xl mt-4">
                        <p className="text-xs font-semibold text-slate-300">
                          {opsTab === 'active'
                            ? 'No sessions are currently active right now.'
                            : opsTab === 'upcoming'
                            ? 'No upcoming draft sessions are currently scheduled.'
                            : opsTab === 'attention'
                            ? 'No sessions currently require operational review.'
                            : 'No recently closed sessions found.'}
                        </p>
                      </div>
                    )
                  }

                  return (
                    <div className="space-y-2.5 mt-3 max-h-[300px] overflow-y-auto pr-1">
                      {list.map((sess) => (
                        <div
                          key={sess.id}
                          className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-white">
                                {sess.sessionTitle}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] uppercase font-semibold ${
                                  sess.status === 'active'
                                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                    : sess.status === 'draft'
                                    ? 'bg-amber-950 text-amber-300 border border-amber-800'
                                    : sess.status === 'cancelled'
                                    ? 'bg-red-950 text-red-300 border border-red-800'
                                    : 'bg-slate-800 text-slate-300'
                                }`}
                              >
                                {sess.status}
                              </span>
                              <span className="text-[11px] font-mono text-emerald-400">
                                {sess.attendanceCount} check-in
                                {sess.attendanceCount === 1 ? '' : 's'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                              <span>
                                {sess.formattedDate} • {sess.startTime}
                                {sess.scheduledEndTime ? ` – ${sess.scheduledEndTime}` : ''} WAT
                              </span>
                              <span>•</span>
                              <span>Scope: {sess.participatingUnitsLabel}</span>
                            </div>

                            {sess.requiresAttentionReason && (
                              <p className="text-[11px] text-amber-300">
                                {sess.requiresAttentionReason}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {sess.status === 'active' && onOpenLiveMonitor && (
                              <button
                                type="button"
                                onClick={() => onOpenLiveMonitor(sess.id)}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-semibold cursor-pointer"
                              >
                                Live Monitor
                              </button>
                            )}
                            {canManageActivities ? (
                              <button
                                type="button"
                                onClick={() => onNavigateSubpath('activities')}
                                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] font-semibold cursor-pointer"
                              >
                                Manage
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleSessionDrillDown(sess.id)}
                                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] font-semibold cursor-pointer"
                              >
                                View Register
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  All session times are displayed in West Africa Time (Africa/Lagos).
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateSubpath('activities')}
                  className="text-emerald-400 hover:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Open Session Management</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>

            {/* Section H: Quick Actions (5 cols on desktop) */}
            <section
              aria-label="Quick Actions"
              className="lg:col-span-5 bg-slate-950 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
              data-testid="dashboard-quick-actions-section"
            >
              <div>
                <div className="pb-4 border-b border-slate-800">
                  <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                    Quick Actions &amp; Navigation
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Direct shortcuts tailored to your authorized leadership permissions
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                  {/* 1. Start New Session / View Schedule */}
                  <button
                    type="button"
                    onClick={() => onNavigateSubpath('activities')}
                    data-testid="quick-action-activities"
                    className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                  >
                    <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                        {canManageActivities ? 'Start New Session' : 'Activity Schedule'}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {canManageActivities
                          ? 'Schedule sessions & generate kiosk codes'
                          : 'View scheduled YSA programmes & sessions'}
                      </p>
                    </div>
                  </button>

                  {/* 2. View Attendance / Manual Check-in */}
                  {canRecordManualAttendance ? (
                    <button
                      type="button"
                      onClick={() => onNavigateSubpath('attendance')}
                      data-testid="quick-action-attendance"
                      className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                    >
                      <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                        <ClipboardCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                          Authorized Check-In
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Record manual attendance for active sessions
                        </p>
                      </div>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenReportWithOptions({
                          section: 'standard',
                          periodType: periodFilter.periodType,
                          startDate: dataset.period.startDate,
                          endDate: dataset.period.endDate
                        })
                      }
                      data-testid="quick-action-view-attendance"
                      className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                    >
                      <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                        <ClipboardCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                          View Attendance
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Inspect official unit attendance registers
                        </p>
                      </div>
                    </button>
                  )}

                  {/* 3. Manage Activities */}
                  <button
                    type="button"
                    onClick={() => onNavigateSubpath('activities')}
                    data-testid="quick-action-manage-activities"
                    className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                  >
                    <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                        {canManageActivities ? 'Manage Activities' : 'Programme Directory'}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {canManageActivities
                          ? 'Configure programmes & Skill Acquisition classes'
                          : 'Browse configured YSA programmes & classes'}
                      </p>
                    </div>
                  </button>

                  {/* 4. Member Census */}
                  <button
                    type="button"
                    onClick={() => onNavigateSubpath('members')}
                    data-testid="quick-action-members"
                    className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                  >
                    <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                      <Users className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                        Member Census
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {canManageMembers
                          ? 'Register YSAs, import CSV & manage directory'
                          : 'View registered YSA member directory'}
                      </p>
                    </div>
                  </button>

                  {/* 5. Manage Units */}
                  {canAccessStakeUnits && (
                  <button
                    type="button"
                    onClick={() => onNavigateSubpath('units')}
                    data-testid="quick-action-units"
                    className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                  >
                    <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                        Stake Units
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        View the 5 Wards &amp; 3 Branches of Obantoko Stake
                      </p>
                    </div>
                  </button>
                  )}

                  {/* 6. Generate Reports */}
                  <button
                    type="button"
                    onClick={() => onNavigateSubpath('reports')}
                    data-testid="quick-action-reports"
                    className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                  >
                    <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                      <BarChart3 className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                        Generate Reports
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Registers, Gathering Place reports &amp; CSV/XLSX exports
                      </p>
                    </div>
                  </button>

                  {/* 7. Gathering Place (where authorized) */}
                  {canAccessGatheringPlace && (
                    <button
                      type="button"
                      onClick={() => onNavigateSubpath('gathering-place')}
                      data-testid="quick-action-gathering-place"
                      className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                    >
                      <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                        <Compass className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                          Gathering Place
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Needs assessment responses &amp; 2027 planning report
                        </p>
                      </div>
                    </button>
                  )}

                  {/* 8. User Governance (strictly where authorized: Stake Presidency & System Admin) */}
                  {isStakeLeader && (
                    <button
                      type="button"
                      onClick={() => onNavigateSubpath('users')}
                      data-testid="quick-action-user-governance"
                      className="p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-700/60 text-left transition cursor-pointer group flex items-start gap-3"
                    >
                      <div className="p-2 rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800/80 shrink-0">
                        <UserCog className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-white group-hover:text-emerald-400 transition">
                          User Governance
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Provision leaders, assign roles &amp; unit scopes
                        </p>
                      </div>
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                <span>Role-based access controls are strictly enforced.</span>
                {isStakeLeader && (
                  <button
                    type="button"
                    onClick={() => onNavigateSubpath('audit-logs')}
                    className="text-emerald-400 hover:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    <span>Audit Trail</span>
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* =====================================================================
              SECTION I: RECENT ACTIVITY SESSIONS TABLE
             ===================================================================== */}
          <section
            aria-label="Recent Activity Sessions"
            className="bg-slate-950 border border-slate-800 rounded-2xl p-5"
            data-testid="dashboard-recent-sessions-section"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-800">
              <div>
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                  Recent Activity Sessions
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Latest scheduled and completed sessions across your authorized scope
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateSubpath('activities')}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 self-start sm:self-center cursor-pointer"
                data-testid="recent-sessions-view-all-btn"
              >
                <span>View All Sessions</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-300">
                <thead className="bg-slate-900 border-b border-slate-800 uppercase text-[10px] text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Activity / Session Title</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Time (WAT)</th>
                    <th className="px-4 py-3">Participating Units</th>
                    <th className="px-4 py-3 text-right">Attendance</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {dataset.recentSessions.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-900/60 transition">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-white">{s.sessionTitle}</div>
                        <div className="text-[11px] text-slate-400 capitalize">
                          {s.activityTitle} • {s.activityCategory}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{s.formattedDate}</td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono">
                        {s.startTime}
                        {s.scheduledEndTime ? ` – ${s.scheduledEndTime}` : ''}
                      </td>
                      <td className="px-4 py-3 text-slate-300">{s.participatingUnitsLabel}</td>
                      <td className="px-4 py-3 text-right font-mono">
                        {s.status === 'draft' || s.status === 'cancelled' ? (
                          <span className="text-slate-500">—</span>
                        ) : (
                          <span className="font-bold text-emerald-400">
                            {s.attendanceCount}
                            {s.visitorAttendanceCount > 0 && (
                              <span className="text-[10px] text-slate-400 font-normal ml-1">
                                ({s.memberAttendanceCount}M/{s.visitorAttendanceCount}V)
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] uppercase font-semibold ${
                            s.status === 'active'
                              ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                              : s.status === 'draft'
                              ? 'bg-amber-950 text-amber-300 border border-amber-800'
                              : s.status === 'cancelled'
                              ? 'bg-red-950 text-red-400 border border-red-800'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {s.status === 'active' && onOpenLiveMonitor ? (
                          <button
                            type="button"
                            onClick={() => onOpenLiveMonitor(s.id)}
                            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                          >
                            Live Monitor
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSessionDrillDown(s.id)}
                            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                          >
                            View Register
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}

                  {dataset.recentSessions.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No sessions scheduled yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
