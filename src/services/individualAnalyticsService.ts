import { supabase } from '../lib/supabase'
import { DerivedLeadershipAccess } from '../context/AuthContext'
import { getComparablePreviousPeriod, getLagosDate } from '../lib/timezone'
import { exportToCsvAdvanced, exportToXlsxAdvanced } from '../lib/exportUtils'
import { reportService } from './reportService'
import {
  ActivitySession,
  AttendanceCorrectionRecord,
  AttendanceRecord,
  MemberRecord,
  SessionVisitor,
  StakeUnit
} from '../types/database'

export type EngagementTier = 'High' | 'Moderate' | 'Low' | 'Inactive'

export type AnalyticsReportType =
  | 'individual_summary'
  | 'individual_detailed_log'
  | 'multi_participant_comparison'
  | 'unit_ranking'
  | 'low_engagement_roster'
  | 'activity_class_matrix'

export interface AnalyticsFilterCriteria {
  startDate: string
  endDate: string
  unitIds: string[]
  activityIds: string[]
  classNames: string[]
  memberClassification: 'all' | 'members_only' | 'visitors_only'
  engagementTier: 'all' | EngagementTier
  searchQuery: string
}

export interface IndividualSessionAttendanceItem {
  recordId: string
  sessionId: string
  sessionDate: string
  sessionTitle: string
  activityId: string
  activityTitle: string
  selectedClass: string | null
  additionalClasses?: string[] | null
  unitId: string
  unitName: string
  classification: 'member' | 'non_member'
  checkInTime: string
  correctionApplied: boolean
}

export interface IndividualParticipationProfile {
  participantKey: string
  memberId: string | null
  fullName: string
  unitId: string
  unitName: string
  classification: 'member' | 'non_member'
  totalAttended: number
  eligibleOpportunities: number
  attendanceRate: number | null
  missedSessions: number
  activityBreakdown: Array<{
    activityId: string
    activityTitle: string
    count: number
    rate: number | null
  }>
  classBreakdown: Array<{
    className: string
    count: number
  }>
  firstAttendanceDate: string | null
  mostRecentAttendanceDate: string | null
  currentStreak: number
  longestStreak: number
  monthlyTrend: Array<{
    monthKey: string
    label: string
    attended: number
    eligible: number
    rate: number | null
  }>
  activityDiversityScore: number
  distinctActivitiesCount: number
  distinctClassesCount: number
  engagementTier: EngagementTier
  periodComparison: {
    previousAttended: number
    previousEligible: number
    previousRate: number | null
    attendanceDelta: number
    rateDelta: number | null
    previousPeriodLabel: string
  }
  appliedCorrectionsCount: number
  appliedCorrections: AttendanceCorrectionRecord[]
  attendedSessionRecords: IndividualSessionAttendanceItem[]
}

export interface IndividualAnalyticsDatasetResult {
  profiles: IndividualParticipationProfile[]
  summary: {
    totalParticipants: number
    memberParticipants: number
    nonMemberParticipants: number
    averageAttendanceRate: number | null
    highEngagementCount: number
    moderateEngagementCount: number
    lowOrInactiveCount: number
    totalAttendanceEvents: number
    totalEligibleSessions: number
    totalAppliedCorrections: number
  }
  charts: {
    monthlyTrend: Array<{ key: string; label: string; attended: number; uniqueParticipants: number }>
    activityDistribution: Array<{ key: string; label: string; count: number; uniqueParticipants: number }>
    classDistribution: Array<{ key: string; label: string; count: number }>
    engagementDistribution: Array<{ tier: EngagementTier; count: number }>
    unitRanking: Array<{
      unitId: string
      unitName: string
      participantCount: number
      totalVisits: number
      avgRate: number | null
    }>
  }
  allMatchingRecords: Array<
    IndividualSessionAttendanceItem & { participantKey: string; attendeeName: string }
  >
}

export interface ResolvedAnalyticsScope {
  authorized: boolean
  isReadOnly: boolean
  isStakeWide: boolean
  allowedUnitIds: string[] | null // null = all stake units
  allowedUnits: StakeUnit[]
  denialReason?: string
}

/**
 * Enforces strict Individual Participation Analytics authorization and Ward/Unit boundaries.
 * Permitted:
 *   - system_admin, stake_presidency, stake_clerk (read-only),
 *   - authorized ysa_leader (stake-wide or assigned units; unassigned fails closed),
 *   - ward-assigned bishop (strictly assigned Ward only).
 * Excluded:
 *   - branch_president, ward_clerk, branch_clerk, and unassigned accounts.
 */
export function resolveAnalyticsAccess(
  access: DerivedLeadershipAccess,
  units: StakeUnit[]
): ResolvedAnalyticsScope {
  if (!access.canAccessIndividualAnalytics) {
    return {
      authorized: false,
      isReadOnly: true,
      isStakeWide: false,
      allowedUnitIds: [],
      allowedUnits: [],
      denialReason:
        'Individual Participation Analytics is restricted to System Administrators, Stake Presidency, Stake Clerk (read-only), authorized YSA Leaders, and Ward Bishops.'
    }
  }

  if (access.analyticsUnitFilter === null) {
    return {
      authorized: true,
      isReadOnly: access.isClerkRoleOnly,
      isStakeWide: true,
      allowedUnitIds: null,
      allowedUnits: units
    }
  }

  const allowedIds = Array.from(new Set(access.analyticsUnitFilter.filter(Boolean)))
  if (allowedIds.length === 0) {
    return {
      authorized: false,
      isReadOnly: true,
      isStakeWide: false,
      allowedUnitIds: [],
      allowedUnits: [],
      denialReason: 'No valid unit assignments were found for this account.'
    }
  }

  return {
    authorized: true,
    isReadOnly: access.isClerkRoleOnly || access.isUnitLeader,
    isStakeWide: false,
    allowedUnitIds: allowedIds,
    allowedUnits: units.filter((u) => allowedIds.includes(u.id))
  }
}

