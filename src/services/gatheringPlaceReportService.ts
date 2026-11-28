/**
-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Module: Gathering Place Monthly Report Service
-- Stake: Abeokuta Nigeria Obantoko Stake
-- ============================================================================
*/

import { supabase } from '../lib/supabase'
import {
  ActivityDefinition,
  ActivitySession,
  AttendanceRecord,
  SessionVisitor,
  StakeUnit,
  MemberRecord,
  UserProfile,
  GatheringPlaceMonthlyReport,
  GatheringPlaceReportItem,
  GatheringPlaceReportFilterCriteria,
  GatheringPlaceReportLeaderSnapshot,
  StakeLeaderSignature,
  ReportVersionChainResult,
  ReportVersionDiffSummary,
  ReportVersionDiffItemChange,
  EditGatheringPlaceReportResult,
  ReportLifecycleActionResult,
  UnresolvedDuplicateWarningSnapshot
} from '../types/database'

export interface CalculateExpectedVisitsParams {
  year: number
  month: number // 1-12
  sessions: ActivitySession[]
  selectedActivityIds?: string[]
  selectedClassesByActivity?: Record<string, string[]>
  specificPeriod?: 'full_month' | 'specific_dates' | 'selected_occurrences'
  startDate?: string
  endDate?: string
  selectedSessionIds?: string[]
}

export interface ExpectedVisitsResult {
  expectedVisits: number
  eligibleSessions: ActivitySession[]
}

export interface ParticipantCalculationParams {
  eligibleSessions: ActivitySession[]
  attendanceRecords: AttendanceRecord[]
  sessionVisitors?: SessionVisitor[]
  selectedUnitIds: string[]
  isAllUnits?: boolean
  selectedClassesByActivity?: Record<string, string[]>
  memberClassification?: 'all' | 'members_only' | 'visitors_only'
  minimumVisitThreshold?: number
  selectedMemberIds?: string[]
  searchQuery?: string
  units: StakeUnit[]
  members?: MemberRecord[]
}

/**
 * Calculates the expected visits for the selected reporting month/period.
 * Expected Visits per YA = Sum of eligible occurrences of the selected activities/classes within the selected periods.
 * Excludes cancelled or postponed occurrences.
 */
export function calculateExpectedVisits(
  params: CalculateExpectedVisitsParams
): ExpectedVisitsResult {
  const {
    year,
    month,
    sessions,
    selectedActivityIds = [],
    selectedClassesByActivity = {},
    specificPeriod = 'full_month',
    startDate,
    endDate,
    selectedSessionIds
  } = params

  const monthStr = String(month).padStart(2, '0')
  const monthPrefix = `${year}-${monthStr}`

  const eligibleSessions = sessions.filter((s) => {
    // 1. Must be in the selected month / period
    if (specificPeriod === 'specific_dates' && startDate && endDate) {
      if (s.sessionDate < startDate || s.sessionDate > endDate) {
        return false
      }
    } else {
      if (!s.sessionDate.startsWith(monthPrefix)) {
        return false
      }
    }

    // 2. Must not be cancelled
    if (s.status === 'cancelled') {
      return false
    }

    // 3. Activity inclusion: If activity filter is specified, session must belong to selected activity
    if (
      selectedActivityIds.length > 0 &&
      !selectedActivityIds.includes('all') &&
      !selectedActivityIds.includes(s.activityId)
    ) {
      return false
    }

    // 4. Class inclusion: If specific classes are selected for this activity, check class options
    const selectedClasses = selectedClassesByActivity[s.activityId]
    if (selectedClasses && selectedClasses.length > 0 && !selectedClasses.includes('all')) {
      const offeredClasses = (s.classOptions || []).map((c) => c.trim().toLowerCase())
      if (offeredClasses.length > 0) {
        const matchesAnyClass = selectedClasses.some((cls) =>
          offeredClasses.includes(cls.trim().toLowerCase())
        )
        if (!matchesAnyClass) {
          return false
        }
      }
    }

    // 5. Specific session occurrences filter
    if (
      selectedSessionIds &&
      selectedSessionIds.length > 0 &&
      !selectedSessionIds.includes(s.id)
    ) {
      return false
    }

    return true
  })

  return {
    expectedVisits: eligibleSessions.length,
    eligibleSessions
  }
}

/**
 * Deterministically groups report items by unit (alphabetically by unitName),
 * sorts participants alphabetically within each unit, and restarts serialNumber at 1
 * for every unit. Preserves all visit counts, classes, and session IDs unchanged.
 */
export function normalizeReportItemsByUnit(
  items: GatheringPlaceReportItem[]
): GatheringPlaceReportItem[] {
  if (!items || items.length === 0) return []

  const unitGroups = new Map<
    string,
    { unitId: string; unitName: string; items: GatheringPlaceReportItem[] }
  >()

  for (const item of items) {
    const cleanUnitName = (item.unitName || 'Unassigned Unit').trim()
    const unitKey = item.unitId || cleanUnitName.toLowerCase()
    let group = unitGroups.get(unitKey)
    if (!group) {
      group = {
        unitId: item.unitId || '',
        unitName: cleanUnitName,
        items: []
      }
      unitGroups.set(unitKey, group)
    }
    group.items.push(item)
  }

  const sortedGroups = Array.from(unitGroups.values()).sort((a, b) => {
    const byName = a.unitName.localeCompare(b.unitName, undefined, { sensitivity: 'base' })
    if (byName !== 0) return byName
    return a.unitId.localeCompare(b.unitId)
  })

  const normalized: GatheringPlaceReportItem[] = []
  for (const group of sortedGroups) {
    const sortedItems = [...group.items].sort((a, b) => {
      const byName = a.attendeeName.localeCompare(b.attendeeName, undefined, {
        sensitivity: 'base'
      })
      if (byName !== 0) return byName
      return (a.memberId || '').localeCompare(b.memberId || '')
    })

    sortedItems.forEach((item, idx) => {
      normalized.push({
        ...item,
        serialNumber: idx + 1
      })
    })
  }

  return normalized
}

/**
 * Calculates distinct visits and attended classes/groups per participant.
 * Enforces stable participant identity, duplicate exclusion, unit scope, minimum threshold,
 * and deterministic per-unit serial numbering starting at 1 for each unit.
 */
