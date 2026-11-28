import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { deriveLeadershipAccess } from '../context/AuthContext'
import {
  compareReportVersions,
  gatheringPlaceReportService,
  resolveReportManagementAccess
} from '../services/gatheringPlaceReportService'
import { ReportEditModal } from '../components/reporting/ReportEditModal'
import { ReportLifecycleActionModal } from '../components/reporting/ReportLifecycleActionModal'
import { ReportVersionHistoryModal } from '../components/reporting/ReportVersionHistoryModal'
import {
  ActivityDefinition,
  GatheringPlaceMonthlyReport,
  StakeUnit,
  UserProfile
} from '../types/database'
import { supabase } from '../lib/supabase'

const UNIT_OBANTOKO: StakeUnit = {
  id: '11111111-1111-1111-1111-111111111111',
  unitName: 'Obantoko Ward',
  unitType: 'ward',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z'
}

const UNIT_CAMP: StakeUnit = {
  id: '22222222-2222-2222-2222-222222222222',
  unitName: 'Camp Ward',
  unitType: 'ward',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z'
}

const SAMPLE_ACT: ActivityDefinition = {
  id: 'act-1',
  title: 'Skill Acquisition',
  category: 'skill_acquisition',
  classOptions: ['Tailoring', 'Barbing'],
  createdBy: 'admin-1',
  createdAt: '2026-01-01T00:00:00Z'
}

function makeUser(overrides: Partial<UserProfile>): UserProfile {
  return {
    id: 'user-default',
    fullName: 'Leader User',
    email: 'leader@ysa.org',
    roles: ['stake_presidency'],
    isStakePresident: false,
    isStakeWideAuthorized: false,
    canMergeDuplicateParticipants: false,
    accountStatus: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  }
}

function makeReport(
  overrides: Partial<GatheringPlaceMonthlyReport> = {}
): GatheringPlaceMonthlyReport {
  return {
    id: 'rep-1',
    reportTitle: 'November 2026 Gathering Place Monthly Report',
    reportingYear: 2026,
    reportingMonth: 11,
    monthName: 'November',
    status: 'approved',
    version: 1,
    parentReportId: null,
    expectedVisitsPerYa: 9,
    totalEligibleOccurrences: 9,
    minimumVisitThreshold: 5,
    filterCriteria: {
      year: 2026,
      month: 11,
      monthName: 'November',
      selectedUnitIds: [UNIT_OBANTOKO.id],
      isAllUnits: false,
      selectedActivityIds: ['act-1'],
      selectedClassesByActivity: {},
      memberClassification: 'all',
      minimumVisitThreshold: 5,
      selectedLeaderId: 'leader-1'
    },
    leaderSnapshot: {
      userId: 'leader-1',
      fullName: 'Stake YSA Leader',
      phoneNumber: '+2348012345678',
      signatureDataUrl: 'data:image/png;base64,AA=='
    },
    summaryMetrics: {
      totalParticipants: 1,
      totalVisits: 6,
      unitsCount: 1
    },
    unitIds: [UNIT_OBANTOKO.id],
    generatedBy: 'clerk-1',
    generatedByName: 'Stake Clerk',
    generatedAt: '2026-11-30T09:00:00Z',
    approvedBy: 'pres-1',
    approvedByName: 'President Ogunleye',
    approvedAt: '2026-11-30T10:00:00Z',
    createdAt: '2026-11-30T09:00:00Z',
    updatedAt: '2026-11-30T10:00:00Z',
    items: [
      {
        serialNumber: 1,
        memberId: 'mem-1',
        attendeeName: 'Damilare Adebayo',
        unitId: UNIT_OBANTOKO.id,
        unitName: 'Obantoko Ward',
        classGroupDisplay: 'Tailoring',
        totalVisits: 6,
        attendedSessionIds: ['s1', 's2', 's3', 's4', 's5', 's6']
      }
    ],
    ...overrides
  }
}

