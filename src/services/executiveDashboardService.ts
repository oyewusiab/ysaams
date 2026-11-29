/**
 * ============================================================================
 * YSA Attendance Management System (YSA AMS)
 * Module: Executive Dashboard & Operational Intelligence Service
 * Stake: Abeokuta, Nigeria, Obantoko Stake
 * Timezone: Strict 'Africa/Lagos' (UTC+1, WAT)
 * ============================================================================
 *
 * AUTHORITATIVE METRIC DICTIONARY:
 * 1. Registered YSAs:
 *    - Source: `public.members`
 *    - Calculation: Count of distinct member profiles where `is_active = TRUE` and `is_merged` is not TRUE, scoped to authorized `home_unit_id`.
 *    - Date Scope: Current snapshot (explicitly labelled as current census snapshot, never called "active participants").
 * 2. Unique YSAs Reached (Unique Attendees):
 *    - Source: `public.attendance_records` + `public.session_visitors` joined to held `public.activity_sessions`
 *    - Calculation: Distinct non-voided `member_id`s + distinct non-voided, unmerged visitor identities in qualifying held sessions (`status IN ('active', 'closed')`), scoped to authorized units.
 *    - Date Scope: Selected reporting period.
 * 3. Total Attendance Records:
 *    - Source: `public.attendance_records` + `public.session_visitors` joined to held `public.activity_sessions`
 *    - Calculation: Count of valid non-voided member check-ins + valid non-voided visitor check-ins in qualifying held sessions (`status IN ('active', 'closed')`), scoped to authorized units.
 *    - Date Scope: Selected reporting period.
 * 4. Sessions Held:
 *    - Source: `public.activity_sessions`
 *    - Calculation: Count of sessions with `status IN ('active', 'closed')` within `[startDate, endDate]` where the session's `participating_units` includes at least one authorized unit (or is stake-wide `NULL`/empty). Excludes `draft` and `cancelled` sessions.
 *    - Date Scope: Selected reporting period.
 * 5. Active Activities:
 *    - Source: `public.activities` + `public.activity_sessions`
 *    - Calculation: Distinct `activity_id`s with >= 1 held session (`status IN ('active', 'closed')`) in the selected period, paired with total configured activity definitions (`public.activities`).
 *    - Date Scope: Selected reporting period + current configured total.
 * 6. Average Attendance per Held Session:
 *    - Source: Total Attendance Records / Sessions Held
 *    - Calculation: `Math.round((totalAttendanceRecords / heldSessionsCount) * 10) / 10` when `heldSessionsCount > 0`; `null` when `heldSessionsCount === 0`.
 *    - Date Scope: Selected reporting period.
 * 7. Unit Participation:
 *    - Source: `public.stake_units`, `public.members`, `public.attendance_records`, `public.session_visitors`
 *    - Calculation: Per unit: Registered YSAs (snapshot), Unique Attendees (selected period), Total Attendance Records (selected period, attributed via `recorded_unit_id` / `inviting_unit_id`), and Held Sessions Attended. No participation rate percentage is computed when denominator compatibility cannot be guaranteed across visitors and cross-unit check-ins.
 *    - Date Scope: Selected reporting period (+ Registered YSAs current snapshot).
 * 8. Activity Participation:
 *    - Source: `public.activities`, `public.activity_sessions`, `public.attendance_records`, `public.session_visitors`
 *    - Calculation: Per activity: Actual check-ins, Unique attendees, Held sessions count, and Average attendance per held session.
 *    - Date Scope: Selected reporting period.
 */

import { supabase } from '../lib/supabase'
import {
  ActivityDefinition,
  ActivitySession,
  AppRole,
  StakeUnit
} from '../types/database'
import {
  formatLagosDateDisplay,
  getComparablePreviousPeriod,
  getLagosDate,
  getLast30DaysRangeLagos,
  getLast7DaysRangeLagos,
  getPreviousMonthRangeLagos,
  getThisMonthRangeLagos,
  getThisWeekRangeLagos,
  getThisYearRangeLagos,
  getTodayRangeLagos
} from '../lib/timezone'

export type DashboardPeriodType =
  | 'today'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'previous_month'
  | 'this_year'
  | 'custom_range'

export interface DashboardPeriodFilter {
  periodType: DashboardPeriodType
  customStartDate?: string
  customEndDate?: string
}

export interface ResolvedDashboardPeriod {
  periodType: DashboardPeriodType
  startDate: string
  endDate: string
  periodLabel: string
  previousStartDate: string
  previousEndDate: string
  previousPeriodLabel: string
  durationDays: number
  aggregationGranularity: 'daily' | 'weekly' | 'monthly'
}

export interface MetricDictionaryEntry {
  id: string
  metric: string
  authoritativeSource: string
  calculation: string
  dateScope: 'Current snapshot' | 'Selected period'
}

export const EXECUTIVE_DASHBOARD_METRIC_DICTIONARY: readonly MetricDictionaryEntry[] = [
  {
    id: 'registered_ysas',
    metric: 'Registered YSAs',
    authoritativeSource: 'Actual member records (public.members)',
    calculation:
      'Distinct active, non-merged member profiles (is_active = TRUE, is_merged = FALSE) assigned to authorized home unit(s).',
    dateScope: 'Current snapshot'
  },
  {
    id: 'unique_attendees',
    metric: 'Unique YSAs reached',
    authoritativeSource: 'Actual attendance records (public.attendance_records & public.session_visitors)',
    calculation:
      'Distinct non-voided member UUIDs plus distinct non-voided visitor identities recorded in qualifying held sessions.',
    dateScope: 'Selected period'
  },
  {
    id: 'attendance_records',
    metric: 'Total attendance records',
    authoritativeSource: 'Actual attendance records (public.attendance_records & public.session_visitors)',
    calculation:
      'Total valid non-voided check-in events (members + visitors) in qualifying held sessions (status IN active, closed).',
    dateScope: 'Selected period'
  },
  {
    id: 'sessions_held',
    metric: 'Sessions held',
    authoritativeSource: 'Activity sessions (public.activity_sessions)',
    calculation:
      'Sessions within the selected period with qualifying held/completed status (active or closed), excluding draft and cancelled sessions.',
    dateScope: 'Selected period'
  },
  {
    id: 'active_activities',
    metric: 'Active activities',
    authoritativeSource: 'Activity definitions & sessions (public.activities & public.activity_sessions)',
    calculation:
      'Distinct activity programmes that held at least one active or closed session during the selected period (out of total configured activities).',
    dateScope: 'Selected period'
  },
  {
    id: 'average_attendance',
    metric: 'Average attendance per held session',
    authoritativeSource: 'Attendance records and held sessions',
    calculation:
      'Total valid attendance records divided by qualifying held sessions in the selected period (rounded to 1 decimal place; null if 0 held sessions).',
    dateScope: 'Selected period'
  },
  {
    id: 'unit_participation',
    metric: 'Unit participation',
    authoritativeSource: 'Attendance records and unit attribution (public.stake_units, public.members, public.attendance_records)',
    calculation:
      'Per stake unit: Registered YSAs (current snapshot), unique attendees, total check-ins attributed by recorded/inviting unit, and held sessions attended.',
    dateScope: 'Selected period'
  },
  {
    id: 'activity_participation',
    metric: 'Activity participation',
    authoritativeSource: 'Attendance records and activity/session relationship',
    calculation:
      'Per activity programme: Total check-ins, unique attendees, held sessions count, and average attendance per held session.',
    dateScope: 'Selected period'
  }
] as const

export const CANONICAL_STAKE_UNITS: readonly { unitName: string; unitType: 'ward' | 'branch' }[] = [
  { unitName: 'Abiola-Way Ward', unitType: 'ward' },
  { unitName: 'Camp Ward', unitType: 'ward' },
  { unitName: 'Kugba Ward', unitType: 'ward' },
  { unitName: 'Obantoko Ward', unitType: 'ward' },
  { unitName: 'Odeda Ward', unitType: 'ward' },
  { unitName: 'Alabata Branch', unitType: 'branch' },
  { unitName: 'Apena Branch', unitType: 'branch' },
  { unitName: 'Apete Branch', unitType: 'branch' }
] as const

export interface DashboardKpiComparison {
  previousValue: number | null
  deltaValue: number | null
  deltaPercentage: number | null
  direction: 'up' | 'down' | 'flat' | 'unavailable'
  comparisonLabel: string
}