export function classifyEngagementTier(rate: number | null, totalAttended: number): EngagementTier {
  if (totalAttended === 0 || rate === 0) return 'Inactive'
  if (rate === null) return totalAttended > 0 ? 'Moderate' : 'Inactive'
  if (rate >= 75) return 'High'
  if (rate >= 50) return 'Moderate'
  return 'Low'
}

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
]
const monthLabelCache = new Map<string, string>()

function formatMonthLabel(monthKey: string): string {
  const cached = monthLabelCache.get(monthKey)
  if (cached !== undefined) return cached
  const [yrStr, moStr] = monthKey.split('-')
  const yr = Number(yrStr)
  const mo = Number(moStr)
  if (!yr || !mo || mo < 1 || mo > 12) return monthKey
  const formatted = `${SHORT_MONTH_NAMES[mo - 1]} ${yr}`
  monthLabelCache.set(monthKey, formatted)
  return formatted
}

function isSessionEligibleForUnit(session: ActivitySession, unitId: string): boolean {
  if (!session.participatingUnits || session.participatingUnits.length === 0) return true
  if (!unitId) return true
  return session.participatingUnits.includes(unitId)
}

export interface ComputeIndividualAnalyticsInput {
  sessions: ActivitySession[]
  attendanceRecords: AttendanceRecord[]
  sessionVisitors: SessionVisitor[]
  members: MemberRecord[]
  units: StakeUnit[]
  appliedCorrections?: AttendanceCorrectionRecord[]
  criteria: AnalyticsFilterCriteria
  allowedUnitIds: string[] | null // enforced server/role scope; null = stake-wide
}

