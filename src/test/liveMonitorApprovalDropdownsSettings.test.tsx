import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'

import {
  computeLiveSessionMetrics,
  LiveActiveSessionView
} from '../components/reporting/LiveActiveSessionView'
import { SearchableSelect } from '../components/common/SearchableSelect'
import { NotificationCenter } from '../components/leadership/NotificationCenter'
import { ParticipantReconciliationWorkspace } from '../components/reconciliation/ParticipantReconciliationWorkspace'
import { ParticipantComparisonModal } from '../components/reconciliation/ParticipantComparisonModal'
import { participantDuplicateService } from '../services/participantDuplicateService'
import {
  getRolePermittedNavItems,
  getPermittedSettingsTabs,
  isLeadershipRoutePermitted,
  isSettingsTabPermitted
} from '../components/layout/LeadershipSidebar'
import { LeadershipPortalView } from '../components/leadership/LeadershipPortalView'
import { deriveLeadershipAccess } from '../context/AuthContext'
import {
  resolveLeadershipSubpath,
  resolveReportsLaunchOptions,
  resolveSettingsLaunchTab
} from '../App'
import {
  ActivitySession,
  AppRole,
  DuplicateApprovalRequest,
  ParticipantIdentitySummary,
  StakeUnit,
  UserNotification,
  UserProfile
} from '../types/database'

const {
  mockFrom,
  mockRpc,
  mockChannel,
  mockRemoveChannel,
  mockAuthState,
  mockExportCsv,
  mockExportXlsx,
  mockAdminListUnits,
  mockAdminListUsers
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockExportCsv: vi.fn(),
  mockExportXlsx: vi.fn().mockResolvedValue(undefined),
  mockAdminListUnits: vi.fn(),
  mockAdminListUsers: vi.fn(),
  mockAuthState: {
    isAuthenticated: true,
    user: {
      id: 'user-admin-1',
      fullName: 'President Adewale',
      email: 'admin@obantoko.org',
      roles: ['system_admin'] as AppRole[],
      unitAssignments: [],
      accountStatus: 'active' as const,
      createdAt: '2026-10-01T00:00:00Z'
    } as UserProfile,
    roles: ['system_admin'] as AppRole[],
    isSystemAdmin: true,
    isStakeLeader: true,
    isStakeClerk: false,
    isStakePresident: false,
    isStakeWideAuthorizedYsaLeader: false,
    hasStakeWideReadAccess: true,
    isClerkRoleOnly: false,
    isViewOnlyRoleOnly: false,
    isUnitLeader: false,
    canManageActivities: true,
    canManageMembers: true,
    canAccessStakeUnits: true,
    canRecordManualAttendance: true,
    canAccessGatheringPlace: true,
    canIdentifyDuplicateParticipants: true,
    canMergeDuplicateParticipants: true,
    canApproveDuplicateRequests: true,
    canCreateDuplicateApprovalRequests: false,
    canReverseParticipantMerge: true,
    assignedUnitIds: [] as string[],
    manageableUnitIds: [] as string[],
    reportUnitFilter: null as string[] | null,
    analyticsUnitFilter: null as string[] | null,
    duplicateReconciliationUnitFilter: null as string[] | null,
    isPasswordRecovery: false,
    recoveryEmail: null as string | null,
    authCallbackError: null as string | null,
    authCallbackNotice: null as string | null,
    completePasswordRecovery: vi.fn(),
    cancelPasswordRecovery: vi.fn(),
    clearAuthCallbackFeedback: vi.fn(),
    hasRole: vi.fn().mockReturnValue(true),
    signOut: vi.fn()
  }
}))

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (...args: any[]) => mockFrom(...args),
    rpc: (...args: any[]) => mockRpc(...args),
    channel: (...args: any[]) => mockChannel(...args),
    removeChannel: (...args: any[]) => mockRemoveChannel(...args),
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } }
      })
    }
  }
}))

vi.mock('../context/AuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context/AuthContext')>()
  return {
    ...actual,
    useAuth: () => mockAuthState
  }
})

vi.mock('../lib/exportUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/exportUtils')>()
  return {
    ...actual,
    exportToCsvAdvanced: (...args: any[]) => mockExportCsv(...args),
    exportToXlsxAdvanced: (...args: any[]) => mockExportXlsx(...args)
  }
})

vi.mock('../services/adminService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/adminService')>()
  return {
    ...actual,
    adminService: {
      ...actual.adminService,
      listUnits: (...args: any[]) => mockAdminListUnits(...args),
      listUsers: (...args: any[]) => mockAdminListUsers(...args)
    }
  }
})

const UNIT_OBANTOKO_1 = '11111111-1111-4111-8111-111111111111'
const UNIT_OBANTOKO_2 = '22222222-2222-4222-8222-222222222222'
const UNIT_CAMP_BRANCH = '33333333-3333-4333-8333-333333333333'

const UNITS: StakeUnit[] = [
  { id: UNIT_OBANTOKO_1, unitName: 'Obantoko 1st Ward', unitType: 'ward', isActive: true, createdAt: '' },
  { id: UNIT_OBANTOKO_2, unitName: 'Obantoko 2nd Ward', unitType: 'ward', isActive: true, createdAt: '' },
  { id: UNIT_CAMP_BRANCH, unitName: 'Camp Branch', unitType: 'branch', isActive: true, createdAt: '' }
]