export interface DashboardKpiSummary {
  registeredYsas: {
    value: number
    isSnapshot: true
    activeUnitsCount: number
    maleCount: number
    femaleCount: number
  }
  uniqueYsasReached: {
    value: number
    memberAttendees: number
    visitorAttendees: number
    comparison: DashboardKpiComparison
    sparkline: number[]
  }
  totalAttendanceRecords: {
    value: number
    memberCheckIns: number
    visitorCheckIns: number
    comparison: DashboardKpiComparison
    sparkline: number[]
  }
  sessionsHeld: {
    value: number
    activeNowCount: number
    closedCount: number
    scheduledDraftCount: number
    cancelledCount: number
    comparison: DashboardKpiComparison
  }
  activeActivities: {
    value: number
    totalConfiguredActivities: number
    activitiesWithAttendanceCount: number
    comparison: DashboardKpiComparison
  }
  averageAttendancePerSession: {
    value: number | null
    heldSessionsDenominator: number
    comparison: DashboardKpiComparison
  }
}

export interface DashboardTrendPoint {
  bucketKey: string
  label: string
  shortLabel: string
  startDate: string
  endDate: string
  totalRecords: number
  memberRecords: number
  visitorRecords: number
  uniqueAttendees: number
  sessionsHeld: number
}

export interface DashboardUnitEngagementRow {
  unitId: string
  unitName: string
  unitType: 'ward' | 'branch'
  isActive: boolean
  isAuthorizedInScope: boolean
  dataStatus: 'ok' | 'unavailable'
  registeredYsas: number
  uniqueAttendees: number
  memberAttendees: number
  visitorAttendees: number
  totalAttendanceRecords: number
  heldSessionsAttended: number
  shareOfPeriodAttendancePct: number
}

export interface DashboardActivityPerformanceRow {
  activityId: string
  activityTitle: string
  category: string
  isSkillAcquisition: boolean
  configuredClassesCount: number
  sessionsHeldCount: number
  scheduledUpcomingCount: number
  totalAttendanceRecords: number
  uniqueAttendees: number
  memberRecords: number
  visitorRecords: number
  averageAttendancePerSession: number | null
  shareOfAttendancePct: number
  mostRecentSessionDate: string | null
  mostRecentSessionTitle: string | null
}

export interface DashboardSessionOperationItem {
  id: string
  activityId: string
  activityTitle: string
  activityCategory: string
  sessionTitle: string
  sessionDate: string
  formattedDate: string
  startTime: string
  scheduledEndTime: string | null
  gracePeriodMinutes: number
  effectiveLockAt: string | null
  status: 'draft' | 'active' | 'closed' | 'cancelled'
  participatingUnitIds: string[] | null
  participatingUnitsLabel: string
  attendanceCount: number
  memberAttendanceCount: number
  visitorAttendanceCount: number
  requiresAttentionReason?: string | null
}

export interface DashboardOperationalAlert {
  id: string
  severity: 'attention' | 'info' | 'governance'
  category:
    | 'unit_zero_attendance'
    | 'activity_unscheduled'
    | 'session_requires_review'
    | 'pending_adjustments'
    | 'pending_corrections'
    | 'open_duplicate_cases'
    | 'incomplete_configuration'
  title: string
  whatHappened: string
  whyItMatters: string
  availableActionLabel: string
  actionTarget?: {
    route: 'activities' | 'attendance' | 'members' | 'reports' | 'units' | 'users'
    reportSection?: 'standard' | 'gathering_place' | 'individual_analytics' | 'adjustments'
    adjustmentsSubtab?: 'adjustments' | 'corrections' | 'reconciliation'
    unitId?: string
    activityId?: string
    sessionId?: string
  }
}

export interface PendingGovernanceCounts {
  pendingAdjustmentsCount: number | null
  pendingCorrectionsCount: number | null
  openDuplicateCasesCount: number | null
  pendingReopenRequestsCount: number | null
}

export interface ExecutiveDashboardDataset {
  period: ResolvedDashboardPeriod
  lastUpdatedIso: string
  scope: {
    isStakeWide: boolean
    scopeLabel: string
    authorizedUnitIds: string[] | null
    authorizedUnitNames: string[]
  }
  kpis: DashboardKpiSummary
  trend: DashboardTrendPoint[]
  unitEngagement: {
    wards: DashboardUnitEngagementRow[]
    branches: DashboardUnitEngagementRow[]
    allUnits: DashboardUnitEngagementRow[]
    unassignedVisitorRecords: number
  }
  activityPerformance: DashboardActivityPerformanceRow[]
  sessionOperations: {
    activeSessions: DashboardSessionOperationItem[]
    upcomingScheduledSessions: DashboardSessionOperationItem[]
    recentlyClosedSessions: DashboardSessionOperationItem[]
    sessionsRequiringAttention: DashboardSessionOperationItem[]
  }
  recentSessions: DashboardSessionOperationItem[]
  alerts: DashboardOperationalAlert[]
  governanceCounts: PendingGovernanceCounts
}

export interface RawAttendanceRowForDashboard {
  id: string
  session_id: string
  member_id: string
  recorded_unit_id: string
  selected_class?: string | null
  check_in_time: string
  is_voided?: boolean | null
}

export interface RawVisitorRowForDashboard {
  id: string
  session_id: string
  full_name: string
  contact_phone?: string | null
  is_church_member?: boolean | null
  inviting_unit_id?: string | null
  selected_class?: string | null
  is_voided?: boolean | null
  merged_into_member_id?: string | null
  created_at: string
}

export interface RawMemberRowForDashboard {
  id: string
  full_name: string
  gender?: 'male' | 'female' | null
  home_unit_id: string
  is_active: boolean
  is_merged?: boolean | null
}

/**
 * Resolves any dashboard reporting period selection into deterministic YYYY-MM-DD boundaries
 * in `Africa/Lagos`, along with its equivalent-duration previous period and chart aggregation granularity.
 */
export function resolveDashboardPeriod(
  filter: DashboardPeriodFilter,
  referenceDate: Date = new Date()
): ResolvedDashboardPeriod {
  const todayStr = getLagosDate(referenceDate)
  let startDate = todayStr
  let endDate = todayStr
  let periodLabel = ''

  switch (filter.periodType) {
    case 'today': {
      const r = getTodayRangeLagos(referenceDate)
      startDate = r.startDate
      endDate = r.endDate
      periodLabel = `Today (${formatLagosDateDisplay(startDate)})`
      break
    }
    case 'last_7_days': {
      const r = getLast7DaysRangeLagos(referenceDate)
      startDate = r.startDate
      endDate = r.endDate
      periodLabel = `Last 7 Days (${formatLagosDateDisplay(startDate)} – ${formatLagosDateDisplay(endDate)})`
      break
    }
    case 'last_30_days': {
      const r = getLast30DaysRangeLagos(referenceDate)
      startDate = r.startDate
      endDate = r.endDate
      periodLabel = `Last 30 Days (${formatLagosDateDisplay(startDate)} – ${formatLagosDateDisplay(endDate)})`
      break
    }
    case 'this_month': {
      const r = getThisMonthRangeLagos(referenceDate)
      startDate = r.startDate
      endDate = r.endDate
      periodLabel = `This Month (${formatLagosDateDisplay(startDate)} – ${formatLagosDateDisplay(endDate)})`
      break
    }
    case 'previous_month': {
      const r = getPreviousMonthRangeLagos(referenceDate)
      startDate = r.startDate
      endDate = r.endDate
      periodLabel = `Previous Month (${formatLagosDateDisplay(startDate)} – ${formatLagosDateDisplay(endDate)})`
      break
    }
    case 'this_year': {
      const r = getThisYearRangeLagos(referenceDate)
      startDate = r.startDate
      endDate = r.endDate
      periodLabel = `This Year (${formatLagosDateDisplay(startDate)} – ${formatLagosDateDisplay(endDate)})`
      break
    }
    case 'custom_range': {
      const rawStart = (filter.customStartDate || '').trim() || todayStr
      const rawEnd = (filter.customEndDate || '').trim() || rawStart
      if (rawStart <= rawEnd) {
        startDate = rawStart
        endDate = rawEnd
      } else {
        startDate = rawEnd
        endDate = rawStart
      }
      periodLabel =
        startDate === endDate
          ? formatLagosDateDisplay(startDate)
          : `${formatLagosDateDisplay(startDate)} – ${formatLagosDateDisplay(endDate)}`
      break
    }
  }

  const startMs = new Date(`${startDate}T12:00:00Z`).getTime()
  const endMs = new Date(`${endDate}T12:00:00Z`).getTime()
  const durationDays = Math.max(1, Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1)

  const prev = getComparablePreviousPeriod(startDate, endDate)
  const previousPeriodLabel =
    prev.startDate === prev.endDate
      ? formatLagosDateDisplay(prev.startDate)
      : `${formatLagosDateDisplay(prev.startDate)} – ${formatLagosDateDisplay(prev.endDate)}`

  const aggregationGranularity: 'daily' | 'weekly' | 'monthly' =
    durationDays <= 31 ? 'daily' : durationDays <= 120 ? 'weekly' : 'monthly'

  return {
    periodType: filter.periodType,
    startDate,
    endDate,
    periodLabel,
    previousStartDate: prev.startDate,
    previousEndDate: prev.endDate,
    previousPeriodLabel,
    durationDays,
    aggregationGranularity
  }
}

