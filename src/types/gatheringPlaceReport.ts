/**
-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Module: Gathering Place Monthly Report, Stake Approval & Unit Distribution
-- Stake: Abeokuta Nigeria Obantoko Stake
-- ============================================================================
*/

export type GatheringPlaceReportStatus =
  | 'draft'
  | 'generated_pending_approval'
  | 'correction_requested'
  | 'approved'
  | 'disapproved'
  | 'archived'
  | 'withdrawn'

export interface StakeLeaderSignature {
  id: string
  userId: string
  fullName: string
  phoneNumber: string
  signatureDataUrl: string
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface GatheringPlaceReportLeaderSnapshot {
  userId: string
  fullName: string
  phoneNumber: string
  signatureDataUrl: string
  role?: string | null
  signedAt?: string | null
}

export interface GatheringPlaceReportItem {
  id?: string
  reportId?: string
  serialNumber: number
  memberId?: string | null
  attendeeName: string
  unitId: string
  unitName: string
  classGroupDisplay: string
  totalVisits: number
  attendedSessionIds?: string[]
}

export interface GatheringPlaceReportFilterCriteria {
  year: number
  month: number // 1-12
  monthName: string
  selectedUnitIds: string[]
  isAllUnits: boolean
  selectedActivityIds: string[]
  selectedClassesByActivity: Record<string, string[]>
  specificPeriod?: 'full_month' | 'specific_dates' | 'selected_occurrences'
  startDate?: string
  endDate?: string
  selectedSessionIds?: string[]
  memberClassification: 'all' | 'members_only' | 'visitors_only'
  minimumVisitThreshold: number
  selectedMemberIds?: string[]
  searchQuery?: string
  selectedLeaderId: string
}

export interface GatheringPlaceReportSummaryMetrics {
  totalParticipants: number
  totalVisits: number
  unitsCount: number
  unitBreakdown?: Record<string, number>
  averageVisitsPerParticipant?: number
}

export interface GatheringPlaceMonthlyReport {
  id: string
  reportTitle: string
  reportingYear: number
  reportingMonth: number
  monthName: string
  status: GatheringPlaceReportStatus
  version: number
  parentReportId?: string | null
  expectedVisitsPerYa: number
  totalEligibleOccurrences: number
  minimumVisitThreshold: number
  filterCriteria: GatheringPlaceReportFilterCriteria
  leaderSnapshot: GatheringPlaceReportLeaderSnapshot
  summaryMetrics: GatheringPlaceReportSummaryMetrics
  unitIds: string[]
  generatedBy: string
  generatedByName?: string
  generatedAt: string
  approvedBy?: string | null
  approvedByName?: string | null
  approvedAt?: string | null
  approvalNote?: string | null
  disapprovedBy?: string | null
  disapprovedByName?: string | null
  disapprovedAt?: string | null
  disapprovalReason?: string | null
  hasPendingRevision?: boolean
  revisionTriggerReason?: string | null
  revisionReason?: string | null
  previousStatus?: GatheringPlaceReportStatus | null
  archivedBy?: string | null
  archivedByName?: string | null
  archivedAt?: string | null
  archiveReason?: string | null
  restoredBy?: string | null
  restoredByName?: string | null
  restoredAt?: string | null
  restoreReason?: string | null
  withdrawnBy?: string | null
  withdrawnByName?: string | null
  withdrawnByRole?: string | null
  withdrawnAt?: string | null
  withdrawalReason?: string | null
  lastModifiedBy?: string | null
  unresolvedDuplicateWarning?: UnresolvedDuplicateWarningSnapshot | null
  signatoryRole?: string | null
  signedAt?: string | null
  correctionRequestedBy?: string | null
  correctionRequestedByName?: string | null
  correctionRequestedAt?: string | null
  correctionComment?: string | null
  createdAt: string
  updatedAt: string
  items?: GatheringPlaceReportItem[]
}

export interface UnresolvedDuplicateWarningSnapshot {
  candidateCount: number
  highConfidenceCount: number
  acknowledgedBy?: string | null
  acknowledgedAt?: string | null
  acknowledgedNote?: string | null
  samplePairs?: Array<{
    fingerprint: string
    names: string[]
    confidenceLevel: 'high' | 'medium' | 'low'
  }>
}

export interface GatheringPlaceReportHistory {
  id: string
  reportId: string
  action: string
  actorId: string
  actorRole?: string | null
  actorName?: string | null
  comment?: string | null
  version: number
  snapshotSummary?: Record<string, any>
  createdAt: string
}

export interface ReportVersionChainResult {
  rootReportId: string
  requestedReportId: string
  versions: GatheringPlaceMonthlyReport[]
  history: GatheringPlaceReportHistory[]
}

export interface ReportVersionDiffItemChange {
  memberId?: string | null
  attendeeName: string
  unitName: string
  changeType: 'added' | 'removed' | 'visits_changed' | 'details_changed'
  previousVisits?: number | null
  nextVisits?: number | null
  previousClasses?: string | null
  nextClasses?: string | null
}

export interface ReportVersionDiffSummary {
  baseVersionId: string
  baseVersionNumber: number
  targetVersionId: string
  targetVersionNumber: number
  changedFields: Array<{
    field: string
    label: string
    before: string
    after: string
  }>
  participantCountDelta: number
  totalVisitsDelta: number
  itemChanges: ReportVersionDiffItemChange[]
}

export interface EditGatheringPlaceReportResult {
  success: boolean
  mode: 'updated_in_place' | 'new_version'
  reportId: string
  parentReportId?: string | null
  version: number
  status: GatheringPlaceReportStatus
}

export interface ReportLifecycleActionResult {
  success: boolean
  reportId: string
  status: GatheringPlaceReportStatus
  previousStatus?: GatheringPlaceReportStatus | null
  actionAt?: string | null
}