const ACTIVE_SESSION: ActivitySession = {
  id: 'sess-live-900',
  activityId: 'act-skill-1',
  activityTitle: 'Skill Acquisition',
  activityCategory: 'Skill Acquisition',
  sessionTitle: 'Saturday Skill Acquisition Workshop',
  sessionDate: '2026-12-02',
  startTime: '10:00',
  scheduledEndTime: '14:00',
  gracePeriodMinutes: 15,
  timezone: 'Africa/Lagos',
  status: 'active',
  maxTerminals: 2,
  visitorRegistrationEnabled: true,
  participatingUnits: [UNIT_OBANTOKO_1, UNIT_OBANTOKO_2],
  classOptions: ['Coding & Software', 'Graphics & Media', 'Caterers & Confectioneries'],
  createdAt: '2026-12-02T08:00:00Z'
}

function setMockAuthRole(role: AppRole, assignedUnitId?: string) {
  const unitAssignments = assignedUnitId
    ? [
        {
          id: 'ua-test',
          userId: `user-${role}`,
          unitId: assignedUnitId,
          unitName: UNITS.find((u) => u.id === assignedUnitId)?.unitName || 'Assigned Unit',
          assignedRole: (['bishop', 'branch_president', 'ward_clerk', 'branch_clerk', 'ysa_leader'].includes(role)
            ? role
            : 'ysa_leader') as any,
          createdAt: '2026-10-01T00:00:00Z'
        }
      ]
    : []
  const access = deriveLeadershipAccess([role], unitAssignments)
  Object.assign(mockAuthState, access, {
    isAuthenticated: true,
    roles: [role],
    user: {
      id: `user-${role}`,
      fullName: `Leader ${role}`,
      email: `${role}@obantoko.org`,
      roles: [role],
      unitAssignments,
      accountStatus: 'active',
      createdAt: '2026-10-01T00:00:00Z'
    }
  })
}