export function buildKpiComparison(
  currentValue: number | null,
  previousValue: number | null,
  previousPeriodLabel: string
): DashboardKpiComparison {
  if (currentValue === null || previousValue === null) {
    return {
      previousValue: null,
      deltaValue: null,
      deltaPercentage: null,
      direction: 'unavailable',
      comparisonLabel: 'No prior baseline'
    }
  }

  const deltaValue = Math.round((currentValue - previousValue) * 10) / 10
  if (previousValue === 0) {
    if (currentValue === 0) {
      return {
        previousValue: 0,
        deltaValue: 0,
        deltaPercentage: null,
        direction: 'flat',
        comparisonLabel: `0 in prior period (${previousPeriodLabel})`
      }
    }
    return {
      previousValue: 0,
      deltaValue,
      deltaPercentage: null,
      direction: 'up',
      comparisonLabel: `+${deltaValue} vs 0 in prior period`
    }
  }

  const deltaPercentage = Math.round(((currentValue - previousValue) / previousValue) * 1000) / 10
  const direction: 'up' | 'down' | 'flat' =
    deltaValue > 0 ? 'up' : deltaValue < 0 ? 'down' : 'flat'

  return {
    previousValue,
    deltaValue,
    deltaPercentage,
    direction,
    comparisonLabel: `vs ${previousValue} in prior period`
  }
}

/**
 * Formats an AppRole into a clear executive display title.
 */
export function formatRoleDisplayTitle(
  roles: AppRole[],
  isStakePresident = false,
  isStakeWideAuthorizedYsaLeader = false
): string {
  if (!roles || roles.length === 0) return 'Authorized Leader'
  if (roles.includes('system_admin')) return 'System Administrator'
  if (roles.includes('stake_presidency')) {
    return isStakePresident ? 'Stake President' : 'Stake Presidency'
  }
  if (roles.includes('stake_clerk')) return 'Stake Clerk'
  if (roles.includes('ysa_leader')) {
    return isStakeWideAuthorizedYsaLeader ? 'Stake YSA Leader' : 'Unit YSA Leader'
  }
  if (roles.includes('bishop')) return 'Bishop'
  if (roles.includes('branch_president')) return 'Branch President'
  if (roles.includes('ward_clerk')) return 'Ward Clerk'
  if (roles.includes('branch_clerk')) return 'Branch Clerk'
  return 'Authorized Leader'
}

/**
 * Checks whether a session is relevant to the user's unit scope.
 * Stake-wide users (`authorizedUnitIds === null`) see all sessions.
 * Unit-scoped users see stake-wide sessions (`participatingUnits` empty/null) AND sessions
 * that include at least one of their assigned units.
 */
export function isSessionInUnitScope(
  session: Pick<ActivitySession, 'participatingUnits'>,
  authorizedUnitIds: string[] | null
): boolean {
  if (authorizedUnitIds === null) return true
  if (authorizedUnitIds.length === 0) return false
  if (!session.participatingUnits || session.participatingUnits.length === 0) {
    return true
  }
  return session.participatingUnits.some((uId) => authorizedUnitIds.includes(uId))
}

const weekMondayCache = new Map<string, string>()

