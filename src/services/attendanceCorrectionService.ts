import { supabase } from '../lib/supabase'
import {
  AttendanceCorrectionRecord,
  ConsentLookupResult,
  ConsentVerificationChannel,
  CorrectionType,
  CreateAttendanceCorrectionInput,
  CreateAttendanceCorrectionResult,
  DispatchChannelOtpResult,
  RespondConsentInput,
  UserProfile
} from '../types/database'

export function normalizeContactInput(
  channel: ConsentVerificationChannel,
  value: string
): string {
  const trimmed = (value || '').trim()
  if (!trimmed) return ''
  if (channel === 'email') {
    return trimmed.toLowerCase()
  }
  if (channel === 'phone') {
    let digits = trimmed.replace(/[^0-9]/g, '')
    if (digits.startsWith('2340') && digits.length === 14) {
      digits = `234${digits.slice(4)}`
    } else if (digits.startsWith('0') && digits.length === 11) {
      digits = `234${digits.slice(1)}`
    }
    return digits
  }
  return trimmed.toLowerCase()
}

export function maskVerifiedContact(
  channel: ConsentVerificationChannel,
  rawValue?: string | null
): string | null {
  if (!rawValue || !rawValue.trim()) return null
  const clean = rawValue.trim()
  if (channel === 'email') {
    const at = clean.indexOf('@')
    if (at > 1) return `${clean[0]}***${clean.slice(at)}`
    return '***'
  }
  if (channel === 'phone') {
    const digits = clean.replace(/[^0-9]/g, '')
    return digits.length >= 4 ? `****${digits.slice(-4)}` : '****'
  }
  return '***'
}

export function validateCorrectionProposal(
  input: CreateAttendanceCorrectionInput
): { valid: boolean; error?: string } {
  if (!input.reason || input.reason.trim().length < 5) {
    return { valid: false, error: 'A detailed reason (minimum 5 characters) is required.' }
  }
  if (input.targetRecordType === 'member_attendance' && !input.attendanceRecordId) {
    return { valid: false, error: 'Attendance record ID is required.' }
  }
  if (input.targetRecordType === 'visitor_attendance' && !input.sessionVisitorId) {
    return { valid: false, error: 'Visitor record ID is required.' }
  }
  if (
    input.targetClassification === 'member' &&
    input.targetRecordType === 'visitor_attendance' &&
    !input.targetMemberId
  ) {
    return {
      valid: false,
      error: 'A registered Church Member record must be selected when converting a visitor entry to Member.'
    }
  }
  if (input.correctionType === 'unit_reassignment' && !input.targetUnitId) {
    return { valid: false, error: 'Target Ward or Branch is required for unit reassignment.' }
  }
  if (
    input.correctionType === 'name_identity' &&
    (!input.targetAttendeeName || input.targetAttendeeName.trim().length < 2) &&
    !input.targetMemberId
  ) {
    return {
      valid: false,
      error: 'Enter the corrected participant name or select the matching member record.'
    }
  }
  return { valid: true }
}

function canCallerInitiateCorrection(caller: UserProfile): boolean {
  if (
    caller.roles.includes('system_admin') ||
    caller.roles.includes('stake_presidency') ||
    caller.roles.includes('stake_clerk')
  ) {
    return true
  }
  if (caller.roles.includes('ysa_leader')) {
    if (caller.isStakeWideAuthorized) return true
    const assigned = (caller.unitAssignments || []).filter(
      (ua) => ua.unitId && ua.assignedRole === 'ysa_leader'
    )
    return assigned.length > 0
  }
  return false
}

const CORRECTIONS_CACHE_TTL_MS = 45_000
let correctionsCache: { timestamp: number; data: AttendanceCorrectionRecord[] } | null = null
let correctionsInflight: Promise<AttendanceCorrectionRecord[]> | null = null

export function invalidateCorrectionsCache(): void {
  correctionsCache = null
  correctionsInflight = null
}