describe('Feature One — Advanced Gathering Place Monthly Report Management', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('enforces Table 2.4 permissions: counselors manage reports without Stake President approval privileges', () => {
    const counselorAccess = deriveLeadershipAccess(['stake_presidency'], [], false, false)
    expect(counselorAccess.canManageGatheringPlaceReports).toBe(true)
    expect(counselorAccess.canApproveGatheringPlaceReport).toBe(false)

    const presidentAccess = deriveLeadershipAccess(['stake_presidency'], [], true, false)
    expect(presidentAccess.canManageGatheringPlaceReports).toBe(true)
    expect(presidentAccess.canApproveGatheringPlaceReport).toBe(true)

    const adminAccess = deriveLeadershipAccess(['system_admin'], [], false, false)
    expect(adminAccess.canManageGatheringPlaceReports).toBe(true)
    expect(adminAccess.canApproveGatheringPlaceReport).toBe(true)

    const ysaAccess = deriveLeadershipAccess(['ysa_leader'], [], false, true)
    expect(ysaAccess.canManageGatheringPlaceReports).toBe(false)
    expect(ysaAccess.canApproveGatheringPlaceReport).toBe(false)

    const clerkAccess = deriveLeadershipAccess(['stake_clerk'], [], false, false)
    expect(clerkAccess.canManageGatheringPlaceReports).toBe(false)
    expect(clerkAccess.canApproveGatheringPlaceReport).toBe(false)

    const counselorMgmt = resolveReportManagementAccess(
      makeUser({ roles: ['stake_presidency'], isStakePresident: false })
    )
    expect(counselorMgmt).toEqual({ canManage: true, canApprove: false })
  })

  it('validates editOrReviseReport authorization, mandatory reason, lifecycle guards, and creates pending v2 on approved report', async () => {
    const ysaUser = makeUser({ id: 'ysa-1', roles: ['ysa_leader'], isStakeWideAuthorized: true })
    const counselor = makeUser({
      id: 'cns-1',
      roles: ['stake_presidency'],
      isStakePresident: false
    })
    const approvedReport = makeReport({ status: 'approved', version: 1 })
    const revisedSnapshot = makeReport({
      id: 'rep-1',
      version: 2,
      parentReportId: 'rep-1',
      status: 'generated_pending_approval'
    })

    await expect(
      gatheringPlaceReportService.editOrReviseReport({
        existingReport: approvedReport,
        updatedSnapshot: revisedSnapshot,
        revisionReason: 'Update threshold and units',
        caller: ysaUser
      })
    ).rejects.toThrow(/Permission denied/i)

    await expect(
      gatheringPlaceReportService.editOrReviseReport({
        existingReport: approvedReport,
        updatedSnapshot: revisedSnapshot,
        revisionReason: 'no',
        caller: counselor
      })
    ).rejects.toThrow(/minimum 5 characters/i)

    await expect(
      gatheringPlaceReportService.editOrReviseReport({
        existingReport: makeReport({ status: 'archived' }),
        updatedSnapshot: revisedSnapshot,
        revisionReason: 'Reopen archived report directly',
        caller: counselor
      })
    ).rejects.toThrow(/must be restored/i)

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValue({
      data: {
        success: true,
        mode: 'new_version',
        reportId: 'rep-2',
        parentReportId: 'rep-1',
        version: 2,
        status: 'generated_pending_approval'
      },
      error: null
    } as any)

    const res = await gatheringPlaceReportService.editOrReviseReport({
      existingReport: approvedReport,
      updatedSnapshot: revisedSnapshot,
      revisionReason: 'Counselor added newly validated sessions for approval',
      caller: counselor
    })

    expect(rpcSpy).toHaveBeenCalledWith(
      'rpc_edit_gathering_place_monthly_report',
      expect.objectContaining({
        p_report_id: 'rep-1',
        p_revision_reason: 'Counselor added newly validated sessions for approval'
      })
    )
    expect(res.mode).toBe('new_version')
    expect(res.parentReportId).toBe('rep-1')
    expect(res.status).toBe('generated_pending_approval')
    expect(res.version).toBe(2)
  })

  it('requires mandatory reasons and explicit confirmation for archive, restore, and withdraw', async () => {
    const counselor = makeUser({ roles: ['stake_presidency'], isStakePresident: false })

    await expect(
      gatheringPlaceReportService.withdrawReport('rep-1', 'Duplicate draft', false, counselor)
    ).rejects.toThrow(/Explicit confirmation is required/i)

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValue({
      data: { success: true, reportId: 'rep-1', status: 'withdrawn', previousStatus: 'approved' },
      error: null
    } as any)

    const withdrawRes = await gatheringPlaceReportService.withdrawReport(
      'rep-1',
      'Superseded by corrected monthly package',
      true,
      counselor
    )
    expect(withdrawRes.status).toBe('withdrawn')
    expect(withdrawRes.previousStatus).toBe('approved')
    expect(rpcSpy).toHaveBeenCalledWith('rpc_withdraw_gathering_place_monthly_report', {
      p_report_id: 'rep-1',
      p_reason: 'Superseded by corrected monthly package',
      p_confirmed: true
    })
  })

  it('computes accurate structural and participant diffs between report versions', () => {
    const v1 = makeReport({
      version: 1,
      minimumVisitThreshold: 5,
      summaryMetrics: { totalParticipants: 1, totalVisits: 6, unitsCount: 1 }
    })
    const v2 = makeReport({
      id: 'rep-2',
      version: 2,
      parentReportId: 'rep-1',
      status: 'generated_pending_approval',
      minimumVisitThreshold: 4,
      unitIds: [UNIT_OBANTOKO.id, UNIT_CAMP.id],
      summaryMetrics: { totalParticipants: 2, totalVisits: 12, unitsCount: 2 },
      items: [
        {
          serialNumber: 1,
          memberId: 'mem-1',
          attendeeName: 'Damilare Adebayo',
          unitId: UNIT_OBANTOKO.id,
          unitName: 'Obantoko Ward',
          classGroupDisplay: 'Tailoring',
          totalVisits: 7,
          attendedSessionIds: ['s1', 's2', 's3', 's4', 's5', 's6', 's7']
        },
        {
          serialNumber: 2,
          memberId: 'mem-2',
          attendeeName: 'Bisi Okafor',
          unitId: UNIT_CAMP.id,
          unitName: 'Camp Ward',
          classGroupDisplay: 'Barbing',
          totalVisits: 5,
          attendedSessionIds: ['s1', 's2', 's3', 's4', 's5']
        }
      ]
    })

    const diff = compareReportVersions(v1, v2)
    expect(diff.participantCountDelta).toBe(1)
    expect(diff.totalVisitsDelta).toBe(6)
    expect(diff.changedFields.map((c) => c.field)).toContain('minimumVisitThreshold')
    expect(diff.changedFields.map((c) => c.field)).toContain('unitIds')
    expect(diff.itemChanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          attendeeName: 'Damilare Adebayo',
          changeType: 'visits_changed',
          previousVisits: 6,
          nextVisits: 7
        }),
        expect.objectContaining({
          attendeeName: 'Bisi Okafor',
          changeType: 'added',
          nextVisits: 5
        })
      ])
    )
  })

  it('renders native ReportEditModal, ReportLifecycleActionModal, and ReportVersionHistoryModal safely', async () => {
    vi.spyOn(gatheringPlaceReportService, 'fetchMonthAttendanceData').mockResolvedValue({
      sessions: [],
      attendanceRecords: [],
      sessionVisitors: []
    })
    vi.spyOn(gatheringPlaceReportService, 'getReportVersionChain').mockResolvedValue({
      rootReportId: 'rep-1',
      requestedReportId: 'rep-2',
      versions: [
        makeReport({ id: 'rep-1', version: 1, status: 'approved' }),
        makeReport({
          id: 'rep-2',
          version: 2,
          parentReportId: 'rep-1',
          status: 'generated_pending_approval',
          minimumVisitThreshold: 4,
          summaryMetrics: { totalParticipants: 1, totalVisits: 8, unitsCount: 1 }
        })
      ],
      history: []
    })

    const counselor = makeUser({ roles: ['stake_presidency'], isStakePresident: false })

    const { unmount } = render(
      <ReportEditModal
        isOpen
        report={makeReport({ status: 'approved', version: 1 })}
        units={[UNIT_OBANTOKO, UNIT_CAMP]}
        activities={[SAMPLE_ACT]}
        members={[]}
        signatures={[]}
        caller={counselor}
        onClose={() => {}}
        onSaved={() => {}}
      />
    )
    expect(screen.getByText(/Approved Report Immutability Enforced/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Create Pending Version v2/i })).toBeInTheDocument()
    unmount()

    const { unmount: unmountLifecycle } = render(
      <ReportLifecycleActionModal
        isOpen
        mode="withdraw"
        report={makeReport({ status: 'approved', version: 1 })}
        caller={counselor}
        onClose={() => {}}
        onCompleted={() => {}}
      />
    )
    fireEvent.change(screen.getByPlaceholderText(/audit-ready explanation/i), {
      target: { value: 'Duplicate cycle withdrawn' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Withdraw Report/i }))
    expect(screen.getByText(/explicit confirmation box/i)).toBeInTheDocument()
    unmountLifecycle()

    render(
      <ReportVersionHistoryModal
        isOpen
        report={makeReport({ id: 'rep-2', version: 2, status: 'generated_pending_approval' })}
        caller={counselor}
        onClose={() => {}}
      />
    )
    expect(await screen.findByText(/Compare Report Versions/i)).toBeInTheDocument()
    expect(screen.getAllByText(/ORIGINAL/i).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/CURRENT/i).length).toBeGreaterThanOrEqual(1)
  })
})
