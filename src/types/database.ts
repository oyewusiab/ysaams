/**
 * Core type definitions for the YSA Attendance Management System.
 * Abeokuta Nigeria Obantoko Stake
 */

export type AppRole =
  | 'system_admin'
  | 'ysa_leader'
  | 'stake_presidency'
  | 'bishop'
  | 'branch_president'
  | 'stake_clerk'
  | 'ward_clerk'
  | 'branch_clerk'

export type UnitAssignedRole =
  | 'bishop'
  | 'branch_president'
  | 'ysa_leader'
  | 'ward_clerk'
  | 'branch_clerk'

export type UnitType = 'ward' | 'branch'

export interface StakeUnit {
  id: string
  unitName: string
  unitType: UnitType
  isActive: boolean
  createdAt: string
  updatedAt?: string
}

export interface UserUnitAssignment {
  id: string
  userId: string
  unitId: string
  assignedRole: UnitAssignedRole
  assignedBy?: string | null
  createdAt: string
  unitName?: string
}

export interface UserProfile {
  id: string
  fullName: string
  email: string
  phoneNumber?: string | null
  isStakePresident?: boolean
  isStakeWideAuthorized?: boolean
  canMergeDuplicateParticipants?: boolean
  roles: AppRole[]
  unitAssignments?: UserUnitAssignment[]
  unitId?: string | null
  accountStatus: 'active' | 'deactivated' | 'pending'
  createdAt: string
  updatedAt?: string
}

export * from './gatheringPlaceReport'
export * from './attendanceAdjustment'

export interface MemberRecord {
  id: string
  memberNumber?: string | null
  fullName: string
  preferredName?: string | null
  gender?: 'male' | 'female' | null
  phoneNumber?: string | null
  email?: string | null
  homeUnitId: string
  homeUnitName?: string
  membershipClassification?: 'member' | 'visitor'
  isActive: boolean
  isMerged?: boolean
  mergedIntoMemberId?: string | null
  mergedAt?: string | null
  mergedBy?: string | null
  mergeReason?: string | null
  mergeEventId?: string | null
  createdAt: string
  updatedAt?: string
}

export const STANDARD_ACTIVITY_CATEGORIES = [
  'spiritual',
  'social',
  'service',
  'sports',
  'temple',
  'educational',
  'other'
] as const

export type StandardActivityCategory = typeof STANDARD_ACTIVITY_CATEGORIES[number]

export interface ActivityDefinition {
  id: string
  title: string
  description?: string | null
  category: string
  classOptions?: string[] | null
  defaultParticipatingUnits?: string[] | null
  createdBy: string
  createdAt: string
  updatedAt?: string
}

export interface ActivitySession {
  id: string
  activityId: string
  activityTitle?: string
  activityCategory?: string
  classOptions?: string[] | null
  sessionTitle: string
  sessionDate: string
  startTime: string
  scheduledEndTime?: string | null
  gracePeriodMinutes?: number
  effectiveLockAt?: string | null
  timezone: string
  status: 'draft' | 'active' | 'closed' | 'cancelled'
  maxTerminals: number
  codeHash?: string | null
  codeExpiresAt?: string | null
  visitorRegistrationEnabled: boolean
  participatingUnits?: string[] | null
  initiatedBy?: string | null
  initiatedAt?: string | null
  closedAt?: string | null
  closedBy?: string | null
  cancelledAt?: string | null
  cancelledBy?: string | null
  cancellationReason?: string | null
  postponedAt?: string | null
  postponedBy?: string | null
  postponementReason?: string | null
  createdAt: string
  updatedAt?: string
}

export interface SessionAdjustmentRequest {
  id: string
  sessionId: string
  requestedBy: string
  reason: string
  changes: Record<string, { before: any; after: any }>
  status: 'pending' | 'approved' | 'rejected'
  authorizedBy?: string | null
  authorizedAt?: string | null
  createdAt: string
}

export interface TerminalSuggestion {
  id?: string | null
  fullName: string
  homeUnitId: string
  homeUnitName: string
}

export interface TerminalAuthorization {
  id: string
  sessionId: string
  terminalToken: string
  terminalLabel: string
  leaseExpiresAt: string
  isRevoked: boolean
  lastSeenAt?: string
}

export interface AttendanceRecord {
  id: string
  sessionId: string
  memberId?: string | null
  attendeeName: string
  isNonMember: boolean
  unitId?: string | null
  unitName?: string | null
  selectedClass?: string | null
  checkInTime: string
  recordedByTerminalId?: string | null
  isManual?: boolean
  isVoided?: boolean
  voidedAt?: string | null
  voidedBy?: string | null
  voidReason?: string | null
  adjustmentId?: string | null
  isManualAdjustment?: boolean
  correctionId?: string | null
  supersededByRecordId?: string | null
  originalMemberId?: string | null
  mergeEventId?: string | null
  additionalClasses?: string[] | null
}

export interface SessionVisitor {
  id: string
  sessionId: string
  fullName: string
  contactPhone?: string | null
  isChurchMember: boolean
  invitingUnitId?: string | null
  invitingUnitName?: string | null
  selectedClass?: string | null
  recordedByTerminalId?: string | null
  isVoided?: boolean
  voidedAt?: string | null
  voidedBy?: string | null
  voidReason?: string | null
  correctionId?: string | null
  mergedIntoMemberId?: string | null
  mergedAt?: string | null
  mergeEventId?: string | null
  createdAt: string
}

export * from './attendanceCorrection'
export * from './dataRetention'
export * from './participantReconciliation'

export interface AuditLogEntry {
  id: string
  actorId?: string | null
  actorName?: string | null
  action: string
  targetRecordId?: string | null
  targetTable?: string | null
  outcome: 'success' | 'failure'
  metadata: Record<string, unknown>
  createdAt: string
}

export type ReportSectionId =
  | 'standard'
  | 'gathering_place'
  | 'individual_analytics'
  | 'adjustments'

export type AdjustmentsSubtabId = 'adjustments' | 'corrections' | 'reconciliation'

export type ReconciliationTabId = 'suggestions' | 'manual' | 'cases' | 'pending' | 'history'

export type SettingsTabId = 'general' | 'users' | 'units'

export interface ReportsLaunchRequest {
  section?: ReportSectionId
  adjustmentsSubtab?: AdjustmentsSubtabId
  reconciliationTab?: ReconciliationTabId
  focusRequestId?: string
  searchQuery?: string
  selectedKeys?: string[]
  selectedUnitIds?: string[]
  selectedActivityIds?: string[]
  selectedSessionIds?: string[]
  periodType?: string
  startDate?: string
  endDate?: string
  nonce: number
}

export type LeadershipRoute =
  | 'dashboard'
  | 'activities'
  | 'attendance'
  | 'members'
  | 'reports'
  | 'units'
  | 'users'
  | 'settings'
  | 'audit-logs'
  | 'gathering-place'
  | 'not-found'
