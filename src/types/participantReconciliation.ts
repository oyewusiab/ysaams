export type ParticipantRefKind = 'member' | 'visitor'

export interface ParticipantRef {
  kind: ParticipantRefKind
  memberId?: string | null
  fullName?: string | null
  unitId?: string | null
  invitingUnitId?: string | null
  visitorRecordId?: string | null
  visitorIds?: string[]
}

export interface ParticipantSessionAppearance {
  sessionId: string
  sessionTitle: string
  sessionDate: string
  activityId?: string | null
  activityTitle: string
  selectedClass?: string | null
  additionalClasses?: string[] | null
  unitId?: string | null
  unitName?: string | null
  isVoided?: boolean
  sourceType: ParticipantRefKind
}

export interface ParticipantIdentitySummary {
  key: string
  kind: ParticipantRefKind
  memberId?: string | null
  visitorIds?: string[]
  fullName: string
  preferredName?: string | null
  homeUnitId?: string | null
  homeUnitName?: string | null
  membershipClassification: 'member' | 'visitor'
  gender?: 'male' | 'female' | null
  memberNumber?: string | null
  verifiedPhone?: string | null
  verifiedEmail?: string | null
  verifiedPhoneMasked?: string | null
  verifiedEmailMasked?: string | null
  isActive: boolean
  isMerged?: boolean
  mergedIntoMemberId?: string | null
  mergedAt?: string | null
  totalAttendanceRecords: number
  distinctSessionsAttended: number
  voidedAttendanceRecords: number
  activitiesAttended: string[]
  classesAttended: string[]
  attendanceByMonth: Array<{ monthKey: string; label: string; count: number }>
  firstAttendedAt?: string | null
  lastAttendedAt?: string | null
  recentSessions: ParticipantSessionAppearance[]
  reportAppearancesCount?: number
  createdAt?: string | null
}

export interface DuplicateMatchReason {
  code: string
  label: string
  weight: number
  detail?: string
}

export type DuplicateConfidenceLevel = 'high' | 'medium' | 'low'
export type DuplicateIdentificationSource = 'system_suggested' | 'user_submitted'
export type DuplicateCaseStatus = 'open' | 'under_review' | 'merged' | 'dismissed' | 'reversed'

export interface DuplicateCaseRecord {
  id: string
  source: DuplicateIdentificationSource
  status: DuplicateCaseStatus
  confidenceScore?: number | null
  confidenceLevel?: DuplicateConfidenceLevel | null
  matchReasons: DuplicateMatchReason[]
  candidateFingerprint: string
  participantRefs: ParticipantRef[]
  unitIds: string[]
  submittedBy?: string | null
  submittedByName?: string | null
  submittedByRole?: string | null
  submissionNote?: string | null
  dismissedBy?: string | null
  dismissedByName?: string | null
  dismissedAt?: string | null
  dismissalReason?: string | null
  mergeEventId?: string | null
  createdAt: string
  updatedAt: string
}

export type DuplicateApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'completed'
export type DuplicateApprovalRequestType = 'unit_clerk' | 'stake_escalation' | 'cross_unit'

export interface DuplicateApprovalRequest {
  id: string
  reference_code?: string | null
  duplicate_case_id: string
  request_type: DuplicateApprovalRequestType
  unit_id?: string | null
  unit_name?: string | null
  case_unit_ids?: string[]
  requested_by: string
  requested_by_name?: string | null
  requested_by_role: string
  reason: string
  participant_refs: ParticipantRef[]
  merge_payload?: Record<string, any> | null
  evidence: Record<string, any>
  status: DuplicateApprovalStatus
  reviewed_by?: string | null
  reviewed_by_name?: string | null
  reviewed_at?: string | null
  rejection_reason?: string | null
  merge_event_id?: string | null
  can_approve?: boolean
  created_at: string
  updated_at: string
}

export interface UserNotification {
  id: string
  recipient_user_id: string
  notification_type: string
  title: string
  message: string
  entity_type?: string | null
  entity_id?: string | null
  is_read: boolean
  read_at?: string | null
  metadata: Record<string, any>
  created_at: string
}