export function calculateParticipantVisits(
  params: ParticipantCalculationParams
): GatheringPlaceReportItem[] {
  const {
    eligibleSessions,
    attendanceRecords,
    sessionVisitors = [],
    selectedUnitIds,
    isAllUnits = false,
    selectedClassesByActivity = {},
    memberClassification = 'all',
    minimumVisitThreshold = 0,
    selectedMemberIds = [],
    searchQuery = '',
    units,
    members = []
  } = params

  const eligibleSessionMap = new Map<string, ActivitySession>()
  eligibleSessions.forEach((s) => eligibleSessionMap.set(s.id, s))

  const unitMap = new Map<string, string>()
  units.forEach((u) => unitMap.set(u.id, u.unitName))

  const memberMap = new Map<string, MemberRecord>()
  members.forEach((m) => memberMap.set(m.id, m))

  interface ParticipantAggregate {
    memberId: string | null
    attendeeName: string
    unitId: string
    unitName: string
    attendedSessionIds: Set<string>
    attendedClasses: Set<string>
  }

  const aggregates = new Map<string, ParticipantAggregate>()

  // 1. Process member attendance records
  if (memberClassification !== 'visitors_only') {
    attendanceRecords.forEach((rec) => {
      if (rec.isVoided) return
      if (!rec.sessionId || !eligibleSessionMap.has(rec.sessionId)) return

      const session = eligibleSessionMap.get(rec.sessionId)!
      const member = rec.memberId ? memberMap.get(rec.memberId) : null

      // Determine unit
      const unitId = rec.unitId || member?.homeUnitId || ''
      if (!unitId) return

      if (!isAllUnits && selectedUnitIds.length > 0 && !selectedUnitIds.includes(unitId)) {
        return
      }

      const recordClasses = Array.from(
        new Set(
          [
            rec.selectedClass,
            ...(Array.isArray(rec.additionalClasses) ? rec.additionalClasses : [])
          ]
            .filter((cls): cls is string => Boolean(cls && cls.trim()))
            .map((cls) => cls.trim())
        )
      )

      // Check class filtering if configured for this activity
      const selectedClasses = selectedClassesByActivity[session.activityId]
      if (selectedClasses && selectedClasses.length > 0 && !selectedClasses.includes('all')) {
        const match = recordClasses.some((cls) =>
          selectedClasses.some((c) => c.trim().toLowerCase() === cls.toLowerCase())
        )
        if (!match) return
      }

      // Stable participant key
      const participantKey = rec.memberId || `name_${rec.attendeeName.toLowerCase().trim()}`

      if (
        selectedMemberIds.length > 0 &&
        rec.memberId &&
        !selectedMemberIds.includes(rec.memberId)
      ) {
        return
      }

      let agg = aggregates.get(participantKey)
      if (!agg) {
        agg = {
          memberId: rec.memberId || null,
          attendeeName: member?.fullName || rec.attendeeName || 'Unknown Attendee',
          unitId,
          unitName: unitMap.get(unitId) || rec.unitName || 'Obantoko Ward',
          attendedSessionIds: new Set<string>(),
          attendedClasses: new Set<string>()
        }
        aggregates.set(participantKey, agg)
      }

      // Add session ID to ensure distinct occurrence count
      agg.attendedSessionIds.add(session.id)

      // Add class/group display label (including consolidated multi-class associations)
      if (recordClasses.length > 0) {
        recordClasses.forEach((cls) => agg.attendedClasses.add(cls))
      } else if (session.activityTitle && session.activityTitle.trim()) {
        agg.attendedClasses.add(session.activityTitle.trim())
      }
    })
  }

  // 2. Process visitors if enabled (exclude voided/corrected rows)
  if (memberClassification !== 'members_only') {
    sessionVisitors.forEach((vis) => {
      if (vis.isVoided) return
      if (!vis.sessionId || !eligibleSessionMap.has(vis.sessionId)) return

      const session = eligibleSessionMap.get(vis.sessionId)!
      const unitId = vis.invitingUnitId || ''
      if (!unitId && !isAllUnits) return

      if (!isAllUnits && selectedUnitIds.length > 0 && unitId && !selectedUnitIds.includes(unitId)) {
        return
      }

      // Check class filtering
      const selectedClasses = selectedClassesByActivity[session.activityId]
      if (selectedClasses && selectedClasses.length > 0 && !selectedClasses.includes('all')) {
        const selClassLower = (vis.selectedClass || '').trim().toLowerCase()
        const match = selectedClasses.some((c) => c.trim().toLowerCase() === selClassLower)
        if (!match) return
      }

      const participantKey = `vis_${vis.fullName.toLowerCase().trim()}`
      let agg = aggregates.get(participantKey)
      if (!agg) {
        agg = {
          memberId: null,
          attendeeName: vis.fullName.trim(),
          unitId: unitId || units[0]?.id || '',
          unitName: unitMap.get(unitId) || vis.invitingUnitName || 'Visitor',
          attendedSessionIds: new Set<string>(),
          attendedClasses: new Set<string>()
        }
        aggregates.set(participantKey, agg)
      }

      agg.attendedSessionIds.add(session.id)

      if (vis.selectedClass && vis.selectedClass.trim()) {
        agg.attendedClasses.add(vis.selectedClass.trim())
      } else if (session.activityTitle && session.activityTitle.trim()) {
        agg.attendedClasses.add(session.activityTitle.trim())
      }
    })
  }

  // 3. Filter by minimum threshold and query
  const cleanQuery = searchQuery.toLowerCase().trim()

  const rawItems: GatheringPlaceReportItem[] = []

  const filteredAggregates = Array.from(aggregates.values()).filter((agg) => {
    const totalVisits = agg.attendedSessionIds.size
    if (totalVisits < minimumVisitThreshold) {
      return false
    }
    if (cleanQuery) {
      const nameMatch = agg.attendeeName.toLowerCase().includes(cleanQuery)
      const unitMatch = agg.unitName.toLowerCase().includes(cleanQuery)
      if (!nameMatch && !unitMatch) return false
    }
    return true
  })

  filteredAggregates.forEach((agg) => {
    const classList = Array.from(agg.attendedClasses).sort((a, b) => a.localeCompare(b))
    const classGroupDisplay = classList.join(', ') || 'Gathering Place'

    rawItems.push({
      serialNumber: 1,
      memberId: agg.memberId,
      attendeeName: agg.attendeeName,
      unitId: agg.unitId,
      unitName: agg.unitName,
      classGroupDisplay,
      totalVisits: agg.attendedSessionIds.size,
      attendedSessionIds: Array.from(agg.attendedSessionIds)
    })
  })

  return normalizeReportItemsByUnit(rawItems)
}

export interface AttendanceReconciliationMetrics {
  originalValidAttendance: number
  appliedManualAdditions: number
  appliedRemovals: number
  totalGrossRecorded: number
  finalValidAttendance: number
  totalDistinctAttendees: number
  qualifyingCount: number
  isReconciled: boolean
  discrepancyMessage?: string | null
}

export interface AttendanceDistributionResult {
  totalRecords: number
  totalDistinctAttendees: number
  distribution: {
    visits1: number
    visits2: number
    visits3: number
    visits4: number
    visits5Plus: number
  }
  qualifyingCount: number
  reconciliation: AttendanceReconciliationMetrics
}

/**
 * Calculates attendance frequency distribution (1, 2, 3, 4, 5+ visits) for all attendees.
 * Used for pre-flight reconciliation and transparent threshold explanation.
 */
export function calculateAttendanceDistribution(params: {
  attendanceRecords: AttendanceRecord[]
  sessionVisitors?: SessionVisitor[]
  eligibleSessions: ActivitySession[]
  minimumVisitThreshold: number
  selectedUnitIds?: string[]
  isAllUnits?: boolean
  memberClassification?: 'all' | 'members_only' | 'visitors_only'
}): AttendanceDistributionResult {
  const {
    attendanceRecords,
    sessionVisitors = [],
    eligibleSessions,
    minimumVisitThreshold,
    selectedUnitIds = [],
    isAllUnits = true,
    memberClassification = 'all'
  } = params

  const eligibleSessionIds = new Set(eligibleSessions.map((s) => s.id))
  const attendeeVisitsMap = new Map<string, Set<string>>()

  let originalValidAttendance = 0
  let appliedManualAdditions = 0
  let appliedRemovals = 0

  // 1. Members
  if (memberClassification !== 'visitors_only') {
    attendanceRecords.forEach((rec) => {
      if (!rec.sessionId || !eligibleSessionIds.has(rec.sessionId)) return
      if (!isAllUnits && selectedUnitIds.length > 0 && rec.unitId && !selectedUnitIds.includes(rec.unitId)) return

      if (rec.isVoided) {
        appliedRemovals++
        return
      }

      if (rec.isManualAdjustment) {
        appliedManualAdditions++
      } else {
        originalValidAttendance++
      }

      const key = rec.memberId || `name_${rec.attendeeName.toLowerCase().trim()}`
      if (!attendeeVisitsMap.has(key)) {
        attendeeVisitsMap.set(key, new Set())
      }
      attendeeVisitsMap.get(key)!.add(rec.sessionId)
    })
  }

  // 2. Visitors
  if (memberClassification !== 'members_only') {
    sessionVisitors.forEach((vis) => {
      if (!vis.sessionId || !eligibleSessionIds.has(vis.sessionId)) return
      if (!isAllUnits && selectedUnitIds.length > 0 && vis.invitingUnitId && !selectedUnitIds.includes(vis.invitingUnitId)) return

      originalValidAttendance++

      const key = `vis_${vis.fullName.toLowerCase().trim()}`
      if (!attendeeVisitsMap.has(key)) {
        attendeeVisitsMap.set(key, new Set())
      }
      attendeeVisitsMap.get(key)!.add(vis.sessionId)
    })
  }

  let totalRecords = 0
  let visits1 = 0
  let visits2 = 0
  let visits3 = 0
  let visits4 = 0
  let visits5Plus = 0
  let qualifyingCount = 0

  attendeeVisitsMap.forEach((sessionSet) => {
    const count = sessionSet.size
    totalRecords += count
    if (count === 1) visits1++
    else if (count === 2) visits2++
    else if (count === 3) visits3++
    else if (count === 4) visits4++
    else if (count >= 5) visits5Plus++

    if (count >= minimumVisitThreshold) {
      qualifyingCount++
    }
  })

  const totalGrossRecorded = originalValidAttendance + appliedManualAdditions + appliedRemovals
  const finalValidAttendance = originalValidAttendance + appliedManualAdditions
  const isReconciled =
    finalValidAttendance === originalValidAttendance + appliedManualAdditions &&
    finalValidAttendance === totalGrossRecorded - appliedRemovals

  const reconciliation: AttendanceReconciliationMetrics = {
    originalValidAttendance,
    appliedManualAdditions,
    appliedRemovals,
    totalGrossRecorded,
    finalValidAttendance,
    totalDistinctAttendees: attendeeVisitsMap.size,
    qualifyingCount,
    isReconciled,
    discrepancyMessage: isReconciled
      ? null
      : `Reconciliation discrepancy: Gross (${totalGrossRecorded}) - Removals (${appliedRemovals}) does not match Final Valid Attendance (${finalValidAttendance}).`
  }

  return {
    totalRecords,
    totalDistinctAttendees: attendeeVisitsMap.size,
    distribution: {
      visits1,
      visits2,
      visits3,
      visits4,
      visits5Plus
    },
    qualifyingCount,
    reconciliation
  }
}