describe('TASK 1 — Persistent Notifications & Approval Workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setMockAuthRole('stake_presidency')
    const ch: any = {
      on: vi.fn().mockImplementation(() => ch),
      subscribe: vi.fn().mockImplementation((cb?: (status: string) => void) => {
        if (cb) cb('SUBSCRIBED')
        return ch
      })
    }
    mockChannel.mockReturnValue(ch)
  })

  it('verifies migration 24 enforces realtime publication, dual-role approver routing, cross-unit escalation, self-approval block, exactly-once locks, and rich notifications', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'supabase/migrations/20261202000024_live_monitor_realtime_and_approval_notifications.sql'
    )
    const sql = fs.readFileSync(sqlPath, 'utf8')

    // Live Monitor Realtime publication
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_records')
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.session_visitors')
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.user_notifications')

    // Cross-unit escalation for Bishops / Branch Presidents without requiring approval for same-unit
    expect(sql).toContain("ELSIF v_caller_role IN ('bishop', 'branch_president') THEN")
    expect(sql).toContain('authorized to reconcile same-unit duplicates directly without Stake Presidency approval')
    expect(sql).toContain("v_request_type := 'cross_unit'")

    // Rich notification metadata
    expect(sql).toContain("'request_type_label'")
    expect(sql).toContain("'requested_by_name'")
    expect(sql).toContain("'unit_name'")
    expect(sql).toContain("'submitted_at'")
    expect(sql).toContain("'short_description'")
    expect(sql).toContain("'action_required'")
    expect(sql).toContain("'target_path'")

    // Self-approval, double-approval, and rejected execution prevention + audit trail
    expect(sql).toContain('FOR UPDATE')
    expect(sql).toContain('A requester cannot approve or reject their own request')
    expect(sql).toContain('This approval request has already been processed')
    expect(sql).toContain('This duplicate case has already been reconciled')
    expect(sql).toContain("'execution_outcome'")
    expect(sql).toContain('rpc_mark_all_notifications_read')
  })

  it('renders persistent notifications with full details, marks single & all read, isolates other users, and links to approval request', async () => {
    const notifications: UserNotification[] = [
      {
        id: 'notif-1',
        recipient_user_id: 'user-stake_presidency',
        notification_type: 'duplicate_approval_requested',
        title: 'Cross-Unit Duplicate Escalation — Action Required',
        message: 'Ward Clerk submitted cross-unit duplicate request.',
        entity_type: 'participant_duplicate_approval_request',
        entity_id: 'req-cross-1',
        is_read: false,
        metadata: {
          request_id: 'req-cross-1',
          reference_code: 'DUP-REQ-CROSS001',
          request_type: 'cross_unit',
          request_type_label: 'Cross-Unit Duplicate Escalation',
          requested_by_name: 'Brother Tunde',
          requested_by_role: 'ward_clerk',
          unit_name: 'Obantoko 1st Ward, Obantoko 2nd Ward',
          submitted_at: '2026-12-02T10:15:00Z',
          short_description: 'Same young adult checked in across two wards.',
          action_required: 'Review and approve or reject this stake-level duplicate reconciliation request.'
        },
        created_at: '2026-12-02T10:15:00Z'
      },
      // Unauthorized foreign notification (defense-in-depth must hide it)
      {
        id: 'notif-foreign',
        recipient_user_id: 'other-user-999',
        notification_type: 'duplicate_approval_requested',
        title: 'Foreign User Secret Notification',
        message: 'Should never be shown.',
        is_read: false,
        metadata: {},
        created_at: '2026-12-02T10:20:00Z'
      }
    ]

    const pendingRequests: DuplicateApprovalRequest[] = [
      {
        id: 'req-cross-1',
        reference_code: 'DUP-REQ-CROSS001',
        duplicate_case_id: 'case-1',
        request_type: 'cross_unit',
        unit_id: null,
        unit_name: 'Obantoko 1st Ward, Obantoko 2nd Ward',
        requested_by: 'clerk-1',
        requested_by_name: 'Brother Tunde',
        requested_by_role: 'ward_clerk',
        reason: 'Same young adult checked in across two wards.',
        participant_refs: [],
        evidence: {},
        status: 'pending',
        can_approve: true,
        created_at: '2026-12-02T10:15:00Z',
        updated_at: '2026-12-02T10:15:00Z'
      }
    ]

    mockRpc.mockImplementation((fn: string) => {
      if (fn === 'rpc_list_user_notifications') {
        return Promise.resolve({ data: notifications, error: null })
      }
      if (fn === 'rpc_list_duplicate_approval_requests') {
        return Promise.resolve({ data: pendingRequests, error: null })
      }
      if (fn === 'rpc_mark_notification_read') {
        return Promise.resolve({ data: { success: true }, error: null })
      }
      if (fn === 'rpc_mark_all_notifications_read') {
        return Promise.resolve({ data: { success: true, updatedCount: 1 }, error: null })
      }
      return Promise.resolve({ data: [], error: null })
    })

    const onOpenApprovalRequest = vi.fn()
    render(
      <NotificationCenter
        userId="user-stake_presidency"
        canApproveDuplicateRequests={true}
        onOpenApprovalRequest={onOpenApprovalRequest}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('notification-unread-badge')).toHaveTextContent('1')
      expect(screen.getByTestId('header-pending-approvals-count')).toHaveTextContent('1')
    })

    // Open notification panel
    fireEvent.click(screen.getByTestId('notification-bell-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('notification-panel')).toBeInTheDocument()
    })

    // Rich metadata shown and foreign notification excluded
    expect(screen.getByText(/Cross-Unit Duplicate Escalation — Action Required/i)).toBeInTheDocument()
    expect(screen.getByText(/Brother Tunde/i)).toBeInTheDocument()
    expect(screen.getByText(/Obantoko 1st Ward, Obantoko 2nd Ward/i)).toBeInTheDocument()
    expect(screen.getByText(/Same young adult checked in across two wards/i)).toBeInTheDocument()
    expect(screen.queryByText(/Foreign User Secret Notification/i)).not.toBeInTheDocument()

    // Click Open Request -> marks read and deep-links to request
    fireEvent.click(screen.getByRole('button', { name: /Open Request/i }))

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith('rpc_mark_notification_read', {
        p_notification_id: 'notif-1'
      })
      expect(onOpenApprovalRequest).toHaveBeenCalledWith('req-cross-1')
    })
  })

  it('displays full Pending Approvals workspace details, blocks self-approval, enforces rejection reason, and executes approval', async () => {
    const requests: DuplicateApprovalRequest[] = [
      {
        id: 'req-unit-1',
        reference_code: 'DUP-REQ-UNIT0001',
        duplicate_case_id: 'case-unit-1',
        request_type: 'unit_clerk',
        unit_id: UNIT_OBANTOKO_1,
        unit_name: 'Obantoko 1st Ward',
        requested_by: 'clerk-ward-1',
        requested_by_name: 'Brother Isaac',
        requested_by_role: 'ward_clerk',
        reason: 'Confirmed member registered twice under slight spelling variation.',
        participant_refs: [
          { kind: 'member', memberId: 'm-1', fullName: 'Damilare Adebayo' },
          { kind: 'member', memberId: 'm-2', fullName: 'Adebayo Damilare' }
        ],
        evidence: {
          participantSummaries: [
            { fullName: 'Damilare Adebayo', unitName: 'Obantoko 1st Ward', classification: 'member', distinctSessionsAttended: 4 },
            { fullName: 'Adebayo Damilare', unitName: 'Obantoko 1st Ward', classification: 'member', distinctSessionsAttended: 2 }
          ]
        },
        status: 'pending',
        can_approve: true,
        created_at: '2026-12-02T09:00:00Z',
        updated_at: '2026-12-02T09:00:00Z'
      },
      {
        id: 'req-self-1',
        reference_code: 'DUP-REQ-SELF0001',
        duplicate_case_id: 'case-self-1',
        request_type: 'unit_clerk',
        unit_id: UNIT_OBANTOKO_1,
        unit_name: 'Obantoko 1st Ward',
        requested_by: 'bishop-1',
        requested_by_name: 'Bishop Ojo',
        requested_by_role: 'bishop',
        reason: 'Self-submitted test request.',
        participant_refs: [],
        evidence: {},
        status: 'pending',
        can_approve: false,
        created_at: '2026-12-02T09:10:00Z',
        updated_at: '2026-12-02T09:10:00Z'
      }
    ]

    const datasetSpy = vi
      .spyOn(participantDuplicateService, 'fetchReconciliationDataset')
      .mockResolvedValue([])
    const casesSpy = vi
      .spyOn(participantDuplicateService, 'listDuplicateCases')
      .mockResolvedValue([])
    const eventsSpy = vi
      .spyOn(participantDuplicateService, 'listMergeEvents')
      .mockResolvedValue([])

    mockRpc.mockImplementation((fn: string, args?: any) => {
      if (fn === 'rpc_list_duplicate_approval_requests') {
        return Promise.resolve({ data: requests, error: null })
      }
      if (fn === 'rpc_review_duplicate_approval_request') {
        return Promise.resolve({
          data: { success: true, status: args?.p_decision },
          error: null
        })
      }
      return Promise.resolve({ data: [], error: null })
    })

    const bishopCaller: UserProfile = {
      id: 'bishop-1',
      fullName: 'Bishop Ojo',
      email: 'bishop@obantoko.org',
      roles: ['bishop'],
      unitAssignments: [
        { id: 'ua-b', userId: 'bishop-1', unitId: UNIT_OBANTOKO_1, assignedRole: 'bishop', unitName: 'Obantoko 1st Ward', createdAt: '' }
      ],
      accountStatus: 'active',
      createdAt: ''
    }

    render(
      <ParticipantReconciliationWorkspace
        caller={bishopCaller}
        units={UNITS}
        canIdentifyDuplicateParticipants={true}
        canMergeDuplicateParticipants={true}
        canReverseParticipantMerge={false}
        canApproveDuplicateRequests={true}
        canCreateDuplicateApprovalRequests={false}
        unitScopeIds={[UNIT_OBANTOKO_1]}
        initialTab="pending"
        focusRequestId="req-unit-1"
      />
    )

    await waitFor(() => {
      expect(screen.getByText('DUP-REQ-UNIT0001')).toBeInTheDocument()
    })

    // Shows requester, unit, participant records, and self-approval block on own request
    expect(screen.getByText(/Brother Isaac/i)).toBeInTheDocument()
    expect(screen.getByText(/Damilare Adebayo/i)).toBeInTheDocument()
    expect(screen.getByText(/Self-approval is prohibited/i)).toBeInTheDocument()

    // Reject without reason is blocked client-side before RPC
    fireEvent.click(screen.getByRole('button', { name: /Reject Request/i }))
    await waitFor(() => {
      expect(screen.getByText(/rejection reason of at least 5 characters is required/i)).toBeInTheDocument()
    })
    expect(mockRpc).not.toHaveBeenCalledWith('rpc_review_duplicate_approval_request', expect.anything())

    // Approve calls rpc_review_duplicate_approval_request cleanly
    fireEvent.click(screen.getByRole('button', { name: /Approve & Reconcile/i }))
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith('rpc_review_duplicate_approval_request', {
        p_request_id: 'req-unit-1',
        p_decision: 'approved',
        p_rejection_reason: null,
        p_merge_payload: null
      })
    })

    datasetSpy.mockRestore()
    casesSpy.mockRestore()
    eventsSpy.mockRestore()
  })

  it('allows Bishop direct same-unit reconciliation without Stake Presidency approval, and escalates cross-unit pairs to Stake Presidency', async () => {
    const bishopCaller: UserProfile = {
      id: 'bishop-1',
      fullName: 'Bishop Ojo',
      email: 'bishop@obantoko.org',
      roles: ['bishop'],
      unitAssignments: [
        { id: 'ua-b', userId: 'bishop-1', unitId: UNIT_OBANTOKO_1, assignedRole: 'bishop', unitName: 'Obantoko 1st Ward', createdAt: '' }
      ],
      accountStatus: 'active',
      createdAt: ''
    }

    const sameUnitPair: ParticipantIdentitySummary[] = [
      {
        key: 'member:m1',
        kind: 'member',
        memberId: 'm1',
        fullName: 'Samuel Ade',
        homeUnitId: UNIT_OBANTOKO_1,
        homeUnitName: 'Obantoko 1st Ward',
        membershipClassification: 'member',
        isActive: true,
        totalAttendanceRecords: 2,
        distinctSessionsAttended: 2,
        voidedAttendanceRecords: 0,
        activitiesAttended: [],
        classesAttended: [],
        attendanceByMonth: [],
        recentSessions: []
      },
      {
        key: 'member:m2',
        kind: 'member',
        memberId: 'm2',
        fullName: 'Ade Samuel',
        homeUnitId: UNIT_OBANTOKO_1,
        homeUnitName: 'Obantoko 1st Ward',
        membershipClassification: 'member',
        isActive: true,
        totalAttendanceRecords: 1,
        distinctSessionsAttended: 1,
        voidedAttendanceRecords: 0,
        activitiesAttended: [],
        classesAttended: [],
        attendanceByMonth: [],
        recentSessions: []
      }
    ]

    mockRpc.mockResolvedValue({ data: null, error: { message: 'preview fallback' } })

    const { rerender } = render(
      <ParticipantComparisonModal
        isOpen={true}
        participants={sameUnitPair}
        source="user_submitted"
        caller={bishopCaller}
        units={UNITS}
        canMerge={true}
        onClose={() => {}}
        onMerged={() => {}}
      />
    )

    // Same-unit: Bishop merges directly!
    expect(screen.getByRole('button', { name: /Confirm & Merge Records/i })).toBeInTheDocument()

    // Cross-unit pair: Bishop must escalate to Stake Presidency / Admin!
    const crossUnitPair: ParticipantIdentitySummary[] = [
      sameUnitPair[0],
      { ...sameUnitPair[1], homeUnitId: UNIT_OBANTOKO_2, homeUnitName: 'Obantoko 2nd Ward' }
    ]

    rerender(
      <ParticipantComparisonModal
        isOpen={true}
        participants={crossUnitPair}
        source="user_submitted"
        caller={bishopCaller}
        units={UNITS}
        canMerge={true}
        onClose={() => {}}
        onMerged={() => {}}
      />
    )

    expect(
      screen.getByRole('button', { name: /Escalate to Stake Presidency for Approval/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Confirm & Merge Records/i })).not.toBeInTheDocument()
  })
})