export function computeIndividualParticipationAnalytics(
  input: ComputeIndividualAnalyticsInput
): IndividualAnalyticsDatasetResult {
  const {
    sessions,
    attendanceRecords,
    sessionVisitors,
    members,
    units,
    appliedCorrections = [],
    criteria,
    allowedUnitIds
  } = input

  const unitMap = new Map(units.map((u) => [u.id, u.unitName]))
  const memberMap = new Map(members.map((m) => [m.id, m]))

  // Enforce allowedUnitIds over requested unitIds so unauthorized units can NEVER leak
  const effectiveUnitIds: string[] | null = (() => {
    if (allowedUnitIds === null) {
      return criteria.unitIds.length > 0 ? criteria.unitIds : null
    }
    if (criteria.unitIds.length > 0) {
      return allowedUnitIds.filter((id) => criteria.unitIds.includes(id))
    }
    return allowedUnitIds
  })()

  const prevRange = getComparablePreviousPeriod(criteria.startDate, criteria.endDate)

  // Held, non-cancelled sessions in selected activity/class filters
  const validSessions = sessions
    .filter((s) => {
      if (s.status === 'cancelled' || s.status === 'draft') return false
      if (
        criteria.activityIds.length > 0 &&
        !criteria.activityIds.includes('all') &&
        !criteria.activityIds.includes(s.activityId)
      ) {
        return false
      }
      if (criteria.classNames.length > 0 && !criteria.classNames.includes('all')) {
        const offered = (s.classOptions || []).map((c) => c.trim().toLowerCase())
        if (
          offered.length > 0 &&
          !criteria.classNames.some((c) => offered.includes(c.trim().toLowerCase()))
        ) {
          return false
        }
      }
      return true
    })
    .sort((a, b) => {
      const byDate = a.sessionDate.localeCompare(b.sessionDate)
      if (byDate !== 0) return byDate
      return (a.startTime || '').localeCompare(b.startTime || '')
    })

  const currentSessions = validSessions.filter(
    (s) => s.sessionDate >= criteria.startDate && s.sessionDate <= criteria.endDate
  )
  const previousSessions = validSessions.filter(
    (s) => s.sessionDate >= prevRange.startDate && s.sessionDate <= prevRange.endDate
  )

  const currentSessionMap = new Map(currentSessions.map((s) => [s.id, s]))
  const previousSessionMap = new Map(previousSessions.map((s) => [s.id, s]))

  interface ParticipantBucket {
    participantKey: string
    memberId: string | null
    fullName: string
    unitId: string
    unitName: string
    classification: 'member' | 'non_member'
    records: IndividualSessionAttendanceItem[]
    attendedSessionIds: Set<string>
    previousSessionIds: Set<string>
  }

  const buckets = new Map<string, ParticipantBucket>()

  const getOrCreateMemberBucket = (member: MemberRecord, fallbackUnitId?: string): ParticipantBucket => {
    const key = `member:${member.id}`
    let bucket = buckets.get(key)
    if (!bucket) {
      const uId = member.homeUnitId || fallbackUnitId || ''
      bucket = {
        participantKey: key,
        memberId: member.id,
        fullName: member.fullName,
        unitId: uId,
        unitName: member.homeUnitName || unitMap.get(uId) || 'Unassigned Unit',
        classification: 'member',
        records: [],
        attendedSessionIds: new Set<string>(),
        previousSessionIds: new Set<string>()
      }
      buckets.set(key, bucket)
    }
    return bucket
  }

  // Seed active registered members in scoped units so zero-attendance / Inactive participants are visible
  if (criteria.memberClassification !== 'visitors_only') {
    members.forEach((m) => {
      if (!m.isActive) return
      if (effectiveUnitIds !== null && !effectiveUnitIds.includes(m.homeUnitId)) return
      getOrCreateMemberBucket(m)
    })
  }

  const classFilterSet =
    criteria.classNames.length > 0 && !criteria.classNames.includes('all')
      ? new Set(criteria.classNames.map((c) => c.trim().toLowerCase()))
      : null

  // Process active (non-voided) member attendance records
  if (criteria.memberClassification !== 'visitors_only') {
    attendanceRecords.forEach((ar) => {
      if (ar.isVoided) return
      const session =
        currentSessionMap.get(ar.sessionId) || previousSessionMap.get(ar.sessionId)
      if (!session) return

      const recordClasses = [
        ar.selectedClass,
        ...(Array.isArray(ar.additionalClasses) ? ar.additionalClasses : [])
      ]
        .filter((cls): cls is string => Boolean(cls && cls.trim()))
        .map((cls) => cls.trim())

      if (classFilterSet) {
        const hasMatchingClass = recordClasses.some((cls) =>
          classFilterSet.has(cls.toLowerCase())
        )
        if (!hasMatchingClass) return
      }

      const member = ar.memberId ? memberMap.get(ar.memberId) : undefined
      const effUnitId = ar.unitId || member?.homeUnitId || ''
      if (effectiveUnitIds !== null && !effectiveUnitIds.includes(effUnitId)) return

      const key = ar.memberId
        ? `member:${ar.memberId}`
        : `member_name:${ar.attendeeName.trim().toLowerCase()}::${effUnitId}`

      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = member
          ? getOrCreateMemberBucket(member, effUnitId)
          : {
              participantKey: key,
              memberId: ar.memberId || null,
              fullName: ar.attendeeName,
              unitId: effUnitId,
              unitName: ar.unitName || unitMap.get(effUnitId) || 'Unassigned Unit',
              classification: 'member',
              records: [],
              attendedSessionIds: new Set<string>(),
              previousSessionIds: new Set<string>()
            }
        buckets.set(key, bucket)
      }

      if (currentSessionMap.has(ar.sessionId)) {
        if (!bucket.attendedSessionIds.has(ar.sessionId)) {
          bucket.attendedSessionIds.add(ar.sessionId)
          bucket.records.push({
            recordId: ar.id,
            sessionId: session.id,
            sessionDate: session.sessionDate,
            sessionTitle: session.sessionTitle,
            activityId: session.activityId,
            activityTitle: session.activityTitle || session.sessionTitle,
            selectedClass: ar.selectedClass || null,
            additionalClasses: Array.isArray(ar.additionalClasses) ? ar.additionalClasses : null,
            unitId: effUnitId,
            unitName: unitMap.get(effUnitId) || ar.unitName || bucket.unitName,
            classification: 'member',
            checkInTime: ar.checkInTime,
            correctionApplied: Boolean(ar.correctionId || ar.isManualAdjustment)
          })
        }
      } else if (previousSessionMap.has(ar.sessionId)) {
        bucket.previousSessionIds.add(ar.sessionId)
      }
    })
  }

  // Process active (non-voided) visitor attendance records
  if (criteria.memberClassification !== 'members_only') {
    sessionVisitors.forEach((sv) => {
      if (sv.isVoided) return
      const session =
        currentSessionMap.get(sv.sessionId) || previousSessionMap.get(sv.sessionId)
      if (!session) return

      if (classFilterSet) {
        const clsLower = (sv.selectedClass || '').trim().toLowerCase()
        if (!clsLower || !classFilterSet.has(clsLower)) return
      }

      const effUnitId = sv.invitingUnitId || ''
      if (effectiveUnitIds !== null && (!effUnitId || !effectiveUnitIds.includes(effUnitId))) {
        return
      }

      const key = `visitor:${sv.fullName.trim().toLowerCase()}::${effUnitId}`
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = {
          participantKey: key,
          memberId: null,
          fullName: sv.fullName.trim(),
          unitId: effUnitId,
          unitName: (effUnitId ? unitMap.get(effUnitId) : null) || sv.invitingUnitName || 'Visitor',
          classification: 'non_member',
          records: [],
          attendedSessionIds: new Set<string>(),
          previousSessionIds: new Set<string>()
        }
        buckets.set(key, bucket)
      }

      if (currentSessionMap.has(sv.sessionId)) {
        if (!bucket.attendedSessionIds.has(sv.sessionId)) {
          bucket.attendedSessionIds.add(sv.sessionId)
          bucket.records.push({
            recordId: sv.id,
            sessionId: session.id,
            sessionDate: session.sessionDate,
            sessionTitle: session.sessionTitle,
            activityId: session.activityId,
            activityTitle: session.activityTitle || session.sessionTitle,
            selectedClass: sv.selectedClass || null,
            unitId: effUnitId,
            unitName: bucket.unitName,
            classification: 'non_member',
            checkInTime: sv.createdAt,
            correctionApplied: Boolean(sv.correctionId)
          })
        }
      } else if (previousSessionMap.has(sv.sessionId)) {
        bucket.previousSessionIds.add(sv.sessionId)
      }
    })
  }

  const searchLower = criteria.searchQuery.trim().toLowerCase()

  const profiles: IndividualParticipationProfile[] = []
  const allMatchingRecords: IndividualAnalyticsDatasetResult['allMatchingRecords'] = []

  const globalMonthMap = new Map<
    string,
    { label: string; attended: number; participants: Set<string> }
  >()
  const globalActivityMap = new Map<
    string,
    { label: string; count: number; participants: Set<string> }
  >()
  const globalClassMap = new Map<string, number>()

  // Pre-index applied corrections by memberId and normalized attendeeName in O(C)
  const correctionsByMemberId = new Map<string, AttendanceCorrectionRecord[]>()
  const correctionsByName = new Map<string, AttendanceCorrectionRecord[]>()
  for (let i = 0; i < appliedCorrections.length; i++) {
    const c = appliedCorrections[i]
    if (c.status !== 'applied' && c.status !== 'applied_admin_override') continue
    const mId1 = c.targetMemberId
    const mId2 = c.oldValues?.memberId
    if (mId1) {
      const list = correctionsByMemberId.get(mId1) || []
      list.push(c)
      correctionsByMemberId.set(mId1, list)
    }
    if (mId2 && mId2 !== mId1) {
      const list = correctionsByMemberId.get(mId2) || []
      list.push(c)
      correctionsByMemberId.set(mId2, list)
    }
    const name1 = (c.oldValues?.attendeeName || '').toLowerCase()
    const name2 = (c.newValues?.attendeeName || '').toLowerCase()
    if (name1) {
      const list = correctionsByName.get(name1) || []
      list.push(c)
      correctionsByName.set(name1, list)
    }
    if (name2 && name2 !== name1) {
      const list = correctionsByName.get(name2) || []
      list.push(c)
      correctionsByName.set(name2, list)
    }
  }

  // Precompute per-unit session eligibility, activity counts, and monthly baseline once per unitId in O(U * S)
  interface UnitEligibilityPrecalc {
    eligibleSessions: ActivitySession[]
    eligibleCount: number
    prevEligibleCount: number
    activityCountById: Map<string, number>
    sortedMonths: Array<{ monthKey: string; label: string; eligible: number }>
    zeroAttendanceMonthlyTrend: Array<{
      monthKey: string
      label: string
      attended: number
      eligible: number
      rate: number | null
    }>
  }

  const unitEligibilityCache = new Map<string, UnitEligibilityPrecalc>()
  const getUnitEligibility = (unitId: string): UnitEligibilityPrecalc => {
    const key = unitId || '__unassigned__'
    const existing = unitEligibilityCache.get(key)
    if (existing) return existing

    const eligibleSessions = currentSessions.filter((s) => isSessionEligibleForUnit(s, unitId))
    const prevEligibleCount = previousSessions.filter((s) =>
      isSessionEligibleForUnit(s, unitId)
    ).length
    const activityCountById = new Map<string, number>()
    const monthMap = new Map<string, number>()

    for (let i = 0; i < eligibleSessions.length; i++) {
      const s = eligibleSessions[i]
      activityCountById.set(s.activityId, (activityCountById.get(s.activityId) || 0) + 1)
      const mKey = s.sessionDate.slice(0, 7)
      monthMap.set(mKey, (monthMap.get(mKey) || 0) + 1)
    }

    const sortedMonths = Array.from(monthMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([monthKey, eligible]) => ({
        monthKey,
        label: formatMonthLabel(monthKey),
        eligible
      }))

    const zeroAttendanceMonthlyTrend = sortedMonths.map((m) => ({
      monthKey: m.monthKey,
      label: m.label,
      attended: 0,
      eligible: m.eligible,
      rate: reportService.calculateAttendancePercentage(0, m.eligible)
    }))

    const built: UnitEligibilityPrecalc = {
      eligibleSessions,
      eligibleCount: eligibleSessions.length,
      prevEligibleCount,
      activityCountById,
      sortedMonths,
      zeroAttendanceMonthlyTrend
    }
    unitEligibilityCache.set(key, built)
    return built
  }

  for (const bucket of buckets.values()) {
    if (searchLower) {
      const matchName = bucket.fullName.toLowerCase().includes(searchLower)
      const matchUnit = bucket.unitName.toLowerCase().includes(searchLower)
      if (!matchName && !matchUnit) continue
    }

    const unitEligibility = getUnitEligibility(bucket.unitId)
    const eligibleForParticipant = unitEligibility.eligibleSessions
    const eligibleCount = unitEligibility.eligibleCount
    const totalAttended = bucket.attendedSessionIds.size
    const attendanceRate = reportService.calculateAttendancePercentage(
      totalAttended,
      eligibleCount
    )
    const missedSessions = Math.max(0, eligibleCount - totalAttended)
    const engagementTier = classifyEngagementTier(attendanceRate, totalAttended)

    if (criteria.engagementTier !== 'all' && engagementTier !== criteria.engagementTier) {
      continue
    }

    const sortedRecords =
      bucket.records.length > 1
        ? [...bucket.records].sort((a, b) =>
            a.sessionDate < b.sessionDate ? -1 : a.sessionDate > b.sessionDate ? 1 : 0
          )
        : bucket.records

    // Previous period comparison
    const prevEligible = unitEligibility.prevEligibleCount
    const prevAttended = bucket.previousSessionIds.size
    const prevRate = reportService.calculateAttendancePercentage(prevAttended, prevEligible)
    const rateDelta =
      attendanceRate !== null && prevRate !== null
        ? Math.round((attendanceRate - prevRate) * 10) / 10
        : null

    // Streaks (consecutive eligible sessions attended) & Monthly trend
    let currentStreak = 0
    let longestStreak = 0
    let monthlyTrend: IndividualParticipationProfile['monthlyTrend']

    if (totalAttended === 0) {
      monthlyTrend = unitEligibility.zeroAttendanceMonthlyTrend
    } else {
      let runningStreak = 0
      const attendedByMonth = new Map<string, number>()
      for (let i = 0; i < eligibleForParticipant.length; i++) {
        const sess = eligibleForParticipant[i]
        if (bucket.attendedSessionIds.has(sess.id)) {
          runningStreak += 1
          if (runningStreak > longestStreak) longestStreak = runningStreak
          const mKey = sess.sessionDate.slice(0, 7)
          attendedByMonth.set(mKey, (attendedByMonth.get(mKey) || 0) + 1)
        } else {
          runningStreak = 0
        }
      }
      currentStreak = runningStreak
      monthlyTrend = unitEligibility.sortedMonths.map((m) => {
        const attended = attendedByMonth.get(m.monthKey) || 0
        return {
          monthKey: m.monthKey,
          label: m.label,
          attended,
          eligible: m.eligible,
          rate: reportService.calculateAttendancePercentage(attended, m.eligible)
        }
      })
    }

    // Activity breakdown
    const actBuckets = new Map<string, { activityId: string; activityTitle: string; attended: number }>()
    for (let i = 0; i < sortedRecords.length; i++) {
      const rec = sortedRecords[i]
      const cur = actBuckets.get(rec.activityId) || {
        activityId: rec.activityId,
        activityTitle: rec.activityTitle,
        attended: 0
      }
      cur.attended += 1
      actBuckets.set(rec.activityId, cur)
    }

    const activityBreakdown = Array.from(actBuckets.values())
      .map((a) => {
        const eligibleForActivity = unitEligibility.activityCountById.get(a.activityId) || 0
        return {
          activityId: a.activityId,
          activityTitle: a.activityTitle,
          count: a.attended,
          rate: reportService.calculateAttendancePercentage(a.attended, eligibleForActivity)
        }
      })
      .sort((a, b) => b.count - a.count)

    // Class breakdown (includes preserved multi-class associations without double-counting sessions)
    const clsBuckets = new Map<string, number>()
    for (let i = 0; i < sortedRecords.length; i++) {
      const rec = sortedRecords[i]
      const classesForRecord = Array.from(
        new Set(
          [
            rec.selectedClass,
            ...(Array.isArray(rec.additionalClasses) ? rec.additionalClasses : [])
          ]
            .filter((c): c is string => Boolean(c && c.trim()))
            .map((c) => c.trim())
        )
      )
      for (let j = 0; j < classesForRecord.length; j++) {
        const cleanCls = classesForRecord[j]
        clsBuckets.set(cleanCls, (clsBuckets.get(cleanCls) || 0) + 1)
      }
    }
    const classBreakdown = Array.from(clsBuckets.entries())
      .map(([className, count]) => ({ className, count }))
      .sort((a, b) => b.count - a.count)

    const firstAttendanceDate = sortedRecords[0]?.sessionDate || null
    const mostRecentAttendanceDate =
      sortedRecords.length > 0 ? sortedRecords[sortedRecords.length - 1].sessionDate : null

    const distinctActivitiesCount = actBuckets.size
    const distinctClassesCount = clsBuckets.size
    const activityDiversityScore = distinctActivitiesCount + distinctClassesCount

    // Applied corrections matching participant (O(1) pre-indexed lookup)
    const matchedCorrections = bucket.memberId
      ? correctionsByMemberId.get(bucket.memberId) || []
      : correctionsByName.get(bucket.fullName.toLowerCase()) || []

    // Accumulate global chart stats
    sortedRecords.forEach((rec) => {
      allMatchingRecords.push({
        ...rec,
        participantKey: bucket.participantKey,
        attendeeName: bucket.fullName
      })

      const mKey = rec.sessionDate.slice(0, 7)
      const gm = globalMonthMap.get(mKey) || {
        label: formatMonthLabel(mKey),
        attended: 0,
        participants: new Set<string>()
      }
      gm.attended += 1
      gm.participants.add(bucket.participantKey)
      globalMonthMap.set(mKey, gm)

      const ga = globalActivityMap.get(rec.activityId) || {
        label: rec.activityTitle,
        count: 0,
        participants: new Set<string>()
      }
      ga.count += 1
      ga.participants.add(bucket.participantKey)
      globalActivityMap.set(rec.activityId, ga)

      const recordClassesForGlobal = Array.from(
        new Set(
          [
            rec.selectedClass,
            ...(Array.isArray(rec.additionalClasses) ? rec.additionalClasses : [])
          ]
            .filter((c): c is string => Boolean(c && c.trim()))
            .map((c) => c.trim())
        )
      )
      recordClassesForGlobal.forEach((cls) => {
        globalClassMap.set(cls, (globalClassMap.get(cls) || 0) + 1)
      })
    })

    profiles.push({
      participantKey: bucket.participantKey,
      memberId: bucket.memberId,
      fullName: bucket.fullName,
      unitId: bucket.unitId,
      unitName: bucket.unitName,
      classification: bucket.classification,
      totalAttended,
      eligibleOpportunities: eligibleCount,
      attendanceRate,
      missedSessions,
      activityBreakdown,
      classBreakdown,
      firstAttendanceDate,
      mostRecentAttendanceDate,
      currentStreak,
      longestStreak,
      monthlyTrend,
      activityDiversityScore,
      distinctActivitiesCount,
      distinctClassesCount,
      engagementTier,
      periodComparison: {
        previousAttended: prevAttended,
        previousEligible: prevEligible,
        previousRate: prevRate,
        attendanceDelta: totalAttended - prevAttended,
        rateDelta,
        previousPeriodLabel: `${prevRange.startDate} to ${prevRange.endDate}`
      },
      appliedCorrectionsCount: matchedCorrections.length,
      appliedCorrections: matchedCorrections,
      attendedSessionRecords: sortedRecords
    })
  }

  profiles.sort((a, b) => {
    if (b.totalAttended !== a.totalAttended) return b.totalAttended - a.totalAttended
    return a.fullName.localeCompare(b.fullName)
  })

  const rates = profiles.map((p) => p.attendanceRate).filter((r): r is number => r !== null)
  const averageAttendanceRate =
    rates.length > 0
      ? Math.round((rates.reduce((sum, r) => sum + r, 0) / rates.length) * 10) / 10
      : null

  const tiers: EngagementTier[] = ['High', 'Moderate', 'Low', 'Inactive']
  const engagementDistribution = tiers.map((tier) => ({
    tier,
    count: profiles.filter((p) => p.engagementTier === tier).length
  }))

  // Unit ranking computed strictly from scoped profiles
  const unitRankMap = new Map<
    string,
    { unitId: string; unitName: string; participantCount: number; totalVisits: number; rates: number[] }
  >()
  profiles.forEach((p) => {
    const uKey = p.unitId || p.unitName
    const entry = unitRankMap.get(uKey) || {
      unitId: p.unitId,
      unitName: p.unitName,
      participantCount: 0,
      totalVisits: 0,
      rates: []
    }
    entry.participantCount += 1
    entry.totalVisits += p.totalAttended
    if (p.attendanceRate !== null) entry.rates.push(p.attendanceRate)
    unitRankMap.set(uKey, entry)
  })
  const unitRanking = Array.from(unitRankMap.values())
    .map((u) => ({
      unitId: u.unitId,
      unitName: u.unitName,
      participantCount: u.participantCount,
      totalVisits: u.totalVisits,
      avgRate:
        u.rates.length > 0
          ? Math.round((u.rates.reduce((s, r) => s + r, 0) / u.rates.length) * 10) / 10
          : null
    }))
    .sort((a, b) => (b.avgRate ?? -1) - (a.avgRate ?? -1))

  return {
    profiles,
    summary: {
      totalParticipants: profiles.length,
      memberParticipants: profiles.filter((p) => p.classification === 'member').length,
      nonMemberParticipants: profiles.filter((p) => p.classification === 'non_member').length,
      averageAttendanceRate,
      highEngagementCount: profiles.filter((p) => p.engagementTier === 'High').length,
      moderateEngagementCount: profiles.filter((p) => p.engagementTier === 'Moderate').length,
      lowOrInactiveCount: profiles.filter(
        (p) => p.engagementTier === 'Low' || p.engagementTier === 'Inactive'
      ).length,
      totalAttendanceEvents: allMatchingRecords.length,
      totalEligibleSessions: currentSessions.length,
      totalAppliedCorrections: appliedCorrections.length
    },
    charts: {
      monthlyTrend: Array.from(globalMonthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, v]) => ({
          key,
          label: v.label,
          attended: v.attended,
          uniqueParticipants: v.participants.size
        })),
      activityDistribution: Array.from(globalActivityMap.entries())
        .map(([key, v]) => ({
          key,
          label: v.label,
          count: v.count,
          uniqueParticipants: v.participants.size
        }))
        .sort((a, b) => b.count - a.count),
      classDistribution: Array.from(globalClassMap.entries())
        .map(([key, count]) => ({ key, label: key, count }))
        .sort((a, b) => b.count - a.count),
      engagementDistribution,
      unitRanking
    },
    allMatchingRecords: allMatchingRecords.sort((a, b) =>
      b.sessionDate.localeCompare(a.sessionDate)
    )
  }
}

