export type CorrectionTargetRecordType = 'member_attendance' | 'visitor_attendance'

export type CorrectionType =
  | 'name_identity'
  | 'unit_reassignment'
  | 'membership_classification'
  | 'participant_reassignment'

export type CorrectionStatus =
  | 'pending_consent'
  | 'applied'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'applied_admin_override'

export type ConsentVerificationChannel = 'email' | 'phone' | 'unverified'

export interface AttendanceCorrectionValues {
  attendeeName?: string
  memberId?: string | null
  unitId?: string | null
  unitName?: string | null
  classification?: 'member' | 'non_member'
  selectedClass?: string | null
  contactPhone?: string | null
  contactEmail?: string | null
}

export interface AttendanceCorrectionRecord {
  id: string
  targetRecordType: CorrectionTargetRecordType
  attendanceRecordId?: string | null
  sessionVisitorId?: string | null
  sessionId: string
  sessionTitle?: string
  sessionDate?: string
  correctionType: CorrectionType
  oldValues: AttendanceCorrectionValues
  newValues: AttendanceCorrectionValues
  targetMemberId?: string | null
  targetUnitId?: string | null
  targetClassification?: 'member' | 'non_member' | null
  targetAttendeeName?: string | null
  reason: string
  status: CorrectionStatus
  isAdminOverride: boolean
  requestedBy: string
  requestedByName?: string
  requestedByRole?: string | null
  consentExpiresAt?: string | null
  verificationChannel: ConsentVerificationChannel
  verifiedContactMasked?: string | null
  channelOtpDispatchedAt?: string | null
  channelOtpExpiresAt?: string | null
  channelOtpAttempts?: number
  maxConsentAttempts: number
  consentAttempts: number
  participantResponse?: 'approved' | 'rejected' | null
  participantResponseNote?: string | null
  consentedAt?: string | null
  consentEvidence?: Record<string, unknown> | null
  appliedAt?: string | null
  appliedBy?: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateAttendanceCorrectionInput {
  targetRecordType: CorrectionTargetRecordType
  attendanceRecordId?: string | null
  sessionVisitorId?: string | null
  correctionType: CorrectionType
  targetMemberId?: string | null
  targetUnitId?: string | null
  targetClassification?: 'member' | 'non_member' | null
  targetAttendeeName?: string | null
  reason: string
  expiresInHours?: number
}

export interface CreateAttendanceCorrectionResult {
  correctionId: string
  consentToken: string
  confirmationCode: string
  expiresAt: string
  verificationChannel: ConsentVerificationChannel
  maskedContact: string | null
  canDispatchChannelOtp: boolean
  status: CorrectionStatus
}

export interface ConsentLookupResult {
  correctionId: string
  status: CorrectionStatus
  correctionType: CorrectionType
  targetRecordType: CorrectionTargetRecordType
  oldValues: AttendanceCorrectionValues
  newValues: AttendanceCorrectionValues
  reason: string
  expiresAt: string
  isExpired: boolean
  verificationChannel: ConsentVerificationChannel
  maskedContact: string | null
  channelOtpDispatched: boolean
  channelOtpDispatchedAt?: string | null
  channelOtpExpiresAt?: string | null
  requesterName?: string | null
  sessionTitle?: string | null
  sessionDate?: string | null
  consentAttempts: number
  maxConsentAttempts: number
}

export interface RespondConsentInput {
  token: string
  confirmationCode: string
  channelOtp: string
  contactInput: string
  decision: 'approve' | 'reject'
  note?: string
  clientMetadata?: Record<string, unknown>
}

export interface DispatchChannelOtpResult {
  dispatched: boolean
  channel: ConsentVerificationChannel
  maskedContact: string | null
  expiresAt: string | null
  provider?: string
  error?: string
}