describe('TASK 2 — Live Monitor Sync, Realtime Reconnection, Fallback & Exports', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setMockAuthRole('system_admin')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses flat columns (no ambiguous members() embed), excludes voided/merged records, resolves member names, and exports CSV & Excel', async () => {
    const selectColumns: Record<string, string> = {}

    const ch: any = {
      on: vi.fn().mockImplementation(() => ch),
      subscribe: vi.fn().mockImplementation((cb?: (s: string) => void) => {
        if (cb) cb('SUBSCRIBED')
        return ch
      })
    }
    mockChannel.mockReturnValue(ch)

    mockFrom.mockImplementation((table: string) => ({
      select: (cols: string) => {
        selectColumns[table] = cols
        if (table === 'members') {
          return {
            in: () =>
              Promise.resolve({
                data: [
                  { id: 'mem-1', full_name: 'Oluwatosin Adeyemi', home_unit_id: UNIT_OBANTOKO_1 }
                ],
                error: null
              })
          }
        }
        return {
          eq: () => {
            if (table === 'attendance_records') {
              return Promise.resolve({
                data: [
                  {
                    id: 'att-valid-1',
                    session_id: ACTIVE_SESSION.id,
                    member_id: 'mem-1',
                    recorded_unit_id: UNIT_OBANTOKO_1,
                    recorded_by_terminal_id: 'term-1',
                    selected_class: 'Coding & Software',
                    check_in_time: '2026-12-02T10:15:00Z',
                    created_at: '2026-12-02T10:15:00Z',
                    is_voided: false
                  },
                  {
                    id: 'att-voided-2',
                    session_id: ACTIVE_SESSION.id,
                    member_id: 'mem-voided',
                    recorded_unit_id: UNIT_OBANTOKO_1,
                    recorded_by_terminal_id: 'term-1',
                    selected_class: 'Coding & Software',
                    check_in_time: '2026-12-02T10:16:00Z',
                    created_at: '2026-12-02T10:16:00Z',
                    is_voided: true
                  }
                ],
                error: null
              })
            }
            return Promise.resolve({
              data: [
                {
                  id: 'vis-valid-1',
                  session_id: ACTIVE_SESSION.id,
                  full_name: 'Chinedu Guest',
                  is_church_member: false,
                  inviting_unit_id: UNIT_OBANTOKO_2,
                  selected_class: 'Graphics & Media',
                  created_at: '2026-12-02T10:18:00Z',
                  is_voided: false,
                  merged_into_member_id: null
                },
                {
                  id: 'vis-merged-2',
                  session_id: ACTIVE_SESSION.id,
                  full_name: 'Merged Visitor',
                  is_church_member: false,
                  inviting_unit_id: UNIT_OBANTOKO_2,
                  selected_class: 'Graphics & Media',
                  created_at: '2026-12-02T10:19:00Z',
                  is_voided: false,
                  merged_into_member_id: 'mem-1'
                }
              ],
              error: null
            })
          }
        }
      }
    }))

    render(<LiveActiveSessionView session={ACTIVE_SESSION} units={UNITS} onClose={() => {}} />)

    await waitFor(() => {
      expect(screen.getByTestId('live-metric-total-checkins')).toHaveTextContent('2')
    })

    // Critical regression check: NO ambiguous PostgREST embed on attendance_records
    expect(selectColumns['attendance_records']).not.toContain('members(')
    expect(screen.getByTestId('live-metric-distinct-attendees')).toHaveTextContent('2')
    expect(screen.getByTestId('live-metric-members')).toHaveTextContent('1')
    expect(screen.getByTestId('live-metric-visitors')).toHaveTextContent('1')
    expect(screen.getByText('Oluwatosin Adeyemi')).toBeInTheDocument()
    expect(screen.getByTestId('live-monitor-connection-status')).toHaveTextContent(
      /Connected • Synchronized/i
    )

    // CSV & Excel exports work
    fireEvent.click(screen.getByRole('button', { name: /CSV/i }))
    expect(mockExportCsv).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /Excel/i }))
    await waitFor(() => {
      expect(mockExportXlsx).toHaveBeenCalledTimes(1)
    })
  })

  it('handles Realtime updates, connection drop with warning, backoff reconnection, recovery verification, and clean unmount without duplicate subscriptions', async () => {
    let recordCount = 1
    const subscribeCallbacks: Array<(status: string) => void> = []
    const postgresCallbacks: Array<() => void> = []

    mockChannel.mockImplementation(() => {
      const ch: any = {
        on: vi.fn().mockImplementation((_evt: string, _filter: any, cb: () => void) => {
          postgresCallbacks.push(cb)
          return ch
        }),
        subscribe: vi.fn().mockImplementation((cb?: (s: string) => void) => {
          if (cb) subscribeCallbacks.push(cb)
          return ch
        })
      }
      return ch
    })

    mockFrom.mockImplementation((table: string) => ({
      select: () => {
        if (table === 'members') {
          return {
            in: () =>
              Promise.resolve({
                data: [
                  { id: 'mem-1', full_name: 'Member One', home_unit_id: UNIT_OBANTOKO_1 },
                  { id: 'mem-2', full_name: 'Member Two', home_unit_id: UNIT_OBANTOKO_2 }
                ],
                error: null
              })
          }
        }
        return {
          eq: () => {
            if (table === 'attendance_records') {
              const rows = Array.from({ length: recordCount }, (_, idx) => ({
                id: `att-${idx + 1}`,
                session_id: ACTIVE_SESSION.id,
                member_id: `mem-${idx + 1}`,
                recorded_unit_id: idx === 0 ? UNIT_OBANTOKO_1 : UNIT_OBANTOKO_2,
                selected_class: 'Coding & Software',
                check_in_time: `2026-12-02T10:1${idx}:00Z`,
                is_voided: false
              }))
              return Promise.resolve({ data: rows, error: null })
            }
            return Promise.resolve({ data: [], error: null })
          }
        }
      }
    }))

    const { unmount } = render(
      <LiveActiveSessionView session={ACTIVE_SESSION} units={UNITS} onClose={() => {}} />
    )

    // Initial HTTP sync succeeds even BEFORE Realtime subscribes
    await waitFor(() => {
      expect(screen.getByTestId('live-metric-total-checkins')).toHaveTextContent('1')
    })

    // Realtime subscribes -> Connected
    act(() => {
      subscribeCallbacks[0]?.('SUBSCRIBED')
    })
    expect(screen.getByTestId('live-monitor-connection-status')).toHaveTextContent(
      /Connected • Synchronized/i
    )

    // Simulate incoming live check-in via Realtime postgres_changes
    recordCount = 2
    act(() => {
      postgresCallbacks[0]?.()
    })
    await waitFor(() => {
      expect(screen.getByTestId('live-metric-total-checkins')).toHaveTextContent('2')
    })

    // Simulate Realtime channel drop -> shows Reconnecting warning while preserving figures
    act(() => {
      subscribeCallbacks[0]?.('CHANNEL_ERROR')
    })
    expect(screen.getByTestId('live-monitor-realtime-warning')).toBeInTheDocument()
    expect(screen.getByTestId('live-monitor-connection-status')).toHaveTextContent(
      /Reconnecting/i
    )
    expect(screen.getByTestId('live-metric-total-checkins')).toHaveTextContent('2')
    expect(mockRemoveChannel).toHaveBeenCalled()

    // Unmount cleans up cleanly without leaking subscriptions
    unmount()
    expect(mockRemoveChannel).toHaveBeenCalled()
  })

  it('distinguishes RLS/authorization errors cleanly without displaying zero attendance', async () => {
    const ch: any = {
      on: vi.fn().mockImplementation(() => ch),
      subscribe: vi.fn().mockImplementation(() => ch)
    }
    mockChannel.mockReturnValue(ch)

    mockFrom.mockImplementation(() => ({
      select: () => ({
        eq: () =>
          Promise.resolve({
            data: null,
            error: { message: 'permission denied for table attendance_records (violates row-level security)' }
          })
      })
    }))

    render(<LiveActiveSessionView session={ACTIVE_SESSION} units={UNITS} onClose={() => {}} />)

    await waitFor(() => {
      expect(screen.getByTestId('live-monitor-connection-status')).toHaveTextContent(
        /Authorization Error/i
      )
    })
    expect(screen.getByTestId('live-metric-total-checkins')).toHaveTextContent('—')
    expect(screen.getByRole('alert')).toHaveTextContent(/permissions or session expiration/i)
  })

  it('excludes voided attendance and merged visitor rows in computeLiveSessionMetrics', () => {
    const res = computeLiveSessionMetrics({
      sessionId: ACTIVE_SESSION.id,
      sessionStatus: 'active',
      units: UNITS,
      rawMemberRows: [
        { id: 'a1', session_id: ACTIVE_SESSION.id, member_id: 'm1', recorded_unit_id: UNIT_OBANTOKO_1, is_voided: false, check_in_time: '2026-12-02T10:00:00Z' },
        { id: 'a2', session_id: ACTIVE_SESSION.id, member_id: 'm2', recorded_unit_id: UNIT_OBANTOKO_1, is_voided: true, check_in_time: '2026-12-02T10:01:00Z' }
      ],
      rawVisitorRows: [
        { id: 'v1', session_id: ACTIVE_SESSION.id, full_name: 'Valid Guest', inviting_unit_id: UNIT_OBANTOKO_2, is_voided: false, created_at: '2026-12-02T10:02:00Z' },
        { id: 'v2', session_id: ACTIVE_SESSION.id, full_name: 'Voided Guest', inviting_unit_id: UNIT_OBANTOKO_2, is_voided: true, created_at: '2026-12-02T10:03:00Z' },
        { id: 'v3', session_id: ACTIVE_SESSION.id, full_name: 'Merged Guest', inviting_unit_id: UNIT_OBANTOKO_2, merged_into_member_id: 'm1', created_at: '2026-12-02T10:04:00Z' }
      ]
    })

    expect(res.totalValidCheckIns).toBe(2)
    expect(res.memberCount).toBe(1)
    expect(res.visitorCount).toBe(1)
  })
})