export interface DuplicateSuggestion {
  fingerprint: string
  source: DuplicateIdentificationSource
  isSuggestionOnly: true
  confidenceScore: number
  confidenceLevel: DuplicateConfidenceLevel
  reasons: DuplicateMatchReason[]
  participants: ParticipantIdentitySummary[]
  unitIds: string[]
  unitNames: string[]
  combinedDistinctSessionsEstimate: number
  overlappingSessionsCount: number
  existingCase?: DuplicateCaseRecord | null
}

export interface MergeFieldSelection {
  fullName: string
  preferredName?: string | null
  homeUnitId?: string | null
  classification: 'member' | 'visitor'
  phoneNumber?: string | null
  email?: string | null
  memberNumber?: string | null
  gender?: 'male' | 'female' | null
  sources: {
    fullName: string
    preferredName?: string
    homeUnitId: string
    classification: string
    phoneNumber?: string
    email?: string
    memberNumber?: string
    gender?: string
  }
  customEdits?: Record<string, boolean>
}

export type SessionReconciliationOutcome =
  | 'retain_survivor'
  | 'transfer_to_survivor'
  | 'deduplicate_same_session'
  | 'merge_multiclass_session'
  | 'voided_preserved'

export interface SessionReconciliationPreviewRow {
  sessionId: string
  sessionTitle: string
  sessionDate: string
  activityTitle: string
  hasSurvivingRecord: boolean
  hasDuplicateRecord: boolean
  hasVoidedRecord: boolean
  classesInSession: string[]
  reconciliationOutcome: SessionReconciliationOutcome
}

export interface MergeAffectedReportRef {
  reportId: string
  reportTitle: string
  reportingYear: number
  reportingMonth: number
  version: number
}

export interface MergeReconciliationPreview {
  participants: Array<{
    kind: ParticipantRefKind
    id?: string | null
    fullName: string
    preferredName?: string | null
    homeUnitId?: string | null
    homeUnitName?: string | null
    membershipClassification: 'member' | 'visitor'
    memberNumber?: string | null
    gender?: string | null
    verifiedPhoneMasked?: string | null
    verifiedEmailMasked?: string | null
    verifiedPhone?: string | null
    verifiedEmail?: string | null
    isActive?: boolean
    isMerged?: boolean
  }>
  sessions: SessionReconciliationPreviewRow[]
  affectedApprovedReports: MergeAffectedReportRef[]
  summary: {
    survivingCurrentVisits: number
    duplicateCurrentVisits: number
    overlappingSessionsCount: number
    sameSessionDeduplicatedCount: number
    multiclassConsolidatedCount: number
    validTransferredVisitsCount: number
    voidedUntouchedCount: number
    projectedDistinctVisits: number
    projectedClasses: string[]
  }
}

export interface ParticipantMergeEventRecord {
  id: string
  duplicateCaseId?: string | null
  source: DuplicateIdentificationSource
  initiatedBy?: string | null
  initiatedByName?: string | null
  executedBy: string
  executedByName?: string | null
  executedByRole: string
  reason: string
  survivingParticipantType: 'member' | 'visitor'
  survivingMemberId?: string | null
  survivingSnapshotBefore: Record<string, any>
  survivingSnapshotAfter: Record<string, any>
  fieldSelections: Record<string, any>
  mergedRecordsSnapshot: Array<Record<string, any>>
  attendanceReconciliationSummary: Record<string, any>
  affectedUnitIds: string[]
  affectedReportIds: string[]
  status: 'applied' | 'reversed'
  reversedBy?: string | null
  reversedByName?: string | null
  reversedAt?: string | null
  reversalReason?: string | null
  createdAt: string
}

export interface MergeExecutionResult {
  success: boolean
  mergeEventId: string
  survivingMemberId: string
  projectedDistinctVisits: number
  transferredCount: number
  visitorConvertedCount: number
  deduplicatedCount: number
  multiclassConsolidatedCount: number
  affectedReportIds: string[]
}

export interface MergeReversalResult {
  success: boolean
  mergeEventId: string
  status: 'reversed'
  restoredMembersCount: number
  restoredAttendanceCount: number
}
