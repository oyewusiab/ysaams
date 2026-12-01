import { describe, expect, it, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { deriveLeadershipAccess } from '../context/AuthContext'
import { normalizeAppRoles } from '../services/authService'
import {
  isLegacyReconciliationPath,
  resolveLeadershipSubpath,
  resolveReportsLaunchOptions
} from '../App'
import { getRolePermittedNavItems } from '../components/layout/LeadershipSidebar'
import { LeadershipPortalView } from '../components/leadership/LeadershipPortalView'
import { ReportingWorkspace } from '../components/reporting/ReportingWorkspace'
import { participantDuplicateService } from '../services/participantDuplicateService'
import {
  calculateParticipantVisits,
  gatheringPlaceReportService
} from '../services/gatheringPlaceReportService'
import { computeIndividualParticipationAnalytics } from '../services/individualAnalyticsService'
import { adminService } from '../services/adminService'
import { activityService } from '../services/activityService'
import { memberService } from '../services/memberService'
import { reportService } from '../services/reportService'
import { attendanceAdjustmentService } from '../services/attendanceAdjustmentService'
import { attendanceCorrectionService } from '../services/attendanceCorrectionService'
import { ParticipantReconciliationWorkspace } from '../components/reconciliation/ParticipantReconciliationWorkspace'
import { GatheringPlaceMonthlyReportWorkspace } from '../components/reporting/GatheringPlaceMonthlyReportWorkspace'
import * as AuthModule from '../context/AuthContext'
import {
  ActivityDefinition,
  ActivitySession,
  AttendanceRecord,
  MemberRecord,
  SessionVisitor,
  StakeUnit,
  UserProfile
} from '../types/database'

const OBANTOKO: StakeUnit = {
  id: '11111111-1111-1111-1111-111111111111',
  unitName: 'Obantoko Ward',
  unitType: 'ward',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z'
}

const CAMP: StakeUnit = {
  id: '22222222-2222-2222-2222-222222222222',
  unitName: 'Camp Ward',
  unitType: 'ward',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z'
}

const ACTIVITIES: ActivityDefinition[] = [
  {
    id: 'act-1',
    title: 'Skill Acquisition',
    category: 'skill_acquisition',
    classOptions: ['Tailoring', 'Barbing'],
    createdBy: 'admin-1',
    createdAt: '2026-01-01T00:00:00Z'
  }
]

const SESSIONS: ActivitySession[] = [
  {
    id: 'sess-1',
    activityId: 'act-1',
    activityTitle: 'Skill Acquisition',
    sessionTitle: 'Week 1 Cohort',
    sessionDate: '2026-11-05',
    startTime: '17:00',
    scheduledEndTime: '19:00',
    status: 'closed',
    maxTerminals: 1,
    timezone: 'Africa/Lagos',
    visitorRegistrationEnabled: true,
    createdAt: '2026-11-05T17:00:00Z'
  },
  {
    id: 'sess-2',
    activityId: 'act-1',
    activityTitle: 'Skill Acquisition',
    sessionTitle: 'Week 2 Cohort',
    sessionDate: '2026-11-12',
    startTime: '17:00',
    scheduledEndTime: '19:00',
    status: 'closed',
    maxTerminals: 1,
    timezone: 'Africa/Lagos',
    visitorRegistrationEnabled: true,
    createdAt: '2026-11-12T17:00:00Z'
  },
  {
    id: 'sess-3',
    activityId: 'act-1',
    activityTitle: 'Skill Acquisition',
    sessionTitle: 'Week 3 Cohort',
    sessionDate: '2026-11-19',
    startTime: '17:00',
    scheduledEndTime: '19:00',
    status: 'closed',
    maxTerminals: 1,
    timezone: 'Africa/Lagos',
    visitorRegistrationEnabled: true,
    createdAt: '2026-11-19T17:00:00Z'
  }
]

describe('Feature Two — Participant Duplicate Identification, Comparison & Reconciliation', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('normalizes canonical roles and enforces Section 3.6 permission matrix across all 8 roles & delegated permissions', () => {
    expect(
      normalizeAppRoles(['SYSTEM_ADMIN', ' stake_presidency ', 'INVALID_LABEL', 'Administrator'])
    ).toEqual(['system_admin', 'stake_presidency'])

    const obantokoAssign = [
      { id: 'ua-1', userId: 'u-1', unitId: OBANTOKO.id, assignedRole: 'ysa_leader' as const, createdAt: '' }
    ]
    const bishopAssign = [
      { id: 'ua-2', userId: 'u-2', unitId: OBANTOKO.id, assignedRole: 'bishop' as const, createdAt: '' }
    ]
    const wardClerkAssign = [
      { id: 'ua-3', userId: 'u-3', unitId: OBANTOKO.id, assignedRole: 'ward_clerk' as const, createdAt: '' }
    ]

    expect(deriveLeadershipAccess(['system_admin'])).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: true,
      canReverseParticipantMerge: true,
      duplicateReconciliationUnitFilter: null
    })

    expect(deriveLeadershipAccess(['stake_presidency'], [], false, false)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: true,
      canReverseParticipantMerge: true
    })

    expect(deriveLeadershipAccess(['ysa_leader'], obantokoAssign, false, false, false)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: false,
      canReverseParticipantMerge: false,
      duplicateReconciliationUnitFilter: [OBANTOKO.id]
    })

    expect(deriveLeadershipAccess(['ysa_leader'], obantokoAssign, false, false, true)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: true,
      canReverseParticipantMerge: false
    })

    // Unassigned non-stake-wide ysa_leader fails closed
    expect(deriveLeadershipAccess(['ysa_leader'], [], false, false, true)).toMatchObject({
      canIdentifyDuplicateParticipants: false,
      canMergeDuplicateParticipants: false
    })

    expect(deriveLeadershipAccess(['stake_clerk'], [], false, false, false)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: false,
      canReverseParticipantMerge: false,
      duplicateReconciliationUnitFilter: null
    })

    expect(deriveLeadershipAccess(['stake_clerk'], [], false, false, true)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: true,
      canReverseParticipantMerge: false
    })

    expect(deriveLeadershipAccess(['bishop'], bishopAssign, false, false, true)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: true,
      canApproveDuplicateRequests: true,
      canCreateDuplicateApprovalRequests: false,
      canReverseParticipantMerge: false,
      duplicateReconciliationUnitFilter: [OBANTOKO.id]
    })

    expect(deriveLeadershipAccess(['ward_clerk'], wardClerkAssign, false, false, true)).toMatchObject({
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: false,
      canApproveDuplicateRequests: false,
      canCreateDuplicateApprovalRequests: true,
      canReverseParticipantMerge: false,
      duplicateReconciliationUnitFilter: [OBANTOKO.id]
    })

    expect(deriveLeadershipAccess(['bishop'], [])).toMatchObject({
      canIdentifyDuplicateParticipants: false,
      canMergeDuplicateParticipants: false
    })
  })

  it('gives Branch Presidents direct unit merge authority and Branch Clerks approval-request authority', () => {
    const branchId = 'branch-camp'
    const branchPresident = [{ id: 'ua-bp', userId: 'bp-1', unitId: branchId, assignedRole: 'branch_president' as const, createdAt: '' }]
    const branchClerk = [{ id: 'ua-bc', userId: 'bc-1', unitId: branchId, assignedRole: 'branch_clerk' as const, createdAt: '' }]

    expect(deriveLeadershipAccess(['branch_president'], branchPresident)).toMatchObject({
      canMergeDuplicateParticipants: true,
      canApproveDuplicateRequests: true,
      canCreateDuplicateApprovalRequests: false
    })
    expect(deriveLeadershipAccess(['branch_clerk'], branchClerk)).toMatchObject({
      canMergeDuplicateParticipants: false,
      canApproveDuplicateRequests: false,
      canCreateDuplicateApprovalRequests: true
    })
  })

  it('defines additive approval and notification migration with server-side enforcement', () => {
    const migrationPath = path.resolve(process.cwd(), 'supabase/migrations/20261201000023_survey_lifecycle_and_duplicate_approval_workflow.sql')
    const sql = fs.readFileSync(migrationPath, 'utf8')

    expect(sql).toContain('participant_duplicate_approval_requests')
    expect(sql).toContain('user_notifications')
    expect(sql).toContain('rpc_create_duplicate_approval_request')
    expect(sql).toContain('rpc_review_duplicate_approval_request')
    expect(sql).toContain('rpc_list_duplicate_approval_requests')
    expect(sql).toContain('A requester cannot approve or reject their own request')
  })

  it('identifies rearranged names, spelling variants, and member-vs-visitor pairs as suggestions only without auto-merging', () => {
    const members: MemberRecord[] = [
      {
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        fullName: 'Damilare Adebayo',
        homeUnitId: OBANTOKO.id,
        homeUnitName: 'Obantoko Ward',
        membershipClassification: 'member',
        isActive: true,
        createdAt: '2026-10-01T00:00:00Z'
      },
      {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        fullName: 'Adebayo Damilare Ayo',
        homeUnitId: CAMP.id,
        homeUnitName: 'Camp Ward',
        membershipClassification: 'visitor',
        isActive: true,
        createdAt: '2026-11-01T00:00:00Z'
      },
      {
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        fullName: 'Tunde Bakare',
        homeUnitId: OBANTOKO.id,
        homeUnitName: 'Obantoko Ward',
        membershipClassification: 'member',
        isActive: true,
        createdAt: '2026-10-01T00:00:00Z'
      }
    ]

    const attendanceRecords: AttendanceRecord[] = [
      {
        id: 'ar-1',
        sessionId: 'sess-1',
        memberId: members[0].id,
        attendeeName: 'Damilare Adebayo',
        isNonMember: false,
        unitId: OBANTOKO.id,
        selectedClass: 'Tailoring',
        checkInTime: '2026-11-05T17:10:00Z'
      },
      {
        id: 'ar-2',
        sessionId: 'sess-2',
        memberId: members[1].id,
        attendeeName: 'Adebayo Damilare Ayo',
        isNonMember: false,
        unitId: CAMP.id,
        selectedClass: 'Tailoring',
        checkInTime: '2026-11-12T17:12:00Z'
      }
    ]

    const summaries = participantDuplicateService.buildParticipantIdentitySummaries({
      members,
      attendanceRecords,
      sessionVisitors: [],
      sessions: SESSIONS,
      units: [OBANTOKO, CAMP]
    })

    const suggestions = participantDuplicateService.detectDuplicateParticipants({
      participants: summaries
    })

    expect(suggestions).toHaveLength(1)
    expect(suggestions[0].isSuggestionOnly).toBe(true)
    expect(suggestions[0].confidenceScore).toBeGreaterThanOrEqual(70)
    expect(suggestions[0].participants.map((p) => p.fullName).sort()).toEqual([
      'Adebayo Damilare Ayo',
      'Damilare Adebayo'
    ])
    expect(suggestions[0].reasons.some((r) => r.code === 'NAME_TOKEN_REARRANGEMENT')).toBe(true)
    expect(suggestions[0].reasons.some((r) => r.code === 'MEMBER_VISITOR_PAIR')).toBe(true)

    // Dismissed fingerprint must be excluded
    const afterDismiss = participantDuplicateService.detectDuplicateParticipants({
      participants: summaries,
      dismissedFingerprints: new Set([suggestions[0].fingerprint])
    })
    expect(afterDismiss).toHaveLength(0)

    // Unit scope strictly isolates bishop of Obantoko from cross-unit Camp Ward candidate
    const scopedToObantoko = participantDuplicateService.detectDuplicateParticipants({
      participants: summaries,
      unitScopeIds: [OBANTOKO.id]
    })
    expect(scopedToObantoko).toHaveLength(0)
  })

  it('previews 3-way reconciliation preventing same-session double counting while preserving multi-class associations & voided history', () => {
    const members: MemberRecord[] = [
      {
        id: 'm-1',
        fullName: 'Damilare Adebayo',
        homeUnitId: OBANTOKO.id,
        homeUnitName: 'Obantoko Ward',
        isActive: true,
        createdAt: '2026-10-01T00:00:00Z'
      },
      {
        id: 'm-2',
        fullName: 'Adebayo Damilare Ayo',
        homeUnitId: CAMP.id,
        homeUnitName: 'Camp Ward',
        isActive: true,
        createdAt: '2026-11-01T00:00:00Z'
      }
    ]

    const att: AttendanceRecord[] = [
      // Overlapping session sess-1 with DIFFERENT classes -> consolidate classes cleanly into 1 visit
      {
        id: 'a-1',
        sessionId: 'sess-1',
        memberId: 'm-1',
        attendeeName: 'Damilare Adebayo',
        isNonMember: false,
        unitId: OBANTOKO.id,
        selectedClass: 'Tailoring',
        checkInTime: '2026-11-05T17:10:00Z'
      },
      {
        id: 'a-2',
        sessionId: 'sess-1',
        memberId: 'm-2',
        attendeeName: 'Adebayo Damilare Ayo',
        isNonMember: false,
        unitId: CAMP.id,
        selectedClass: 'Barbing',
        checkInTime: '2026-11-05T17:20:00Z'
      },
      // Non-overlapping session on m-2 -> transfers to survivor
      {
        id: 'a-3',
        sessionId: 'sess-2',
        memberId: 'm-2',
        attendeeName: 'Adebayo Damilare Ayo',
        isNonMember: false,
        unitId: CAMP.id,
        selectedClass: 'Barbing',
        checkInTime: '2026-11-12T17:15:00Z'
      },
      // Voided row remains untouched
      {
        id: 'a-4',
        sessionId: 'sess-3',
        memberId: 'm-2',
        attendeeName: 'Adebayo Damilare Ayo',
        isNonMember: false,
        unitId: CAMP.id,
        selectedClass: 'Barbing',
        checkInTime: '2026-11-19T17:00:00Z',
        isVoided: true
      }
    ]

    const visitors: SessionVisitor[] = [
      {
        id: 'v-1',
        sessionId: 'sess-3',
        fullName: 'Damilare Ayo',
        isChurchMember: false,
        invitingUnitId: OBANTOKO.id,
        selectedClass: 'Tailoring',
        createdAt: '2026-11-19T17:05:00Z'
      }
    ]

    const summaries = participantDuplicateService.buildParticipantIdentitySummaries({
      members,
      attendanceRecords: att,
      sessionVisitors: visitors,
      sessions: SESSIONS,
      units: [OBANTOKO, CAMP]
    })

    const surv = summaries.find((s) => s.memberId === 'm-1')!
    const dups = summaries.filter((s) => s.memberId !== 'm-1')

    const preview = participantDuplicateService.computeLocalMergePreview(surv, dups)
    expect(preview.summary.projectedDistinctVisits).toBe(3)
    expect(preview.summary.overlappingSessionsCount).toBe(1)
    expect(preview.summary.multiclassConsolidatedCount).toBe(1)
    expect(preview.summary.validTransferredVisitsCount).toBe(2)
    expect(preview.summary.voidedUntouchedCount).toBe(0)
    expect(preview.summary.projectedClasses).toEqual(['Barbing', 'Tailoring'])

    // Verify Gathering Place & Individual Analytics preserve additionalClasses without double-counting sessions
    const consolidatedAtt: AttendanceRecord[] = [
      {
        id: 'a-1',
        sessionId: 'sess-1',
        memberId: 'm-1',
        attendeeName: 'Damilare Adebayo',
        isNonMember: false,
        unitId: OBANTOKO.id,
        selectedClass: 'Tailoring',
        additionalClasses: ['Barbing'],
        checkInTime: '2026-11-05T17:10:00Z'
      }
    ]

    const reportItems = calculateParticipantVisits({
      eligibleSessions: [SESSIONS[0]],
      attendanceRecords: consolidatedAtt,
      sessionVisitors: [],
      selectedUnitIds: [OBANTOKO.id],
      isAllUnits: false,
      selectedClassesByActivity: {},
      memberClassification: 'members_only',
      minimumVisitThreshold: 1,
      units: [OBANTOKO, CAMP],
      members: [members[0]]
    })
    expect(reportItems[0].totalVisits).toBe(1)
    expect(reportItems[0].classGroupDisplay).toContain('Tailoring')
    expect(reportItems[0].classGroupDisplay).toContain('Barbing')

    const analytics = computeIndividualParticipationAnalytics({
      sessions: [SESSIONS[0]],
      attendanceRecords: consolidatedAtt,
      sessionVisitors: [],
      members: [members[0]],
      units: [OBANTOKO, CAMP],
      appliedCorrections: [],
      criteria: {
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        unitIds: [OBANTOKO.id],
        activityIds: [],
        classNames: [],
        memberClassification: 'all',
        engagementTier: 'all',
        searchQuery: ''
      },
      allowedUnitIds: null
    })
    expect(analytics.profiles[0].totalAttended).toBe(1)
    expect(analytics.profiles[0].classBreakdown.map((c) => c.className).sort()).toEqual([
      'Barbing',
      'Tailoring'
    ])
  })

  it('removes Duplicate Reconciliation from standalone sidebar, preserves legacy redirects, and supports manual 3-record comparison', async () => {
    expect(resolveLeadershipSubpath('/la/reconciliation')).toBe('reports')
    expect(resolveLeadershipSubpath('/la/duplicates')).toBe('reports')
    expect(isLegacyReconciliationPath('/la/reconciliation')).toBe(true)
    expect(isLegacyReconciliationPath('/la/duplicates')).toBe(true)
    expect(resolveReportsLaunchOptions('/la/reconciliation')).toMatchObject({
      section: 'adjustments',
      adjustmentsSubtab: 'reconciliation'
    })
    expect(resolveReportsLaunchOptions('/la/duplicates')).toMatchObject({
      section: 'adjustments',
      adjustmentsSubtab: 'reconciliation'
    })

    for (const access of [
      { isStakeLeader: true, canRecordManualAttendance: true, canAccessGatheringPlace: true },
      { isStakeLeader: false, canRecordManualAttendance: true, canAccessGatheringPlace: true },
      { isStakeLeader: false, canRecordManualAttendance: false, canAccessGatheringPlace: true },
      { isStakeLeader: false, canRecordManualAttendance: false, canAccessGatheringPlace: false }
    ]) {
      const navItems = getRolePermittedNavItems(access)
      expect(navItems.map((i) => i.id)).toContain('reports')
      expect(navItems.map((i) => i.id)).not.toContain('reconciliation')
      expect(navItems.some((i) => /Duplicate Reconciliation/i.test(i.label))).toBe(false)
    }

    const mA = {
      key: 'member:m1',
      kind: 'member' as const,
      memberId: 'm1',
      fullName: 'Samuel Johnson',
      homeUnitId: OBANTOKO.id,
      homeUnitName: 'Obantoko Ward',
      membershipClassification: 'member' as const,
      isActive: true,
      totalAttendanceRecords: 2,
      distinctSessionsAttended: 2,
      voidedAttendanceRecords: 0,
      activitiesAttended: ['Skill Acquisition'],
      classesAttended: ['Tailoring'],
      attendanceByMonth: [],
      recentSessions: []
    }
    const mB = { ...mA, key: 'member:m2', memberId: 'm2', fullName: 'Peter Okonkwo' }
    const mC = { ...mA, key: 'member:m3', memberId: 'm3', fullName: 'Joshua Adewale' }

    vi.spyOn(participantDuplicateService, 'fetchReconciliationDataset').mockResolvedValue([mA, mB, mC])
    vi.spyOn(participantDuplicateService, 'listDuplicateCases').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listMergeEvents').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listDuplicateApprovalRequests').mockResolvedValue([])

    const adminUser: UserProfile = {
      id: 'admin-1',
      fullName: 'Adebayo Oyewusi',
      email: 'admin@ysa.org',
      roles: ['system_admin'],
      accountStatus: 'active',
      createdAt: ''
    }

    render(
      <ParticipantReconciliationWorkspace
        caller={adminUser}
        units={[OBANTOKO, CAMP]}
        canIdentifyDuplicateParticipants
        canMergeDuplicateParticipants
        canReverseParticipantMerge
        unitScopeIds={null}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Manual Identification/i }))
    await screen.findByText('Samuel Johnson')

    const addButtons = screen.getAllByRole('button', { name: /Add to Compare/i })
    fireEvent.click(addButtons[0])
    fireEvent.click(addButtons[1])
    fireEvent.click(addButtons[2])

    const compareBtn = screen.getByRole('button', {
      name: /Open Comparison Workspace \(3\)/i
    })
    expect(compareBtn).toBeInTheDocument()
    fireEvent.click(compareBtn)

    await waitFor(() => {
      expect(
        screen.getByText(/Participant Side-by-Side Comparison \(3 Records\)/i)
      ).toBeInTheDocument()
      expect(screen.getAllByText(/^User Submitted$/i).length).toBeGreaterThanOrEqual(1)
    })
  })

  it('allows System Administrator (without unit assignments) to open Duplicate Reconciliation inside Reports & Export and switch all 3 sub-tabs', async () => {
    const adminUser: UserProfile = {
      id: 'sysadmin-1',
      fullName: 'Adebayo Oyewusi',
      email: 'oyewusi@ysa.org',
      roles: ['system_admin'],
      unitAssignments: [],
      unitId: null,
      accountStatus: 'active',
      createdAt: ''
    }

    const derived = deriveLeadershipAccess(adminUser.roles, [], false, false, false)

    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: adminUser,
      roles: adminUser.roles,
      isAuthenticated: true,
      isLoading: false,
      isPasswordRecovery: false,
      recoveryEmail: null,
      authCallbackError: null,
      authCallbackNotice: null,
      completePasswordRecovery: vi.fn(),
      cancelPasswordRecovery: vi.fn(),
      clearAuthCallbackFeedback: vi.fn(),
      hasRole: (r: string) => r === 'system_admin',
      signOut: vi.fn(),
      ...derived
    } as any)

    vi.spyOn(adminService, 'listUnits').mockResolvedValue([OBANTOKO, CAMP])
    vi.spyOn(memberService, 'listMembers').mockResolvedValue([])
    vi.spyOn(activityService, 'listActivities').mockResolvedValue(ACTIVITIES)
    vi.spyOn(activityService, 'listSessions').mockResolvedValue(SESSIONS)
    vi.spyOn(adminService, 'listUsers').mockResolvedValue([adminUser])
    vi.spyOn(reportService, 'getComprehensiveReport').mockResolvedValue({
      records: [],
      metrics: {
        totalRecords: 0,
        uniqueAttendees: 0,
        membersCount: 0,
        visitorsCount: 0,
        sessionsCount: 0,
        unitsRepresented: 0
      },
      charts: {
        byUnit: [],
        byActivity: [],
        byMonth: [],
        classBreakdown: []
      }
    } as any)
    vi.spyOn(attendanceAdjustmentService, 'listAdjustments').mockResolvedValue([])
    vi.spyOn(attendanceCorrectionService, 'listCorrections').mockResolvedValue([])
    vi.spyOn(gatheringPlaceReportService, 'listSignatures').mockResolvedValue([])
    vi.spyOn(gatheringPlaceReportService, 'listReports').mockResolvedValue([])
    vi.spyOn(gatheringPlaceReportService, 'fetchMonthAttendanceData').mockResolvedValue({
      sessions: SESSIONS,
      attendanceRecords: [],
      sessionVisitors: []
    })
    vi.spyOn(participantDuplicateService, 'fetchReconciliationDataset').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listDuplicateCases').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listMergeEvents').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listDuplicateApprovalRequests').mockResolvedValue([])

    render(
      <LeadershipPortalView
        currentSubpath="reports"
        onNavigateSubpath={vi.fn()}
        initialReportsLaunch={{
          section: 'adjustments',
          adjustmentsSubtab: 'reconciliation',
          nonce: 101
        }}
      />
    )

    expect(screen.queryByText(/Access Restricted/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Standard Attendance Registers/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Gathering Place Monthly Report/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Individual Participation Analytics/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Attendance Adjustments & Corrections/i })).toBeInTheDocument()

    expect(screen.getByRole('tab', { name: /^Attendance Adjustments$/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Attendance Corrections$/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Duplicate Reconciliation$/i })).toBeInTheDocument()

    expect(
      await screen.findByText(/Participant Duplicate Identification & Reconciliation/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Authorized: Identify, Compare & Execute Merge/i)
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /^Attendance Adjustments$/i }))
    expect(await screen.findByText(/Audited Attendance Adjustments/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /^Attendance Corrections$/i }))
    expect(
      await screen.findByText(/Consent-Based Attendance Corrections & Admin Overrides/i)
    ).toBeInTheDocument()
  })

  it('scopes unit leaders to Duplicate Reconciliation inside Attendance Adjustments & Corrections and rejects unassigned unauthorized users', async () => {
    const bishopAssign = [
      { id: 'ua-2', userId: 'bishop-1', unitId: OBANTOKO.id, assignedRole: 'bishop' as const, createdAt: '' }
    ]
    const bishopUser: UserProfile = {
      id: 'bishop-1',
      fullName: 'Bishop Obantoko',
      email: 'bishop@ysa.org',
      roles: ['bishop'],
      unitAssignments: bishopAssign,
      unitId: OBANTOKO.id,
      accountStatus: 'active',
      createdAt: ''
    }
    const bishopAccess = deriveLeadershipAccess(bishopUser.roles, bishopAssign)

    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: bishopUser,
      roles: bishopUser.roles,
      isAuthenticated: true,
      isLoading: false,
      hasRole: (r: string) => r === 'bishop',
      signOut: vi.fn(),
      ...bishopAccess
    } as any)

    vi.spyOn(reportService, 'getComprehensiveReport').mockResolvedValue({
      records: [],
      metrics: {
        totalRecords: 0,
        uniqueAttendees: 0,
        membersCount: 0,
        visitorsCount: 0,
        sessionsCount: 0,
        unitsRepresented: 0
      },
      charts: { byUnit: [], byActivity: [], byMonth: [] }
    } as any)
    vi.spyOn(gatheringPlaceReportService, 'listReports').mockResolvedValue([])
    const fetchDatasetSpy = vi
      .spyOn(participantDuplicateService, 'fetchReconciliationDataset')
      .mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listDuplicateCases').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listMergeEvents').mockResolvedValue([])
    vi.spyOn(participantDuplicateService, 'listDuplicateApprovalRequests').mockResolvedValue([])

    const { unmount } = render(
      <ReportingWorkspace
        units={[OBANTOKO, CAMP]}
        activities={ACTIVITIES}
        sessions={SESSIONS}
        members={[]}
        initialSection="adjustments"
        initialAdjustmentsSubtab="reconciliation"
      />
    )

    expect(screen.getByRole('button', { name: /Attendance Adjustments & Corrections/i })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /^Attendance Adjustments$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /^Attendance Corrections$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Duplicate Reconciliation$/i })).toBeInTheDocument()
    expect(
      await screen.findByText(/Authorized: Identify, Compare & Execute Merge/i)
    ).toBeInTheDocument()
    expect(fetchDatasetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ unitScopeIds: [OBANTOKO.id] })
    )
    unmount()

    // Unassigned non-stake-wide YSA leader must be rejected by both section guard and workspace guard
    const unassignedYsa: UserProfile = {
      id: 'ysa-unassigned',
      fullName: 'Unassigned YSA Leader',
      email: 'ysa@ysa.org',
      roles: ['ysa_leader'],
      unitAssignments: [],
      accountStatus: 'active',
      createdAt: ''
    }
    const unassignedAccess = deriveLeadershipAccess(unassignedYsa.roles, [], false, false, false)

    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: unassignedYsa,
      roles: unassignedYsa.roles,
      isAuthenticated: true,
      isLoading: false,
      hasRole: (r: string) => r === 'ysa_leader',
      signOut: vi.fn(),
      ...unassignedAccess
    } as any)

    render(
      <ReportingWorkspace
        units={[OBANTOKO, CAMP]}
        activities={ACTIVITIES}
        sessions={SESSIONS}
        members={[]}
        initialSection="adjustments"
        initialAdjustmentsSubtab="reconciliation"
      />
    )

    expect(screen.getByText(/Access Restricted\./i)).toBeInTheDocument()
    expect(
      screen.queryByText(/Participant Duplicate Identification & Reconciliation/i)
    ).not.toBeInTheDocument()
  })

  it('requires explicit pre-flight duplicate acknowledgment in Gathering Place Monthly Report workspace when unresolved candidates exist', async () => {
    const adminUser: UserProfile = {
      id: 'admin-1',
      fullName: 'Stake President',
      email: 'pres@ysa.org',
      roles: ['stake_presidency'],
      isStakePresident: true,
      accountStatus: 'active',
      createdAt: ''
    }

    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: adminUser,
      isAuthenticated: true,
      isLoading: false,
      authError: null,
      isSystemAdmin: false,
      isStakeLeader: true,
      isStakeClerk: false,
      isStakePresident: true,
      isStakeWideAuthorizedYsaLeader: false,
      hasStakeWideReadAccess: true,
      isClerkRoleOnly: false,
      isViewOnlyRoleOnly: false,
      isUnitLeader: false,
      canManageActivities: true,
      canManageMembers: true,
      canRecordManualAttendance: true,
      canAccessGatheringPlace: true,
      canGenerateGatheringPlaceReport: true,
      canManageGatheringPlaceReports: true,
      canApproveGatheringPlaceReport: true,
      canSignGatheringPlaceReport: true,
      canInitiateAttendanceAdjustment: true,
      canApproveAttendanceAdjustment: true,
      canInitiateAttendanceCorrection: true,
      canOverrideAttendanceCorrection: false,
      canAccessIndividualAnalytics: true,
      canIdentifyDuplicateParticipants: true,
      canMergeDuplicateParticipants: true,
      canReverseParticipantMerge: true,
      assignedUnitIds: [],
      manageableUnitIds: [],
      reportUnitFilter: null,
      analyticsUnitFilter: null,
      duplicateReconciliationUnitFilter: null,
      signOut: vi.fn()
    } as any)

    const members: MemberRecord[] = [
      {
        id: 'm-dup-1',
        fullName: 'Damilare Adebayo',
        homeUnitId: OBANTOKO.id,
        homeUnitName: 'Obantoko Ward',
        isActive: true,
        createdAt: ''
      },
      {
        id: 'm-dup-2',
        fullName: 'Adebayo Damilare Ayo',
        homeUnitId: CAMP.id,
        homeUnitName: 'Camp Ward',
        isActive: true,
        createdAt: ''
      }
    ]

    render(
      <GatheringPlaceMonthlyReportWorkspace
        units={[OBANTOKO, CAMP]}
        activities={ACTIVITIES}
        sessions={SESSIONS}
        members={members}
      />
    )

    expect(
      await screen.findByText(/Pre-Flight Duplicate Check: 1 Unresolved Potential Duplicate Pair/i)
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Generate & Preview Report/i }))
    expect(
      await screen.findByText(/check the acknowledgment confirmation before generating/i)
    ).toBeInTheDocument()
  })
})
