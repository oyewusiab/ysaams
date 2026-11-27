import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  attendanceCorrectionService,
  maskVerifiedContact,
  normalizeContactInput,
  validateCorrectionProposal
} from '../services/attendanceCorrectionService'
import { calculateParticipantVisits } from '../services/gatheringPlaceReportService'
import { ParticipantConsentView } from '../components/public/ParticipantConsentView'
import { deriveLeadershipAccess } from '../context/AuthContext'
import {
  ActivitySession,
  SessionVisitor,
  StakeUnit,
  UserProfile
} from '../types/database'

const mockRpc = vi.fn()
const mockFrom = vi.fn()

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (...args: unknown[]) => mockFrom(...args),
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'jwt-1' } } })
    }
  }
}))

describe('YSA AMS — Sub-Phase 3: Consent-Based Attendance Corrections & Independent Verification', () => {
  const makeProfile = (overrides: Partial<UserProfile>): UserProfile => ({
    id: 'leader-1',
    fullName: 'Leader Account',
    email: 'leader@obantoko.org',
    accountStatus: 'active',
    roles: ['ysa_leader'],
    unitAssignments: [],
    isStakePresident: false,
    isStakeWideAuthorized: false,
    createdAt: '',
    ...overrides
  })

  beforeEach(() => {
    vi.clearAllMocks()

    mockRpc.mockImplementation((fn: string) => {
      if (fn === 'rpc_create_attendance_correction_request') {
        return Promise.resolve({
          data: {
            correctionId: 'corr-1',
            consentToken: 'tok-xyz',
            confirmationCode: 'AB12CD34',
            expiresAt: '2026-11-29T12:00:00Z',
            verificationChannel: 'email',
            maskedContact: 'a***@obantoko.org',
            canDispatchChannelOtp: true,
            status: 'pending_consent'
          },
          error: null
        })
      }
      if (fn === 'rpc_apply_admin_attendance_correction_override') {
        return Promise.resolve({
          data: {
            success: true,
            status: 'applied_admin_override',
            correctionId: 'corr-override-1',
            isAdminOverride: true
          },
          error: null
        })
      }
      return Promise.resolve({ data: null, error: null })
    })
  })

  describe('1. Contact Normalization, Masking & Proposal Validation', () => {
    it('normalizes email addresses and Nigerian phone numbers consistently', () => {
      expect(normalizeContactInput('email', '  John.Doe@Obantoko.org  ')).toBe(
        'john.doe@obantoko.org'
      )
      expect(normalizeContactInput('phone', '0803-123-4567')).toBe('2348031234567')
      expect(normalizeContactInput('phone', '+234 803 123 4567')).toBe('2348031234567')
    })

    it('masks contact identifiers safely before display', () => {
      expect(maskVerifiedContact('email', 'amina@obantoko.org')).toBe('a***@obantoko.org')
      expect(maskVerifiedContact('phone', '+2348031234567')).toBe('****4567')
      expect(maskVerifiedContact('unverified', null)).toBeNull()
    })

    it('validates mandatory reason and target fields on correction proposals', () => {
      expect(
        validateCorrectionProposal({
          targetRecordType: 'member_attendance',
          attendanceRecordId: 'att-1',
          correctionType: 'unit_reassignment',
          targetUnitId: 'u-1',
          reason: 'no'
        }).valid
      ).toBe(false)

      expect(
        validateCorrectionProposal({
          targetRecordType: 'visitor_attendance',
          sessionVisitorId: 'vis-1',
          correctionType: 'membership_classification',
          targetClassification: 'member',
          reason: 'Visitor is actually baptized in Obantoko Ward'
        }).valid
      ).toBe(false)

      expect(
        validateCorrectionProposal({
          targetRecordType: 'member_attendance',
          attendanceRecordId: 'att-1',
          correctionType: 'unit_reassignment',
          targetUnitId: 'u-camp',
          reason: 'Checked in under Camp Ward instead of Obantoko Ward'
        }).valid
      ).toBe(true)
    })
  })

  describe('2. Role Permissions, Fail-Closed YSA Scope & Admin Override Boundaries', () => {
    it('allows initiation for authorized roles and fails closed for unassigned ysa_leader & unit leaders', async () => {
      const payload = {
        targetRecordType: 'member_attendance' as const,
        attendanceRecordId: 'att-1',
        correctionType: 'unit_reassignment' as const,
        targetUnitId: 'u-camp',
        reason: 'Wrong ward attribution during kiosk check-in'
      }

      const stakeYsa = makeProfile({ roles: ['ysa_leader'], isStakeWideAuthorized: true })
      const stakeClerk = makeProfile({ roles: ['stake_clerk'] })
      const unitYsa = makeProfile({
        roles: ['ysa_leader'],
        unitAssignments: [{ id: 'ua-c1', userId: 'leader-1', unitId: 'u-camp', assignedRole: 'ysa_leader', createdAt: '' }]
      })
      const unassignedYsa = makeProfile({ roles: ['ysa_leader'] })
      const bishop = makeProfile({
        roles: ['bishop'],
        unitAssignments: [{ id: 'ua-c2', userId: 'leader-1', unitId: 'u-camp', assignedRole: 'bishop', createdAt: '' }]
      })

      await expect(
        attendanceCorrectionService.createCorrectionRequest(payload, stakeYsa)
      ).resolves.toMatchObject({ correctionId: 'corr-1', status: 'pending_consent' })

      await expect(
        attendanceCorrectionService.createCorrectionRequest(payload, stakeClerk)
      ).resolves.toMatchObject({ correctionId: 'corr-1' })

      await expect(
        attendanceCorrectionService.createCorrectionRequest(payload, unitYsa)
      ).resolves.toMatchObject({ correctionId: 'corr-1' })

      await expect(
        attendanceCorrectionService.createCorrectionRequest(payload, unassignedYsa)
      ).rejects.toThrow(/Permission denied/i)

      await expect(
        attendanceCorrectionService.createCorrectionRequest(payload, bishop)
      ).rejects.toThrow(/Permission denied/i)

      expect(deriveLeadershipAccess(['ysa_leader'], [], false, false).canInitiateAttendanceCorrection).toBe(false)
      expect(deriveLeadershipAccess(['ysa_leader'], [], false, true).canInitiateAttendanceCorrection).toBe(true)
      expect(deriveLeadershipAccess(['system_admin']).canOverrideAttendanceCorrection).toBe(true)
      expect(deriveLeadershipAccess(['stake_presidency'], [], true).canOverrideAttendanceCorrection).toBe(false)
    })

    it('restricts consentless administrator override strictly to system_admin with mandatory reason', async () => {
      const payload = {
        targetRecordType: 'member_attendance' as const,
        attendanceRecordId: 'att-1',
        correctionType: 'membership_classification' as const,
        targetClassification: 'non_member' as const,
        targetAttendeeName: 'Ayo Visitor',
        reason: 'Participant lacks phone/email and unit leadership verified duplicate profile.'
      }

      const sysAdmin = makeProfile({ roles: ['system_admin'] })
      const president = makeProfile({ roles: ['stake_presidency'], isStakePresident: true })
      const stakeYsa = makeProfile({ roles: ['ysa_leader'], isStakeWideAuthorized: true })

      await expect(
        attendanceCorrectionService.applyAdminOverride(payload, president)
      ).rejects.toThrow(/Only System Administrators/i)

      await expect(
        attendanceCorrectionService.applyAdminOverride(payload, stakeYsa)
      ).rejects.toThrow(/Only System Administrators/i)

      await expect(
        attendanceCorrectionService.applyAdminOverride({ ...payload, reason: 'ok' }, sysAdmin)
      ).rejects.toThrow(/mandatory reason/i)

      const overrideResult = await attendanceCorrectionService.applyAdminOverride(payload, sysAdmin)
      expect(overrideResult.status).toBe('applied_admin_override')
      expect(overrideResult.isAdminOverride).toBe(true)
    })
  })

  describe('3. Directive 1: Independent Contact & OTP Consent UI Enforcement', () => {
    it('keeps unverified requests pending and blocks submission when participant lacks verified DB contact', async () => {
      mockRpc.mockResolvedValueOnce({
        data: {
          found: true,
          correctionId: 'corr-unverified',
          status: 'pending_consent',
          correctionType: 'unit_reassignment',
          targetRecordType: 'visitor_attendance',
          oldValues: { attendeeName: 'Guest Ade', unitName: 'Obantoko Ward', classification: 'non_member' },
          newValues: { attendeeName: 'Guest Ade', unitName: 'Camp Ward', classification: 'non_member' },
          reason: 'Invited through Camp Ward',
          expiresAt: '2026-11-29T12:00:00Z',
          isExpired: false,
          verificationChannel: 'unverified',
          maskedContact: null,
          channelOtpDispatched: false,
          requesterName: 'Stake YSA Leader',
          sessionTitle: 'Friday Forum',
          sessionDate: '2026-11-20',
          consentAttempts: 0,
          maxConsentAttempts: 5
        },
        error: null
      })

      render(<ParticipantConsentView token="tok-unverified" />)

      expect(await screen.findByText(/Identity Verification Unavailable/i)).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Confirm & Apply Correction/i })).toBeNull()
    })

    it('blocks consent until out-of-band channel OTP is dispatched', async () => {
      mockRpc.mockResolvedValueOnce({
        data: {
          found: true,
          correctionId: 'corr-no-otp',
          status: 'pending_consent',
          correctionType: 'name_identity',
          targetRecordType: 'member_attendance',
          oldValues: { attendeeName: 'Tunde Adebayoo', unitName: 'Obantoko Ward', classification: 'member' },
          newValues: { attendeeName: 'Tunde Adebayo', unitName: 'Obantoko Ward', classification: 'member' },
          reason: 'Spelling error on surname',
          expiresAt: '2026-11-29T12:00:00Z',
          isExpired: false,
          verificationChannel: 'email',
          maskedContact: 't***@obantoko.org',
          channelOtpDispatched: false,
          requesterName: 'Stake Clerk',
          sessionTitle: 'Workshop',
          sessionDate: '2026-11-20',
          consentAttempts: 0,
          maxConsentAttempts: 5
        },
        error: null
      })

      render(<ParticipantConsentView token="tok-no-otp" />)
      expect(await screen.findByText(/Awaiting Channel Verification Code Dispatch/i)).toBeTruthy()
    })

    it('requires confirmation code + verified contact + channel OTP and surfaces self-consent errors cleanly', async () => {
      mockRpc
        .mockResolvedValueOnce({
          data: {
            found: true,
            correctionId: 'corr-ready',
            status: 'pending_consent',
            correctionType: 'unit_reassignment',
            targetRecordType: 'member_attendance',
            oldValues: { attendeeName: 'Amina Bello', unitName: 'Camp Ward', classification: 'member' },
            newValues: { attendeeName: 'Amina Bello', unitName: 'Obantoko Ward', classification: 'member' },
            reason: 'Home ward is Obantoko Ward',
            expiresAt: '2026-11-29T12:00:00Z',
            isExpired: false,
            verificationChannel: 'email',
            maskedContact: 'a***@obantoko.org',
            channelOtpDispatched: true,
            channelOtpDispatchedAt: '2026-11-27T12:00:00Z',
            requesterName: 'Stake YSA Leader',
            sessionTitle: 'Skills Class',
            sessionDate: '2026-11-20',
            consentAttempts: 0,
            maxConsentAttempts: 5
          },
          error: null
        })
        .mockResolvedValueOnce({
          data: null,
          error: {
            message:
              'Self-consent violation: The leader who initiated this correction cannot consent on behalf of the participant.'
          }
        })
        .mockResolvedValueOnce({
          data: { success: true, status: 'applied', correctionId: 'corr-ready' },
          error: null
        })

      render(<ParticipantConsentView token="tok-ready" />)

      await screen.findByText(/Confirm Your Verified Email/i)
      fireEvent.change(screen.getByPlaceholderText(/8-character confirmation code/i), {
        target: { value: 'ab12cd34' }
      })
      fireEvent.change(screen.getByPlaceholderText(/registered email/i), {
        target: { value: 'amina@obantoko.org' }
      })
      fireEvent.change(screen.getByPlaceholderText(/6-digit OTP/i), {
        target: { value: '654321' }
      })

      // First submission hits self-consent block -> error shown, does not apply
      fireEvent.click(screen.getByRole('button', { name: /Confirm & Apply Correction/i }))
      expect(await screen.findByText(/Self-consent violation/i)).toBeTruthy()

      // Second submission from actual participant session succeeds
      fireEvent.click(screen.getByRole('button', { name: /Confirm & Apply Correction/i }))
      await waitFor(() => {
        expect(screen.getByText(/Consent Recorded & Correction Applied/i)).toBeTruthy()
      })
    })
  })

  describe('4. Non-Destructive Preservation Without Double-Counting', () => {
    it('excludes voided visitor records when computing monthly participation counts', () => {
      const units: StakeUnit[] = [
        { id: 'u-obantoko', unitName: 'Obantoko Ward', unitType: 'ward', isActive: true, createdAt: '' }
      ]
      const sessions: ActivitySession[] = [
        {
          id: 's-1',
          activityId: 'act-1',
          activityTitle: 'Gathering Place',
          activityCategory: 'gathering_place',
          sessionTitle: 'Day 1',
          sessionDate: '2026-11-05',
          startTime: '10:00',
          timezone: 'Africa/Lagos',
          status: 'closed',
          maxTerminals: 1,
          visitorRegistrationEnabled: true,
          classOptions: ['ICT'],
          createdAt: ''
        }
      ]
      const visitors: SessionVisitor[] = [
        {
          id: 'vis-old-voided',
          sessionId: 's-1',
          fullName: 'Wrong Visitor Name',
          isChurchMember: false,
          invitingUnitId: 'u-obantoko',
          selectedClass: 'ICT',
          isVoided: true,
          createdAt: '2026-11-05T10:10:00Z'
        },
        {
          id: 'vis-corrected-active',
          sessionId: 's-1',
          fullName: 'Corrected Visitor Name',
          isChurchMember: false,
          invitingUnitId: 'u-obantoko',
          selectedClass: 'ICT',
          isVoided: false,
          createdAt: '2026-11-05T10:10:00Z'
        }
      ]

      const items = calculateParticipantVisits({
        eligibleSessions: sessions,
        attendanceRecords: [],
        sessionVisitors: visitors,
        selectedUnitIds: ['u-obantoko'],
        isAllUnits: false,
        units,
        members: [],
        minimumVisitThreshold: 1
      })

      expect(items).toHaveLength(1)
      expect(items[0].attendeeName).toBe('Corrected Visitor Name')
    })
  })
})