export const attendanceCorrectionService = {
  invalidateCorrectionsCache,

  async listCorrections(forceRefresh = false): Promise<AttendanceCorrectionRecord[]> {
    if (
      !forceRefresh &&
      correctionsCache &&
      Date.now() - correctionsCache.timestamp < CORRECTIONS_CACHE_TTL_MS
    ) {
      return correctionsCache.data
    }
    if (!forceRefresh && correctionsInflight) {
      return correctionsInflight
    }

    const requestPromise = (async () => {
      const { data, error } = await supabase
        .from('attendance_corrections')
        .select(`
          *,
          activity_sessions(session_title, session_date),
          requester:user_profiles!attendance_corrections_requested_by_fkey(full_name)
        `)
        .order('created_at', { ascending: false })

      if (error) {
        throw new Error(`Failed to fetch attendance corrections: ${error.message}`)
      }

      const mapped = (data || []).map((row: any) => ({
        id: row.id,
        targetRecordType: row.target_record_type,
        attendanceRecordId: row.attendance_record_id,
        sessionVisitorId: row.session_visitor_id,
        sessionId: row.session_id,
        sessionTitle: row.activity_sessions?.session_title || 'Session',
        sessionDate: row.activity_sessions?.session_date || '',
        correctionType: row.correction_type as CorrectionType,
        oldValues: row.old_values || {},
        newValues: row.new_values || {},
        targetMemberId: row.target_member_id,
        targetUnitId: row.target_unit_id,
        targetClassification: row.target_classification,
        targetAttendeeName: row.target_attendee_name,
        reason: row.reason,
        status: row.status,
        isAdminOverride: Boolean(row.is_admin_override),
        requestedBy: row.requested_by,
        requestedByName: row.requester?.full_name || 'Authorized Leader',
        requestedByRole: row.requested_by_role,
        consentExpiresAt: row.consent_expires_at,
        verificationChannel: row.verification_channel || 'unverified',
        verifiedContactMasked: row.verified_contact_masked,
        channelOtpDispatchedAt: row.channel_otp_dispatched_at,
        channelOtpExpiresAt: row.channel_otp_expires_at,
        channelOtpAttempts: row.channel_otp_attempts ?? 0,
        maxConsentAttempts: row.max_consent_attempts ?? 5,
        consentAttempts: row.consent_attempts ?? 0,
        participantResponse: row.participant_response,
        participantResponseNote: row.participant_response_note,
        consentedAt: row.consented_at,
        consentEvidence: row.consent_evidence,
        appliedAt: row.applied_at,
        appliedBy: row.applied_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }))
      correctionsCache = { timestamp: Date.now(), data: mapped }
      return mapped
    })()

    correctionsInflight = requestPromise
    try {
      return await requestPromise
    } finally {
      correctionsInflight = null
    }
  },

  async createCorrectionRequest(
    input: CreateAttendanceCorrectionInput,
    caller: UserProfile
  ): Promise<CreateAttendanceCorrectionResult> {
    if (!canCallerInitiateCorrection(caller)) {
      throw new Error(
        'Permission denied. Only authorized System Administrator, Stake Presidency, Stake Clerk, or assigned YSA Leaders may initiate attendance corrections.'
      )
    }

    const validation = validateCorrectionProposal(input)
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid correction payload.')
    }

    const { data, error } = await supabase.rpc('rpc_create_attendance_correction_request', {
      p_target_record_type: input.targetRecordType,
      p_attendance_record_id: input.attendanceRecordId || null,
      p_session_visitor_id: input.sessionVisitorId || null,
      p_correction_type: input.correctionType,
      p_target_member_id: input.targetMemberId || null,
      p_target_unit_id: input.targetUnitId || null,
      p_target_classification: input.targetClassification || null,
      p_target_attendee_name: input.targetAttendeeName || null,
      p_reason: input.reason.trim(),
      p_expires_in_hours: input.expiresInHours ?? 48
    })

    if (error) {
      throw new Error(error.message || 'Failed to create attendance correction request.')
    }

    invalidateCorrectionsCache()
    return data as CreateAttendanceCorrectionResult
  },

  async dispatchVerificationOtp(correctionId: string): Promise<DispatchChannelOtpResult> {
    const {
      data: { session }
    } = await supabase.auth.getSession()

    const token = session?.access_token
    if (!token) {
      throw new Error('Authentication session required to dispatch verification code.')
    }

    const response = await fetch('/api/consent/dispatch-verification', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ correctionId })
    })

    const payload = (await response.json().catch(() => ({}))) as DispatchChannelOtpResult
    if (!response.ok || !payload.dispatched) {
      return {
        dispatched: false,
        channel: payload.channel || 'unverified',
        maskedContact: payload.maskedContact || null,
        expiresAt: null,
        provider: payload.provider,
        error:
          payload.error ||
          `Unable to dispatch channel verification code (HTTP ${response.status}).`
      }
    }

    return payload
  },

  async lookupConsentByToken(token: string): Promise<ConsentLookupResult | null> {
    if (!token || !token.trim()) return null

    const { data, error } = await supabase.rpc('rpc_lookup_attendance_correction_consent', {
      p_token: token.trim()
    })

    if (error) {
      throw new Error(error.message || 'Failed to look up consent request.')
    }

    if (!data || !(data as any).found) {
      return null
    }

    return data as ConsentLookupResult
  },

  async respondToConsent(
    input: RespondConsentInput
  ): Promise<{ success: boolean; status: string; error?: string; attemptsRemaining?: number }> {
    if (!input.confirmationCode.trim()) {
      throw new Error('Confirmation code is required.')
    }
    if (!input.contactInput.trim()) {
      throw new Error('Verified contact email or phone number is required to confirm identity.')
    }
    if (!input.channelOtp.trim()) {
      throw new Error('The verification code sent to the participant contact channel is required.')
    }

    const { data, error } = await supabase.rpc('rpc_respond_attendance_correction_consent', {
      p_token: input.token.trim(),
      p_confirmation_code: input.confirmationCode.trim().toUpperCase(),
      p_channel_otp: input.channelOtp.trim(),
      p_contact_input: input.contactInput.trim(),
      p_decision: input.decision,
      p_note: input.note?.trim() || null,
      p_client_metadata: input.clientMetadata || {}
    })

    if (error) {
      throw new Error(error.message || 'Failed to submit participant consent response.')
    }

    invalidateCorrectionsCache()
    return data as { success: boolean; status: string; error?: string; attemptsRemaining?: number }
  },

  async applyAdminOverride(
    input: CreateAttendanceCorrectionInput & { existingCorrectionId?: string },
    caller: UserProfile
  ): Promise<{ success: boolean; status: string; correctionId: string; isAdminOverride: boolean }> {
    if (!caller.roles.includes('system_admin')) {
      throw new Error(
        'Permission denied. Only System Administrators may apply consentless attendance correction overrides.'
      )
    }

    if (!input.reason || input.reason.trim().length < 5) {
      throw new Error('A mandatory reason (minimum 5 characters) is required for an administrator override.')
    }

    const { data, error } = await supabase.rpc('rpc_apply_admin_attendance_correction_override', {
      p_target_record_type: input.targetRecordType,
      p_attendance_record_id: input.attendanceRecordId || null,
      p_session_visitor_id: input.sessionVisitorId || null,
      p_correction_type: input.correctionType,
      p_target_member_id: input.targetMemberId || null,
      p_target_unit_id: input.targetUnitId || null,
      p_target_classification: input.targetClassification || null,
      p_target_attendee_name: input.targetAttendeeName || null,
      p_reason: input.reason.trim(),
      p_existing_correction_id: input.existingCorrectionId || null
    })

    if (error) {
      throw new Error(error.message || 'Failed to execute administrator override.')
    }

    invalidateCorrectionsCache()
    return data as {
      success: boolean
      status: string
      correctionId: string
      isAdminOverride: boolean
    }
  },

  async cancelCorrectionRequest(correctionId: string, reason?: string): Promise<void> {
    const { error } = await supabase.rpc('rpc_cancel_attendance_correction_request', {
      p_correction_id: correctionId,
      p_reason: reason || 'Cancelled by authorized leader'
    })

    if (error) {
      throw new Error(error.message || 'Failed to cancel correction request.')
    }
    invalidateCorrectionsCache()
  }
}