export function buildAnalyticsExportConfig(
  reportType: AnalyticsReportType,
  result: IndividualAnalyticsDatasetResult,
  selectedComparisonKeys: string[] = []
): {
  title: string
  columns: Array<{ key: string; label: string }>
  rows: Record<string, unknown>[]
} {
  switch (reportType) {
    case 'individual_detailed_log':
      return {
        title: 'Individual Detailed Attendance Log',
        columns: [
          { key: 'attendeeName', label: 'Participant Name' },
          { key: 'classification', label: 'Member / Non-Member' },
          { key: 'unitName', label: 'Ward / Branch' },
          { key: 'activityTitle', label: 'Activity' },
          { key: 'selectedClass', label: 'Class / Group' },
          { key: 'sessionTitle', label: 'Session' },
          { key: 'sessionDate', label: 'Date' },
          { key: 'correctionApplied', label: 'Correction Adjusted' }
        ],
        rows: result.allMatchingRecords.map((r) => ({
          attendeeName: r.attendeeName,
          classification: r.classification === 'member' ? 'Member' : 'Non-Member',
          unitName: r.unitName,
          activityTitle: r.activityTitle,
          selectedClass: r.selectedClass || '—',
          sessionTitle: r.sessionTitle,
          sessionDate: r.sessionDate,
          correctionApplied: r.correctionApplied ? 'Yes' : 'No'
        }))
      }

    case 'multi_participant_comparison': {
      const targetProfiles =
        selectedComparisonKeys.length > 0
          ? result.profiles.filter((p) => selectedComparisonKeys.includes(p.participantKey))
          : result.profiles.slice(0, 5)
      return {
        title: 'Multi-Participant Comparison Report',
        columns: [
          { key: 'fullName', label: 'Participant Name' },
          { key: 'unitName', label: 'Ward / Branch' },
          { key: 'totalAttended', label: 'Attended' },
          { key: 'eligibleOpportunities', label: 'Expected Opportunities' },
          { key: 'attendanceRate', label: 'Attendance Rate (%)' },
          { key: 'currentStreak', label: 'Current Streak' },
          { key: 'longestStreak', label: 'Longest Streak' },
          { key: 'activityDiversityScore', label: 'Diversity Score' },
          { key: 'rateDelta', label: 'Period Rate Delta' },
          { key: 'engagementTier', label: 'Engagement Tier' }
        ],
        rows: targetProfiles.map((p) => ({
          fullName: p.fullName,
          unitName: p.unitName,
          totalAttended: p.totalAttended,
          eligibleOpportunities: p.eligibleOpportunities,
          attendanceRate: p.attendanceRate ?? 'N/A',
          currentStreak: p.currentStreak,
          longestStreak: p.longestStreak,
          activityDiversityScore: p.activityDiversityScore,
          rateDelta: p.periodComparison.rateDelta ?? 'N/A',
          engagementTier: p.engagementTier
        }))
      }
    }

    case 'unit_ranking':
      return {
        title: 'Unit Individual Participation Ranking',
        columns: [
          { key: 'rank', label: 'Rank' },
          { key: 'unitName', label: 'Ward / Branch' },
          { key: 'participantCount', label: 'Active Participants' },
          { key: 'totalVisits', label: 'Total Attendance Events' },
          { key: 'avgRate', label: 'Average Rate (%)' }
        ],
        rows: result.charts.unitRanking.map((u, idx) => ({
          rank: idx + 1,
          unitName: u.unitName,
          participantCount: u.participantCount,
          totalVisits: u.totalVisits,
          avgRate: u.avgRate ?? 'N/A'
        }))
      }

    case 'low_engagement_roster':
      return {
        title: 'Low-Engagement & Follow-Up Roster',
        columns: [
          { key: 'fullName', label: 'Participant Name' },
          { key: 'unitName', label: 'Ward / Branch' },
          { key: 'classification', label: 'Classification' },
          { key: 'totalAttended', label: 'Sessions Attended' },
          { key: 'missedSessions', label: 'Missed Sessions' },
          { key: 'attendanceRate', label: 'Attendance Rate (%)' },
          { key: 'mostRecentAttendanceDate', label: 'Last Attended' },
          { key: 'engagementTier', label: 'Tier' }
        ],
        rows: result.profiles
          .filter((p) => p.engagementTier === 'Low' || p.engagementTier === 'Inactive')
          .map((p) => ({
            fullName: p.fullName,
            unitName: p.unitName,
            classification: p.classification === 'member' ? 'Member' : 'Non-Member',
            totalAttended: p.totalAttended,
            missedSessions: p.missedSessions,
            attendanceRate: p.attendanceRate ?? 0,
            mostRecentAttendanceDate: p.mostRecentAttendanceDate || 'None',
            engagementTier: p.engagementTier
          }))
      }

    case 'activity_class_matrix':
      return {
        title: 'Activity & Class Participation Matrix',
        columns: [
          { key: 'fullName', label: 'Participant Name' },
          { key: 'unitName', label: 'Ward / Branch' },
          { key: 'distinctActivitiesCount', label: 'Distinct Activities' },
          { key: 'distinctClassesCount', label: 'Distinct Classes' },
          { key: 'activityDiversityScore', label: 'Diversity Score' },
          { key: 'activitiesSummary', label: 'Activities Breakdown' },
          { key: 'classesSummary', label: 'Classes Breakdown' }
        ],
        rows: result.profiles.map((p) => ({
          fullName: p.fullName,
          unitName: p.unitName,
          distinctActivitiesCount: p.distinctActivitiesCount,
          distinctClassesCount: p.distinctClassesCount,
          activityDiversityScore: p.activityDiversityScore,
          activitiesSummary:
            p.activityBreakdown.map((a) => `${a.activityTitle} (${a.count})`).join(', ') || '—',
          classesSummary:
            p.classBreakdown.map((c) => `${c.className} (${c.count})`).join(', ') || '—'
        }))
      }

    case 'individual_summary':
    default:
      return {
        title: 'Individual Participation Summary Report',
        columns: [
          { key: 'fullName', label: 'Participant Name' },
          { key: 'unitName', label: 'Ward / Branch' },
          { key: 'classification', label: 'Member / Non-Member' },
          { key: 'totalAttended', label: 'Sessions Attended' },
          { key: 'eligibleOpportunities', label: 'Eligible Sessions' },
          { key: 'missedSessions', label: 'Missed' },
          { key: 'attendanceRate', label: 'Rate (%)' },
          { key: 'firstAttendanceDate', label: 'First Attended' },
          { key: 'mostRecentAttendanceDate', label: 'Most Recent' },
          { key: 'longestStreak', label: 'Best Streak' },
          { key: 'engagementTier', label: 'Status Tier' },
          { key: 'appliedCorrectionsCount', label: 'Corrections' }
        ],
        rows: result.profiles.map((p) => ({
          fullName: p.fullName,
          unitName: p.unitName,
          classification: p.classification === 'member' ? 'Member' : 'Non-Member',
          totalAttended: p.totalAttended,
          eligibleOpportunities: p.eligibleOpportunities,
          missedSessions: p.missedSessions,
          attendanceRate: p.attendanceRate ?? 'N/A',
          firstAttendanceDate: p.firstAttendanceDate || '—',
          mostRecentAttendanceDate: p.mostRecentAttendanceDate || '—',
          longestStreak: p.longestStreak,
          engagementTier: p.engagementTier,
          appliedCorrectionsCount: p.appliedCorrectionsCount
        }))
      }
  }
}

