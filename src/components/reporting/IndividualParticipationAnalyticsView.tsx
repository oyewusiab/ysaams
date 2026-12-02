import React, { useEffect, useMemo, useState } from 'react'
import { SearchableSelect } from '../common/SearchableSelect'
import {
  BarChart3,
  Users,
  Download,
  Printer,
  Filter,
  Search,
  Lock,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Award,
  CheckSquare,
  Square,
  X,
  AlertTriangle,
  GitCompare
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { getLagosDate, getLagosParts } from '../../lib/timezone'
import { triggerPrintReport } from '../../lib/exportUtils'
import {
  ActivityDefinition,
  ActivitySession,
  MemberRecord,
  StakeUnit
} from '../../types/database'
import {
  AnalyticsFilterCriteria,
  AnalyticsReportType,
  EngagementTier,
  IndividualAnalyticsDatasetResult,
  IndividualParticipationProfile,
  individualAnalyticsService,
  resolveAnalyticsAccess
} from '../../services/individualAnalyticsService'
import { participantDuplicateService } from '../../services/participantDuplicateService'

interface IndividualParticipationAnalyticsViewProps {
  units: StakeUnit[]
  activities: ActivityDefinition[]
  sessions: ActivitySession[]
  members: MemberRecord[]
  onNavigateToReconciliation?: (opts?: { searchQuery?: string; selectedKeys?: string[] }) => void
}

const ANALYTICS_REPORT_LABELS: Record<AnalyticsReportType, string> = {
  individual_summary: '1. Individual Participation Summary',
  individual_detailed_log: '2. Individual Detailed Attendance Log',
  multi_participant_comparison: '3. Multi-Participant Comparison Report',
  unit_ranking: '4. Unit Individual Participation Ranking',
  low_engagement_roster: '5. Low-Engagement / Follow-Up Roster',
  activity_class_matrix: '6. Activity & Class Participation Matrix'
}

export const IndividualParticipationAnalyticsView: React.FC<
  IndividualParticipationAnalyticsViewProps
> = ({ units, activities, sessions, members, onNavigateToReconciliation }) => {
  const access = useAuth()
  const { user, canIdentifyDuplicateParticipants, duplicateReconciliationUnitFilter } = access
  const scope = useMemo(() => resolveAnalyticsAccess(access, units), [access, units])

  const lagosParts = getLagosParts(new Date())
  const lagosToday = getLagosDate(new Date())
  const ytdStart = `${lagosParts.year}-01-01`

  const [criteria, setCriteria] = useState<AnalyticsFilterCriteria>({
    startDate: ytdStart,
    endDate: lagosToday,
    unitIds: [],
    activityIds: [],
    classNames: [],
    memberClassification: 'all',
    engagementTier: 'all',
    searchQuery: ''
  })

  const [result, setResult] = useState<IndividualAnalyticsDatasetResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [selectedParticipantKey, setSelectedParticipantKey] = useState<string | null>(null)
  const [comparisonKeys, setComparisonKeys] = useState<string[]>([])
  const [selectedReportType, setSelectedReportType] =
    useState<AnalyticsReportType>('individual_summary')

  const [drilldownFilter, setDrilldownFilter] = useState<{
    type: 'month' | 'activity' | 'class' | 'tier'
    value: string
    label: string
  } | null>(null)

  const [rosterPage, setRosterPage] = useState(1)
  const ROSTER_PAGE_SIZE = 50

  const duplicateSuggestions = useMemo(() => {
    if (!canIdentifyDuplicateParticipants) return []
    const attendanceFromResult = (result?.allMatchingRecords || []).map((r) => ({
      id: r.recordId,
      sessionId: r.sessionId,
      memberId: r.participantKey?.startsWith('member:') ? r.participantKey.slice(7) : null,
      attendeeName: r.attendeeName,
      isNonMember: r.classification === 'non_member',
      unitId: r.unitId,
      unitName: r.unitName,
      selectedClass: r.selectedClass,
      additionalClasses: r.additionalClasses || null,
      checkInTime: r.checkInTime
    }))
    const summaries = participantDuplicateService.buildParticipantIdentitySummaries({
      members,
      attendanceRecords: attendanceFromResult,
      sessionVisitors: [],
      sessions,
      units
    })
    return participantDuplicateService.detectDuplicateParticipants({
      participants: summaries,
      unitScopeIds: duplicateReconciliationUnitFilter
    })
  }, [
    canIdentifyDuplicateParticipants,
    members,
    result?.allMatchingRecords,
    sessions,
    units,
    duplicateReconciliationUnitFilter
  ])

  const availableClasses = useMemo(() => {
    const clsSet = new Set<string>()
    activities.forEach((a) => (a.classOptions || []).forEach((c) => clsSet.add(c.trim())))
    sessions.forEach((s) => (s.classOptions || []).forEach((c) => clsSet.add(c.trim())))
    return Array.from(clsSet).filter(Boolean).sort()
  }, [activities, sessions])

  const loadAnalytics = async (activeCriteria: AnalyticsFilterCriteria = criteria) => {
    if (!scope.authorized) return
    setIsLoading(true)
    setErrorMsg(null)
    try {
      const data = await individualAnalyticsService.fetchScopedAnalyticsData({
        criteria: activeCriteria,
        scope,
        fallbackSessions: sessions,
        fallbackMembers: members,
        units
      })
      setResult(data)
      if (
        data.profiles.length > 0 &&
        (!selectedParticipantKey ||
          !data.profiles.some((p) => p.participantKey === selectedParticipantKey))
      ) {
        setSelectedParticipantKey(data.profiles[0].participantKey)
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to compute individual participation analytics.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void loadAnalytics()
  }, [
    scope.authorized,
    criteria.startDate,
    criteria.endDate,
    criteria.unitIds.join(','),
    criteria.activityIds.join(','),
    criteria.classNames.join(','),
    criteria.memberClassification,
    criteria.engagementTier
  ])

  const selectedProfile: IndividualParticipationProfile | null = useMemo(() => {
    if (!result || result.profiles.length === 0) return null
    return (
      result.profiles.find((p) => p.participantKey === selectedParticipantKey) ||
      result.profiles[0]
    )
  }, [result, selectedParticipantKey])

  const comparisonProfiles = useMemo(() => {
    if (!result) return []
    return result.profiles.filter((p) => comparisonKeys.includes(p.participantKey))
  }, [result, comparisonKeys])

  const totalRosterPages = Math.max(
    1,
    Math.ceil((result?.profiles.length || 0) / ROSTER_PAGE_SIZE)
  )

  const paginatedProfiles = useMemo(() => {
    const all = result?.profiles || []
    const safePage = Math.min(rosterPage, Math.max(1, Math.ceil(all.length / ROSTER_PAGE_SIZE)))
    const start = (safePage - 1) * ROSTER_PAGE_SIZE
    return all.slice(start, start + ROSTER_PAGE_SIZE)
  }, [result?.profiles, rosterPage])

  const drilldownRecords = useMemo(() => {
    if (!result) return []
    if (!drilldownFilter) {
      return selectedProfile ? selectedProfile.attendedSessionRecords : result.allMatchingRecords.slice(0, 50)
    }
    return result.allMatchingRecords.filter((rec) => {
      if (drilldownFilter.type === 'month') {
        return rec.sessionDate.startsWith(drilldownFilter.value)
      }
      if (drilldownFilter.type === 'activity') {
        return rec.activityId === drilldownFilter.value
      }
      if (drilldownFilter.type === 'class') {
        return (rec.selectedClass || '').toLowerCase() === drilldownFilter.value.toLowerCase()
      }
      if (drilldownFilter.type === 'tier') {
        const prof = result.profiles.find((p) => p.participantKey === rec.participantKey)
        return prof?.engagementTier === drilldownFilter.value
      }
      return true
    })
  }, [result, drilldownFilter, selectedProfile])

  if (!scope.authorized) {
    return (
      <div className="p-8 bg-slate-950 border border-slate-800 rounded-2xl text-center text-xs text-rose-300 space-y-2">
        <Lock className="w-6 h-6 text-rose-400 mx-auto" />
        <div className="font-bold text-sm text-white">Access Restricted</div>
        <p>{scope.denialReason}</p>
      </div>
    )
  }

  const scopeLabel = scope.isStakeWide
    ? criteria.unitIds.length > 0
      ? scope.allowedUnits
          .filter((u) => criteria.unitIds.includes(u.id))
          .map((u) => u.unitName)
          .join(', ')
      : 'Stake-Wide (All Obantoko Stake Units)'
    : scope.allowedUnits.map((u) => u.unitName).join(', ')

  const periodLabel = `${criteria.startDate} to ${criteria.endDate}`

  const toggleComparison = (key: string) => {
    setComparisonKeys((prev) =>
      prev.includes(key)
        ? prev.filter((k) => k !== key)
        : prev.length < 5
        ? [...prev, key]
        : prev
    )
  }

  const tierBadgeClass = (tier: EngagementTier) => {
    if (tier === 'High') return 'bg-emerald-950 border-emerald-600 text-emerald-300'
    if (tier === 'Moderate') return 'bg-indigo-950 border-indigo-600 text-indigo-300'
    if (tier === 'Low') return 'bg-amber-950 border-amber-600 text-amber-300'
    return 'bg-rose-950 border-rose-700 text-rose-300'
  }

  const maxMonthlyCount = Math.max(
    1,
    ...(result?.charts.monthlyTrend.map((m) => m.attended) || [1])
  )
  const maxActivityCount = Math.max(
    1,
    ...(result?.charts.activityDistribution.map((a) => a.count) || [1])
  )

  return (
    <div className="space-y-6">
      {/* Scope & Governance Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <h3 className="text-base font-bold text-white flex items-center space-x-2">
            <BarChart3 className="w-5 h-5 text-emerald-400" />
            <span>Individual Participation Analytics Workspace</span>
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Comprehensive individual engagement, consistency streaks, diversity scoring, period
            trends, and audited attendance corrections across members &amp; non-members.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {scope.isReadOnly && (
            <span className="px-2.5 py-1 rounded-full bg-indigo-950 border border-indigo-700 text-indigo-200 font-semibold flex items-center space-x-1">
              <Lock className="w-3 h-3" />
              <span>Read-Only Mode ({user?.roles.join(', ')})</span>
            </span>
          )}
          {!scope.isStakeWide && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-950 border border-emerald-700 text-emerald-200 font-semibold flex items-center space-x-1">
              <ShieldCheck className="w-3 h-3" />
              <span>Unit Scope: {scopeLabel}</span>
            </span>
          )}
          {canIdentifyDuplicateParticipants && onNavigateToReconciliation && (
            <button
              type="button"
              onClick={() =>
                onNavigateToReconciliation({
                  searchQuery: criteria.searchQuery || undefined
                })
              }
              className="px-3 py-1 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 font-semibold flex items-center space-x-1.5 cursor-pointer"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Duplicate Reconciliation</span>
            </button>
          )}
        </div>
      </div>

      {canIdentifyDuplicateParticipants && duplicateSuggestions.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-950/40 border border-amber-600/40 text-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-100">
                {duplicateSuggestions.length} Possible Duplicate Participant Pair(s) Detected:
              </span>{' '}
              Some analytics metrics may be split across separate profiles (e.g.{' '}
              {duplicateSuggestions[0].participants.map((p) => p.fullName).join(' vs ')}).
            </div>
          </div>
          {onNavigateToReconciliation && (
            <button
              type="button"
              onClick={() =>
                onNavigateToReconciliation({
                  searchQuery: duplicateSuggestions[0]?.participants[0]?.fullName
                })
              }
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold cursor-pointer"
            >
              Inspect in Duplicate Reconciliation
            </button>
          )}
        </div>
      )}

      {/* Combined Multi-Criteria Filter & Export Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4 no-print text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <span className="font-bold text-slate-200 flex items-center space-x-1.5">
            <Filter className="w-3.5 h-3.5 text-emerald-400" />
            <span>Combined Analytical Filters</span>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Analytics Report Type"
              value={selectedReportType}
              onChange={(e) => setSelectedReportType(e.target.value as AnalyticsReportType)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white"
            >
              {(Object.keys(ANALYTICS_REPORT_LABELS) as AnalyticsReportType[]).map((rt) => (
                <option key={rt} value={rt}>
                  {ANALYTICS_REPORT_LABELS[rt]}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!result}
              onClick={() =>
                result &&
                individualAnalyticsService.exportReport(
                  'csv',
                  selectedReportType,
                  result,
                  scopeLabel,
                  periodLabel,
                  comparisonKeys
                )
              }
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white rounded-lg font-semibold flex items-center space-x-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              disabled={!result}
              onClick={() =>
                result &&
                individualAnalyticsService.exportReport(
                  'xlsx',
                  selectedReportType,
                  result,
                  scopeLabel,
                  periodLabel,
                  comparisonKeys
                )
              }
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg font-semibold flex items-center space-x-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              disabled={!result}
              onClick={() =>
                triggerPrintReport(
                  ANALYTICS_REPORT_LABELS[selectedReportType],
                  'individual-analytics-report-document'
                )
              }
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg font-semibold flex items-center space-x-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-400 mb-1">Start Date</label>
            <input
              type="date"
              value={criteria.startDate}
              onChange={(e) => setCriteria((prev) => ({ ...prev, startDate: e.target.value }))}
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">End Date</label>
            <input
              type="date"
              value={criteria.endDate}
              onChange={(e) => setCriteria((prev) => ({ ...prev, endDate: e.target.value }))}
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Ward / Branch</label>
            <SearchableSelect
              value={criteria.unitIds[0] || ''}
              onChange={(val) =>
                setCriteria((prev) => ({
                  ...prev,
                  unitIds: val ? [val] : []
                }))
              }
              ariaLabel="Ward or Branch"
              searchPlaceholder="Search ward or branch..."
              options={[
                ...(scope.allowedUnits.length > 1
                  ? [{ value: '', label: 'All Authorized Units' }]
                  : []),
                ...scope.allowedUnits.map((u) => ({
                  value: u.id,
                  label: `${u.unitName} (${u.unitType})`
                }))
              ]}
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Activity</label>
            <SearchableSelect
              value={criteria.activityIds[0] || 'all'}
              onChange={(val) =>
                setCriteria((prev) => ({
                  ...prev,
                  activityIds: val === 'all' ? [] : [val]
                }))
              }
              ariaLabel="Activity"
              clearValue="all"
              searchPlaceholder="Search activities..."
              options={[
                { value: 'all', label: 'All Activities' },
                ...activities.map((a) => ({ value: a.id, label: a.title }))
              ]}
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-400 mb-1">Class / Group</label>
            <SearchableSelect
              value={criteria.classNames[0] || 'all'}
              onChange={(val) =>
                setCriteria((prev) => ({
                  ...prev,
                  classNames: val === 'all' ? [] : [val]
                }))
              }
              ariaLabel="Class or Group"
              clearValue="all"
              searchPlaceholder="Search classes..."
              options={[
                { value: 'all', label: 'All Classes / Groups' },
                ...availableClasses.map((cls) => ({ value: cls, label: cls }))
              ]}
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Classification</label>
            <select
              value={criteria.memberClassification}
              onChange={(e) =>
                setCriteria((prev) => ({
                  ...prev,
                  memberClassification: e.target.value as 'all' | 'members_only' | 'visitors_only'
                }))
              }
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            >
              <option value="all">All (Members &amp; Non-Members)</option>
              <option value="members_only">Church Members Only</option>
              <option value="visitors_only">Non-Members / Visitors Only</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Engagement Tier</label>
            <select
              value={criteria.engagementTier}
              onChange={(e) =>
                setCriteria((prev) => ({
                  ...prev,
                  engagementTier: e.target.value as 'all' | EngagementTier
                }))
              }
              className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
            >
              <option value="all">All Engagement Tiers</option>
              <option value="High">High (&ge; 75%)</option>
              <option value="Moderate">Moderate (50% – 74%)</option>
              <option value="Low">Low (1% – 49%)</option>
              <option value="Inactive">Inactive (0%)</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Search Participant</label>
            <div className="flex space-x-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                <input
                  type="text"
                  placeholder="Name or unit..."
                  value={criteria.searchQuery}
                  onChange={(e) =>
                    setCriteria((prev) => ({ ...prev, searchQuery: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void loadAnalytics()
                  }}
                  className="w-full pl-8 pr-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadAnalytics()}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-semibold cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-rose-950/70 border border-rose-700 rounded-xl text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Printable Analytics Report Document */}
      <div id="individual-analytics-report-document" className="printable-report-doc space-y-6">
        <div className="hidden print:block print-only-header border-b-2 border-slate-900 pb-2 mb-3">
          <div className="text-center">
            <h1 className="text-base font-black uppercase tracking-wider text-slate-950">
              ABEOKUTA NIGERIA OBANTOKO STAKE &bull; YSA INDIVIDUAL PARTICIPATION ANALYTICS
            </h1>
            <h2 className="text-sm font-bold uppercase text-blue-900 mt-0.5">
              {ANALYTICS_REPORT_LABELS[selectedReportType]}
            </h2>
          </div>
          <div className="flex justify-between text-xs font-semibold text-slate-900 mt-2">
            <span>Scope: {scopeLabel}</span>
            <span>Period: {periodLabel}</span>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="text-slate-400">Participants in Scope</div>
            <div className="text-2xl font-black text-white mt-1">
              {isLoading ? '...' : result?.summary.totalParticipants ?? 0}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {result?.summary.memberParticipants ?? 0} Members &bull;{' '}
              {result?.summary.nonMemberParticipants ?? 0} Non-Members
            </div>
          </div>
          <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="text-slate-400">Cohort Avg Rate</div>
            <div className="text-2xl font-black text-emerald-400 mt-1">
              {result?.summary.averageAttendanceRate !== null &&
              result?.summary.averageAttendanceRate !== undefined
                ? `${result.summary.averageAttendanceRate}%`
                : 'N/A'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Across {result?.summary.totalEligibleSessions ?? 0} eligible sessions
            </div>
          </div>
          <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="text-slate-400">Engagement Distribution</div>
            <div className="text-2xl font-black text-indigo-300 mt-1">
              {result?.summary.highEngagementCount ?? 0} High
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {result?.summary.moderateEngagementCount ?? 0} Moderate &bull;{' '}
              {result?.summary.lowOrInactiveCount ?? 0} Low/Inactive
            </div>
          </div>
          <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
            <div className="text-slate-400">Check-Ins / Applied Corrections</div>
            <div className="text-2xl font-black text-amber-300 mt-1">
              {result?.summary.totalAttendanceEvents ?? 0}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {result?.summary.totalAppliedCorrections ?? 0} audited corrections reflected
            </div>
          </div>
        </div>

        {/* Interactive Click-to-Drill-Down Charts */}
        {result && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="font-bold text-white flex items-center justify-between">
                <span>Monthly Attendance Trend (Click bar to drill down)</span>
              </div>
              <div className="space-y-2">
                {result.charts.monthlyTrend.length === 0 ? (
                  <div className="text-slate-500 italic">No monthly records in selected range.</div>
                ) : (
                  result.charts.monthlyTrend.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() =>
                        setDrilldownFilter({ type: 'month', value: m.key, label: m.label })
                      }
                      className="w-full text-left group cursor-pointer"
                    >
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-slate-200 group-hover:text-emerald-300 font-semibold">
                          {m.label}
                        </span>
                        <span className="font-mono text-slate-400">
                          {m.attended} check-ins ({m.uniqueParticipants} people)
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 group-hover:bg-emerald-400 rounded-full"
                          style={{
                            width: `${Math.max(4, Math.round((m.attended / maxMonthlyCount) * 100))}%`
                          }}
                        />
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="font-bold text-white">
                Activity Participation Breakdown (Click bar to drill down)
              </div>
              <div className="space-y-2">
                {result.charts.activityDistribution.length === 0 ? (
                  <div className="text-slate-500 italic">No activity participation in range.</div>
                ) : (
                  result.charts.activityDistribution.slice(0, 6).map((a) => (
                    <button
                      key={a.key}
                      type="button"
                      onClick={() =>
                        setDrilldownFilter({ type: 'activity', value: a.key, label: a.label })
                      }
                      className="w-full text-left group cursor-pointer"
                    >
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-slate-200 group-hover:text-indigo-300 font-semibold">
                          {a.label}
                        </span>
                        <span className="font-mono text-slate-400">
                          {a.count} visits ({a.uniqueParticipants} people)
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-500 group-hover:bg-indigo-400 rounded-full"
                          style={{
                            width: `${Math.max(4, Math.round((a.count / maxActivityCount) * 100))}%`
                          }}
                        />
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Selected Individual 14-Metric Profile */}
        {selectedProfile && (
          <div className="bg-slate-900 border border-emerald-800/50 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <div className="text-[11px] font-bold uppercase text-emerald-400">
                  Selected Participant Profile (All 14 Metrics)
                </div>
                <h4 className="text-base font-black text-white mt-0.5">
                  {selectedProfile.fullName}
                </h4>
                <div className="text-slate-400 mt-0.5">
                  {selectedProfile.unitName} &bull;{' '}
                  {selectedProfile.classification === 'member'
                    ? 'Church Member'
                    : 'Non-Member / Visitor'}
                </div>
              </div>
              <div className="flex items-center space-x-2">
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${tierBadgeClass(
                    selectedProfile.engagementTier
                  )}`}
                >
                  {selectedProfile.engagementTier} Engagement
                </span>
                <span className="px-2.5 py-1 rounded-full bg-slate-950 border border-slate-700 font-mono text-amber-300 flex items-center space-x-1">
                  <Award className="w-3.5 h-3.5" />
                  <span>Diversity: {selectedProfile.activityDiversityScore}</span>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl">
                <div className="text-slate-400">Attended / Eligible</div>
                <div className="text-lg font-black text-white">
                  {selectedProfile.totalAttended} / {selectedProfile.eligibleOpportunities}
                </div>
                <div className="text-[11px] text-slate-500">
                  Missed: {selectedProfile.missedSessions}
                </div>
              </div>
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl">
                <div className="text-slate-400">Attendance Rate</div>
                <div className="text-lg font-black text-emerald-400">
                  {selectedProfile.attendanceRate !== null
                    ? `${selectedProfile.attendanceRate}%`
                    : 'N/A'}
                </div>
                <div className="text-[11px] flex items-center space-x-1 mt-0.5">
                  {selectedProfile.periodComparison.rateDelta !== null ? (
                    selectedProfile.periodComparison.rateDelta >= 0 ? (
                      <span className="text-emerald-300 flex items-center">
                        <TrendingUp className="w-3 h-3 mr-1" />+
                        {selectedProfile.periodComparison.rateDelta}% vs prev period
                      </span>
                    ) : (
                      <span className="text-rose-300 flex items-center">
                        <TrendingDown className="w-3 h-3 mr-1" />
                        {selectedProfile.periodComparison.rateDelta}% vs prev period
                      </span>
                    )
                  ) : (
                    <span className="text-slate-500">No prior baseline</span>
                  )}
                </div>
              </div>
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl">
                <div className="text-slate-400">Consecutive Streaks</div>
                <div className="text-lg font-black text-indigo-300">
                  {selectedProfile.currentStreak} Current
                </div>
                <div className="text-[11px] text-slate-500">
                  Longest Streak: {selectedProfile.longestStreak} sessions
                </div>
              </div>
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl">
                <div className="text-slate-400">Attendance Dates</div>
                <div className="font-mono text-white font-bold mt-0.5">
                  First: {selectedProfile.firstAttendanceDate || '—'}
                </div>
                <div className="font-mono text-slate-400 mt-0.5">
                  Recent: {selectedProfile.mostRecentAttendanceDate || '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl">
                <div className="font-bold text-slate-300 mb-1">Activities &amp; Classes</div>
                <div className="text-slate-400">
                  <strong>Activities:</strong>{' '}
                  {selectedProfile.activityBreakdown
                    .map((a) => `${a.activityTitle} (${a.count})`)
                    .join(', ') || 'None'}
                </div>
                <div className="text-slate-400 mt-1">
                  <strong>Classes/Groups:</strong>{' '}
                  {selectedProfile.classBreakdown
                    .map((c) => `${c.className} (${c.count})`)
                    .join(', ') || 'None'}
                </div>
              </div>
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl">
                <div className="font-bold text-slate-300 mb-1">
                  Applied Corrections ({selectedProfile.appliedCorrectionsCount})
                </div>
                {selectedProfile.appliedCorrections.length === 0 ? (
                  <div className="text-slate-500">No consent/override corrections on record.</div>
                ) : (
                  <ul className="space-y-1 text-slate-300">
                    {selectedProfile.appliedCorrections.slice(0, 3).map((c) => (
                      <li key={c.id} className="truncate">
                        &bull; {c.correctionType}: {c.reason} ({c.status})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Multi-Participant Comparison Table (When 2+ Selected) */}
        {comparisonProfiles.length >= 2 && (
          <div className="bg-slate-900 border border-indigo-800/60 rounded-2xl p-5 space-y-3 text-xs">
            <div className="font-bold text-white flex items-center space-x-2">
              <Users className="w-4 h-4 text-indigo-400" />
              <span>Multi-Participant Side-by-Side Comparison ({comparisonProfiles.length})</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-slate-300">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">Name</th>
                    <th className="p-2.5">Unit</th>
                    <th className="p-2.5 text-center">Attended / Exp</th>
                    <th className="p-2.5 text-center">Rate</th>
                    <th className="p-2.5 text-center">Streak (Cur / Best)</th>
                    <th className="p-2.5 text-center">Diversity</th>
                    <th className="p-2.5 text-center">Period Delta</th>
                    <th className="p-2.5 text-center">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {comparisonProfiles.map((p) => (
                    <tr key={p.participantKey}>
                      <td className="p-2.5 font-bold text-white">{p.fullName}</td>
                      <td className="p-2.5">{p.unitName}</td>
                      <td className="p-2.5 text-center">
                        {p.totalAttended} / {p.eligibleOpportunities}
                      </td>
                      <td className="p-2.5 text-center font-bold text-emerald-300">
                        {p.attendanceRate !== null ? `${p.attendanceRate}%` : 'N/A'}
                      </td>
                      <td className="p-2.5 text-center">
                        {p.currentStreak} / {p.longestStreak}
                      </td>
                      <td className="p-2.5 text-center">{p.activityDiversityScore}</td>
                      <td className="p-2.5 text-center font-mono">
                        {p.periodComparison.rateDelta !== null
                          ? `${p.periodComparison.rateDelta >= 0 ? '+' : ''}${p.periodComparison.rateDelta}%`
                          : '—'}
                      </td>
                      <td className="p-2.5 text-center">{p.engagementTier}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Participant Directory Table */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden text-xs">
          <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="font-bold text-white">
              Individual Participation Roster ({result?.profiles.length ?? 0})
            </span>
            <span className="text-[11px] text-slate-400 no-print">
              Select 2–5 participants to compare or click any row to inspect all 14 metrics
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="p-3 w-8 no-print">Compare</th>
                  <th className="p-3">Participant</th>
                  <th className="p-3">Unit</th>
                  <th className="p-3">Type</th>
                  <th className="p-3 text-center">Attended</th>
                  <th className="p-3 text-center">Rate</th>
                  <th className="p-3 text-center">Streak</th>
                  <th className="p-3 text-center">Diversity</th>
                  <th className="p-3 text-center">Last Date</th>
                  <th className="p-3 text-center">Tier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {paginatedProfiles.map((p) => {
                  const isCompared = comparisonKeys.includes(p.participantKey)
                  const isSelected = selectedProfile?.participantKey === p.participantKey
                  return (
                    <tr
                      key={p.participantKey}
                      onClick={() => setSelectedParticipantKey(p.participantKey)}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-emerald-950/30' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td
                        className="p-3 no-print"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleComparison(p.participantKey)
                        }}
                      >
                        {isCompared ? (
                          <CheckSquare className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-600" />
                        )}
                      </td>
                      <td className="p-3 font-bold text-white">{p.fullName}</td>
                      <td className="p-3">{p.unitName}</td>
                      <td className="p-3">
                        {p.classification === 'member' ? 'Member' : 'Non-Member'}
                      </td>
                      <td className="p-3 text-center font-mono">
                        {p.totalAttended} / {p.eligibleOpportunities}
                      </td>
                      <td className="p-3 text-center font-bold text-emerald-300">
                        {p.attendanceRate !== null ? `${p.attendanceRate}%` : 'N/A'}
                      </td>
                      <td className="p-3 text-center font-mono">{p.longestStreak}</td>
                      <td className="p-3 text-center">{p.activityDiversityScore}</td>
                      <td className="p-3 text-center font-mono">
                        {p.mostRecentAttendanceDate || '—'}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${tierBadgeClass(
                            p.engagementTier
                          )}`}
                        >
                          {p.engagementTier}
                        </span>
                      </td>
                    </tr>
                  )
                })}
                {(!result || result.profiles.length === 0) && (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-slate-500">
                      {isLoading
                        ? 'Computing individual participation metrics...'
                        : 'No individual participation data matched the selected filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {totalRosterPages > 1 && (
            <div className="px-5 py-3 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 no-print">
              <span>
                Showing {(Math.min(rosterPage, totalRosterPages) - 1) * ROSTER_PAGE_SIZE + 1}–
                {Math.min(
                  Math.min(rosterPage, totalRosterPages) * ROSTER_PAGE_SIZE,
                  result?.profiles.length || 0
                )}{' '}
                of {result?.profiles.length || 0} participants
              </span>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  disabled={rosterPage <= 1}
                  onClick={() => setRosterPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded cursor-pointer"
                >
                  Previous
                </button>
                <span className="text-slate-300">
                  Page {Math.min(rosterPage, totalRosterPages)} of {totalRosterPages}
                </span>
                <button
                  type="button"
                  disabled={rosterPage >= totalRosterPages}
                  onClick={() => setRosterPage((p) => Math.min(totalRosterPages, p + 1))}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Drill-Down Attendance Records Drawer */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden text-xs">
          <div className="px-5 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-white">
              {drilldownFilter
                ? `Drill-Down Records: ${drilldownFilter.label} (${drilldownRecords.length})`
                : selectedProfile
                ? `Session History for ${selectedProfile.fullName} (${drilldownRecords.length})`
                : 'Attendance Drill-Down Records'}
            </div>
            {drilldownFilter && (
              <button
                type="button"
                onClick={() => setDrilldownFilter(null)}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] flex items-center space-x-1 no-print"
              >
                <X className="w-3 h-3" />
                <span>Clear Chart Filter</span>
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Activity / Session</th>
                  <th className="p-3">Class / Group</th>
                  <th className="p-3">Ward / Branch</th>
                  <th className="p-3">Correction Flag</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {drilldownRecords.slice(0, 60).map((rec) => (
                  <tr key={rec.recordId}>
                    <td className="p-3 font-mono">{rec.sessionDate}</td>
                    <td className="p-3 font-semibold text-white">
                      {rec.activityTitle} — {rec.sessionTitle}
                    </td>
                    <td className="p-3">{rec.selectedClass || '—'}</td>
                    <td className="p-3">{rec.unitName}</td>
                    <td className="p-3">
                      {rec.correctionApplied ? (
                        <span className="px-2 py-0.5 rounded bg-amber-950 border border-amber-700 text-amber-300 text-[10px] font-bold">
                          Corrected
                        </span>
                      ) : (
                        <span className="text-slate-500">Original</span>
                      )}
                    </td>
                  </tr>
                ))}
                {drilldownRecords.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-slate-500">
                      No session records for current selection.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
