import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { deriveLeadershipAccess } from '../context/AuthContext'
import {
  gatheringPlaceReportService,
  normalizeReportItemsByUnit,
  calculateParticipantVisits
} from '../services/gatheringPlaceReportService'
import { GatheringPlaceReportDocument } from '../components/reporting/GatheringPlaceReportDocument'
import { buildIsolatedPrintHtml, waitForIframeAssets } from '../lib/exportUtils'
import {
  ActivitySession,
  AttendanceRecord,
  GatheringPlaceMonthlyReport,
  GatheringPlaceReportItem,
  GatheringPlaceReportLeaderSnapshot,
  MemberRecord,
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
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    }
  }
}))

describe('YSA AMS — Sub-Phases 1 & 2: Permissions, Fail-Closed YSA Scope, Print Isolation & Per-Unit Serials', () => {
  const units: StakeUnit[] = [
    { id: 'u-obantoko', unitName: 'Obantoko Ward', unitType: 'ward', isActive: true, createdAt: '' },
    { id: 'u-camp', unitName: 'Camp Ward', unitType: 'ward', isActive: true, createdAt: '' },
    { id: 'u-alabata', unitName: 'Alabata Branch', unitType: 'branch', isActive: true, createdAt: '' }
  ]

  const baseSignatory: GatheringPlaceReportLeaderSnapshot = {
    userId: 'ysa-signatory-1',
    fullName: 'Elder Tunde Adebayo',
    role: 'ysa_leader',
    phoneNumber: '+2348012345678',
    signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    signedAt: '2026-10-28T10:00:00Z'
  }

  const makeUser = (overrides: Partial<UserProfile>): UserProfile => ({
    id: 'user-default',
    fullName: 'Test Leader',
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

    mockRpc.mockImplementation((name: string, params: any) => {
      if (name === 'rpc_create_gathering_place_monthly_report') {
        return Promise.resolve({ data: 'new-report-id-999', error: null })
      }
      if (name === 'rpc_review_gathering_place_monthly_report') {
        return Promise.resolve({
          data: { success: true, status: 'approved', comment: params?.p_comment },
          error: null
        })
      }
      return Promise.resolve({ data: null, error: null })
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'gathering_place_monthly_reports') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'rep-pending-ysa',
                report_title: 'October Pending Report',
                reporting_year: 2026,
                reporting_month: 10,
                month_name: 'October',
                status: 'generated_pending_approval',
                version: 1,
                expected_visits_per_ya: 4,
                total_eligible_occurrences: 4,
                minimum_visit_threshold: 1,
                filter_criteria: {},
                leader_snapshot: baseSignatory,
                summary_metrics: { totalParticipants: 2, totalVisits: 6, unitBreakdown: {} },
                unit_ids: ['u-obantoko'],
                generated_by: 'ysa-1',
                generated_at: '2026-10-29T09:00:00Z',
                created_at: '2026-10-29T09:00:00Z',
                updated_at: '2026-10-29T09:00:00Z'
              },
              {
                id: 'rep-approved-camp',
                report_title: 'October Approved Camp Report',
                reporting_year: 2026,
                reporting_month: 10,
                month_name: 'October',
                status: 'approved',
                version: 1,
                expected_visits_per_ya: 4,
                total_eligible_occurrences: 4,
                minimum_visit_threshold: 1,
                filter_criteria: {},
                leader_snapshot: baseSignatory,
                summary_metrics: { totalParticipants: 1, totalVisits: 3, unitBreakdown: {} },
                unit_ids: ['u-camp'],
                generated_by: 'president-1',
                generated_at: '2026-10-29T10:00:00Z',
                created_at: '2026-10-29T10:00:00Z',
                updated_at: '2026-10-29T10:00:00Z'
              }
            ],
            error: null
          })
        }
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [], error: null })
      }
    })
  })

  describe('1. Requirement 1 & Directive 2: YSA Leader Permissions & Fail-Closed Scope', () => {
    it('fails closed when a ysa_leader has no unit assignments and no explicit stake-wide authorization', async () => {
      const unassignedYsaAccess = deriveLeadershipAccess(['ysa_leader'], [], false, false)

      expect(unassignedYsaAccess.isStakeWideAuthorizedYsaLeader).toBe(false)
      expect(unassignedYsaAccess.hasStakeWideReadAccess).toBe(false)
      expect(unassignedYsaAccess.canGenerateGatheringPlaceReport).toBe(false)
      expect(unassignedYsaAccess.canApproveGatheringPlaceReport).toBe(false)
      expect(unassignedYsaAccess.canInitiateAttendanceCorrection).toBe(false)
      expect(unassignedYsaAccess.canAccessIndividualAnalytics).toBe(false)
      expect(unassignedYsaAccess.reportUnitFilter).toEqual([])

      const unassignedCaller = makeUser({ id: 'ysa-unassigned', roles: ['ysa_leader'] })
      const visibleReports = await gatheringPlaceReportService.listReports(unassignedCaller)
      expect(visibleReports).toEqual([])
    })

    it('restricts unit-assigned ysa_leader exclusively to assigned units while keeping approval forbidden', () => {
      const unitYsaAccess = deriveLeadershipAccess(
        ['ysa_leader'],
        [{ id: 'ua-1', userId: 'ysa-unit', unitId: 'u-obantoko', assignedRole: 'ysa_leader', createdAt: '' }],
        false,
        false
      )

      expect(unitYsaAccess.canGenerateGatheringPlaceReport).toBe(true)
      expect(unitYsaAccess.canApproveGatheringPlaceReport).toBe(false)
      expect(unitYsaAccess.hasStakeWideReadAccess).toBe(false)
      expect(unitYsaAccess.reportUnitFilter).toEqual(['u-obantoko'])
    })

    it('grants stake-wide generation only with explicit authorization while blocking self-approval', async () => {
      const stakeYsaAccess = deriveLeadershipAccess(['ysa_leader'], [], false, true)
      expect(stakeYsaAccess.isStakeWideAuthorizedYsaLeader).toBe(true)
      expect(stakeYsaAccess.hasStakeWideReadAccess).toBe(true)
      expect(stakeYsaAccess.canGenerateGatheringPlaceReport).toBe(true)
      expect(stakeYsaAccess.canApproveGatheringPlaceReport).toBe(false)

      const stakeYsa = makeUser({
        id: 'ysa-stake',
        roles: ['ysa_leader'],
        isStakeWideAuthorized: true
      })

      const draftReport: GatheringPlaceMonthlyReport = {
        id: 'draft-1',
        reportTitle: 'November 2026 Gathering Place Report',
        reportingYear: 2026,
        reportingMonth: 11,
        monthName: 'November',
        status: 'generated_pending_approval',
        version: 1,
        expectedVisitsPerYa: 4,
        totalEligibleOccurrences: 4,
        minimumVisitThreshold: 1,
        filterCriteria: {
          year: 2026,
          month: 11,
          monthName: 'November',
          selectedUnitIds: ['u-obantoko'],
          isAllUnits: false,
          selectedActivityIds: ['all'],
          selectedClassesByActivity: {},
          specificPeriod: 'full_month',
          memberClassification: 'all',
          minimumVisitThreshold: 1,
          selectedLeaderId: 'ysa-signatory-1'
        },
        leaderSnapshot: baseSignatory,
        summaryMetrics: { totalParticipants: 0, totalVisits: 0, unitsCount: 1, unitBreakdown: {} },
        unitIds: ['u-obantoko'],
        items: [],
        generatedBy: 'ysa-stake',
        generatedAt: '2026-11-27T12:00:00Z',
        hasPendingRevision: false,
        createdAt: '',
        updatedAt: ''
      }

      const persisted = await gatheringPlaceReportService.createReport(draftReport, stakeYsa)
      expect(persisted.id).toBe('new-report-id-999')
      expect(mockRpc).toHaveBeenCalledWith(
        'rpc_create_gathering_place_monthly_report',
        expect.objectContaining({
          p_parent_report_id: null,
          p_unit_ids: ['u-obantoko']
        })
      )

      // YSA leader must NEVER approve their own report
      await expect(
        gatheringPlaceReportService.reviewReport('new-report-id-999', 'approve', 'Self ok', stakeYsa)
      ).rejects.toThrow(/Permission denied/i)
    })

    it('rejects signatories outside stake_presidency and ysa_leader (does not equate clerk/admin generator with signatory)', async () => {
      const stakeClerk = makeUser({ id: 'clerk-1', roles: ['stake_clerk'] })
      const clerkAsSignatory: GatheringPlaceReportLeaderSnapshot = {
        userId: 'clerk-1',
        fullName: 'Stake Clerk',
        role: 'stake_clerk',
        phoneNumber: '+2348000000001',
        signatureDataUrl: ''
      }

      const reportWithInvalidSignatory: GatheringPlaceMonthlyReport = {
        id: '',
        reportTitle: 'Bad Signatory Test',
        reportingYear: 2026,
        reportingMonth: 11,
        monthName: 'November',
        status: 'generated_pending_approval',
        version: 1,
        expectedVisitsPerYa: 4,
        totalEligibleOccurrences: 4,
        minimumVisitThreshold: 1,
        filterCriteria: {
          year: 2026,
          month: 11,
          monthName: 'November',
          selectedUnitIds: ['u-obantoko'],
          isAllUnits: false,
          selectedActivityIds: ['all'],
          selectedClassesByActivity: {},
          specificPeriod: 'full_month',
          memberClassification: 'all',
          minimumVisitThreshold: 1,
          selectedLeaderId: 'ysa-signatory-1'
        },
        leaderSnapshot: clerkAsSignatory,
        summaryMetrics: { totalParticipants: 0, totalVisits: 0, unitsCount: 1, unitBreakdown: {} },
        unitIds: ['u-obantoko'],
        items: [],
        generatedBy: 'clerk-1',
        generatedAt: '2026-11-27T12:00:00Z',
        hasPendingRevision: false,
        createdAt: '',
        updatedAt: ''
      }

      await expect(
        gatheringPlaceReportService.createReport(reportWithInvalidSignatory, stakeClerk)
      ).rejects.toThrow(/Invalid signatory|Stake Presidency or Stake YSA Leader/i)
    })

    it('hides pending reports from unit leaders while letting approved snapshots remain immutable on revision', async () => {
      const obantokoBishop = makeUser({
        id: 'bishop-obantoko',
        roles: ['bishop'],
        unitAssignments: [
          { id: 'ua-2', userId: 'bishop-obantoko', unitId: 'u-obantoko', assignedRole: 'bishop', createdAt: '' }
        ]
      })

      // listReports sees pending report in mock response for u-obantoko, service filters out non-approved and other units
      const bishopVisible = await gatheringPlaceReportService.listReports(obantokoBishop)
      expect(bishopVisible).toEqual([])

      // Approved report cannot be mutated in place via regenerateReport
      const stakePresident = makeUser({
        id: 'president-1',
        roles: ['stake_presidency'],
        isStakePresident: true
      })

      const approvedSnapshot: GatheringPlaceMonthlyReport = {
        id: 'rep-approved-v1',
        reportTitle: 'October Approved Report',
        reportingYear: 2026,
        reportingMonth: 10,
        monthName: 'October',
        status: 'approved',
        version: 1,
        expectedVisitsPerYa: 4,
        totalEligibleOccurrences: 4,
        minimumVisitThreshold: 1,
        filterCriteria: {
          year: 2026,
          month: 10,
          monthName: 'October',
          selectedUnitIds: ['u-obantoko'],
          isAllUnits: false,
          selectedActivityIds: ['all'],
          selectedClassesByActivity: {},
          specificPeriod: 'full_month',
          memberClassification: 'all',
          minimumVisitThreshold: 1,
          selectedLeaderId: 'ysa-signatory-1'
        },
        leaderSnapshot: baseSignatory,
        summaryMetrics: { totalParticipants: 1, totalVisits: 4, unitsCount: 1, unitBreakdown: {} },
        unitIds: ['u-obantoko'],
        items: [],
        generatedBy: 'president-1',
        generatedAt: '2026-10-29T10:00:00Z',
        hasPendingRevision: true,
        createdAt: '',
        updatedAt: ''
      }

      await expect(
        gatheringPlaceReportService.regenerateReport(approvedSnapshot, approvedSnapshot, stakePresident)
      ).rejects.toThrow(/immutable historical snapshots/i)

      // Instead, creating a revised version passes p_parent_report_id and increments version
      const revisionDraft = gatheringPlaceReportService.buildReportSnapshot({
        year: 2026,
        month: 10,
        monthName: 'October',
        units,
        activities: [],
        sessions: [],
        attendanceRecords: [],
        sessionVisitors: [],
        members: [],
        criteria: approvedSnapshot.filterCriteria,
        selectedLeader: baseSignatory,
        generatedBy: stakePresident,
        existingVersion: approvedSnapshot.version,
        parentReportId: approvedSnapshot.id
      })
      expect(revisionDraft.version).toBe(2)
      expect(revisionDraft.parentReportId).toBe('rep-approved-v1')

      await gatheringPlaceReportService.createReport(revisionDraft, stakePresident)
      expect(mockRpc).toHaveBeenCalledWith(
        'rpc_create_gathering_place_monthly_report',
        expect.objectContaining({
          p_parent_report_id: 'rep-approved-v1'
        })
      )
    })
  })

  describe('2. Requirement 3: Per-Unit Serial Number Restarts Across Preview, Print & Exports', () => {
    const unorderedItems: GatheringPlaceReportItem[] = [
      { id: '1', serialNumber: 99, memberId: 'm-3', attendeeName: 'Chidi Obi', unitId: 'u-obantoko', unitName: 'Obantoko Ward', classGroupDisplay: 'Catering (2 visits)', totalVisits: 2 },
      { id: '2', serialNumber: 98, memberId: 'm-1', attendeeName: 'Amina Bello', unitId: 'u-obantoko', unitName: 'Obantoko Ward', classGroupDisplay: 'Digital Skills (4 visits)', totalVisits: 4 },
      { id: '3', serialNumber: 97, memberId: 'm-2', attendeeName: 'Bola Ade', unitId: 'u-obantoko', unitName: 'Obantoko Ward', classGroupDisplay: 'Tailoring (3 visits)', totalVisits: 3 },
      { id: '4', serialNumber: 96, memberId: 'm-5', attendeeName: 'Efe Musa', unitId: 'u-camp', unitName: 'Camp Ward', classGroupDisplay: 'Digital Skills (1 visit)', totalVisits: 1 },
      { id: '5', serialNumber: 95, memberId: 'm-4', attendeeName: 'Damilola Salami', unitId: 'u-camp', unitName: 'Camp Ward', classGroupDisplay: 'Catering (5 visits)', totalVisits: 5 },
      { id: '6', serialNumber: 94, memberId: 'm-7', attendeeName: 'Grace Ojo', unitId: 'u-alabata', unitName: 'Alabata Branch', classGroupDisplay: 'Tailoring (2 visits)', totalVisits: 2 },
      { id: '7', serialNumber: 93, memberId: 'm-6', attendeeName: 'Femi Alabi', unitId: 'u-alabata', unitName: 'Alabata Branch', classGroupDisplay: 'Digital Skills (3 visits)', totalVisits: 3 }
    ]

    it('restarts S/N deterministically at 1 for each unit (alphabetical by unit & participant) without altering totals', () => {
      const normalized = normalizeReportItemsByUnit(unorderedItems)

      expect(normalized.map((i) => ({ unit: i.unitName, sn: i.serialNumber, name: i.attendeeName, visits: i.totalVisits }))).toEqual([
        { unit: 'Alabata Branch', sn: 1, name: 'Femi Alabi', visits: 3 },
        { unit: 'Alabata Branch', sn: 2, name: 'Grace Ojo', visits: 2 },
        { unit: 'Camp Ward', sn: 1, name: 'Damilola Salami', visits: 5 },
        { unit: 'Camp Ward', sn: 2, name: 'Efe Musa', visits: 1 },
        { unit: 'Obantoko Ward', sn: 1, name: 'Amina Bello', visits: 4 },
        { unit: 'Obantoko Ward', sn: 2, name: 'Bola Ade', visits: 3 },
        { unit: 'Obantoko Ward', sn: 3, name: 'Chidi Obi', visits: 2 }
      ])

      const totalVisitsBefore = unorderedItems.reduce((acc, i) => acc + i.totalVisits, 0)
      const totalVisitsAfter = normalized.reduce((acc, i) => acc + i.totalVisits, 0)
      expect(totalVisitsAfter).toBe(totalVisitsBefore)

      // Single-unit list also starts cleanly at 1
      const singleUnit = normalizeReportItemsByUnit(
        unorderedItems.filter((i) => i.unitId === 'u-camp')
      )
      expect(singleUnit.map((i) => i.serialNumber)).toEqual([1, 2])
    })

    it('calculateParticipantVisits outputs per-unit restarted S/N in all-units and single-unit runs', () => {
      const sessions: ActivitySession[] = [
        {
          id: 's-1',
          activityId: 'act-1',
          activityTitle: 'Gathering Place',
          activityCategory: 'gathering_place',
          sessionTitle: 'Week 1',
          sessionDate: '2026-10-03',
          startTime: '10:00',
          timezone: 'Africa/Lagos',
          status: 'closed',
          maxTerminals: 1,
          visitorRegistrationEnabled: true,
          classOptions: ['Tailoring', 'Digital Skills'],
          createdAt: ''
        }
      ]
      const members: MemberRecord[] = [
        { id: 'm-1', fullName: 'Zainab Ade', homeUnitId: 'u-obantoko', isActive: true, createdAt: '' },
        { id: 'm-2', fullName: 'Aaron Okafor', homeUnitId: 'u-obantoko', isActive: true, createdAt: '' },
        { id: 'm-3', fullName: 'Kemi Balogun', homeUnitId: 'u-camp', isActive: true, createdAt: '' }
      ]
      const records: AttendanceRecord[] = [
        { id: 'a-1', sessionId: 's-1', memberId: 'm-1', attendeeName: 'Zainab Ade', isNonMember: false, unitId: 'u-obantoko', unitName: 'Obantoko Ward', selectedClass: 'Tailoring', checkInTime: '2026-10-03T10:05:00Z' },
        { id: 'a-2', sessionId: 's-1', memberId: 'm-2', attendeeName: 'Aaron Okafor', isNonMember: false, unitId: 'u-obantoko', unitName: 'Obantoko Ward', selectedClass: 'Digital Skills', checkInTime: '2026-10-03T10:06:00Z' },
        { id: 'a-3', sessionId: 's-1', memberId: 'm-3', attendeeName: 'Kemi Balogun', isNonMember: false, unitId: 'u-camp', unitName: 'Camp Ward', selectedClass: 'Tailoring', checkInTime: '2026-10-03T10:07:00Z' }
      ]

      const items = calculateParticipantVisits({
        eligibleSessions: sessions,
        attendanceRecords: records,
        selectedUnitIds: [],
        isAllUnits: true,
        units,
        members,
        minimumVisitThreshold: 1
      })

      expect(items.map((i) => [i.unitName, i.serialNumber, i.attendeeName])).toEqual([
        ['Camp Ward', 1, 'Kemi Balogun'],
        ['Obantoko Ward', 1, 'Aaron Okafor'],
        ['Obantoko Ward', 2, 'Zainab Ade']
      ])
    })

    it('renders unit section headers and restarted S/N inside GatheringPlaceReportDocument', () => {
      const normalized = normalizeReportItemsByUnit(unorderedItems)
      const report: GatheringPlaceMonthlyReport = {
        id: 'rep-multi',
        reportTitle: 'October 2026 Multi-Unit Report',
        reportingYear: 2026,
        reportingMonth: 10,
        monthName: 'October',
        status: 'approved',
        version: 2,
        expectedVisitsPerYa: 5,
        totalEligibleOccurrences: 5,
        minimumVisitThreshold: 1,
        filterCriteria: {
          year: 2026,
          month: 10,
          monthName: 'October',
          selectedUnitIds: units.map((u) => u.id),
          isAllUnits: true,
          selectedActivityIds: ['all'],
          selectedClassesByActivity: {},
          specificPeriod: 'full_month',
          memberClassification: 'all',
          minimumVisitThreshold: 1,
          selectedLeaderId: 'ysa-signatory-1'
        },
        leaderSnapshot: baseSignatory,
        summaryMetrics: { totalParticipants: normalized.length, totalVisits: 20, unitsCount: 3, unitBreakdown: {} },
        unitIds: units.map((u) => u.id),
        items: normalized,
        generatedBy: 'president-1',
        generatedAt: '2026-10-29T10:00:00Z',
        hasPendingRevision: false,
        createdAt: '',
        updatedAt: ''
      }

      render(<GatheringPlaceReportDocument report={report} />)

      expect(screen.getByText(/Alabata Branch \(2 Participants\)/i)).toBeTruthy()
      expect(screen.getByText(/Camp Ward \(2 Participants\)/i)).toBeTruthy()
      expect(screen.getByText(/Obantoko Ward \(3 Participants\)/i)).toBeTruthy()
      expect(screen.getByText(/Version v2/i)).toBeTruthy()

      const rows = Array.from(document.querySelectorAll('#gathering-place-report-document tbody tr.gp-doc-row'))
      expect(rows).toHaveLength(7)
      const rowSummary = rows.map((tr) => {
        const cells = tr.querySelectorAll('td')
        return [cells[0]?.textContent?.trim(), cells[1]?.textContent?.trim(), cells[2]?.textContent?.trim()]
      })
      expect(rowSummary).toEqual([
        ['1', 'Femi Alabi', 'Alabata Branch'],
        ['2', 'Grace Ojo', 'Alabata Branch'],
        ['1', 'Damilola Salami', 'Camp Ward'],
        ['2', 'Efe Musa', 'Camp Ward'],
        ['1', 'Amina Bello', 'Obantoko Ward'],
        ['2', 'Bola Ade', 'Obantoko Ward'],
        ['3', 'Chidi Obi', 'Obantoko Ward']
      ])
    })
  })

  describe('3. Requirement 2: Consistent Self-Contained Landscape Isolated Print Output Across Users', () => {
    it('produces identical landscape A4 self-contained HTML across dark/light host wrappers and preserves E-signature', async () => {
      const report: GatheringPlaceMonthlyReport = {
        id: 'rep-print-1',
        reportTitle: 'October Print Fidelity Test',
        reportingYear: 2026,
        reportingMonth: 10,
        monthName: 'October',
        status: 'approved',
        version: 1,
        expectedVisitsPerYa: 4,
        totalEligibleOccurrences: 4,
        minimumVisitThreshold: 1,
        filterCriteria: {
          year: 2026,
          month: 10,
          monthName: 'October',
          selectedUnitIds: ['u-obantoko'],
          isAllUnits: false,
          selectedActivityIds: ['all'],
          selectedClassesByActivity: {},
          specificPeriod: 'full_month',
          memberClassification: 'all',
          minimumVisitThreshold: 1,
          selectedLeaderId: 'ysa-signatory-1'
        },
        leaderSnapshot: baseSignatory,
        summaryMetrics: { totalParticipants: 1, totalVisits: 4, unitsCount: 1, unitBreakdown: {} },
        unitIds: ['u-obantoko'],
        items: [
          {
            id: 'item-1',
            serialNumber: 1,
            memberId: 'm-1',
            attendeeName: 'Amina Bello',
            unitId: 'u-obantoko',
            unitName: 'Obantoko Ward',
            classGroupDisplay: 'Digital Skills (4 visits)',
            totalVisits: 4
          }
        ],
        generatedBy: 'ysa-1',
        generatedAt: '2026-10-29T10:00:00Z',
        hasPendingRevision: false,
        createdAt: '',
        updatedAt: ''
      }

      // Render under dark theme portal chrome vs clean wrapper (simulating two different user sessions/browsers)
      const viewDark = render(
        <div className="dark bg-slate-950 w-[375px]">
          <nav className="no-print">Portal Sidebar Chrome</nav>
          <GatheringPlaceReportDocument report={report} />
        </div>
      )
      const docElA = viewDark.container.querySelector('#gathering-place-report-document') as HTMLElement
      // Inject a mock interactive button inside target clone check to confirm buildIsolatedPrintHtml strips buttons
      const strayBtn = document.createElement('button')
      strayBtn.textContent = 'Remove Row'
      docElA.appendChild(strayBtn)
      const htmlA = buildIsolatedPrintHtml(docElA, 'Print Test', 'https://ysaams.vercel.app/')
      viewDark.unmount()

      const viewLight = render(
        <div className="light bg-white w-[1440px]">
          <GatheringPlaceReportDocument report={report} />
        </div>
      )
      const docElB = viewLight.container.querySelector('#gathering-place-report-document') as HTMLElement
      const htmlB = buildIsolatedPrintHtml(docElB, 'Print Test', 'https://ysaams.vercel.app/')
      viewLight.unmount()

      // Byte-for-byte identical output across dark/mobile vs light/desktop sessions
      expect(htmlA).toBe(htmlB)
      expect(htmlA).toContain('size: A4 landscape;')
      expect(htmlA).toContain('counter(page)')
      expect(htmlA).toContain('counter(pages)')
      expect(htmlA).toContain('page-break-after: avoid')
      expect(htmlA).toContain('data:image/png;base64')
      expect(htmlA).not.toContain('Portal Sidebar Chrome')
      expect(htmlA).not.toContain('Remove Row')

      // Asset waiter resolves cleanly on parsed HTML document
      const parser = new DOMParser()
      const parsedDoc = parser.parseFromString(htmlA, 'text/html')
      await expect(waitForIframeAssets(parsedDoc, 500)).resolves.toBeUndefined()
    })
  })
})