const ANALYTICS_RAW_CACHE_TTL_MS = 45_000

interface CachedAnalyticsRawPayload {
  timestamp: number
  sessions: ActivitySession[]
  attendanceRecords: AttendanceRecord[]
  sessionVisitors: SessionVisitor[]
  members: MemberRecord[]
  appliedCorrections: AttendanceCorrectionRecord[]
}

const analyticsRawCache = new Map<string, CachedAnalyticsRawPayload>()
const analyticsRawInflight = new Map<string, Promise<CachedAnalyticsRawPayload>>()

export function invalidateIndividualAnalyticsCache(): void {
  analyticsRawCache.clear()
  analyticsRawInflight.clear()
}

export const individualAnalyticsService = {
  invalidateIndividualAnalyticsCache,

  async fetchScopedAnalyticsData(params: {
    criteria: AnalyticsFilterCriteria
    scope: ResolvedAnalyticsScope
    fallbackSessions: ActivitySession[]
    fallbackMembers: MemberRecord[]
    units: StakeUnit[]
    forceRefresh?: boolean
  }): Promise<IndividualAnalyticsDatasetResult> {
    const {
      criteria,
      scope,
      fallbackSessions,
      fallbackMembers,
      units,
      forceRefresh = false
    } = params
    if (!scope.authorized) {
      throw new Error(scope.denialReason || 'Unauthorized Individual Participation Analytics request.')
    }

    const prevRange = getComparablePreviousPeriod(criteria.startDate, criteria.endDate)
    const queryStart = prevRange.startDate < criteria.startDate ? prevRange.startDate : criteria.startDate

    const allowedKey =
      scope.allowedUnitIds === null ? 'all' : scope.allowedUnitIds.slice().sort().join(',')
    const unitKey = criteria.unitIds.slice().sort().join(',')
    const actKey = criteria.activityIds.slice().sort().join(',')
    const clsKey = criteria.classNames.slice().sort().join(',')
    const cacheKey = `${queryStart}|${criteria.endDate}|${allowedKey}|${unitKey}|${actKey}|${clsKey}|${criteria.memberClassification}|${criteria.searchQuery.trim()}`

    let rawPayload: CachedAnalyticsRawPayload | undefined
    if (!forceRefresh) {
      const hit = analyticsRawCache.get(cacheKey)
      if (hit && Date.now() - hit.timestamp < ANALYTICS_RAW_CACHE_TTL_MS) {
        rawPayload = hit
      }
    }

    if (!rawPayload) {
      let pending = !forceRefresh ? analyticsRawInflight.get(cacheKey) : undefined
      if (!pending) {
        pending = (async (): Promise<CachedAnalyticsRawPayload> => {
          try {
            const { data, error } = await supabase.rpc('rpc_get_individual_participation_analytics', {
              p_start_date: queryStart,
              p_end_date: criteria.endDate,
              p_unit_ids: criteria.unitIds.length > 0 ? criteria.unitIds : null,
              p_activity_ids:
                criteria.activityIds.length > 0 && !criteria.activityIds.includes('all')
                  ? criteria.activityIds
                  : null,
              p_class_names:
                criteria.classNames.length > 0 && !criteria.classNames.includes('all')
                  ? criteria.classNames
                  : null,
              p_member_classification: criteria.memberClassification,
              p_search_query: criteria.searchQuery.trim() || null
            })

            if (!error && data) {
              const rpcPayload = data as {
                sessions?: ActivitySession[]
                attendanceRecords?: AttendanceRecord[]
                sessionVisitors?: SessionVisitor[]
                members?: MemberRecord[]
                appliedCorrections?: AttendanceCorrectionRecord[]
              }

              const built: CachedAnalyticsRawPayload = {
                timestamp: Date.now(),
                sessions: rpcPayload.sessions || [],
                attendanceRecords: rpcPayload.attendanceRecords || [],
                sessionVisitors: rpcPayload.sessionVisitors || [],
                members: rpcPayload.members || [],
                appliedCorrections: rpcPayload.appliedCorrections || []
              }
              analyticsRawCache.set(cacheKey, built)
              return built
            }
          } catch {
            // Safe fallback to local scoped queries when Migration 20 RPC is not yet applied
          }

          // Fallback path respecting strict role & unit scoping
          const unitScopeFilter = scope.allowedUnitIds
          let attQuery = supabase
            .from('attendance_records')
            .select(
              'id, session_id, member_id, recorded_unit_id, selected_class, additional_classes, check_in_time, is_voided'
            )
          if (unitScopeFilter && unitScopeFilter.length > 0) {
            attQuery = attQuery.in('recorded_unit_id', unitScopeFilter)
          }
          let { data: rawAtt, error: rawAttError } = await attQuery
          if (rawAttError && rawAttError.message.toLowerCase().includes('additional_classes')) {
            let fallbackAttQuery = supabase
              .from('attendance_records')
              .select('id, session_id, member_id, recorded_unit_id, selected_class, check_in_time, is_voided')
            if (unitScopeFilter && unitScopeFilter.length > 0) {
              fallbackAttQuery = fallbackAttQuery.in('recorded_unit_id', unitScopeFilter)
            }
            const retryAtt = await fallbackAttQuery
            rawAtt = retryAtt.data as any
          }

          let visQuery = supabase
            .from('session_visitors')
            .select(
              'id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, selected_class, is_voided, created_at'
            )
          if (unitScopeFilter && unitScopeFilter.length > 0) {
            visQuery = visQuery.in('inviting_unit_id', unitScopeFilter)
          }
          const { data: rawVis } = await visQuery

          const activeUnmergedMembers = fallbackMembers.filter((m) => !m.isMerged)
          const unitMap = new Map(units.map((u) => [u.id, u.unitName]))
          const memberMap = new Map(activeUnmergedMembers.map((m) => [m.id, m]))

          const mappedAtt: AttendanceRecord[] = (rawAtt || [])
            .filter((r: any) => !r.is_voided)
            .map((r: any) => ({
              id: r.id,
              sessionId: r.session_id,
              memberId: r.member_id,
              attendeeName: memberMap.get(r.member_id)?.fullName || 'Member',
              isNonMember: false,
              unitId: r.recorded_unit_id,
              unitName: unitMap.get(r.recorded_unit_id) || 'Unit',
              selectedClass: r.selected_class,
              additionalClasses: Array.isArray(r.additional_classes) ? r.additional_classes : null,
              checkInTime: r.check_in_time,
              isVoided: Boolean(r.is_voided)
            }))

          const mappedVis: SessionVisitor[] = (rawVis || [])
            .filter((v: any) => !v.is_voided)
            .map((v: any) => ({
              id: v.id,
              sessionId: v.session_id,
              fullName: v.full_name,
              contactPhone: v.contact_phone,
              isChurchMember: v.is_church_member,
              invitingUnitId: v.inviting_unit_id,
              invitingUnitName: v.inviting_unit_id
                ? unitMap.get(v.inviting_unit_id) || 'Visitor'
                : 'Visitor',
              selectedClass: v.selected_class,
              isVoided: Boolean(v.is_voided),
              createdAt: v.created_at
            }))

          const builtFallback: CachedAnalyticsRawPayload = {
            timestamp: Date.now(),
            sessions: fallbackSessions,
            attendanceRecords: mappedAtt,
            sessionVisitors: mappedVis,
            members:
              unitScopeFilter !== null
                ? activeUnmergedMembers.filter((m) => unitScopeFilter.includes(m.homeUnitId))
                : activeUnmergedMembers,
            appliedCorrections: []
          }
          analyticsRawCache.set(cacheKey, builtFallback)
          return builtFallback
        })()
        analyticsRawInflight.set(cacheKey, pending)
      }

      try {
        rawPayload = await pending
      } finally {
        analyticsRawInflight.delete(cacheKey)
      }
    }

    return computeIndividualParticipationAnalytics({
      sessions: rawPayload.sessions,
      attendanceRecords: rawPayload.attendanceRecords,
      sessionVisitors: rawPayload.sessionVisitors,
      members: rawPayload.members,
      units,
      appliedCorrections: rawPayload.appliedCorrections,
      criteria,
      allowedUnitIds: scope.allowedUnitIds
    })
  },

  exportReport(
    format: 'csv' | 'xlsx',
    reportType: AnalyticsReportType,
    result: IndividualAnalyticsDatasetResult,
    scopeLabel: string,
    periodLabel: string,
    selectedComparisonKeys: string[] = []
  ) {
    const config = buildAnalyticsExportConfig(reportType, result, selectedComparisonKeys)
    const filename = `ysa_${reportType}_${getLagosDate()}`
    const metadata = {
      title: config.title,
      subtitle: 'Abeokuta Nigeria Obantoko Stake — Individual Participation Analytics',
      generatedAt: `${getLagosDate()} (Africa/Lagos)`,
      periodLabel,
      scopeLabel,
      totalRecords: config.rows.length,
      uniqueAttendees: result.summary.totalParticipants
    }

    if (format === 'xlsx') {
      void exportToXlsxAdvanced(filename, metadata, config.columns, config.rows)
    } else {
      exportToCsvAdvanced(filename, metadata, config.columns, config.rows)
    }
  }
}