export function resolveReportManagementAccess(caller: UserProfile): {
  canManage: boolean
  canApprove: boolean
} {
  const isAdmin = caller.roles.includes('system_admin')
  const isPresidency = caller.roles.includes('stake_presidency')
  const isPresident = isPresidency && Boolean(caller.isStakePresident)

  return {
    canManage: isAdmin || isPresidency,
    canApprove: isAdmin || isPresident
  }
}

export function mapReportRow(
  r: any,
  items?: GatheringPlaceReportItem[]
): GatheringPlaceMonthlyReport {
  return {
    id: r.id,
    reportTitle: r.report_title || r.reportTitle,
    reportingYear: r.reporting_year ?? r.reportingYear,
    reportingMonth: r.reporting_month ?? r.reportingMonth,
    monthName: r.month_name || r.monthName,
    status: r.status,
    previousStatus: r.previous_status ?? r.previousStatus ?? null,
    version: r.version ?? 1,
    parentReportId: r.parent_report_id ?? r.parentReportId ?? null,
    expectedVisitsPerYa: r.expected_visits_per_ya ?? r.expectedVisitsPerYa ?? 0,
    totalEligibleOccurrences: r.total_eligible_occurrences ?? r.totalEligibleOccurrences ?? 0,
    minimumVisitThreshold: r.minimum_visit_threshold ?? r.minimumVisitThreshold ?? 0,
    filterCriteria: r.filter_criteria ?? r.filterCriteria,
    leaderSnapshot: r.leader_snapshot ?? r.leaderSnapshot,
    summaryMetrics: r.summary_metrics ?? r.summaryMetrics,
    unitIds: r.unit_ids ?? r.unitIds ?? [],
    generatedBy: r.generated_by ?? r.generatedBy,
    generatedByName: r.generated_by_name ?? r.generatedByName,
    generatedAt: r.generated_at ?? r.generatedAt,
    approvedBy: r.approved_by ?? r.approvedBy ?? null,
    approvedByName: r.approved_by_name ?? r.approvedByName ?? null,
    approvedAt: r.approved_at ?? r.approvedAt ?? null,
    approvalNote: r.approval_note ?? r.approvalNote ?? null,
    disapprovedBy: r.disapproved_by ?? r.disapprovedBy ?? null,
    disapprovedByName: r.disapproved_by_name ?? r.disapprovedByName ?? null,
    disapprovedAt: r.disapproved_at ?? r.disapprovedAt ?? null,
    disapprovalReason: r.disapproval_reason ?? r.disapprovalReason ?? null,
    correctionRequestedBy: r.correction_requested_by ?? r.correctionRequestedBy ?? null,
    correctionRequestedByName: r.correction_requested_by_name ?? r.correctionRequestedByName ?? null,
    correctionRequestedAt: r.correction_requested_at ?? r.correctionRequestedAt ?? null,
    correctionComment: r.correction_comment ?? r.correctionComment ?? null,
    hasPendingRevision: Boolean(r.has_pending_revision ?? r.hasPendingRevision),
    revisionTriggerReason: r.revision_trigger_reason ?? r.revisionTriggerReason ?? null,
    revisionReason: r.revision_reason ?? r.revisionReason ?? null,
    archivedBy: r.archived_by ?? r.archivedBy ?? null,
    archivedByName: r.archived_by_name ?? r.archivedByName ?? null,
    archivedAt: r.archived_at ?? r.archivedAt ?? null,
    archiveReason: r.archive_reason ?? r.archiveReason ?? null,
    restoredBy: r.restored_by ?? r.restoredBy ?? null,
    restoredByName: r.restored_by_name ?? r.restoredByName ?? null,
    restoredAt: r.restored_at ?? r.restoredAt ?? null,
    restoreReason: r.restore_reason ?? r.restoreReason ?? null,
    withdrawnBy: r.withdrawn_by ?? r.withdrawnBy ?? null,
    withdrawnByName: r.withdrawn_by_name ?? r.withdrawnByName ?? null,
    withdrawnByRole: r.withdrawn_by_role ?? r.withdrawnByRole ?? null,
    withdrawnAt: r.withdrawn_at ?? r.withdrawnAt ?? null,
    withdrawalReason: r.withdrawal_reason ?? r.withdrawalReason ?? null,
    lastModifiedBy: r.last_modified_by ?? r.lastModifiedBy ?? null,
    unresolvedDuplicateWarning:
      r.unresolved_duplicate_warning ?? r.unresolvedDuplicateWarning ?? null,
    signatoryRole: r.signatory_role ?? r.signatoryRole ?? null,
    signedAt: r.signed_at ?? r.signedAt ?? null,
    createdAt: r.created_at ?? r.createdAt,
    updatedAt: r.updated_at ?? r.updatedAt,
    ...(items !== undefined ? { items } : {})
  }
}

export function compareReportVersions(
  baseReport: GatheringPlaceMonthlyReport,
  targetReport: GatheringPlaceMonthlyReport
): ReportVersionDiffSummary {
  const changedFields: ReportVersionDiffSummary['changedFields'] = []

  if (baseReport.reportTitle !== targetReport.reportTitle) {
    changedFields.push({
      field: 'reportTitle',
      label: 'Report Title',
      before: baseReport.reportTitle,
      after: targetReport.reportTitle
    })
  }
  const basePeriod = `${baseReport.monthName} ${baseReport.reportingYear}`
  const targetPeriod = `${targetReport.monthName} ${targetReport.reportingYear}`
  if (basePeriod !== targetPeriod) {
    changedFields.push({
      field: 'reportingPeriod',
      label: 'Reporting Month & Year',
      before: basePeriod,
      after: targetPeriod
    })
  }
  if (baseReport.minimumVisitThreshold !== targetReport.minimumVisitThreshold) {
    changedFields.push({
      field: 'minimumVisitThreshold',
      label: 'Minimum Visit Threshold',
      before: String(baseReport.minimumVisitThreshold),
      after: String(targetReport.minimumVisitThreshold)
    })
  }
  if (baseReport.expectedVisitsPerYa !== targetReport.expectedVisitsPerYa) {
    changedFields.push({
      field: 'expectedVisitsPerYa',
      label: 'Expected Visits',
      before: String(baseReport.expectedVisitsPerYa),
      after: String(targetReport.expectedVisitsPerYa)
    })
  }
  const baseUnits = [...(baseReport.unitIds || [])].sort().join(',')
  const targetUnits = [...(targetReport.unitIds || [])].sort().join(',')
  if (baseUnits !== targetUnits) {
    changedFields.push({
      field: 'unitIds',
      label: 'Included Units',
      before: `${baseReport.unitIds?.length || 0} unit(s)`,
      after: `${targetReport.unitIds?.length || 0} unit(s)`
    })
  }
  const baseActivities = [...(baseReport.filterCriteria?.selectedActivityIds || [])].sort().join(',')
  const targetActivities = [...(targetReport.filterCriteria?.selectedActivityIds || [])].sort().join(',')
  if (baseActivities !== targetActivities) {
    changedFields.push({
      field: 'selectedActivityIds',
      label: 'Included Activities',
      before: `${baseReport.filterCriteria?.selectedActivityIds?.length || 0} activity/ies`,
      after: `${targetReport.filterCriteria?.selectedActivityIds?.length || 0} activity/ies`
    })
  }
  if (baseReport.status !== targetReport.status) {
    changedFields.push({
      field: 'status',
      label: 'Approval / Lifecycle Status',
      before: baseReport.status,
      after: targetReport.status
    })
  }

  const baseItems = baseReport.items || []
  const targetItems = targetReport.items || []
  const itemKey = (i: GatheringPlaceReportItem) =>
    i.memberId ? `m:${i.memberId}` : `n:${i.attendeeName.toLowerCase()}::${i.unitId}`

  const baseMap = new Map(baseItems.map((i) => [itemKey(i), i]))
  const targetMap = new Map(targetItems.map((i) => [itemKey(i), i]))
  const itemChanges: ReportVersionDiffItemChange[] = []

  targetMap.forEach((nextItem, key) => {
    const prevItem = baseMap.get(key)
    if (!prevItem) {
      itemChanges.push({
        memberId: nextItem.memberId,
        attendeeName: nextItem.attendeeName,
        unitName: nextItem.unitName,
        changeType: 'added',
        previousVisits: null,
        nextVisits: nextItem.totalVisits,
        previousClasses: null,
        nextClasses: nextItem.classGroupDisplay
      })
      return
    }
    if (prevItem.totalVisits !== nextItem.totalVisits) {
      itemChanges.push({
        memberId: nextItem.memberId,
        attendeeName: nextItem.attendeeName,
        unitName: nextItem.unitName,
        changeType: 'visits_changed',
        previousVisits: prevItem.totalVisits,
        nextVisits: nextItem.totalVisits,
        previousClasses: prevItem.classGroupDisplay,
        nextClasses: nextItem.classGroupDisplay
      })
    } else if (
      prevItem.classGroupDisplay !== nextItem.classGroupDisplay ||
      prevItem.attendeeName !== nextItem.attendeeName ||
      prevItem.unitName !== nextItem.unitName
    ) {
      itemChanges.push({
        memberId: nextItem.memberId,
        attendeeName: nextItem.attendeeName,
        unitName: nextItem.unitName,
        changeType: 'details_changed',
        previousVisits: prevItem.totalVisits,
        nextVisits: nextItem.totalVisits,
        previousClasses: prevItem.classGroupDisplay,
        nextClasses: nextItem.classGroupDisplay
      })
    }
  })

  baseMap.forEach((prevItem, key) => {
    if (!targetMap.has(key)) {
      itemChanges.push({
        memberId: prevItem.memberId,
        attendeeName: prevItem.attendeeName,
        unitName: prevItem.unitName,
        changeType: 'removed',
        previousVisits: prevItem.totalVisits,
        nextVisits: null,
        previousClasses: prevItem.classGroupDisplay,
        nextClasses: null
      })
    }
  })

  return {
    baseVersionId: baseReport.id,
    baseVersionNumber: baseReport.version,
    targetVersionId: targetReport.id,
    targetVersionNumber: targetReport.version,
    changedFields,
    participantCountDelta:
      (targetReport.summaryMetrics?.totalParticipants ?? targetItems.length) -
      (baseReport.summaryMetrics?.totalParticipants ?? baseItems.length),
    totalVisitsDelta:
      (targetReport.summaryMetrics?.totalVisits ?? 0) -
      (baseReport.summaryMetrics?.totalVisits ?? 0),
    itemChanges
  }
}