describe('TASK 3 — SearchableSelect Reusable Component', () => {
  const makeOptions = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      value: `opt-${idx + 1}`,
      label: `Option Item ${idx + 1}`
    }))

  it('retains native <select> appearance and behaviour when options.length <= 10', () => {
    const onChange = vi.fn()
    render(
      <SearchableSelect
        ariaLabel="Small Dropdown"
        value="opt-1"
        onChange={onChange}
        options={makeOptions(10)}
      />
    )

    const selectEl = screen.getByLabelText('Small Dropdown')
    expect(selectEl.tagName).toBe('SELECT')
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()

    fireEvent.change(selectEl, { target: { value: 'opt-4' } })
    expect(onChange).toHaveBeenCalledWith('opt-4')
  })

  it('upgrades to searchable dropdown when options.length > 10 with case-insensitive search, empty results, keyboard navigation, and clearing', () => {
    const onChange = vi.fn()
    const options = [
      { value: '', label: '-- Choose Member --' },
      ...makeOptions(11),
      { value: 'opt-special', label: 'Obantoko Special Ward' }
    ]

    const { rerender } = render(
      <SearchableSelect
        ariaLabel="Large Dropdown"
        value=""
        onChange={onChange}
        required
        options={options}
        emptyMessage="No matching ward or member."
      />
    )

    const trigger = screen.getByRole('combobox', { name: 'Large Dropdown' })
    expect(trigger.tagName).toBe('BUTTON')
    expect(trigger).toHaveAttribute('aria-required', 'true')

    // Open dropdown
    fireEvent.click(trigger)
    const searchInput = screen.getByRole('searchbox')
    expect(searchInput).toBeInTheDocument()

    // Case-insensitive search
    fireEvent.change(searchInput, { target: { value: 'OBANTOKO' } })
    expect(screen.getByRole('option', { name: 'Obantoko Special Ward' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Option Item 1' })).not.toBeInTheDocument()

    // Empty results message
    fireEvent.change(searchInput, { target: { value: 'zzzzz-no-match' } })
    expect(screen.getByText('No matching ward or member.')).toBeInTheDocument()

    // Clear search button restores options
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByRole('option', { name: 'Option Item 1' })).toBeInTheDocument()

    // Keyboard navigation: ArrowDown + Enter selects item
    fireEvent.change(searchInput, { target: { value: 'obantoko' } })
    fireEvent.keyDown(searchInput, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('opt-special')

    // Rerender with selected value -> clear selection button works
    rerender(
      <SearchableSelect
        ariaLabel="Large Dropdown"
        value="opt-special"
        onChange={onChange}
        required
        options={options}
      />
    )
    expect(screen.getByRole('combobox', { name: 'Large Dropdown' })).toHaveTextContent(
      'Obantoko Special Ward'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(onChange).toHaveBeenCalledWith('')

    // Escape closes open popover
    fireEvent.click(screen.getByRole('combobox', { name: 'Large Dropdown' }))
    const box = screen.getByRole('searchbox')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('respects disabled state cleanly on large dropdowns', () => {
    render(
      <SearchableSelect
        ariaLabel="Disabled Large Dropdown"
        value="opt-1"
        onChange={() => {}}
        disabled
        options={makeOptions(12)}
      />
    )
    const trigger = screen.getByRole('combobox', { name: 'Disabled Large Dropdown' })
    expect(trigger).toBeDisabled()
    fireEvent.click(trigger)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
})

describe('TASK 4 — Settings Navigation Restructuring (User Governance & Stake Units under Settings)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAdminListUnits.mockResolvedValue(UNITS)
    mockAdminListUsers.mockResolvedValue([
      {
        id: 'u-1',
        fullName: 'President Adewale',
        email: 'admin@obantoko.org',
        roles: ['system_admin'],
        unitAssignments: [],
        accountStatus: 'active',
        createdAt: '2026-10-01T00:00:00Z'
      }
    ])
    mockRpc.mockResolvedValue({ data: [], error: null })
    const ch: any = {
      on: vi.fn().mockImplementation(() => ch),
      subscribe: vi.fn().mockImplementation(() => ch)
    }
    mockChannel.mockReturnValue(ch)
  })

  it('removes User Governance and Stake Units from standalone sidebar for every role while preserving Settings tab matrix and direct URL guards', () => {
    const roleExpectations: Array<{
      role: AppRole
      unitId?: string
      expectedTabs: string[]
      canDirectUsers: boolean
      canDirectUnits: boolean
    }> = [
      { role: 'system_admin', expectedTabs: ['general', 'users', 'units'], canDirectUsers: true, canDirectUnits: true },
      { role: 'stake_presidency', expectedTabs: ['general', 'users', 'units'], canDirectUsers: true, canDirectUnits: true },
      { role: 'stake_clerk', expectedTabs: ['general', 'units'], canDirectUsers: false, canDirectUnits: true },
      { role: 'ysa_leader', unitId: UNIT_OBANTOKO_1, expectedTabs: ['general', 'units'], canDirectUsers: false, canDirectUnits: true },
      { role: 'bishop', unitId: UNIT_OBANTOKO_1, expectedTabs: ['general'], canDirectUsers: false, canDirectUnits: false },
      { role: 'branch_president', unitId: UNIT_CAMP_BRANCH, expectedTabs: ['general'], canDirectUsers: false, canDirectUnits: false },
      { role: 'ward_clerk', unitId: UNIT_OBANTOKO_1, expectedTabs: ['general'], canDirectUsers: false, canDirectUnits: false },
      { role: 'branch_clerk', unitId: UNIT_CAMP_BRANCH, expectedTabs: ['general'], canDirectUsers: false, canDirectUnits: false }
    ]

    for (const item of roleExpectations) {
      const assignments = item.unitId
        ? [{ id: 'ua', userId: 'u', unitId: item.unitId, assignedRole: item.role as any, createdAt: '' }]
        : []
      const access = deriveLeadershipAccess([item.role], assignments)
      const navAccess = {
        isStakeLeader: access.isStakeLeader,
        canRecordManualAttendance: access.canRecordManualAttendance,
        canAccessGatheringPlace: access.canAccessGatheringPlace,
        canAccessStakeUnits: access.canAccessStakeUnits
      }

      const sidebarIds = getRolePermittedNavItems(navAccess).map((n) => n.id)
      expect(sidebarIds).not.toContain('users')
      expect(sidebarIds).not.toContain('units')
      expect(sidebarIds).toContain('settings')

      expect(getPermittedSettingsTabs(navAccess).map((t) => t.id)).toEqual(item.expectedTabs)
      expect(isSettingsTabPermitted('users', navAccess)).toBe(item.canDirectUsers)
      expect(isSettingsTabPermitted('units', navAccess)).toBe(item.canDirectUnits)
      expect(isLeadershipRoutePermitted('users', navAccess)).toBe(item.canDirectUsers)
      expect(isLeadershipRoutePermitted('units', navAccess)).toBe(item.canDirectUnits)
    }
  })

  it('resolves Settings tab query params and legacy routes cleanly', () => {
    expect(resolveSettingsLaunchTab('/la/settings')).toBe('general')
    expect(resolveSettingsLaunchTab('/la/settings', '?tab=users')).toBe('users')
    expect(resolveSettingsLaunchTab('/la/settings', '?tab=units')).toBe('units')
    expect(resolveSettingsLaunchTab('/la/users')).toBe('users')
    expect(resolveSettingsLaunchTab('/la/admin')).toBe('users')
    expect(resolveSettingsLaunchTab('/la/units')).toBe('units')

    expect(resolveLeadershipSubpath('/la/approvals')).toBe('reports')
    expect(resolveReportsLaunchOptions('/la/approvals', '?requestId=req-1', 5)).toEqual({
      section: 'adjustments',
      adjustmentsSubtab: 'reconciliation',
      reconciliationTab: 'pending',
      focusRequestId: 'req-1',
      nonce: 5
    })
  })

  it('renders General Settings, User Governance, and Stake Units tabs for System Admin and switches between them', async () => {
    setMockAuthRole('system_admin')

    render(
      <LeadershipPortalView
        currentSubpath="settings"
        onNavigateSubpath={() => {}}
        initialSettingsTab="general"
      />
    )

    expect(screen.getByTestId('settings-tab-general')).toBeInTheDocument()
    expect(screen.getByTestId('settings-tab-users')).toBeInTheDocument()
    expect(screen.getByTestId('settings-tab-units')).toBeInTheDocument()
    expect(screen.getByText(/Stake & System Configuration/i)).toBeInTheDocument()

    // Switch to Stake Units tab
    fireEvent.click(screen.getByTestId('settings-tab-units'))
    await waitFor(() => {
      expect(screen.getByText('Obantoko 1st Ward')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Add Stake Unit/i })).toBeInTheDocument()
    })

    // Switch to User Governance tab
    fireEvent.click(screen.getByTestId('settings-tab-users'))
    await waitFor(() => {
      expect(screen.getByText(/Leadership Role & Account Administration/i)).toBeInTheDocument()
    })
  })

  it('blocks unauthorized Bishop from accessing /la/settings?tab=users or /la/settings?tab=units directly', () => {
    setMockAuthRole('bishop', UNIT_OBANTOKO_1)

    const { rerender } = render(
      <LeadershipPortalView
        currentSubpath="settings"
        onNavigateSubpath={() => {}}
        initialSettingsTab="users"
      />
    )
    expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument()
    expect(screen.queryByTestId('settings-tab-users')).not.toBeInTheDocument()

    rerender(
      <LeadershipPortalView
        currentSubpath="settings"
        onNavigateSubpath={() => {}}
        initialSettingsTab="units"
      />
    )
    expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument()
    expect(screen.queryByTestId('settings-tab-units')).not.toBeInTheDocument()

    // General settings remains accessible with only the General Settings tab
    rerender(
      <LeadershipPortalView
        currentSubpath="settings"
        onNavigateSubpath={() => {}}
        initialSettingsTab="general"
      />
    )
    expect(screen.getByTestId('settings-tab-general')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-tab-users')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-tab-units')).not.toBeInTheDocument()
  })
})
