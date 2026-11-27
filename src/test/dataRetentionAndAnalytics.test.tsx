import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { DataRetentionPanel } from '../components/reporting/DataRetentionPanel'
import {
  computeLagosRetentionCutoffs,
  computeLocalRetentionDryRun,
  dataRetentionService
} from '../services/dataRetentionService'
import {
  buildAnalyticsExportConfig,
  computeIndividualParticipationAnalytics,
  resolveAnalyticsAccess
} from '../services/individualAnalyticsService'
import { deriveLeadershipAccess } from '../context/AuthContext'
import {
  ActivitySession,
  AttendanceAdjustment,
  AttendanceCorrectionRecord,
  AttendanceRecord,
  MemberRecord,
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
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null })
    }
  }
}))

describe('YSA AMS — Sub-Phases 4 & 5: Data Retention (Dry-Run Only) & Individual Participation Analytics', () => {
  const units: StakeUnit[] = [
    { id: 'u-obantoko', unitName: 'Obantoko Ward', unitType: 'ward', isActive: true, createdAt: '' },
    { id: 'u-camp', unitName: 'Camp Ward', unitType: 'ward', isActive: true, createdAt: '' },
    { id: 'u-alabata', unitName: 'Alabata Branch', unitType: 'branch', isActive: true, createdAt: '' }
  ]

  const makeUser = (overrides: Partial<UserProfile>): UserProfile => ({
    id: 'user-1',
    fullName: 'Leader',
    email: 'leader@obantoko.org',
    accountStatus: 'active',
    roles: ['system_admin'],
    unitAssignments: [],
    isStakePresident: false,
    isStakeWideAuthorized: false,
    createdAt: '',
    ...overrides
  })

  beforeEach(() => {
    vi.clearAllMocks()

    mockRpc.mockImplementation((name: string) => {
      if (name === 'rpc_execute_data_retention') {
        return Promise.resolve({
          data: null,
          error: {
            message:
              'Automatic data deletion is disabled by governance policy. Only dry-run impact reporting is permitted.'
          }
        })
      }
      if (name === 'rpc_run_data_retention_dry_run') {
        return Promise.resolve({
          data: {
            runId: 'run-1',
            runMode: 'dry_run',
            status: 'completed',
            triggerSource: 'manual',
            automaticDeletionEnabled: false,
            eligibleCounts: {
              operationalCorrections45d: 1,
              consentDispatches45d: 0,
              operationalAdjustments45d: 0,
              attendanceRecords15m: 2,
              sessionVisitors15m: 1,
              monthlyAggregateBucketsToArchive: 1,
              totalOperationalEligible: 1,
              totalHistoricalAttendanceEligible: 3
            },
            preservedCounts: {
              auditLogs: 120,
              approvedReports: 6,
              approvedReportItems: 210,
              reportHistory: 18,
              appliedConsentCorrections: 4,
              appliedAdminOverrides: 1,
              memberProfiles: 85
            },
            unitBreakdown: [],
            startedAt: '2026-11-27T01:00:00Z',
            completedAt: '2026-11-27T01:00:01Z'
          },
          error: null
        })
      }
      return Promise.resolve({ data: null, error: null })
    })
  })

  describe('1. Requirement 5 & Directive 4: Retention Cutoffs, Exclusions & Disabled Auto-Deletion', () => {
    it('computes exact Africa/Lagos 45-day and 15-month cutoffs including calendar month-end clamping', () => {
      const cutoffs = computeLagosRetentionCutoffs(new Date('2026-11-27T12:00:00Z'))
      expect(cutoffs.lagosToday).toBe('2026-11-27')
      expect(cutoffs.cutoff45dDate).toBe('2026-10-13')
      expect(cutoffs.cutoff15mDate).toBe('2025-08-27')

      // Month-end clamp test: 2026-05-31 minus 15 months = Feb 2025 -> clamps to 2025-02-28
      const leapClamp = computeLagosRetentionCutoffs(new Date('2026-05-31T10:00:00Z'))
      expect(leapClamp.cutoff15mDate).toBe('2025-02-28')
    })

    it('projects eligible operational/historical items while strictly preserving applied consent/override evidence, audit logs, and approved reports', () => {
      const refTime = new Date('2026-11-27T12:00:00Z')

      const sessions: ActivitySession[] = [
        {
          id: 'sess-old',
          activityId: 'act-1',
          sessionTitle: 'Old 2025 Session',
          sessionDate: '2025-06-10',
          startTime: '10:00',
          timezone: 'Africa/Lagos',
          status: 'closed',
          maxTerminals: 1,
          visitorRegistrationEnabled: true,
          createdAt: ''
        },
        {
          id: 'sess-recent',
          activityId: 'act-1',
          sessionTitle: 'Recent 2026 Session',
          sessionDate: '2026-11-10',
          startTime: '10:00',
          timezone: 'Africa/Lagos',
          status: 'closed',
          maxTerminals: 1,
          visitorRegistrationEnabled: true,
          createdAt: ''
        }
      ]

      const corrections: AttendanceCorrectionRecord[] = [
        {
          id: 'corr-expired-45d',
          targetRecordType: 'member_attendance',
          attendanceRecordId: 'att-exp',
          sessionId: 'sess-recent',
          correctionType: 'unit_reassignment',
          oldValues: {},
          newValues: {},
          reason: 'Expired pending request',
          status: 'expired',
          isAdminOverride: false,
          requestedBy: 'u1',
          verificationChannel: 'email',
          maxConsentAttempts: 5,
          consentAttempts: 0,
          createdAt: '2026-09-01T10:00:00Z',
          updatedAt: '2026-09-01T10:00:00Z'
        },
        {
          id: 'corr-applied-consent',
          targetRecordType: 'member_attendance',
          attendanceRecordId: 'att-old-protected',
          sessionId: 'sess-old',
          correctionType: 'unit_reassignment',
          oldValues: {},
          newValues: {},
          reason: 'Participant consented permanently preserved',
          status: 'applied',
          isAdminOverride: false,
          requestedBy: 'u1',
          verificationChannel: 'email',
          maxConsentAttempts: 5,
          consentAttempts: 0,
          createdAt: '2025-06-12T10:00:00Z',
          updatedAt: '2025-06-12T10:00:00Z'
        },
        {
          id: 'corr-applied-override',
          targetRecordType: 'visitor_attendance',
          sessionVisitorId: 'vis-old-protected',
          sessionId: 'sess-old',
          correctionType: 'name_identity',
          oldValues: {},
          newValues: {},
          reason: 'Admin override preserved forever',
          status: 'applied_admin_override',
          isAdminOverride: true,
          requestedBy: 'admin-1',
          verificationChannel: 'unverified',
          maxConsentAttempts: 5,
          consentAttempts: 0,
          createdAt: '2025-06-12T10:00:00Z',
          updatedAt: '2025-06-12T10:00:00Z'
        }
      ]

      const adjustments: AttendanceAdjustment[] = [
        {
          id: 'adj-rejected-old',
          sessionId: 'sess-old',
          memberId: 'm-1',
          adjustmentType: 'add_attendance',
          status: 'rejected',
          requestedBy: 'clerk-1',
          requestedAt: '2026-09-05T10:00:00Z',
          reason: 'Rejected duplicate',
          createdAt: '2026-09-05T10:00:00Z',
          updatedAt: '2026-09-05T10:00:00Z'
        }
      ]

      const attendanceRecords: AttendanceRecord[] = [
        {
          id: 'att-old-eligible',
          sessionId: 'sess-old',
          memberId: 'm-1',
          attendeeName: 'Amina Bello',
          isNonMember: false,
          unitId: 'u-obantoko',
          checkInTime: '2025-06-10T10:00:00Z'
        },
        {
          id: 'att-old-protected',
          sessionId: 'sess-old',
          memberId: 'm-2',
          attendeeName: 'Protected Member',
          isNonMember: false,
          unitId: 'u-camp',
          checkInTime: '2025-06-10T10:00:00Z',
          correctionId: 'corr-applied-consent'
        },
        {
          id: 'att-recent',
          sessionId: 'sess-recent',
          memberId: 'm-1',
          attendeeName: 'Amina Bello',
          isNonMember: false,
          unitId: 'u-obantoko',
          checkInTime: '2026-11-10T10:00:00Z'
        }
      ]

      const sessionVisitors: SessionVisitor[] = [
        {
          id: 'vis-old-eligible',
          sessionId: 'sess-old',
          fullName: 'Old Visitor',
          isChurchMember: false,
          invitingUnitId: 'u-alabata',
          createdAt: '2025-06-10T10:00:00Z'
        },
        {
          id: 'vis-old-protected',
          sessionId: 'sess-old',
          fullName: 'Protected Visitor',
          isChurchMember: false,
          invitingUnitId: 'u-camp',
          correctionId: 'corr-applied-override',
          createdAt: '2025-06-10T10:00:00Z'
        }
      ]

      const dryRun = computeLocalRetentionDryRun({
        corrections,
        adjustments,
        attendanceRecords,
        sessionVisitors,
        sessions,
        units,
        auditLogsCount: 500,
        approvedReportsCount: 12,
        approvedReportItemsCount: 420,
        reportHistoryCount: 30,
        membersCount: 100,
        referenceTime: refTime
      })

      expect(dryRun.automaticDeletionEnabled).toBe(false)
      expect(dryRun.runMode).toBe('dry_run')
      expect(dryRun.eligibleCounts.operationalCorrections45d).toBe(1)
      expect(dryRun.eligibleCounts.operationalAdjustments45d).toBe(1)
      // Protected old records linked to applied consent/override MUST NOT be eligible for deletion
      expect(dryRun.eligibleCounts.attendanceRecords15m).toBe(1)
      expect(dryRun.eligibleCounts.sessionVisitors15m).toBe(1)
      expect(dryRun.preservedCounts).toEqual({
        auditLogs: 500,
        approvedReports: 12,
        approvedReportItems: 420,
        reportHistory: 30,
        appliedConsentCorrections: 1,
        appliedAdminOverrides: 1,
        memberProfiles: 100
      })
    })

    it('blocks live deletion and restricts retention dry-run triggers to system_admin only', async () => {
      await expect(dataRetentionService.attemptLiveRetentionDeletion()).rejects.toThrow(
        /Automatic data deletion is disabled/i
      )

      const bishop = makeUser({
        roles: ['bishop'],
        unitAssignments: [{ id: 'ua-d1', userId: 'user-1', unitId: 'u-obantoko', assignedRole: 'bishop', createdAt: '' }]
      })
      await expect(dataRetentionService.runRetentionDryRun(bishop)).rejects.toThrow(
        /Only System Administrators/i
      )

      const admin = makeUser({ roles: ['system_admin'] })
      const runResult = await dataRetentionService.runRetentionDryRun(admin, 'test_runner')
      expect(runResult.automaticDeletionEnabled).toBe(false)
      expect(runResult.runMode).toBe('dry_run')
    })
  })

  describe('2. Requirement 6: Analytics Role Authorization & Strict Ward Isolation', () => {
    it('enforces exact access matrix including read-only stake_clerk, strict Ward bishop, and fail-closed unassigned ysa_leader', () => {
      const adminScope = resolveAnalyticsAccess(deriveLeadershipAccess(['system_admin']), units)
      expect(adminScope.authorized).toBe(true)
      expect(adminScope.isStakeWide).toBe(true)
      expect(adminScope.isReadOnly).toBe(false)

      const presidentScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(['stake_presidency'], [], true),
        units
      )
      expect(presidentScope.authorized).toBe(true)
      expect(presidentScope.isStakeWide).toBe(true)

      const clerkScope = resolveAnalyticsAccess(deriveLeadershipAccess(['stake_clerk']), units)
      expect(clerkScope.authorized).toBe(true)
      expect(clerkScope.isStakeWide).toBe(true)
      expect(clerkScope.isReadOnly).toBe(true)

      const unassignedYsaScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(['ysa_leader'], [], false, false),
        units
      )
      expect(unassignedYsaScope.authorized).toBe(false)

      const stakeYsaScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(['ysa_leader'], [], false, true),
        units
      )
      expect(stakeYsaScope.authorized).toBe(true)
      expect(stakeYsaScope.isStakeWide).toBe(true)

      const bishopScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(
          ['bishop'],
          [{ id: 'ua-d2', userId: 'b-1', unitId: 'u-obantoko', assignedRole: 'bishop', createdAt: '' }]
        ),
        units
      )
      expect(bishopScope.authorized).toBe(true)
      expect(bishopScope.isStakeWide).toBe(false)
      expect(bishopScope.allowedUnitIds).toEqual(['u-obantoko'])
      expect(bishopScope.allowedUnits.map((u) => u.unitName)).toEqual(['Obantoko Ward'])

      // Strictly excluded roles:
      const branchPresScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(
          ['branch_president'],
          [{ id: 'ua-d3', userId: 'bp-1', unitId: 'u-alabata', assignedRole: 'branch_president', createdAt: '' }]
        ),
        units
      )
      expect(branchPresScope.authorized).toBe(false)

      const wardClerkScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(
          ['ward_clerk'],
          [{ id: 'ua-d4', userId: 'wc-1', unitId: 'u-obantoko', assignedRole: 'ward_clerk', createdAt: '' }]
        ),
        units
      )
      expect(wardClerkScope.authorized).toBe(false)

      const branchClerkScope = resolveAnalyticsAccess(
        deriveLeadershipAccess(
          ['branch_clerk'],
          [{ id: 'ua-d5', userId: 'bc-1', unitId: 'u-alabata', assignedRole: 'branch_clerk', createdAt: '' }]
        ),
        units
      )
      expect(branchClerkScope.authorized).toBe(false)
    })
  })

  describe('3. All 14 Individual Metrics, Combined Filters, Applied Corrections & 6 Scoped Exports', () => {
    const sessions: ActivitySession[] = [
      // Comparable previous period (2026-10-01 to 2026-10-31)
      {
        id: 's-prev-1',
        activityId: 'act-gp',
        activityTitle: 'Gathering Place',
        sessionTitle: 'Oct Session 1',
        sessionDate: '2026-10-10',
        startTime: '10:00',
        timezone: 'Africa/Lagos',
        status: 'closed',
        maxTerminals: 1,
        visitorRegistrationEnabled: true,
        classOptions: ['ICT'],
        createdAt: ''
      },
      // Current period (2026-11-01 to 2026-11-30)
      {
        id: 's-cur-1',
        activityId: 'act-gp',
        activityTitle: 'Gathering Place',
        sessionTitle: 'Nov GP 1',
        sessionDate: '2026-11-05',
        startTime: '10:00',
        timezone: 'Africa/Lagos',
        status: 'closed',
        maxTerminals: 1,
        visitorRegistrationEnabled: true,
        classOptions: ['ICT', 'Tailoring'],
        createdAt: ''
      },
      {
        id: 's-cur-2',
        activityId: 'act-dev',
        activityTitle: 'Stake Devotional',
        sessionTitle: 'Nov Devotional',
        sessionDate: '2026-11-12',
        startTime: '16:00',
        timezone: 'Africa/Lagos',
        status: 'closed',
        maxTerminals: 1,
        visitorRegistrationEnabled: true,
        createdAt: ''
      },
      {
        id: 's-cur-3',
        activityId: 'act-gp',
        activityTitle: 'Gathering Place',
        sessionTitle: 'Nov GP 2',
        sessionDate: '2026-11-19',
        startTime: '10:00',
        timezone: 'Africa/Lagos',
        status: 'closed',
        maxTerminals: 1,
        visitorRegistrationEnabled: true,
        classOptions: ['ICT', 'Tailoring'],
        createdAt: ''
      },
      // Cancelled session MUST NOT count toward eligible opportunities
      {
        id: 's-cancelled',
        activityId: 'act-gp',
        activityTitle: 'Gathering Place',
        sessionTitle: 'Cancelled Day',
        sessionDate: '2026-11-26',
        startTime: '10:00',
        timezone: 'Africa/Lagos',
        status: 'cancelled',
        maxTerminals: 1,
        visitorRegistrationEnabled: true,
        createdAt: ''
      }
    ]

    const members: MemberRecord[] = [
      { id: 'm-amina', fullName: 'Amina Bello', homeUnitId: 'u-obantoko', isActive: true, createdAt: '' },
      { id: 'm-inactive', fullName: 'Seyi Inactive', homeUnitId: 'u-obantoko', isActive: true, createdAt: '' },
      { id: 'm-camp', fullName: 'Tolu Camp', homeUnitId: 'u-camp', isActive: true, createdAt: '' }
    ]

    const attendanceRecords: AttendanceRecord[] = [
      // Previous period check-in for Amina (1/1 = 100%)
      {
        id: 'ar-prev-1',
        sessionId: 's-prev-1',
        memberId: 'm-amina',
        attendeeName: 'Amina Bello',
        isNonMember: false,
        unitId: 'u-obantoko',
        selectedClass: 'ICT',
        checkInTime: '2026-10-10T10:05:00Z'
      },
      // Current period check-ins for Amina: attended s-cur-1 (ICT), s-cur-2 (Devotional), s-cur-3 voided + replaced
      {
        id: 'ar-cur-1',
        sessionId: 's-cur-1',
        memberId: 'm-amina',
        attendeeName: 'Amina Bello',
        isNonMember: false,
        unitId: 'u-obantoko',
        selectedClass: 'ICT',
        checkInTime: '2026-11-05T10:05:00Z'
      },
      {
        id: 'ar-cur-2',
        sessionId: 's-cur-2',
        memberId: 'm-amina',
        attendeeName: 'Amina Bello',
        isNonMember: false,
        unitId: 'u-obantoko',
        checkInTime: '2026-11-12T16:05:00Z'
      },
      // Voided wrong-unit check-in MUST be excluded (no double count)
      {
        id: 'ar-cur-3-voided',
        sessionId: 's-cur-3',
        memberId: 'm-amina',
        attendeeName: 'Amina Bello',
        isNonMember: false,
        unitId: 'u-camp',
        selectedClass: 'Tailoring',
        isVoided: true,
        checkInTime: '2026-11-19T10:05:00Z'
      },
      // Corrected replacement row in Obantoko Ward
      {
        id: 'ar-cur-3-corrected',
        sessionId: 's-cur-3',
        memberId: 'm-amina',
        attendeeName: 'Amina Bello',
        isNonMember: false,
        unitId: 'u-obantoko',
        selectedClass: 'Tailoring',
        correctionId: 'corr-amina-1',
        checkInTime: '2026-11-19T10:05:00Z'
      },
      // External Camp Ward member attendance (should be hidden from Obantoko Bishop)
      {
        id: 'ar-camp-1',
        sessionId: 's-cur-1',
        memberId: 'm-camp',
        attendeeName: 'Tolu Camp',
        isNonMember: false,
        unitId: 'u-camp',
        selectedClass: 'ICT',
        checkInTime: '2026-11-05T10:15:00Z'
      }
    ]

    const sessionVisitors: SessionVisitor[] = [
      {
        id: 'vis-ob-1',
        sessionId: 's-cur-1',
        fullName: 'Chidi Visitor',
        isChurchMember: false,
        invitingUnitId: 'u-obantoko',
        selectedClass: 'ICT',
        createdAt: '2026-11-05T10:20:00Z'
      }
    ]

    const appliedCorrections: AttendanceCorrectionRecord[] = [
      {
        id: 'corr-amina-1',
        targetRecordType: 'member_attendance',
        attendanceRecordId: 'ar-cur-3-voided',
        sessionId: 's-cur-3',
        correctionType: 'unit_reassignment',
        oldValues: { memberId: 'm-amina', unitId: 'u-camp' },
        newValues: { memberId: 'm-amina', unitId: 'u-obantoko' },
        targetMemberId: 'm-amina',
        targetUnitId: 'u-obantoko',
        reason: 'Fixed ward attribution',
        status: 'applied',
        isAdminOverride: false,
        requestedBy: 'ysa-1',
        verificationChannel: 'email',
        maxConsentAttempts: 5,
        consentAttempts: 0,
        createdAt: '2026-11-20T09:00:00Z',
        updatedAt: '2026-11-20T09:05:00Z',
        appliedAt: '2026-11-20T09:05:00Z'
      }
    ]

    it('computes all 14 individual metrics accurately without double counting corrected records', () => {
      const result = computeIndividualParticipationAnalytics({
        sessions,
        attendanceRecords,
        sessionVisitors,
        members,
        units,
        appliedCorrections,
        allowedUnitIds: null,
        criteria: {
          startDate: '2026-11-01',
          endDate: '2026-11-30',
          unitIds: [],
          activityIds: [],
          classNames: [],
          memberClassification: 'all',
          engagementTier: 'all',
          searchQuery: ''
        }
      })

      const amina = result.profiles.find((p) => p.memberId === 'm-amina')!
      expect(amina).toBeDefined()
      // 1-2. Attended 3 out of 3 held sessions (cancelled ignored)
      expect(amina.totalAttended).toBe(3)
      expect(amina.eligibleOpportunities).toBe(3)
      // 3-4. Rate 100%, Missed 0
      expect(amina.attendanceRate).toBe(100)
      expect(amina.missedSessions).toBe(0)
      // 5-6. Activity & class breakdowns
      expect(amina.activityBreakdown).toHaveLength(2)
      expect(amina.classBreakdown.map((c) => c.className)).toEqual(['ICT', 'Tailoring'])
      // 7. First and most recent attendance dates
      expect(amina.firstAttendanceDate).toBe('2026-11-05')
      expect(amina.mostRecentAttendanceDate).toBe('2026-11-19')
      // 8. Streak
      expect(amina.currentStreak).toBe(3)
      expect(amina.longestStreak).toBe(3)
      // 9. Monthly trend
      expect(amina.monthlyTrend).toEqual([
        { monthKey: '2026-11', label: 'Nov 2026', attended: 3, eligible: 3, rate: 100 }
      ])
      // 10. Unit & member/non-member status
      expect(amina.unitName).toBe('Obantoko Ward')
      expect(amina.classification).toBe('member')
      // 11. Diversity score (2 distinct activities + 2 distinct classes = 4)
      expect(amina.activityDiversityScore).toBe(4)
      // 12. Tier
      expect(amina.engagementTier).toBe('High')
      // 13. Period comparison (prev 1/1 = 100%, rateDelta = 0, attendanceDelta = +2)
      expect(amina.periodComparison.previousAttended).toBe(1)
      expect(amina.periodComparison.attendanceDelta).toBe(2)
      // 14. Applied corrections
      expect(amina.appliedCorrectionsCount).toBe(1)

      // Inactive member also surfaced accurately
      const seyi = result.profiles.find((p) => p.memberId === 'm-inactive')!
      expect(seyi.totalAttended).toBe(0)
      expect(seyi.missedSessions).toBe(3)
      expect(seyi.engagementTier).toBe('Inactive')

      // Non-member visitor tracked accurately
      const visitor = result.profiles.find((p) => p.fullName === 'Chidi Visitor')!
      expect(visitor.classification).toBe('non_member')
      expect(visitor.totalAttended).toBe(1)
    })

    it('enforces Bishop ward isolation even when criteria attempts to query another unit and exports all 6 report types cleanly', () => {
      const bishopScopedResult = computeIndividualParticipationAnalytics({
        sessions,
        attendanceRecords,
        sessionVisitors,
        members,
        units,
        appliedCorrections,
        // Server/role enforced scope = strictly Obantoko Ward
        allowedUnitIds: ['u-obantoko'],
        criteria: {
          startDate: '2026-11-01',
          endDate: '2026-11-30',
          // Simulate client trying to ask for Camp Ward too — must yield 0 Camp records
          unitIds: ['u-camp'],
          activityIds: [],
          classNames: [],
          memberClassification: 'all',
          engagementTier: 'all',
          searchQuery: ''
        }
      })

      expect(bishopScopedResult.profiles).toEqual([])

      // Valid Obantoko Bishop query contains ONLY Obantoko Ward participants & exports
      const validBishopResult = computeIndividualParticipationAnalytics({
        sessions,
        attendanceRecords,
        sessionVisitors,
        members,
        units,
        appliedCorrections,
        allowedUnitIds: ['u-obantoko'],
        criteria: {
          startDate: '2026-11-01',
          endDate: '2026-11-30',
          unitIds: [],
          activityIds: [],
          classNames: [],
          memberClassification: 'all',
          engagementTier: 'all',
          searchQuery: ''
        }
      })

      expect(validBishopResult.profiles.some((p) => p.unitId === 'u-camp')).toBe(false)
      expect(validBishopResult.profiles.map((p) => p.fullName)).toEqual([
        'Amina Bello',
        'Chidi Visitor',
        'Seyi Inactive'
      ])

      const reportTypes = [
        'individual_summary',
        'individual_detailed_log',
        'multi_participant_comparison',
        'unit_ranking',
        'low_engagement_roster',
        'activity_class_matrix'
      ] as const

      reportTypes.forEach((rt) => {
        const cfg = buildAnalyticsExportConfig(rt, validBishopResult, [
          'member:m-amina',
          'member:m-inactive'
        ])
        expect(cfg.rows.length).toBeGreaterThan(0)
        expect(
          cfg.rows.some((r) => String(Object.values(r).join(' ')).includes('Tolu Camp'))
        ).toBe(false)
      })
    })

    it('renders DataRetentionPanel cleanly showing Disabled Auto-Deletion and runs dry-run impact analysis', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'retention_policies') {
          return {
            select: vi.fn().mockReturnThis(),
            order: vi.fn().mockResolvedValue({
              data: [
                {
                  policy_key: 'operational_attendance_audit',
                  policy_name: 'Operational Attendance Requests (45 Days)',
                  description: 'Dry-run operational classification.',
                  retention_days: 45,
                  retention_months: null,
                  is_execution_enabled: false,
                  dry_run_only: true,
                  schedule_cron: '0 1 * * *',
                  timezone: 'Africa/Lagos',
                  updated_at: '2026-11-27T00:00:00Z'
                }
              ],
              error: null
            })
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null })
        }
      })

      const admin = makeUser({ roles: ['system_admin'] })
      render(<DataRetentionPanel currentUser={admin} />)

      expect(await screen.findByText(/Automatic Deletion: DISABLED/i)).toBeTruthy()
      expect(await screen.findByText(/Operational Attendance Requests \(45 Days\)/i)).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: /Run Dry-Run Impact Report/i }))
      expect(
        await screen.findByText(/Zero production records were modified or deleted/i)
      ).toBeTruthy()
    })
  })
})