function getWeekMondayLagos(dateStr: string): string {
  const hit = weekMondayCache.get(dateStr)
  if (hit !== undefined) return hit
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  const wRange = getThisWeekRangeLagos(dt)
  if (weekMondayCache.size < 2000) {
    weekMondayCache.set(dateStr, wRange.startDate)
  }
  return wRange.startDate
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function formatShortDateLabel(dateStr: string): string {
  const parts = dateStr.split('-')
  if (parts.length !== 3) return dateStr
  const m = parseInt(parts[1], 10)
  const d = parseInt(parts[2], 10)
  return `${d} ${SHORT_MONTHS[m - 1] || ''}`
}

function formatMonthBucketLabel(monthKey: string): { label: string; shortLabel: string } {
  const [yStr, mStr] = monthKey.split('-')
  const m = parseInt(mStr, 10)
  const shortM = SHORT_MONTHS[m - 1] || mStr
  return {
    label: `${shortM} ${yStr}`,
    shortLabel: shortM
  }
}

export interface ComputeExecutiveDashboardParams {
  period: ResolvedDashboardPeriod
  units: StakeUnit[]
  members: RawMemberRowForDashboard[]
  activities: ActivityDefinition[]
  sessions: ActivitySession[]
  currentAttendance: RawAttendanceRowForDashboard[]
  currentVisitors: RawVisitorRowForDashboard[]
  previousAttendance: RawAttendanceRowForDashboard[]
  previousVisitors: RawVisitorRowForDashboard[]
  recentAttendance: RawAttendanceRowForDashboard[]
  recentVisitors: RawVisitorRowForDashboard[]
  authorizedUnitIds: string[] | null
  hasStakeWideReadAccess: boolean
  governanceCounts?: PendingGovernanceCounts
  referenceDate?: Date
}

/**
 * Pure, deterministic aggregation engine for the Executive Dashboard.
 * Exported for comprehensive unit testing and reconciliation verification against `reportService`.
 */
export function computeExecutiveDashboardDataset(
  params: ComputeExecutiveDashboardParams
): ExecutiveDashboardDataset {
  const {
    period,
    units,
    members,
    activities,
    sessions,
    currentAttendance,
    currentVisitors,
    previousAttendance,
    previousVisitors,
    recentAttendance,
    recentVisitors,
    authorizedUnitIds,
    hasStakeWideReadAccess,
    governanceCounts = {
      pendingAdjustmentsCount: null,
      pendingCorrectionsCount: null,
      openDuplicateCasesCount: null,
      pendingReopenRequestsCount: null
    },
    referenceDate = new Date()
  } = params

  const todayLagos = getLagosDate(referenceDate)
  const nowIso = referenceDate.toISOString()

  // 1. Resolve Unit Scope
  const authorizedUnitSet =
    authorizedUnitIds !== null ? new Set(authorizedUnitIds) : null

  const scopedUnits =
    authorizedUnitSet !== null
      ? units.filter((u) => authorizedUnitSet.has(u.id))
      : units

  const unitMap = new Map<string, StakeUnit>()
  units.forEach((u) => unitMap.set(u.id, u))

  const activityMap = new Map<string, ActivityDefinition>()
  activities.forEach((a) => activityMap.set(a.id, a))

  const scopeLabel = hasStakeWideReadAccess
    ? 'Stake-Wide (All 8 Units)'
    : scopedUnits.length > 0
    ? scopedUnits.map((u) => u.unitName).join(', ')
    : 'No Assigned Unit'

  // 2. Active Member Census Snapshot (strictly excluding archived and merged members)
  const activeScopedMembers = members.filter((m) => {
    if (!m.is_active || m.is_merged) return false
    if (authorizedUnitSet !== null && !authorizedUnitSet.has(m.home_unit_id)) return false
    return true
  })

  const membersByUnit = new Map<string, number>()
  let maleMembers = 0
  let femaleMembers = 0
  for (const m of activeScopedMembers) {
    membersByUnit.set(m.home_unit_id, (membersByUnit.get(m.home_unit_id) || 0) + 1)
    if (m.gender === 'male') maleMembers += 1
    else if (m.gender === 'female') femaleMembers += 1
  }

  // 3. Filter Sessions by Scope & Period
  const scopedSessions = sessions.filter((s) => isSessionInUnitScope(s, authorizedUnitIds))

  const currentPeriodSessions = scopedSessions.filter(
    (s) => s.sessionDate >= period.startDate && s.sessionDate <= period.endDate
  )
  const previousPeriodSessions = scopedSessions.filter(
    (s) =>
      s.sessionDate >= period.previousStartDate &&
      s.sessionDate <= period.previousEndDate
  )

  // Qualifying Held Sessions: strictly 'active' or 'closed' (excludes 'draft' and 'cancelled')
  const currentHeldSessions = currentPeriodSessions.filter(
    (s) => s.status === 'active' || s.status === 'closed'
  )
  const previousHeldSessions = previousPeriodSessions.filter(
    (s) => s.status === 'active' || s.status === 'closed'
  )

  const currentHeldSessionIds = new Set(currentHeldSessions.map((s) => s.id))
  const previousHeldSessionIds = new Set(previousHeldSessions.map((s) => s.id))
  const currentHeldSessionMap = new Map(currentHeldSessions.map((s) => [s.id, s]))

  // 4. Filter Valid (Non-Voided) Attendance & Visitor Records for Current & Previous Periods
  const validCurrentMemberAtt = currentAttendance.filter((r) => {
    if (r.is_voided) return false
    if (!currentHeldSessionIds.has(r.session_id)) return false
    if (authorizedUnitSet !== null && !authorizedUnitSet.has(r.recorded_unit_id)) return false
    return true
  })

  const validCurrentVisitorAtt = currentVisitors.filter((v) => {
    if (v.is_voided) return false
    if (!currentHeldSessionIds.has(v.session_id)) return false
    if (authorizedUnitSet !== null) {
      if (!v.inviting_unit_id || !authorizedUnitSet.has(v.inviting_unit_id)) return false
    }
    return true
  })

  const validPrevMemberAtt = previousAttendance.filter((r) => {
    if (r.is_voided) return false
    if (!previousHeldSessionIds.has(r.session_id)) return false
    if (authorizedUnitSet !== null && !authorizedUnitSet.has(r.recorded_unit_id)) return false
    return true
  })

  const validPrevVisitorAtt = previousVisitors.filter((v) => {
    if (v.is_voided) return false
    if (!previousHeldSessionIds.has(v.session_id)) return false
    if (authorizedUnitSet !== null) {
      if (!v.inviting_unit_id || !authorizedUnitSet.has(v.inviting_unit_id)) return false
    }
    return true
  })

  // 5. Unique Attendees Calculation (matching reportService.getComprehensiveReport rules)
  const currentDistinctMembers = new Set<string>()
  for (const r of validCurrentMemberAtt) {
    if (r.member_id) currentDistinctMembers.add(r.member_id)
  }
  const currentDistinctVisitors = new Set<string>()
  for (const v of validCurrentVisitorAtt) {
    const key = v.id || `${(v.full_name || '').toLowerCase().trim()}_${v.contact_phone || ''}`
    currentDistinctVisitors.add(key)
  }
  const currentUniqueAttendees = currentDistinctMembers.size + currentDistinctVisitors.size

  const prevDistinctMembers = new Set<string>()
  for (const r of validPrevMemberAtt) {
    if (r.member_id) prevDistinctMembers.add(r.member_id)
  }
  const prevDistinctVisitors = new Set<string>()
  for (const v of validPrevVisitorAtt) {
    const key = v.id || `${(v.full_name || '').toLowerCase().trim()}_${v.contact_phone || ''}`
    prevDistinctVisitors.add(key)
  }
  const prevUniqueAttendees = prevDistinctMembers.size + prevDistinctVisitors.size

  const currentTotalRecords = validCurrentMemberAtt.length + validCurrentVisitorAtt.length
  const prevTotalRecords = validPrevMemberAtt.length + validPrevVisitorAtt.length

  const currentHeldCount = currentHeldSessions.length
  const prevHeldCount = previousHeldSessions.length

  const currentAvgAttendance =
    currentHeldCount > 0
      ? Math.round((currentTotalRecords / currentHeldCount) * 10) / 10
      : null
  const prevAvgAttendance =
    prevHeldCount > 0 ? Math.round((prevTotalRecords / prevHeldCount) * 10) / 10 : null

  const currentActiveActivityIds = new Set(currentHeldSessions.map((s) => s.activityId))
  const prevActiveActivityIds = new Set(previousHeldSessions.map((s) => s.activityId))

  // 6. Build Attendance Trend Dataset (Responsive to selected reporting period)
  const trendBuckets = new Map<
    string,
    {
      bucketKey: string
      label: string
      shortLabel: string
      startDate: string
      endDate: string
      memberRecords: number
      visitorRecords: number
      memberIds: Set<string>
      visitorKeys: Set<string>
      sessionIds: Set<string>
    }
  >()

  const getOrCreateBucket = (sessionDate: string) => {
    let bucketKey = sessionDate
    if (period.aggregationGranularity === 'weekly') {
      bucketKey = getWeekMondayLagos(sessionDate)
    } else if (period.aggregationGranularity === 'monthly') {
      bucketKey = sessionDate.slice(0, 7)
    }

    const existing = trendBuckets.get(bucketKey)
    if (existing) return existing

    let label = ''
    let shortLabel = ''
    let bStart = sessionDate
    let bEnd = sessionDate

    if (period.aggregationGranularity === 'weekly') {
      const monday = bucketKey
      bStart = monday
      const [y, m, d] = monday.split('-').map(Number)
      const sunDt = new Date(Date.UTC(y, m - 1, d + 6, 12, 0, 0))
      bEnd = getLagosDate(sunDt)
      label = `Week of ${formatShortDateLabel(monday)} – ${formatShortDateLabel(bEnd)}`
      shortLabel = `Wk ${formatShortDateLabel(monday)}`
    } else if (period.aggregationGranularity === 'monthly') {
      const mFmt = formatMonthBucketLabel(bucketKey)
      label = mFmt.label
      shortLabel = mFmt.shortLabel
      bStart = `${bucketKey}-01`
      bEnd = `${bucketKey}-31`
    } else {
      label = formatLagosDateDisplay(sessionDate)
      shortLabel = formatShortDateLabel(sessionDate)
    }

    const created = {
      bucketKey,
      label,
      shortLabel,
      startDate: bStart,
      endDate: bEnd,
      memberRecords: 0,
      visitorRecords: 0,
      memberIds: new Set<string>(),
      visitorKeys: new Set<string>(),
      sessionIds: new Set<string>()
    }
    trendBuckets.set(bucketKey, created)
    return created
  }

  for (const s of currentHeldSessions) {
    const b = getOrCreateBucket(s.sessionDate)
    b.sessionIds.add(s.id)
  }

  for (const r of validCurrentMemberAtt) {
    const sess = currentHeldSessionMap.get(r.session_id)
    if (!sess) continue
    const b = getOrCreateBucket(sess.sessionDate)
    b.memberRecords += 1
    if (r.member_id) b.memberIds.add(r.member_id)
  }

  for (const v of validCurrentVisitorAtt) {
    const sess = currentHeldSessionMap.get(v.session_id)
    if (!sess) continue
    const b = getOrCreateBucket(sess.sessionDate)
    b.visitorRecords += 1
    const vKey = v.id || `${(v.full_name || '').toLowerCase().trim()}_${v.contact_phone || ''}`
    b.visitorKeys.add(vKey)
  }

  const trend: DashboardTrendPoint[] = Array.from(trendBuckets.values())
    .sort((a, b) => a.bucketKey.localeCompare(b.bucketKey))
    .map((b) => ({
      bucketKey: b.bucketKey,
      label: b.label,
      shortLabel: b.shortLabel,
      startDate: b.startDate,
      endDate: b.endDate,
      totalRecords: b.memberRecords + b.visitorRecords,
      memberRecords: b.memberRecords,
      visitorRecords: b.visitorRecords,
      uniqueAttendees: b.memberIds.size + b.visitorKeys.size,
      sessionsHeld: b.sessionIds.size
    }))

  const recordsSparkline = trend.map((t) => t.totalRecords)
  const uniqueSparkline = trend.map((t) => t.uniqueAttendees)

  // 7. Unit Engagement Overview (All 8 Stake Units: 5 Wards + 3 Branches)
  interface UnitAccumulator {
    unit: StakeUnit
    memberIds: Set<string>
    visitorKeys: Set<string>
    memberCheckIns: number
    visitorCheckIns: number
    sessionIdsAttended: Set<string>
  }

  const unitAccMap = new Map<string, UnitAccumulator>()
  for (const u of scopedUnits) {
    unitAccMap.set(u.id, {
      unit: u,
      memberIds: new Set<string>(),
      visitorKeys: new Set<string>(),
      memberCheckIns: 0,
      visitorCheckIns: 0,
      sessionIdsAttended: new Set<string>()
    })
  }

  let unassignedVisitorRecords = 0

  for (const r of validCurrentMemberAtt) {
    const acc = unitAccMap.get(r.recorded_unit_id)
    if (acc) {
      acc.memberCheckIns += 1
      if (r.member_id) acc.memberIds.add(r.member_id)
      acc.sessionIdsAttended.add(r.session_id)
    }
  }

  for (const v of validCurrentVisitorAtt) {
    if (v.inviting_unit_id && unitAccMap.has(v.inviting_unit_id)) {
      const acc = unitAccMap.get(v.inviting_unit_id)!
      acc.visitorCheckIns += 1
      const vKey = v.id || `${(v.full_name || '').toLowerCase().trim()}_${v.contact_phone || ''}`
      acc.visitorKeys.add(vKey)
      acc.sessionIdsAttended.add(v.session_id)
    } else {
      unassignedVisitorRecords += 1
    }
  }

  const allUnitRows: DashboardUnitEngagementRow[] = Array.from(unitAccMap.values())
    .map((acc) => {
      const totalAttendanceRecords = acc.memberCheckIns + acc.visitorCheckIns
      const uniqueAttendees = acc.memberIds.size + acc.visitorKeys.size
      const registeredYsas = membersByUnit.get(acc.unit.id) || 0
      const shareOfPeriodAttendancePct =
        currentTotalRecords > 0
          ? Math.round((totalAttendanceRecords / currentTotalRecords) * 1000) / 10
          : 0

      return {
        unitId: acc.unit.id,
        unitName: acc.unit.unitName,
        unitType: acc.unit.unitType,
        isActive: acc.unit.isActive,
        isAuthorizedInScope: true,
        dataStatus: 'ok' as const,
        registeredYsas,
        uniqueAttendees,
        memberAttendees: acc.memberIds.size,
        visitorAttendees: acc.visitorKeys.size,
        totalAttendanceRecords,
        heldSessionsAttended: acc.sessionIdsAttended.size,
        shareOfPeriodAttendancePct
      }
    })
    .sort((a, b) => {
      if (b.totalAttendanceRecords !== a.totalAttendanceRecords) {
        return b.totalAttendanceRecords - a.totalAttendanceRecords
      }
      if (b.uniqueAttendees !== a.uniqueAttendees) {
        return b.uniqueAttendees - a.uniqueAttendees
      }
      return a.unitName.localeCompare(b.unitName)
    })

  const wardRows = allUnitRows.filter((u) => u.unitType === 'ward')
  const branchRows = allUnitRows.filter((u) => u.unitType === 'branch')

  // 8. Programme and Activity Performance
  interface ActivityAccumulator {
    activity: ActivityDefinition
    heldSessions: ActivitySession[]
    upcomingDraftSessions: ActivitySession[]
    memberCheckIns: number
    visitorCheckIns: number
    memberIds: Set<string>
    visitorKeys: Set<string>
  }

  const actAccMap = new Map<string, ActivityAccumulator>()
  for (const act of activities) {
    actAccMap.set(act.id, {
      activity: act,
      heldSessions: [],
      upcomingDraftSessions: [],
      memberCheckIns: 0,
      visitorCheckIns: 0,
      memberIds: new Set<string>(),
      visitorKeys: new Set<string>()
    })
  }

  for (const s of currentHeldSessions) {
    let acc = actAccMap.get(s.activityId)
    if (!acc) {
      const fallbackAct: ActivityDefinition = {
        id: s.activityId,
        title: s.activityTitle || s.sessionTitle,
        category: s.activityCategory || 'other',
        classOptions: s.classOptions || null,
        createdBy: '',
        createdAt: s.createdAt
      }
      acc = {
        activity: fallbackAct,
        heldSessions: [],
        upcomingDraftSessions: [],
        memberCheckIns: 0,
        visitorCheckIns: 0,
        memberIds: new Set<string>(),
        visitorKeys: new Set<string>()
      }
      actAccMap.set(s.activityId, acc)
    }
    acc.heldSessions.push(s)
  }

  for (const s of scopedSessions) {
    if (s.status === 'draft' && s.sessionDate >= todayLagos) {
      const acc = actAccMap.get(s.activityId)
      if (acc) acc.upcomingDraftSessions.push(s)
    }
  }

  for (const r of validCurrentMemberAtt) {
    const sess = currentHeldSessionMap.get(r.session_id)
    if (!sess) continue
    const acc = actAccMap.get(sess.activityId)
    if (acc) {
      acc.memberCheckIns += 1
      if (r.member_id) acc.memberIds.add(r.member_id)
    }
  }

  for (const v of validCurrentVisitorAtt) {
    const sess = currentHeldSessionMap.get(v.session_id)
    if (!sess) continue
    const acc = actAccMap.get(sess.activityId)
    if (acc) {
      acc.visitorCheckIns += 1
      const vKey = v.id || `${(v.full_name || '').toLowerCase().trim()}_${v.contact_phone || ''}`
      acc.visitorKeys.add(vKey)
    }
  }

  const activityPerformance: DashboardActivityPerformanceRow[] = Array.from(actAccMap.values())
    .map((acc) => {
      const totalAttendanceRecords = acc.memberCheckIns + acc.visitorCheckIns
      const uniqueAttendees = acc.memberIds.size + acc.visitorKeys.size
      const sessionsHeldCount = acc.heldSessions.length
      const averageAttendancePerSession =
        sessionsHeldCount > 0
          ? Math.round((totalAttendanceRecords / sessionsHeldCount) * 10) / 10
          : null
      const shareOfAttendancePct =
        currentTotalRecords > 0
          ? Math.round((totalAttendanceRecords / currentTotalRecords) * 1000) / 10
          : 0

      const sortedHeld = [...acc.heldSessions].sort((a, b) =>
        b.sessionDate.localeCompare(a.sessionDate)
      )
      const latestSession = sortedHeld[0] || null
      const configuredClassesCount = Array.isArray(acc.activity.classOptions)
        ? acc.activity.classOptions.filter((c) => Boolean(c && c.trim())).length
        : 0
      const isSkillAcquisition =
        configuredClassesCount > 0 ||
        acc.activity.category.toLowerCase().includes('skill acquisition') ||
        acc.activity.title.toLowerCase().includes('skill acquisition')

      return {
        activityId: acc.activity.id,
        activityTitle: acc.activity.title,
        category: acc.activity.category,
        isSkillAcquisition,
        configuredClassesCount,
        sessionsHeldCount,
        scheduledUpcomingCount: acc.upcomingDraftSessions.length,
        totalAttendanceRecords,
        uniqueAttendees,
        memberRecords: acc.memberCheckIns,
        visitorRecords: acc.visitorCheckIns,
        averageAttendancePerSession,
        shareOfAttendancePct,
        mostRecentSessionDate: latestSession?.sessionDate || null,
        mostRecentSessionTitle: latestSession?.sessionTitle || null
      }
    })
    .sort((a, b) => {
      if (b.totalAttendanceRecords !== a.totalAttendanceRecords) {
        return b.totalAttendanceRecords - a.totalAttendanceRecords
      }
      if (b.sessionsHeldCount !== a.sessionsHeldCount) {
        return b.sessionsHeldCount - a.sessionsHeldCount
      }
      return a.activityTitle.localeCompare(b.activityTitle)
    })

  const activitiesWithAttendanceCount = activityPerformance.filter(
    (a) => a.totalAttendanceRecords > 0
  ).length

  // 9. Session Attendance Count Lookup (Combining Period Records + Recent Session Records)
  const sessionAttendanceCounts = new Map<
    string,
    { members: number; visitors: number }
  >()

  const seenMemberRecordIds = new Set<string>()
  const seenVisitorRecordIds = new Set<string>()

  const registerMemberRec = (r: RawAttendanceRowForDashboard) => {
    if (r.is_voided || seenMemberRecordIds.has(r.id)) return
    if (authorizedUnitSet !== null && !authorizedUnitSet.has(r.recorded_unit_id)) return
    seenMemberRecordIds.add(r.id)
    const cur = sessionAttendanceCounts.get(r.session_id) || { members: 0, visitors: 0 }
    cur.members += 1
    sessionAttendanceCounts.set(r.session_id, cur)
  }

  const registerVisitorRec = (v: RawVisitorRowForDashboard) => {
    if (v.is_voided || seenVisitorRecordIds.has(v.id)) return
    if (authorizedUnitSet !== null) {
      if (!v.inviting_unit_id || !authorizedUnitSet.has(v.inviting_unit_id)) return
    }
    seenVisitorRecordIds.add(v.id)
    const cur = sessionAttendanceCounts.get(v.session_id) || { members: 0, visitors: 0 }
    cur.visitors += 1
    sessionAttendanceCounts.set(v.session_id, cur)
  }

  validCurrentMemberAtt.forEach(registerMemberRec)
  validCurrentVisitorAtt.forEach(registerVisitorRec)
  recentAttendance.forEach(registerMemberRec)
  recentVisitors.forEach(registerVisitorRec)

  const formatParticipatingUnitsLabel = (unitIds?: string[] | null): string => {
    if (!unitIds || unitIds.length === 0) return 'Stake-Wide (All Units)'
    const names = unitIds
      .map((id) => unitMap.get(id)?.unitName)
      .filter((n): n is string => Boolean(n))
    if (names.length === 0) return `${unitIds.length} Unit(s)`
    if (names.length <= 2) return names.join(', ')
    return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`
  }

  const toSessionOperationItem = (s: ActivitySession): DashboardSessionOperationItem => {
    const act = activityMap.get(s.activityId)
    const counts = sessionAttendanceCounts.get(s.id) || { members: 0, visitors: 0 }
    const totalAtt = counts.members + counts.visitors

    let requiresAttentionReason: string | null = null
    if (s.status === 'active') {
      if (s.effectiveLockAt && s.effectiveLockAt < nowIso) {
        requiresAttentionReason =
          'Scheduled check-in window and grace period have elapsed while session remains in active status.'
      } else if (s.sessionDate < todayLagos) {
        requiresAttentionReason = `Session from ${formatLagosDateDisplay(s.sessionDate)} is still open in active status and should be closed.`
      }
    } else if (s.status === 'draft' && s.sessionDate < todayLagos) {
      requiresAttentionReason = `Scheduled draft session date (${formatLagosDateDisplay(s.sessionDate)}) has passed without being initiated or cancelled.`
    } else if (s.status === 'closed' && totalAtt === 0 && s.sessionDate >= period.startDate && s.sessionDate <= period.endDate) {
      requiresAttentionReason = 'Session was closed with zero recorded attendance check-ins.'
    }

    return {
      id: s.id,
      activityId: s.activityId,
      activityTitle: act?.title || s.activityTitle || s.sessionTitle,
      activityCategory: act?.category || s.activityCategory || 'other',
      sessionTitle: s.sessionTitle,
      sessionDate: s.sessionDate,
      formattedDate: formatLagosDateDisplay(s.sessionDate),
      startTime: s.startTime,
      scheduledEndTime: s.scheduledEndTime || null,
      gracePeriodMinutes: s.gracePeriodMinutes || 0,
      effectiveLockAt: s.effectiveLockAt || null,
      status: s.status,
      participatingUnitIds: s.participatingUnits || null,
      participatingUnitsLabel: formatParticipatingUnitsLabel(s.participatingUnits),
      attendanceCount: totalAtt,
      memberAttendanceCount: counts.members,
      visitorAttendanceCount: counts.visitors,
      requiresAttentionReason
    }
  }

  const allScopedSessionItems = scopedSessions.map(toSessionOperationItem)

  const activeSessions = allScopedSessionItems.filter((s) => s.status === 'active')
  const upcomingScheduledSessions = allScopedSessionItems
    .filter((s) => s.status === 'draft' && s.sessionDate >= todayLagos)
    .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))
    .slice(0, 6)

  const recentlyClosedSessions = allScopedSessionItems
    .filter((s) => s.status === 'closed')
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))
    .slice(0, 6)

  const sessionsRequiringAttention = allScopedSessionItems
    .filter((s) => Boolean(s.requiresAttentionReason))
    .slice(0, 6)

  const recentSessions = allScopedSessionItems.slice(0, 8)

  // 10. Leadership Attention and Alerts ("Needs Attention")
  const alerts: DashboardOperationalAlert[] = []

  // Alert A: Sessions requiring operational review (overdue active or past uninitiated draft)
  const overdueActiveSessions = allScopedSessionItems.filter(
    (s) =>
      s.status === 'active' &&
      ((s.effectiveLockAt && s.effectiveLockAt < nowIso) || s.sessionDate < todayLagos)
  )
  if (overdueActiveSessions.length > 0) {
    const first = overdueActiveSessions[0]
    alerts.push({
      id: 'alert-overdue-active-sessions',
      severity: 'attention',
      category: 'session_requires_review',
      title: `${overdueActiveSessions.length} Active Session${overdueActiveSessions.length === 1 ? '' : 's'} Past Scheduled Window`,
      whatHappened:
        overdueActiveSessions.length === 1
          ? `"${first.sessionTitle}" (${first.formattedDate}) remains in active status after its scheduled time window.`
          : `${overdueActiveSessions.length} sessions (including "${first.sessionTitle}") remain in active status after their scheduled time window.`,
      whyItMatters:
        'Closing completed sessions revokes open terminal leases and finalizes official attendance registers.',
      availableActionLabel: 'Review Sessions',
      actionTarget: {
        route: 'activities',
        sessionId: first.id
      }
    })
  }

  const pastDraftSessions = allScopedSessionItems.filter(
    (s) => s.status === 'draft' && s.sessionDate < todayLagos
  )
  if (pastDraftSessions.length > 0) {
    const first = pastDraftSessions[0]
    alerts.push({
      id: 'alert-past-draft-sessions',
      severity: 'info',
      category: 'session_requires_review',
      title: `${pastDraftSessions.length} Uninitiated Past Draft Session${pastDraftSessions.length === 1 ? '' : 's'}`,
      whatHappened:
        pastDraftSessions.length === 1
          ? `"${first.sessionTitle}" was scheduled for ${first.formattedDate} in draft status and was never started.`
          : `${pastDraftSessions.length} draft sessions have past dates without being initiated, postponed, or cancelled.`,
      whyItMatters:
        'Postponing or cancelling unheld draft sessions keeps the Stake schedule accurate.',
      availableActionLabel: 'Manage Schedule',
      actionTarget: {
        route: 'activities',
        sessionId: first.id
      }
    })
  }

  // Alert B: Units with zero attendance recorded in the selected period (only when held sessions > 0)
  const zeroAttendanceUnits = allUnitRows.filter(
    (u) => u.isActive && u.dataStatus === 'ok' && u.totalAttendanceRecords === 0
  )
  if (currentHeldCount > 0 && zeroAttendanceUnits.length > 0) {
    const unitNames = zeroAttendanceUnits.map((u) => u.unitName).join(', ')
    alerts.push({
      id: 'alert-units-zero-attendance',
      severity: 'attention',
      category: 'unit_zero_attendance',
      title: `${zeroAttendanceUnits.length} Unit${zeroAttendanceUnits.length === 1 ? '' : 's'} With Zero Recorded Check-Ins`,
      whatHappened: `No attendance records were returned for ${unitNames} across ${currentHeldCount} held session${currentHeldCount === 1 ? '' : 's'} in ${period.periodLabel}.`,
      whyItMatters:
        'Ensures unit leaders can verify whether members attended without checking in or need outreach support.',
      availableActionLabel: 'Inspect Unit Report',
      actionTarget: {
        route: 'reports',
        reportSection: 'standard',
        unitId: zeroAttendanceUnits[0].unitId
      }
    })
  }

  // Alert C: Activities with no scheduled sessions
  const unscheduledActivities = activities.filter(
    (act) => !scopedSessions.some((s) => s.activityId === act.id && s.status !== 'cancelled')
  )
  if (unscheduledActivities.length > 0) {
    const actNames = unscheduledActivities
      .slice(0, 3)
      .map((a) => a.title)
      .join(', ')
    alerts.push({
      id: 'alert-unscheduled-activities',
      severity: 'info',
      category: 'activity_unscheduled',
      title: `${unscheduledActivities.length} Activity Programme${unscheduledActivities.length === 1 ? '' : 's'} With No Scheduled Sessions`,
      whatHappened: `${actNames}${unscheduledActivities.length > 3 ? ` (+${unscheduledActivities.length - 3} more)` : ''} ${unscheduledActivities.length === 1 ? 'has' : 'have'} no active, closed, or upcoming draft sessions.`,
      whyItMatters:
        'Configured activity templates require a scheduled session before check-in terminals can be opened.',
      availableActionLabel: 'Schedule Session',
      actionTarget: {
        route: 'activities',
        activityId: unscheduledActivities[0].id
      }
    })
  }

  // Alert D: Skill Acquisition activity missing configured classes
  const skillActivitiesMissingClasses = activities.filter((act) => {
    const isSkill =
      act.category.toLowerCase().includes('skill acquisition') ||
      act.title.toLowerCase().includes('skill acquisition')
    const hasClasses =
      Array.isArray(act.classOptions) &&
      act.classOptions.some((c) => Boolean(c && c.trim()))
    return isSkill && !hasClasses
  })
  if (skillActivitiesMissingClasses.length > 0) {
    alerts.push({
      id: 'alert-skill-acquisition-missing-classes',
      severity: 'attention',
      category: 'incomplete_configuration',
      title: 'Skill Acquisition Class Options Not Configured',
      whatHappened: `"${skillActivitiesMissingClasses[0].title}" is categorized as Skill Acquisition but has zero concurrent classes configured.`,
      whyItMatters:
        'Participants checking into Skill Acquisition sessions must select a valid configured class.',
      availableActionLabel: 'Configure Classes',
      actionTarget: {
        route: 'activities',
        activityId: skillActivitiesMissingClasses[0].id
      }
    })
  }

  // Alert E: Pending Attendance Adjustments
  if (
    governanceCounts.pendingAdjustmentsCount !== null &&
    governanceCounts.pendingAdjustmentsCount > 0
  ) {
    alerts.push({
      id: 'alert-pending-adjustments',
      severity: 'governance',
      category: 'pending_adjustments',
      title: `${governanceCounts.pendingAdjustmentsCount} Pending Attendance Adjustment${governanceCounts.pendingAdjustmentsCount === 1 ? '' : 's'}`,
      whatHappened: `${governanceCounts.pendingAdjustmentsCount} manual attendance adjustment request${governanceCounts.pendingAdjustmentsCount === 1 ? ' is' : 's are'} awaiting leadership review.`,
      whyItMatters:
        'Pending adjustments are not reflected in official monthly registers until approved.',
      availableActionLabel: 'Review Adjustments',
      actionTarget: {
        route: 'reports',
        reportSection: 'adjustments',
        adjustmentsSubtab: 'adjustments'
      }
    })
  }

  // Alert F: Pending Consent-Based Attendance Corrections
  if (
    governanceCounts.pendingCorrectionsCount !== null &&
    governanceCounts.pendingCorrectionsCount > 0
  ) {
    alerts.push({
      id: 'alert-pending-corrections',
      severity: 'governance',
      category: 'pending_corrections',
      title: `${governanceCounts.pendingCorrectionsCount} Attendance Correction${governanceCounts.pendingCorrectionsCount === 1 ? '' : 's'} Awaiting Consent`,
      whatHappened: `${governanceCounts.pendingCorrectionsCount} correction proposal${governanceCounts.pendingCorrectionsCount === 1 ? ' is' : 's are'} awaiting participant verification or review.`,
      whyItMatters:
        'Unresolved identity or unit corrections can affect unit attribution in monthly reports.',
      availableActionLabel: 'View Corrections',
      actionTarget: {
        route: 'reports',
        reportSection: 'adjustments',
        adjustmentsSubtab: 'corrections'
      }
    })
  }

  // Alert G: Open Duplicate Participant Cases
  if (
    governanceCounts.openDuplicateCasesCount !== null &&
    governanceCounts.openDuplicateCasesCount > 0
  ) {
    alerts.push({
      id: 'alert-open-duplicate-cases',
      severity: 'governance',
      category: 'open_duplicate_cases',
      title: `${governanceCounts.openDuplicateCasesCount} Flagged Duplicate Participant Case${governanceCounts.openDuplicateCasesCount === 1 ? '' : 's'}`,
      whatHappened: `${governanceCounts.openDuplicateCasesCount} potential duplicate participant profile${governanceCounts.openDuplicateCasesCount === 1 ? ' has' : 's have'} been flagged for comparison.`,
      whyItMatters:
        'Reconciling duplicate records consolidates visit histories and ensures accurate unique YSA reach.',
      availableActionLabel: 'Open Reconciliation',
      actionTarget: {
        route: 'reports',
        reportSection: 'adjustments',
        adjustmentsSubtab: 'reconciliation'
      }
    })
  }

  // 11. Assemble KPI Summary
  const kpis: DashboardKpiSummary = {
    registeredYsas: {
      value: activeScopedMembers.length,
      isSnapshot: true,
      activeUnitsCount: scopedUnits.filter((u) => u.isActive).length,
      maleCount: maleMembers,
      femaleCount: femaleMembers
    },
    uniqueYsasReached: {
      value: currentUniqueAttendees,
      memberAttendees: currentDistinctMembers.size,
      visitorAttendees: currentDistinctVisitors.size,
      comparison: buildKpiComparison(
        currentUniqueAttendees,
        prevUniqueAttendees,
        period.previousPeriodLabel
      ),
      sparkline: uniqueSparkline
    },
    totalAttendanceRecords: {
      value: currentTotalRecords,
      memberCheckIns: validCurrentMemberAtt.length,
      visitorCheckIns: validCurrentVisitorAtt.length,
      comparison: buildKpiComparison(
        currentTotalRecords,
        prevTotalRecords,
        period.previousPeriodLabel
      ),
      sparkline: recordsSparkline
    },
    sessionsHeld: {
      value: currentHeldCount,
      activeNowCount: currentPeriodSessions.filter((s) => s.status === 'active').length,
      closedCount: currentPeriodSessions.filter((s) => s.status === 'closed').length,
      scheduledDraftCount: currentPeriodSessions.filter((s) => s.status === 'draft').length,
      cancelledCount: currentPeriodSessions.filter((s) => s.status === 'cancelled').length,
      comparison: buildKpiComparison(
        currentHeldCount,
        prevHeldCount,
        period.previousPeriodLabel
      )
    },
    activeActivities: {
      value: currentActiveActivityIds.size,
      totalConfiguredActivities: activities.length,
      activitiesWithAttendanceCount,
      comparison: buildKpiComparison(
        currentActiveActivityIds.size,
        prevActiveActivityIds.size,
        period.previousPeriodLabel
      )
    },
    averageAttendancePerSession: {
      value: currentAvgAttendance,
      heldSessionsDenominator: currentHeldCount,
      comparison: buildKpiComparison(
        currentAvgAttendance,
        prevAvgAttendance,
        period.previousPeriodLabel
      )
    }
  }

  return {
    period,
    lastUpdatedIso: nowIso,
    scope: {
      isStakeWide: hasStakeWideReadAccess,
      scopeLabel,
      authorizedUnitIds,
      authorizedUnitNames: scopedUnits.map((u) => u.unitName)
    },
    kpis,
    trend,
    unitEngagement: {
      wards: wardRows,
      branches: branchRows,
      allUnits: allUnitRows,
      unassignedVisitorRecords
    },
    activityPerformance,
    sessionOperations: {
      activeSessions,
      upcomingScheduledSessions,
      recentlyClosedSessions,
      sessionsRequiringAttention
    },
    recentSessions,
    alerts,
    governanceCounts
  }
}

// ============================================================================
// LIVE DATA FETCHING & CACHING SERVICE
// ============================================================================

interface DashboardCacheEntry {
  timestamp: number
  dataset: ExecutiveDashboardDataset
}

const DASHBOARD_CACHE_TTL_MS = 30_000
const dashboardCache = new Map<string, DashboardCacheEntry>()
const dashboardInflight = new Map<string, Promise<ExecutiveDashboardDataset>>()

export function invalidateExecutiveDashboardCache(): void {
  dashboardCache.clear()
  dashboardInflight.clear()
}

async function fetchAttendanceForSessionIds(
  sessionIds: string[],
  targetUnitIds: string[]
): Promise<{
  attendance: RawAttendanceRowForDashboard[]
  visitors: RawVisitorRowForDashboard[]
}> {
  if (sessionIds.length === 0) {
    return { attendance: [], visitors: [] }
  }

  let attQuery = supabase
    .from('attendance_records')
    .select('id, session_id, member_id, recorded_unit_id, selected_class, check_in_time, is_voided')
    .in('session_id', sessionIds)

  if (targetUnitIds.length > 0) {
    attQuery = attQuery.in('recorded_unit_id', targetUnitIds)
  }

  let visQuery = supabase
    .from('session_visitors')
    .select(
      'id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, selected_class, is_voided, created_at'
    )
    .in('session_id', sessionIds)

  if (targetUnitIds.length > 0) {
    visQuery = visQuery.in('inviting_unit_id', targetUnitIds)
  }

  const [attRes, visRes] = await Promise.all([attQuery, visQuery])

  let resolvedAtt: RawAttendanceRowForDashboard[] = (attRes.data as any[]) || []
  if (attRes.error) {
    const msg = (attRes.error.message || '').toLowerCase()
    if (msg.includes('is_voided') || msg.includes('selected_class')) {
      let fallbackAtt = supabase
        .from('attendance_records')
        .select('id, session_id, member_id, recorded_unit_id, check_in_time')
        .in('session_id', sessionIds)
      if (targetUnitIds.length > 0) {
        fallbackAtt = fallbackAtt.in('recorded_unit_id', targetUnitIds)
      }
      const fb = await fallbackAtt
      if (fb.error) throw new Error(fb.error.message)
      resolvedAtt = (fb.data as any[]) || []
    } else {
      throw new Error(attRes.error.message)
    }
  }

  let resolvedVis: RawVisitorRowForDashboard[] = (visRes.data as any[]) || []
  if (visRes.error) {
    const msg = (visRes.error.message || '').toLowerCase()
    if (msg.includes('is_voided') || msg.includes('selected_class')) {
      let fallbackVis = supabase
        .from('session_visitors')
        .select('id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, created_at')
        .in('session_id', sessionIds)
      if (targetUnitIds.length > 0) {
        fallbackVis = fallbackVis.in('inviting_unit_id', targetUnitIds)
      }
      const fb = await fallbackVis
      if (fb.error) throw new Error(fb.error.message)
      resolvedVis = (fb.data as any[]) || []
    } else {
      throw new Error(visRes.error.message)
    }
  }

  return {
    attendance: resolvedAtt,
    visitors: resolvedVis
  }
}

async function fetchGovernanceCountsSafe(): Promise<PendingGovernanceCounts> {
  const [adjRes, corrRes, dupRes] = await Promise.all([
    supabase
      .from('attendance_adjustments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending_approval')
      .then((r) => (r.error ? null : r.count ?? 0), () => null),
    supabase
      .from('attendance_corrections')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending_consent')
      .then((r) => (r.error ? null : r.count ?? 0), () => null),
    supabase
      .from('participant_duplicate_cases')
      .select('id', { count: 'exact', head: true })
      .in('status', ['open', 'under_review'])
      .then((r) => (r.error ? null : r.count ?? 0), () => null)
  ])

  return {
    pendingAdjustmentsCount: adjRes,
    pendingCorrectionsCount: corrRes,
    openDuplicateCasesCount: dupRes,
    pendingReopenRequestsCount: null
  }
}

export const executiveDashboardService = {
  resolveDashboardPeriod,
  computeExecutiveDashboardDataset,
  buildKpiComparison,
  formatRoleDisplayTitle,
  isSessionInUnitScope,
  invalidateExecutiveDashboardCache,

  async fetchExecutiveDashboardData(params: {
    periodFilter: DashboardPeriodFilter
    authorizedUnitIds: string[] | null
    hasStakeWideReadAccess: boolean
    forceRefresh?: boolean
  }): Promise<ExecutiveDashboardDataset> {
    const {
      periodFilter,
      authorizedUnitIds,
      hasStakeWideReadAccess,
      forceRefresh = false
    } = params

    const period = resolveDashboardPeriod(periodFilter)
    const scopeKey =
      authorizedUnitIds === null
        ? 'stake_wide'
        : [...authorizedUnitIds].sort().join(',') || 'empty_scope'
    const cacheKey = `${scopeKey}|${period.periodType}|${period.startDate}|${period.endDate}`

    if (!forceRefresh) {
      const hit = dashboardCache.get(cacheKey)
      if (hit && Date.now() - hit.timestamp < DASHBOARD_CACHE_TTL_MS) {
        return hit.dataset
      }
      const pending = dashboardInflight.get(cacheKey)
      if (pending) return pending
    }

    const requestPromise = (async () => {
      // Fail-closed if unit-scoped user has 0 assigned units
      if (!hasStakeWideReadAccess && authorizedUnitIds !== null && authorizedUnitIds.length === 0) {
        return computeExecutiveDashboardDataset({
          period,
          units: [],
          members: [],
          activities: [],
          sessions: [],
          currentAttendance: [],
          currentVisitors: [],
          previousAttendance: [],
          previousVisitors: [],
          recentAttendance: [],
          recentVisitors: [],
          authorizedUnitIds: [],
          hasStakeWideReadAccess: false
        })
      }

      // 1. Fetch Units, Members (minimal census projection), Activities, Sessions, and Governance counts in parallel
      let unitsQuery = supabase
        .from('stake_units')
        .select('id, unit_name, unit_type, is_active, created_at, updated_at')
        .order('unit_name', { ascending: true })

      let membersQuery = supabase
        .from('members')
        .select('id, full_name, gender, home_unit_id, is_active, is_merged')
        .eq('is_active', true)

      if (!hasStakeWideReadAccess && authorizedUnitIds && authorizedUnitIds.length > 0) {
        unitsQuery = unitsQuery.in('id', authorizedUnitIds)
        membersQuery = membersQuery.in('home_unit_id', authorizedUnitIds)
      }

      const [unitsRes, membersRes, activitiesRes, sessionsRes, governanceCounts] =
        await Promise.all([
          unitsQuery,
          membersQuery,
          supabase
            .from('activities')
            .select('*')
            .order('created_at', { ascending: false }),
          supabase
            .from('activity_sessions')
            .select('*')
            .order('session_date', { ascending: false }),
          fetchGovernanceCountsSafe()
        ])

      if (unitsRes.error) throw new Error(unitsRes.error.message)
      if (activitiesRes.error) throw new Error(activitiesRes.error.message)
      if (sessionsRes.error) throw new Error(sessionsRes.error.message)

      let rawMembers: RawMemberRowForDashboard[] = (membersRes.data as any[]) || []
      if (membersRes.error) {
        if ((membersRes.error.message || '').toLowerCase().includes('is_merged')) {
          let fbMemQuery = supabase
            .from('members')
            .select('id, full_name, gender, home_unit_id, is_active')
            .eq('is_active', true)
          if (!hasStakeWideReadAccess && authorizedUnitIds && authorizedUnitIds.length > 0) {
            fbMemQuery = fbMemQuery.in('home_unit_id', authorizedUnitIds)
          }
          const fbMem = await fbMemQuery
          if (fbMem.error) throw new Error(fbMem.error.message)
          rawMembers = (fbMem.data as any[]) || []
        } else {
          throw new Error(membersRes.error.message)
        }
      }

      const units: StakeUnit[] = (unitsRes.data || []).map((u: any) => ({
        id: u.id,
        unitName: u.unit_name,
        unitType: u.unit_type,
        isActive: u.is_active,
        createdAt: u.created_at,
        updatedAt: u.updated_at
      }))

      const activities: ActivityDefinition[] = (activitiesRes.data || []).map((a: any) => ({
        id: a.id,
        title: a.title,
        description: a.description,
        category: a.category,
        classOptions: Array.isArray(a.class_options) ? a.class_options : null,
        defaultParticipatingUnits: a.default_participating_units,
        createdBy: a.created_by,
        createdAt: a.created_at,
        updatedAt: a.updated_at
      }))

      const actMap = new Map(activities.map((a) => [a.id, a]))

      const sessions: ActivitySession[] = (sessionsRes.data || []).map((s: any) => {
        const parentAct = actMap.get(s.activity_id)
        return {
          id: s.id,
          activityId: s.activity_id,
          activityTitle: parentAct?.title,
          activityCategory: parentAct?.category,
          classOptions: Array.isArray(s.class_options)
            ? s.class_options
            : parentAct?.classOptions || null,
          sessionTitle: s.session_title,
          sessionDate: s.session_date,
          startTime: s.start_time,
          scheduledEndTime: s.scheduled_end_time,
          gracePeriodMinutes: s.grace_period_minutes || 0,
          effectiveLockAt: null,
          timezone: s.timezone || 'Africa/Lagos',
          status: s.status,
          maxTerminals: s.max_terminals,
          codeHash: s.code_hash,
          codeExpiresAt: s.code_expires_at,
          visitorRegistrationEnabled: s.visitor_registration_enabled,
          participatingUnits: s.participating_units,
          initiatedBy: s.initiated_by,
          initiatedAt: s.initiated_at,
          closedAt: s.closed_at,
          closedBy: s.closed_by,
          cancelledAt: s.cancelled_at,
          cancelledBy: s.cancelled_by,
          cancellationReason: s.cancellation_reason,
          postponedAt: s.postponed_at,
          postponedBy: s.postponed_by,
          postponementReason: s.postponement_reason,
          createdAt: s.created_at,
          updatedAt: s.updated_at
        }
      })

      const targetUnitIds = units.map((u) => u.id)
      const effectiveAuthUnitIds = hasStakeWideReadAccess ? null : targetUnitIds

      // 2. Identify Session IDs for Current Period, Comparable Previous Period, and Top 8 Recent Sessions
      const scopedSessions = sessions.filter((s) =>
        isSessionInUnitScope(s, effectiveAuthUnitIds)
      )

      const currentHeldSessionIds = scopedSessions
        .filter(
          (s) =>
            (s.status === 'active' || s.status === 'closed') &&
            s.sessionDate >= period.startDate &&
            s.sessionDate <= period.endDate
        )
        .map((s) => s.id)

      const prevHeldSessionIds = scopedSessions
        .filter(
          (s) =>
            (s.status === 'active' || s.status === 'closed') &&
            s.sessionDate >= period.previousStartDate &&
            s.sessionDate <= period.previousEndDate
        )
        .map((s) => s.id)

      const recentSessionIds = scopedSessions
        .slice(0, 10)
        .map((s) => s.id)
        .filter((id) => !currentHeldSessionIds.includes(id))

      // Combine session IDs into a single batched query for attendance_records and session_visitors
      const allNeededSessionIds = Array.from(
        new Set([...currentHeldSessionIds, ...prevHeldSessionIds, ...recentSessionIds])
      )

      const { attendance: allAtt, visitors: allVis } = await fetchAttendanceForSessionIds(
        allNeededSessionIds,
        hasStakeWideReadAccess ? [] : targetUnitIds
      )

      const currentSet = new Set(currentHeldSessionIds)
      const prevSet = new Set(prevHeldSessionIds)
      const recentSet = new Set(recentSessionIds)

      const currentAttendance = allAtt.filter((a) => currentSet.has(a.session_id))
      const currentVisitors = allVis.filter((v) => currentSet.has(v.session_id))

      const previousAttendance = allAtt.filter((a) => prevSet.has(a.session_id))
      const previousVisitors = allVis.filter((v) => prevSet.has(v.session_id))

      const recentAttendance = allAtt.filter((a) => recentSet.has(a.session_id))
      const recentVisitors = allVis.filter((v) => recentSet.has(v.session_id))

      const dataset = computeExecutiveDashboardDataset({
        period,
        units,
        members: rawMembers,
        activities,
        sessions,
        currentAttendance,
        currentVisitors,
        previousAttendance,
        previousVisitors,
        recentAttendance,
        recentVisitors,
        authorizedUnitIds: effectiveAuthUnitIds,
        hasStakeWideReadAccess,
        governanceCounts
      })

      dashboardCache.set(cacheKey, { timestamp: Date.now(), dataset })
      return dataset
    })()

    dashboardInflight.set(cacheKey, requestPromise)
    try {
      return await requestPromise
    } finally {
      dashboardInflight.delete(cacheKey)
    }
  }
}