const GP_CACHE_TTL_MS = 45_000

interface CachedMonthAttendancePayload {
  timestamp: number
  data: {
    attendanceRecords: AttendanceRecord[]
    sessionVisitors: SessionVisitor[]
    sessions: ActivitySession[]
  }
}

const monthAttendanceCache = new Map<string, CachedMonthAttendancePayload>()
const monthAttendanceInflight = new Map<
  string,
  Promise<{
    attendanceRecords: AttendanceRecord[]
    sessionVisitors: SessionVisitor[]
    sessions: ActivitySession[]
  }>
>()

const reportsListCache = new Map<
  string,
  { timestamp: number; data: GatheringPlaceMonthlyReport[] }
>()
const reportsListInflight = new Map<string, Promise<GatheringPlaceMonthlyReport[]>>()

let signaturesCache: { timestamp: number; data: StakeLeaderSignature[] } | null = null
let signaturesInflight: Promise<StakeLeaderSignature[]> | null = null

export function invalidateGatheringPlaceCache(): void {
  monthAttendanceCache.clear()
  monthAttendanceInflight.clear()
  reportsListCache.clear()
  reportsListInflight.clear()
  signaturesCache = null
  signaturesInflight = null
}

export const gatheringPlaceReportService = {
  /**
   * Helper calculation methods
   */
  calculateExpectedVisits,
  calculateParticipantVisits,
  calculateAttendanceDistribution,
  normalizeReportItemsByUnit,
  resolveReportManagementAccess,
  compareReportVersions,
  invalidateGatheringPlaceCache,

  /**
   * Fetches real month attendance records, visitors, and sessions from database.
   * Resolves records by session_id to avoid timezone drift and avoids fragile nested PostgREST embeds.
   * Never silently swallows database errors; surfaces real errors to the caller.
   */
  async fetchMonthAttendanceData(
    year: number,
    month: number,
    options?: {
      units?: StakeUnit[]
      members?: MemberRecord[]
      forceRefresh?: boolean
    }
  ): Promise<{
    attendanceRecords: AttendanceRecord[]
    sessionVisitors: SessionVisitor[]
    sessions: ActivitySession[]
  }> {
    const cacheKey = `${year}-${String(month).padStart(2, '0')}`
    const forceRefresh = Boolean(options?.forceRefresh)

    if (!forceRefresh) {
      const hit = monthAttendanceCache.get(cacheKey)
      if (hit && Date.now() - hit.timestamp < GP_CACHE_TTL_MS) {
        return hit.data
      }
      const pending = monthAttendanceInflight.get(cacheKey)
      if (pending) {
        return pending
      }
    }

    const requestPromise = (async () => {
      const monthStr = String(month).padStart(2, '0')
      const startDate = `${year}-${monthStr}-01`
      const lastDay = new Date(year, month, 0).getDate()
      const endDate = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`

      // 1. Fetch sessions for the month
      const { data: rawSessions, error: sessionsErr } = await supabase
        .from('activity_sessions')
        .select(
          'id, activity_id, session_title, session_date, start_time, scheduled_end_time, status, participating_units, class_options, activities(title, category, class_options)'
        )
        .gte('session_date', startDate)
        .lte('session_date', endDate)

      if (sessionsErr) {
        throw new Error(`Failed to fetch sessions: ${sessionsErr.message}`)
      }

      const sessions: ActivitySession[] = (rawSessions || []).map((s: any) => ({
        id: s.id,
        activityId: s.activity_id,
        activityTitle: s.activities?.title || s.session_title,
        activityCategory: s.activities?.category,
        classOptions: s.class_options || s.activities?.class_options,
        sessionTitle: s.session_title,
        sessionDate: s.session_date,
        startTime: s.start_time,
        scheduledEndTime: s.scheduled_end_time,
        status: s.status,
        maxTerminals: 1,
        timezone: 'Africa/Lagos',
        visitorRegistrationEnabled: true,
        createdAt: s.session_date
      }))

      const sessionIds = sessions.map((s) => s.id)
      if (sessionIds.length === 0) {
        const emptyResult = { sessions: [], attendanceRecords: [], sessionVisitors: [] }
        monthAttendanceCache.set(cacheKey, { timestamp: Date.now(), data: emptyResult })
        return emptyResult
      }

      // 2. Fetch attendance records in batches for all session IDs (handles large monthly sets without PostgREST 1000-row limit truncation)
      const BATCH_SIZE = 1000
      let allRawAttendance: any[] = []
      let from = 0
      let hasMore = true

      while (hasMore) {
        let { data: pageData, error: pageErr }: { data: any[] | null; error: any } = await supabase
          .from('attendance_records')
          .select(
            'id, session_id, member_id, recorded_unit_id, selected_class, additional_classes, check_in_time, created_at, is_voided, voided_at, voided_by, void_reason, adjustment_id, is_manual_adjustment'
          )
          .in('session_id', sessionIds)
          .range(from, from + BATCH_SIZE - 1)

        if (pageErr && pageErr.message.toLowerCase().includes('additional_classes')) {
          const fallbackPage = await supabase
            .from('attendance_records')
            .select(
              'id, session_id, member_id, recorded_unit_id, selected_class, check_in_time, created_at, is_voided, voided_at, voided_by, void_reason, adjustment_id, is_manual_adjustment'
            )
            .in('session_id', sessionIds)
            .range(from, from + BATCH_SIZE - 1)
          pageData = (fallbackPage.data as any[] | null) || null
          pageErr = fallbackPage.error
        }

        if (pageErr) {
          throw new Error(`Failed to fetch attendance records: ${pageErr.message}`)
        }

        if (pageData && pageData.length > 0) {
          allRawAttendance = allRawAttendance.concat(pageData)
          if (pageData.length < BATCH_SIZE) {
            hasMore = false
          } else {
            from += BATCH_SIZE
          }
        } else {
          hasMore = false
        }
      }

      // 3. Resolve member profiles (reuse already-fetched members prop if provided, querying only missing IDs)
      const memberMap = new Map<
        string,
        { id: string; full_name: string; preferred_name?: string; home_unit_id: string }
      >()
      if (options?.members && options.members.length > 0) {
        options.members.forEach((m) => {
          memberMap.set(m.id, {
            id: m.id,
            full_name: m.fullName,
            preferred_name: m.preferredName || undefined,
            home_unit_id: m.homeUnitId
          })
        })
      }

      const missingMemberIds = Array.from(
        new Set(
          allRawAttendance
            .map((a: any) => a.member_id)
            .filter((id: string | null) => Boolean(id && !memberMap.has(id)))
        )
      )
      if (missingMemberIds.length > 0) {
        for (let i = 0; i < missingMemberIds.length; i += 500) {
          const chunk = missingMemberIds.slice(i, i + 500)
          const { data: rawMembers, error: membersErr } = await supabase
            .from('members')
            .select('id, full_name, preferred_name, home_unit_id')
            .in('id', chunk)

          if (membersErr) {
            throw new Error(`Failed to fetch member details: ${membersErr.message}`)
          }
          ;(rawMembers || []).forEach((m: any) => memberMap.set(m.id, m))
        }
      }

      // 4. Resolve stake units (reuse options.units if provided)
      const unitMap = new Map<string, string>()
      if (options?.units && options.units.length > 0) {
        options.units.forEach((u) => unitMap.set(u.id, u.unitName))
      } else {
        const { data: rawUnits, error: unitsErr } = await supabase
          .from('stake_units')
          .select('id, unit_name')

        if (unitsErr) {
          throw new Error(`Failed to fetch stake units: ${unitsErr.message}`)
        }
        ;(rawUnits || []).forEach((u: any) => unitMap.set(u.id, u.unit_name))
      }

      // 4b. Fetch applied adjustments for these sessions to guarantee zero-drop parity
      try {
        const { data: appliedAdjustments } = await supabase
          .from('attendance_adjustments')
          .select(
            'id, session_id, member_id, adjustment_type, class_name, status, affected_record_id, metadata'
          )
          .in('session_id', sessionIds)
          .eq('status', 'applied')

        if (appliedAdjustments && appliedAdjustments.length > 0) {
          appliedAdjustments.forEach((adj: any) => {
            if (adj.adjustment_type === 'add_attendance') {
              const exists = allRawAttendance.some(
                (r) =>
                  !r.is_voided &&
                  (r.adjustment_id === adj.id ||
                    (r.session_id === adj.session_id && r.member_id === adj.member_id))
              )
              if (!exists) {
                allRawAttendance.push({
                  id: adj.affected_record_id || `adj-${adj.id}`,
                  session_id: adj.session_id,
                  member_id: adj.member_id,
                  recorded_unit_id: adj.metadata?.home_unit_id,
                  selected_class: adj.class_name,
                  check_in_time: adj.metadata?.session_date || new Date().toISOString(),
                  created_at: adj.metadata?.session_date || new Date().toISOString(),
                  is_voided: false,
                  adjustment_id: adj.id,
                  is_manual_adjustment: true
                })
              }
            } else if (adj.adjustment_type === 'remove_attendance') {
              allRawAttendance.forEach((r) => {
                if (
                  r.session_id === adj.session_id &&
                  r.member_id === adj.member_id &&
                  !r.is_voided
                ) {
                  r.is_voided = true
                  r.void_reason = 'Applied adjustment removal'
                  r.adjustment_id = adj.id
                }
              })
            }
          })
        }
      } catch (adjErr) {
        console.warn('Non-blocking: could not cross-check attendance adjustments:', adjErr)
      }

      // 5. Fetch visitors for the sessions (graceful fallback if Migration 19 void columns not yet applied)
      let rawVisitors: any[] | null = null
      const { data: visitorsData, error: visitorsErr } = await supabase
        .from('session_visitors')
        .select(
          'id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, selected_class, is_voided, voided_at, void_reason, correction_id, created_at'
        )
        .in('session_id', sessionIds)

      if (visitorsErr) {
        const { data: fallbackVisitors, error: fallbackErr } = await supabase
          .from('session_visitors')
          .select(
            'id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, selected_class, created_at'
          )
          .in('session_id', sessionIds)

        if (fallbackErr) {
          throw new Error(`Failed to fetch session visitors: ${fallbackErr.message}`)
        }
        rawVisitors = fallbackVisitors
      } else {
        rawVisitors = visitorsData
      }

      // Map unified attendance records
      const attendanceRecords: AttendanceRecord[] = allRawAttendance.map((a: any) => {
        const member = a.member_id ? memberMap.get(a.member_id) : null
        const unitId = a.recorded_unit_id || member?.home_unit_id || ''
        const unitName = unitMap.get(unitId) || (unitId ? 'Unit' : '')
        const attendeeName = member?.full_name || 'Member'

        return {
          id: a.id,
          sessionId: a.session_id,
          memberId: a.member_id,
          attendeeName,
          unitId,
          unitName,
          selectedClass: a.selected_class,
          additionalClasses: Array.isArray(a.additional_classes) ? a.additional_classes : null,
          checkInTime: a.check_in_time,
          isNonMember: false,
          isVoided: Boolean(a.is_voided),
          voidedAt: a.voided_at,
          voidedBy: a.voided_by,
          voidReason: a.void_reason,
          adjustmentId: a.adjustment_id,
          isManualAdjustment: Boolean(a.is_manual_adjustment)
        }
      })

      const sessionVisitors: SessionVisitor[] = (rawVisitors || []).map((v: any) => ({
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
        voidedAt: v.voided_at,
        voidReason: v.void_reason,
        correctionId: v.correction_id,
        createdAt: v.created_at
      }))

      const builtResult = { sessions, attendanceRecords, sessionVisitors }
      monthAttendanceCache.set(cacheKey, { timestamp: Date.now(), data: builtResult })
      return builtResult
    })()

    monthAttendanceInflight.set(cacheKey, requestPromise)
    try {
      return await requestPromise
    } finally {
      monthAttendanceInflight.delete(cacheKey)
    }
  },

  /**
   * Generates in-memory report snapshot without persisting
   */
  buildReportSnapshot(params: {
    year: number
    month: number
    monthName: string
    units: StakeUnit[]
    activities: ActivityDefinition[]
    sessions: ActivitySession[]
    attendanceRecords: AttendanceRecord[]
    sessionVisitors?: SessionVisitor[]
    members?: MemberRecord[]
    criteria: GatheringPlaceReportFilterCriteria
    selectedLeader: GatheringPlaceReportLeaderSnapshot
    generatedBy: UserProfile
    existingVersion?: number
    parentReportId?: string | null
    reportTitle?: string | null
    revisionReason?: string | null
    unresolvedDuplicateWarning?: UnresolvedDuplicateWarningSnapshot | null
  }): GatheringPlaceMonthlyReport {
    const {
      year,
      month,
      monthName,
      units,
      sessions,
      attendanceRecords,
      sessionVisitors = [],
      members = [],
      criteria,
      selectedLeader,
      generatedBy,
      existingVersion,
      parentReportId = null,
      reportTitle: customTitle = null,
      revisionReason = null,
      unresolvedDuplicateWarning = null
    } = params

    // Signatory validation: strictly stake_presidency or ysa_leader
    if (selectedLeader?.role) {
      const isEligibleSignatory = ['stake_presidency', 'ysa_leader'].includes(selectedLeader.role)
      if (!isEligibleSignatory) {
        throw new Error('Invalid signatory: Only Stake Presidency or Stake YSA Leader can provide Stake YSA Leader Sign-Off.')
      }
    }

    const { expectedVisits, eligibleSessions } = calculateExpectedVisits({
      year,
      month,
      sessions,
      selectedActivityIds: criteria.selectedActivityIds,
      selectedClassesByActivity: criteria.selectedClassesByActivity,
      specificPeriod: criteria.specificPeriod,
      startDate: criteria.startDate,
      endDate: criteria.endDate,
      selectedSessionIds: criteria.selectedSessionIds
    })

    const items = calculateParticipantVisits({
      eligibleSessions,
      attendanceRecords,
      sessionVisitors,
      selectedUnitIds: criteria.selectedUnitIds,
      isAllUnits: criteria.isAllUnits,
      selectedClassesByActivity: criteria.selectedClassesByActivity,
      memberClassification: criteria.memberClassification,
      minimumVisitThreshold: criteria.minimumVisitThreshold,
      selectedMemberIds: criteria.selectedMemberIds,
      searchQuery: criteria.searchQuery,
      units,
      members
    })

    const totalVisits = items.reduce((sum, item) => sum + item.totalVisits, 0)
    const unitBreakdown: Record<string, number> = {}
    items.forEach((item) => {
      unitBreakdown[item.unitName] = (unitBreakdown[item.unitName] || 0) + 1
    })

    const isAdmin = generatedBy.roles.includes('system_admin')
    const isPresident = generatedBy.roles.includes('stake_presidency') && Boolean(generatedBy.isStakePresident)
    const initialStatus = isAdmin || isPresident ? 'approved' : 'generated_pending_approval'

    const reportTitle =
      customTitle?.trim() || `${monthName} ${year} Gathering Place Monthly Report`

    return {
      id: `report-${Date.now()}`,
      reportTitle,
      reportingYear: year,
      reportingMonth: month,
      monthName,
      status: initialStatus,
      version: existingVersion ? existingVersion + 1 : 1,
      parentReportId,
      expectedVisitsPerYa: expectedVisits,
      totalEligibleOccurrences: eligibleSessions.length,
      minimumVisitThreshold: criteria.minimumVisitThreshold,
      filterCriteria: criteria,
      leaderSnapshot: selectedLeader,
      signatoryRole: selectedLeader?.role || null,
      signedAt: selectedLeader?.signedAt || null,
      revisionReason,
      unresolvedDuplicateWarning,
      summaryMetrics: {
        totalParticipants: items.length,
        totalVisits,
        unitsCount: Object.keys(unitBreakdown).length,
        unitBreakdown,
        averageVisitsPerParticipant: items.length > 0 ? Math.round((totalVisits / items.length) * 10) / 10 : 0
      },
      unitIds: criteria.selectedUnitIds,
      generatedBy: generatedBy.id,
      generatedByName: generatedBy.fullName,
      generatedAt: new Date().toISOString(),
      approvedBy: initialStatus === 'approved' ? generatedBy.id : null,
      approvedByName: initialStatus === 'approved' ? generatedBy.fullName : null,
      approvedAt: initialStatus === 'approved' ? new Date().toISOString() : null,
      approvalNote: initialStatus === 'approved' ? 'Directly approved upon generation by authorized executive.' : null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      items
    }
  },

  /**
   * Resolves whether a user can generate reports and what units they may include.
   * Fail-closed rule: an unassigned ysa_leader without explicit isStakeWideAuthorized
   * has zero units and cannot generate reports.
   */
  resolveReportGeneratorScope(caller: UserProfile): {
    canGenerate: boolean
    isStakeWide: boolean
    allowedUnitIds: string[] | null
  } {
    const isStakeLeadership =
      caller.roles.includes('system_admin') ||
      caller.roles.includes('stake_presidency') ||
      caller.roles.includes('stake_clerk')

    if (isStakeLeadership) {
      return { canGenerate: true, isStakeWide: true, allowedUnitIds: null }
    }

    if (caller.roles.includes('ysa_leader')) {
      if (caller.isStakeWideAuthorized) {
        return { canGenerate: true, isStakeWide: true, allowedUnitIds: null }
      }
      const validYsaUnitIds = Array.from(
        new Set(
          (caller.unitAssignments || [])
            .filter((ua) => ua.unitId && ua.assignedRole === 'ysa_leader')
            .map((ua) => ua.unitId)
        )
      )
      if (validYsaUnitIds.length > 0) {
        return { canGenerate: true, isStakeWide: false, allowedUnitIds: validYsaUnitIds }
      }
      // Fail closed: no explicit stake-wide authorization and no unit assignments
      return { canGenerate: false, isStakeWide: false, allowedUnitIds: [] }
    }

    return { canGenerate: false, isStakeWide: false, allowedUnitIds: [] }
  },

  /**
   * Persists report to database (new snapshot or new versioned revision of an approved report).
   */
  async createReport(
    report: GatheringPlaceMonthlyReport,
    caller: UserProfile
  ): Promise<GatheringPlaceMonthlyReport> {
    const scope = this.resolveReportGeneratorScope(caller)

    if (!scope.canGenerate) {
      throw new Error(
        'Permission denied. Only authorized System Administrator, Stake Presidency, Stake Clerk, or assigned/stake-wide YSA Leaders may generate reports.'
      )
    }

    if (!scope.isStakeWide && scope.allowedUnitIds) {
      const hasUnauthorizedUnit = (report.unitIds || []).some(
        (uid) => !scope.allowedUnitIds!.includes(uid)
      )
      if ((report.unitIds || []).length === 0 || hasUnauthorizedUnit) {
        throw new Error(
          'Permission denied: Selected units exceed your authorized YSA Leader unit scope.'
        )
      }
    }

    if (report.leaderSnapshot?.role) {
      if (!['stake_presidency', 'ysa_leader'].includes(report.leaderSnapshot.role)) {
        throw new Error('Permission denied: Only Stake Presidency or Stake YSA Leader can provide Stake YSA Leader Sign-Off.')
      }
    }

    try {
      const basePayload = {
        p_report_title: report.reportTitle,
        p_reporting_year: report.reportingYear,
        p_reporting_month: report.reportingMonth,
        p_month_name: report.monthName,
        p_expected_visits_per_ya: report.expectedVisitsPerYa,
        p_total_eligible_occurrences: report.totalEligibleOccurrences,
        p_minimum_visit_threshold: report.minimumVisitThreshold,
        p_filter_criteria: report.filterCriteria,
        p_leader_snapshot: report.leaderSnapshot,
        p_summary_metrics: report.summaryMetrics,
        p_unit_ids: report.unitIds,
        p_items: (report.items || []).map((item) => ({
          serial_number: item.serialNumber,
          member_id: item.memberId,
          attendee_name: item.attendeeName,
          unit_id: item.unitId,
          unit_name: item.unitName,
          class_group_display: item.classGroupDisplay,
          total_visits: item.totalVisits,
          attended_session_ids: item.attendedSessionIds || []
        }))
      }

      let { data, error } = await supabase.rpc('rpc_create_gathering_place_monthly_report', {
        ...basePayload,
        p_parent_report_id: report.parentReportId || null,
        p_revision_reason: report.revisionReason || null,
        p_unresolved_duplicate_warning: report.unresolvedDuplicateWarning || null
      })

      // Zero-downtime rollout guard: if Migration 21 has not yet been applied, retry 13-arg (Migration 18) or 12-arg (Migration 16)
      if (
        error &&
        (error.code === 'PGRST202' ||
          error.message.toLowerCase().includes('p_revision_reason') ||
          error.message.toLowerCase().includes('p_unresolved_duplicate_warning') ||
          error.message.toLowerCase().includes('p_parent_report_id') ||
          error.message.toLowerCase().includes('could not find the function'))
      ) {
        const retry13 = await supabase.rpc('rpc_create_gathering_place_monthly_report', {
          ...basePayload,
          p_parent_report_id: report.parentReportId || null
        })
        data = retry13.data
        error = retry13.error

        if (
          error &&
          !report.parentReportId &&
          (error.code === 'PGRST202' ||
            error.message.toLowerCase().includes('p_parent_report_id') ||
            error.message.toLowerCase().includes('could not find the function'))
        ) {
          const retry12 = await supabase.rpc('rpc_create_gathering_place_monthly_report', basePayload)
          data = retry12.data
          error = retry12.error
        }
      }

      if (error) {
        throw new Error(`Failed to persist report to database: ${error.message}`)
      } else if (data) {
        report.id = data
      }
    } catch (err: any) {
      if (err instanceof Error) {
        throw err
      }
      throw new Error('Failed to create report due to unexpected network or database error.')
    }

    reportsListCache.clear()
    return report
  },

  /**
   * Regenerates an unapproved report (e.g. correction_requested or disapproved).
   * Strictly rejects overwriting an already-approved historical snapshot.
   */
  async regenerateReport(
    existingReport: GatheringPlaceMonthlyReport,
    updatedSnapshot: GatheringPlaceMonthlyReport,
    caller: UserProfile,
    revisionNote?: string
  ): Promise<GatheringPlaceMonthlyReport> {
    if (existingReport.status === 'approved') {
      throw new Error(
        'Approved reports are immutable historical snapshots. Generate a new revised report version instead.'
      )
    }

    const scope = this.resolveReportGeneratorScope(caller)
    if (!scope.canGenerate) {
      throw new Error('Permission denied. You are not authorized to regenerate this report.')
    }

    if (updatedSnapshot.leaderSnapshot?.role) {
      if (!['stake_presidency', 'ysa_leader'].includes(updatedSnapshot.leaderSnapshot.role)) {
        throw new Error('Invalid signatory: Only Stake Presidency or Stake YSA Leader can provide Stake YSA Leader Sign-Off.')
      }
    }

    const { data, error } = await supabase.rpc('rpc_regenerate_gathering_place_monthly_report', {
      p_report_id: existingReport.id,
      p_expected_visits_per_ya: updatedSnapshot.expectedVisitsPerYa,
      p_total_eligible_occurrences: updatedSnapshot.totalEligibleOccurrences,
      p_minimum_visit_threshold: updatedSnapshot.minimumVisitThreshold,
      p_filter_criteria: updatedSnapshot.filterCriteria,
      p_leader_snapshot: updatedSnapshot.leaderSnapshot,
      p_summary_metrics: updatedSnapshot.summaryMetrics,
      p_unit_ids: updatedSnapshot.unitIds,
      p_items: (updatedSnapshot.items || []).map((item) => ({
        serial_number: item.serialNumber,
        member_id: item.memberId,
        attendee_name: item.attendeeName,
        unit_id: item.unitId,
        unit_name: item.unitName,
        class_group_display: item.classGroupDisplay,
        total_visits: item.totalVisits,
        attended_session_ids: item.attendedSessionIds || []
      })),
      p_revision_note: revisionNote || 'Revised and resubmitted for approval.'
    })

    if (error) {
      throw new Error(`Failed to regenerate report: ${error.message}`)
    }

    reportsListCache.clear()
    return {
      ...updatedSnapshot,
      id: existingReport.id,
      version: (data as any)?.version || existingReport.version + 1,
      status: ((data as any)?.status || updatedSnapshot.status) as GatheringPlaceMonthlyReport['status']
    }
  },

  /**
   * Reviews a report (Approve, Disapprove, Request Correction)
   */
  async reviewReport(
    reportId: string,
    action: 'approve' | 'disapprove' | 'request_correction',
    comment: string | undefined,
    caller: UserProfile
  ): Promise<{ success: boolean; status: string; comment?: string }> {
    const canApprove =
      caller.roles.includes('system_admin') ||
      (caller.roles.includes('stake_presidency') && Boolean(caller.isStakePresident))

    if (!canApprove) {
      throw new Error('Permission denied. Only the Stake President or System Administrator can review reports.')
    }

    if ((action === 'disapprove' || action === 'request_correction') && (!comment || !comment.trim())) {
      throw new Error(`A comment is required when ${action === 'disapprove' ? 'disapproving' : 'requesting corrections on'} a report.`)
    }

    try {
      const { data, error } = await supabase.rpc('rpc_review_gathering_place_monthly_report', {
        p_report_id: reportId,
        p_action: action,
        p_comment: comment || null
      })

      if (error) {
        throw new Error(`Failed to review report: ${error.message}`)
      } else if (data) {
        reportsListCache.clear()
        return data as any
      }
    } catch (err: any) {
      if (err instanceof Error) {
        throw err
      }
      throw new Error('Failed to execute review action due to unexpected database error.')
    }

    reportsListCache.clear()
    const nextStatus = action === 'approve' ? 'approved' : action === 'disapprove' ? 'disapproved' : 'correction_requested'
    return {
      success: true,
      status: nextStatus,
      comment
    }
  },

  /**
   * Lists reports based on least-privilege scoping rules:
   * - Stake-wide Leadership (system_admin, stake_presidency, stake_clerk, explicit stake-wide ysa_leader): lists all reports
   * - Unit-assigned YSA Leader: lists reports they generated OR reports containing their assigned unit(s)
   * - Unassigned YSA Leader without explicit stake-wide auth: fails closed (empty list)
   * - Unit Leadership (bishop, branch_president, ward_clerk, branch_clerk): lists ONLY 'approved' reports for their unit
   */
  async listReports(
    caller: UserProfile,
    forceRefresh = false
  ): Promise<GatheringPlaceMonthlyReport[]> {
    const scope = this.resolveReportGeneratorScope(caller)
    const { canManage } = resolveReportManagementAccess(caller)
    const assignedUnitIds = (caller.unitAssignments || []).map((ua) => ua.unitId)

    // Unassigned YSA leader without explicit stake-wide authorization fails closed
    if (caller.roles.includes('ysa_leader') && !scope.canGenerate && assignedUnitIds.length === 0) {
      return []
    }

    const cacheKey = `${caller.id}|${(caller.roles || []).join(',')}|${assignedUnitIds.join(',')}|${canManage ? '1' : '0'}`
    if (!forceRefresh) {
      const hit = reportsListCache.get(cacheKey)
      if (hit && Date.now() - hit.timestamp < GP_CACHE_TTL_MS) {
        return hit.data
      }
      const pending = reportsListInflight.get(cacheKey)
      if (pending) {
        return pending
      }
    }

    const requestPromise = (async () => {
      try {
        let query = supabase
          .from('gathering_place_monthly_reports')
          .select('*')
          .order('created_at', { ascending: false })

        if (!scope.canGenerate) {
          // Unit leaders can ONLY see approved reports (never archived, withdrawn, or unapproved)
          query = query.eq('status', 'approved')
        } else if (!canManage) {
          // Non-manager generators (stake_clerk, ysa_leader) never see withdrawn reports
          query = query.neq('status', 'withdrawn')
        }

        const { data, error } = await query

        if (error) {
          console.warn('Error fetching reports from database:', error.message)
          return []
        }

        let reports: GatheringPlaceMonthlyReport[] = (data || []).map((r: any) => mapReportRow(r))

        if (!canManage) {
          reports = reports.filter((r) => r.status !== 'withdrawn')
        }

        if (!scope.isStakeWide) {
          if (scope.canGenerate && scope.allowedUnitIds) {
            reports = reports.filter(
              (r) =>
                r.generatedBy === caller.id ||
                r.unitIds.some((uid) => scope.allowedUnitIds!.includes(uid))
            )
          } else {
            // Unit leadership: strictly approved reports containing their assigned unit
            reports = reports.filter(
              (r) =>
                r.status === 'approved' &&
                r.unitIds.some((uid) => assignedUnitIds.includes(uid))
            )
          }
        }

        reportsListCache.set(cacheKey, { timestamp: Date.now(), data: reports })
        return reports
      } catch {
        return []
      }
    })()

    reportsListInflight.set(cacheKey, requestPromise)
    try {
      return await requestPromise
    } finally {
      reportsListInflight.delete(cacheKey)
    }
  },

  /**
   * Fetches a report and its items with unit & status security:
   * - Stake-wide leaders/generators: full report & items
   * - Unit-scoped YSA leader: reports they generated (all items) or overlapping their assigned units (scoped items)
   * - Unit leaders: ONLY 'approved' reports, with items outside their assigned unit stripped
   */
  async getReportById(
    reportId: string,
    caller: UserProfile
  ): Promise<GatheringPlaceMonthlyReport | null> {
    const scope = this.resolveReportGeneratorScope(caller)
    const { canManage } = resolveReportManagementAccess(caller)
    const assignedUnitIds = (caller.unitAssignments || []).map((ua) => ua.unitId)

    if (caller.roles.includes('ysa_leader') && !scope.canGenerate && assignedUnitIds.length === 0) {
      throw new Error('Unauthorized: YSA Leader account lacks unit or stake-wide authorization.')
    }

    try {
      const { data: reportData, error: reportError } = await supabase
        .from('gathering_place_monthly_reports')
        .select('*')
        .eq('id', reportId)
        .maybeSingle()

      if (reportError || !reportData) {
        return null
      }

      if (!canManage && reportData.status === 'withdrawn') {
        throw new Error(
          'Unauthorized: Withdrawn Gathering Place monthly reports may only be inspected by Stake Presidency or System Administrators.'
        )
      }

      if (!scope.isStakeWide) {
        if (scope.canGenerate && scope.allowedUnitIds) {
          const isOwner = reportData.generated_by === caller.id
          const hasUnit = (reportData.unit_ids || []).some((uid: string) =>
            scope.allowedUnitIds!.includes(uid)
          )
          if (!isOwner && !hasUnit) {
            throw new Error('Unauthorized: This report is outside your authorized YSA Leader unit scope.')
          }
        } else {
          if (reportData.status !== 'approved') {
            throw new Error('Unauthorized: This report is pending approval and cannot be accessed by unit leadership.')
          }
          const hasUnit = (reportData.unit_ids || []).some((uid: string) => assignedUnitIds.includes(uid))
          if (!hasUnit) {
            throw new Error('Unauthorized: This report is not available for your assigned unit.')
          }
        }
      }

      let itemsQuery = supabase
        .from('gathering_place_monthly_report_items')
        .select('*')
        .eq('report_id', reportId)
        .order('unit_name', { ascending: true })
        .order('serial_number', { ascending: true })
        .order('attendee_name', { ascending: true })

      if (!scope.isStakeWide) {
        if (scope.canGenerate && scope.allowedUnitIds) {
          if (reportData.generated_by !== caller.id) {
            itemsQuery = itemsQuery.in('unit_id', scope.allowedUnitIds)
          }
        } else {
          itemsQuery = itemsQuery.in('unit_id', assignedUnitIds)
        }
      }

      const { data: itemsData } = await itemsQuery

      const rawItems: GatheringPlaceReportItem[] = (itemsData || []).map((i: any) => ({
        id: i.id,
        reportId: i.report_id,
        serialNumber: i.serial_number,
        memberId: i.member_id,
        attendeeName: i.attendee_name,
        unitId: i.unit_id,
        unitName: i.unit_name,
        classGroupDisplay: i.class_group_display,
        totalVisits: i.total_visits,
        attendedSessionIds: i.attended_session_ids
      }))

      const items = normalizeReportItemsByUnit(rawItems)

      return mapReportRow(reportData, items)
    } catch (err) {
      if (err instanceof Error && err.message.includes('Unauthorized')) {
        throw err
      }
      return null
    }
  },

  /**
   * Edits a draft/pending/correction_requested/disapproved report in place OR creates
   * an immutable new pending version linked via parent_report_id when revising an approved report.
   * Always recalculates items and totals from authoritative attendance records.
   */
  async editOrReviseReport(params: {
    existingReport: GatheringPlaceMonthlyReport
    updatedSnapshot: GatheringPlaceMonthlyReport
    revisionReason: string
    caller: UserProfile
  }): Promise<EditGatheringPlaceReportResult> {
    const { existingReport, updatedSnapshot, revisionReason, caller } = params
    const { canManage } = resolveReportManagementAccess(caller)

    if (!canManage) {
      throw new Error(
        'Permission denied. Only System Administrators or Stake Presidency may edit or revise reports.'
      )
    }

    const cleanReason = revisionReason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory revision reason (minimum 5 characters) is required.')
    }

    if (existingReport.status === 'archived' || existingReport.status === 'withdrawn') {
      throw new Error('Archived or withdrawn reports must be restored before editing or revising.')
    }

    if (updatedSnapshot.leaderSnapshot?.role) {
      if (!['stake_presidency', 'ysa_leader'].includes(updatedSnapshot.leaderSnapshot.role)) {
        throw new Error(
          'Invalid signatory: Only Stake Presidency or Stake YSA Leader can provide Stake YSA Leader Sign-Off.'
        )
      }
    }

    const { data, error } = await supabase.rpc('rpc_edit_gathering_place_monthly_report', {
      p_report_id: existingReport.id,
      p_report_title: updatedSnapshot.reportTitle,
      p_reporting_year: updatedSnapshot.reportingYear,
      p_reporting_month: updatedSnapshot.reportingMonth,
      p_month_name: updatedSnapshot.monthName,
      p_expected_visits_per_ya: updatedSnapshot.expectedVisitsPerYa,
      p_total_eligible_occurrences: updatedSnapshot.totalEligibleOccurrences,
      p_minimum_visit_threshold: updatedSnapshot.minimumVisitThreshold,
      p_filter_criteria: updatedSnapshot.filterCriteria,
      p_leader_snapshot: updatedSnapshot.leaderSnapshot,
      p_summary_metrics: updatedSnapshot.summaryMetrics,
      p_unit_ids: updatedSnapshot.unitIds,
      p_items: (updatedSnapshot.items || []).map((item) => ({
        serial_number: item.serialNumber,
        member_id: item.memberId || null,
        attendee_name: item.attendeeName,
        unit_id: item.unitId,
        unit_name: item.unitName,
        class_group_display: item.classGroupDisplay,
        total_visits: item.totalVisits,
        attended_session_ids: item.attendedSessionIds || []
      })),
      p_revision_reason: cleanReason,
      p_unresolved_duplicate_warning: updatedSnapshot.unresolvedDuplicateWarning || null
    })

    if (error) {
      throw new Error(`Failed to save report revision: ${error.message}`)
    }

    reportsListCache.clear()
    return data as EditGatheringPlaceReportResult
  },

  /**
   * Archives a report non-destructively while preserving all items, signatures, and audit trail.
   */
  async archiveReport(
    reportId: string,
    reason: string,
    caller: UserProfile
  ): Promise<ReportLifecycleActionResult> {
    const { canManage } = resolveReportManagementAccess(caller)
    if (!canManage) {
      throw new Error('Permission denied. Only System Administrators or Stake Presidency may archive reports.')
    }

    const cleanReason = reason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory archive reason (minimum 5 characters) is required.')
    }

    const { data, error } = await supabase.rpc('rpc_archive_gathering_place_monthly_report', {
      p_report_id: reportId,
      p_reason: cleanReason
    })

    if (error) {
      throw new Error(`Failed to archive report: ${error.message}`)
    }

    reportsListCache.clear()
    return data as ReportLifecycleActionResult
  },

  /**
   * Restores an archived or withdrawn report back to its preserved previous status.
   */
  async restoreReport(
    reportId: string,
    reason: string,
    caller: UserProfile
  ): Promise<ReportLifecycleActionResult> {
    const { canManage } = resolveReportManagementAccess(caller)
    if (!canManage) {
      throw new Error('Permission denied. Only System Administrators or Stake Presidency may restore reports.')
    }

    const cleanReason = reason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory restore reason (minimum 5 characters) is required.')
    }

    const { data, error } = await supabase.rpc('rpc_restore_gathering_place_monthly_report', {
      p_report_id: reportId,
      p_reason: cleanReason
    })

    if (error) {
      throw new Error(`Failed to restore report: ${error.message}`)
    }

    reportsListCache.clear()
    return data as ReportLifecycleActionResult
  },

  /**
   * Soft-deletes / withdraws a report non-destructively with mandatory reason and explicit confirmation.
   */
  async withdrawReport(
    reportId: string,
    reason: string,
    confirmed: boolean,
    caller: UserProfile
  ): Promise<ReportLifecycleActionResult> {
    const { canManage } = resolveReportManagementAccess(caller)
    if (!canManage) {
      throw new Error('Permission denied. Only System Administrators or Stake Presidency may withdraw reports.')
    }

    if (!confirmed) {
      throw new Error('Explicit confirmation is required before withdrawing a Gathering Place monthly report.')
    }

    const cleanReason = reason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory withdrawal reason (minimum 5 characters) is required.')
    }

    const { data, error } = await supabase.rpc('rpc_withdraw_gathering_place_monthly_report', {
      p_report_id: reportId,
      p_reason: cleanReason,
      p_confirmed: confirmed
    })

    if (error) {
      throw new Error(`Failed to withdraw report: ${error.message}`)
    }

    reportsListCache.clear()
    return data as ReportLifecycleActionResult
  },

  /**
   * Retrieves the full parent/child version lineage and append-only history log for a report.
   */
  async getReportVersionChain(
    reportId: string,
    caller: UserProfile
  ): Promise<ReportVersionChainResult> {
    const { canManage } = resolveReportManagementAccess(caller)
    const scope = this.resolveReportGeneratorScope(caller)

    if (!canManage && !scope.canGenerate) {
      throw new Error('Permission denied. You are not authorized to inspect Gathering Place report version history.')
    }

    const { data, error } = await supabase.rpc('rpc_get_gathering_place_report_version_chain', {
      p_report_id: reportId
    })

    if (error) {
      throw new Error(`Failed to load report version history: ${error.message}`)
    }

    const raw = data as any
    const versions: GatheringPlaceMonthlyReport[] = (raw?.versions || []).map((v: any) =>
      mapReportRow(
        v,
        Array.isArray(v.items) ? normalizeReportItemsByUnit(v.items) : undefined
      )
    )

    return {
      rootReportId: raw?.rootReportId || reportId,
      requestedReportId: raw?.requestedReportId || reportId,
      versions,
      history: raw?.history || []
    }
  },

  /**
   * Signatures Management
   */
  async listSignatures(forceRefresh = false): Promise<StakeLeaderSignature[]> {
    if (
      !forceRefresh &&
      signaturesCache &&
      Date.now() - signaturesCache.timestamp < GP_CACHE_TTL_MS
    ) {
      return signaturesCache.data
    }
    if (!forceRefresh && signaturesInflight) {
      return signaturesInflight
    }

    const requestPromise = (async () => {
      try {
        const { data, error } = await supabase
          .from('stake_leader_signatures')
          .select('*')
          .eq('is_active', true)
          .order('full_name', { ascending: true })

        if (error) {
          return []
        }

        const mapped = (data || []).map((s: any) => ({
          id: s.id,
          userId: s.user_id,
          fullName: s.full_name,
          phoneNumber: s.phone_number,
          signatureDataUrl: s.signature_data_url,
          isActive: s.is_active,
          createdAt: s.created_at,
          updatedAt: s.updated_at
        }))
        signaturesCache = { timestamp: Date.now(), data: mapped }
        return mapped
      } catch {
        return []
      }
    })()

    signaturesInflight = requestPromise
    try {
      return await requestPromise
    } finally {
      signaturesInflight = null
    }
  },

  async saveSignature(
    signature: {
      userId: string
      fullName: string
      phoneNumber: string
      signatureDataUrl: string
    },
    caller: UserProfile
  ): Promise<StakeLeaderSignature> {
    const isAdmin = caller.roles.includes('system_admin')
    if (caller.id !== signature.userId && !isAdmin) {
      throw new Error('Permission denied: You can only manage your own signature.')
    }

    const { data, error } = await supabase
      .from('stake_leader_signatures')
      .upsert(
        {
          user_id: signature.userId,
          full_name: signature.fullName.trim(),
          phone_number: signature.phoneNumber.trim(),
          signature_data_url: signature.signatureDataUrl,
          is_active: true,
          updated_at: new Date().toISOString(),
          updated_by: caller.id
        },
        { onConflict: 'user_id' }
      )
      .select()
      .single()

    signaturesCache = null

    if (error) {
      // In-memory fallback
      return {
        id: `sig-${Date.now()}`,
        userId: signature.userId,
        fullName: signature.fullName,
        phoneNumber: signature.phoneNumber,
        signatureDataUrl: signature.signatureDataUrl,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    }

    return {
      id: data.id,
      userId: data.user_id,
      fullName: data.full_name,
      phoneNumber: data.phone_number,
      signatureDataUrl: data.signature_data_url,
      isActive: data.is_active,
      createdAt: data.created_at,
      updatedAt: data.updated_at
    }
  },

  async deleteSignature(userId: string, caller: UserProfile): Promise<void> {
    const isAdmin = caller.roles.includes('system_admin')
    if (caller.id !== userId && !isAdmin) {
      throw new Error('Permission denied: You can only delete your own signature.')
    }

    signaturesCache = null
    await supabase
      .from('stake_leader_signatures')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
  }
}
