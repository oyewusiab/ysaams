import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import {
  participantDuplicateService,
  invalidateReconciliationCache
} from '../services/participantDuplicateService'
import {
  computeIndividualParticipationAnalytics,
  invalidateIndividualAnalyticsCache,
  type AnalyticsFilterCriteria
} from '../services/individualAnalyticsService'
import {
  gatheringPlaceReportService,
  invalidateGatheringPlaceCache
} from '../services/gatheringPlaceReportService'
import {
  attendanceAdjustmentService,
  invalidateAdjustmentsCache
} from '../services/attendanceAdjustmentService'
import {
  attendanceCorrectionService,
  invalidateCorrectionsCache
} from '../services/attendanceCorrectionService'
import { reportService } from '../services/reportService'
import { ReportingWorkspace } from '../components/reporting/ReportingWorkspace'
import type {
  StakeUnit,
  MemberRecord,
  ActivityDefinition,
  ActivitySession,
  AttendanceRecord,
  SessionVisitor,
  UserProfile
} from '../types/database'

const mockSystemAdminUser: UserProfile = {
  id: 'admin-1',
  fullName: 'Adebayo Oyewusi',
  email: 'oyewusi@example.org',
  phoneNumber: '08030000001',
  roles: ['system_admin'],
  unitId: 'unit-1',
  accountStatus: 'active',
  createdAt: '2026-01-01T00:00:00Z'
}

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: mockSystemAdminUser,
    isAuthenticated: true,
    isLoading: false,
    isStakeLeader: true,
    isUnitLeader: false,
    hasStakeWideReadAccess: true,
    assignedUnitIds: [],
    reportUnitFilter: null,
    canGenerateGatheringPlaceReport: true,
    canManageGatheringPlaceReports: true,
    canApproveGatheringPlaceReport: true,
    canAccessGatheringPlace: true,
    canInitiateAttendanceAdjustment: true,
    canApproveAttendanceAdjustment: true,
    canInitiateAttendanceCorrection: true,
    canOverrideAttendanceCorrection: true,
    canAccessIndividualAnalytics: true,
    analyticsUnitFilter: null,
    canIdentifyDuplicateParticipants: true,
    canMergeDuplicateParticipants: true,
    canReverseParticipantMerge: true,
    duplicateReconciliationUnitFilter: null
  })
}))

function createTestDataset(memberCount = 200, visitorCount = 60) {
  const units: StakeUnit[] = Array.from({ length: 8 }, (_, i) => ({
    id: `unit-${i + 1}`,
    unitName: `Obantoko Ward ${i + 1}`,
    unitType: i < 6 ? 'ward' : 'branch',
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z'
  }))

  const firstNames = [
    'Oluwaseun', 'Adebayo', 'Chidinma', 'Temitope', 'Ayomide', 'Oluwatobiloba',
    'Folake', 'Babatunde', 'Kehinde', 'Taiwo', 'Ifeanyi', 'Ngozi', 'Damilola',
    'Bolaji', 'Funmilayo', 'Adedayo', 'Oluwafemi', 'Titilayo', 'Opeyemi', 'Bukola'
  ]
  const middleNames = ['Daniel', 'Grace', 'Peace', 'Victor', 'Mercy', 'Joshua', 'Faith', 'David']
  const lastNames = [
    'Oyewusi', 'Adeyemi', 'Ogunleye', 'Akinwale', 'Oladipo', 'Babalola',
    'Ojo', 'Afolabi', 'Ajayi', 'Okonkwo', 'Eze', 'Nwosu', 'Balogun', 'Fashola'
  ]

  const members: MemberRecord[] = []
  for (let i = 0; i < memberCount; i++) {
    const fn = firstNames[i % firstNames.length]
    const mn = middleNames[Math.floor(i / 20) % middleNames.length]
    const ln = lastNames[Math.floor(i / 14) % lastNames.length]
    const unit = units[i % units.length]
    const suffix = i >= 20 ? ` ${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}` : ''
    members.push({
      id: `mem-${i + 1}`,
      memberNumber: `M-${10000 + i}`,
      fullName: `${fn} ${mn}${suffix} ${ln}`,
      preferredName: i % 5 === 0 ? fn : undefined,
      gender: i % 2 === 0 ? 'male' : 'female',
      homeUnitId: unit.id,
      homeUnitName: unit.unitName,
      phoneNumber: `0803${String(1000000 + i).slice(-7)}`,
      email: `member${i + 1}@example.org`,
      membershipClassification: 'member',
      isActive: true,
      isMerged: false,
      createdAt: '2026-01-01T00:00:00Z'
    })
  }

  // Plant intentional duplicates (rearranged tokens, spelling variant, member/visitor match)
  members[1] = {
    ...members[0],
    id: 'mem-2',
    fullName: `${lastNames[0]} ${firstNames[0]} ${middleNames[0]}`,
    phoneNumber: '08099990001',
    email: 'rearranged@example.org'
  }
  members[3] = {
    ...members[2],
    id: 'mem-4',
    fullName: members[2].fullName.replace('Chidinma', 'Chidimma'),
    phoneNumber: '08099990002',
    email: 'spelling@example.org'
  }

  const activities: ActivityDefinition[] = [
    {
      id: 'act-1',
      title: 'Institute Class',
      category: 'spiritual',
      classOptions: [],
      createdBy: 'admin-1',
      createdAt: '2026-01-01T00:00:00Z'
    },
    {
      id: 'act-2',
      title: 'Skill Acquisition',
      category: 'skill_acquisition',
      classOptions: ['Web Development', 'Catering', 'Digital Marketing'],
      createdBy: 'admin-1',
      createdAt: '2026-01-01T00:00:00Z'
    }
  ]

  const sessions: ActivitySession[] = Array.from({ length: 48 }, (_, i) => {
    const act = activities[i % activities.length]
    const month = (i % 6) + 6
    const day = ((i * 3) % 28) + 1
    const dateStr = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return {
      id: `sess-${i + 1}`,
      activityId: act.id,
      activityTitle: act.title,
      activityCategory: act.category,
      sessionTitle: `${act.title} Session ${i + 1}`,
      sessionDate: dateStr,
      startTime: '10:00',
      scheduledEndTime: '12:00',
      status: 'closed',
      maxTerminals: 2,
      timezone: 'Africa/Lagos',
      visitorRegistrationEnabled: true,
      createdAt: dateStr
    }
  })

  const sessionVisitors: SessionVisitor[] = []
  for (let i = 0; i < visitorCount; i++) {
    const fn = firstNames[(i * 7) % firstNames.length]
    const ln = lastNames[(i * 11) % lastNames.length]
    const unit = units[i % units.length]
    const sess = sessions[i % sessions.length]
    sessionVisitors.push({
      id: `vis-${i + 1}`,
      sessionId: sess.id,
      fullName: i === 0 ? members[4].fullName : `${fn} Visitor${i} ${ln}`,
      contactPhone: i === 0 ? (members[4].phoneNumber ?? undefined) : `0814${String(2000000 + i).slice(-7)}`,
      isChurchMember: false,
      invitingUnitId: unit.id,
      selectedClass: 'Digital Marketing',
      isVoided: false,
      createdAt: `${sess.sessionDate}T10:15:00Z`
    })
  }

  const attendanceRecords: AttendanceRecord[] = []
  for (let i = 0; i < 1200; i++) {
    const sess = sessions[i % sessions.length]
    const m = members[i % members.length]
    attendanceRecords.push({
      id: `att-${i + 1}`,
      sessionId: sess.id,
      memberId: m.id,
      attendeeName: m.fullName,
      isNonMember: false,
      unitId: m.homeUnitId,
      selectedClass: i % 2 === 0 ? 'Web Development' : 'Catering',
      additionalClasses: i % 10 === 0 ? ['Digital Marketing'] : null,
      checkInTime: `${sess.sessionDate}T10:05:00Z`,
      isVoided: false
    })
  }

  return { units, members, sessionVisitors, activities, sessions, attendanceRecords }
}

describe('YSA AMS Reporting & Reconciliation Performance Optimization Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    invalidateReconciliationCache()
    invalidateGatheringPlaceCache()
    invalidateIndividualAnalyticsCache()
    invalidateAdjustmentsCache()
    invalidateCorrectionsCache()
  })

  it('accelerates duplicate detection with precomputed descriptors, multiset bounds, and memoization while preserving 100% detection accuracy', () => {
    const data = createTestDataset(300, 100)

    const summaries = participantDuplicateService.buildParticipantIdentitySummaries({
      members: data.members,
      attendanceRecords: data.attendanceRecords,
      sessionVisitors: data.sessionVisitors,
      sessions: data.sessions,
      units: data.units,
      reports: [],
      canViewVerifiedContact: true
    })

    const tCold0 = performance.now()
    const suggestionsCold = participantDuplicateService.detectDuplicateParticipants({
      participants: summaries,
      unitScopeIds: null,
      existingCases: [],
      minimumConfidenceScore: 55
    })
    const coldMs = performance.now() - tCold0

    const tWarm0 = performance.now()
    const suggestionsWarm = participantDuplicateService.detectDuplicateParticipants({
      participants: summaries,
      unitScopeIds: null,
      existingCases: [],
      minimumConfidenceScore: 55
    })
    const warmMs = performance.now() - tWarm0

    // Verify rearranged tokens, spelling variants, and member/visitor pairs are all detected
    expect(
      suggestionsCold.some((s) => s.reasons.some((r) => r.code === 'NAME_TOKEN_REARRANGEMENT'))
    ).toBe(true)
    expect(
      suggestionsCold.some((s) => s.reasons.some((r) => r.code === 'NAME_SPELLING_SIMILARITY'))
    ).toBe(true)
    expect(
      suggestionsCold.some((s) => s.reasons.some((r) => r.code === 'MEMBER_VISITOR_PAIR'))
    ).toBe(true)

    // Warm memoized call must be identical and instantaneous (< 5ms)
    expect(suggestionsWarm).toEqual(suggestionsCold)
    expect(coldMs).toBeLessThan(800)
    expect(warmMs).toBeLessThan(5)
  })

  it('precomputes per-unit session eligibility and cached month labels in computeIndividualParticipationAnalytics', () => {
    const data = createTestDataset(300, 100)
    const criteria: AnalyticsFilterCriteria = {
      startDate: '2026-06-01',
      endDate: '2026-11-30',
      unitIds: [],
      activityIds: [],
      classNames: [],
      memberClassification: 'all',
      engagementTier: 'all',
      searchQuery: ''
    }

    const t0 = performance.now()
    const res = computeIndividualParticipationAnalytics({
      units: data.units,
      members: data.members,
      sessions: data.sessions,
      attendanceRecords: data.attendanceRecords,
      sessionVisitors: data.sessionVisitors,
      appliedCorrections: [],
      criteria,
      allowedUnitIds: null
    })
    const elapsedMs = performance.now() - t0

    expect(res.profiles.length).toBe(400)
    expect(res.charts.monthlyTrend.length).toBeGreaterThan(0)
    expect(elapsedMs).toBeLessThan(250)
  })

  it('prevents duplicate queries on tab switches, skips Standard Registers fetch when launched into Adjustments, and skips full report engine in adjustments_only mode', async () => {
    const data = createTestDataset(80, 20)
    const prebuiltSummaries = participantDuplicateService.buildParticipantIdentitySummaries({
      members: data.members,
      attendanceRecords: data.attendanceRecords,
      sessionVisitors: data.sessionVisitors,
      sessions: data.sessions,
      units: data.units,
      reports: [],
      canViewVerifiedContact: true
    })

    const spyComprehensiveReport = vi
      .spyOn(reportService, 'getComprehensiveReport')
      .mockResolvedValue({
        criteria: {} as any,
        effectiveStartDate: '2026-11-01',
        effectiveEndDate: '2026-11-30',
        records: [],
        groupedRecords: [],
        unitMonthlyStats: [],
        metrics: {
          totalRecords: 0,
          uniqueAttendees: 0,
          memberRecords: 0,
          visitorRecords: 0,
          heldSessionsCount: 0,
          avgAttendancePerSession: null,
          periodTrendPercentage: null,
          comparablePrevPeriodRecords: 0
        },
        charts: {
          trendTimeline: [],
          unitBreakdown: [],
          activityBreakdown: [],
          classBreakdown: [],
          typeBreakdown: { members: 0, visitors: 0, memberPct: 0, visitorPct: 0 }
        },
        insights: []
      })

    const spyFetchMonthAttendanceData = vi
      .spyOn(gatheringPlaceReportService, 'fetchMonthAttendanceData')
      .mockResolvedValue({
        sessions: data.sessions,
        attendanceRecords: data.attendanceRecords,
        sessionVisitors: data.sessionVisitors
      })

    const spyListSignatures = vi
      .spyOn(gatheringPlaceReportService, 'listSignatures')
      .mockResolvedValue([])

    vi.spyOn(gatheringPlaceReportService, 'listReports').mockResolvedValue([])

    const spyListAdjustments = vi
      .spyOn(attendanceAdjustmentService, 'listAdjustments')
      .mockResolvedValue([])

    const spyListCorrections = vi
      .spyOn(attendanceCorrectionService, 'listCorrections')
      .mockResolvedValue([])

    const spyFetchReconciliationDataset = vi
      .spyOn(participantDuplicateService, 'fetchReconciliationDataset')
      .mockResolvedValue(prebuiltSummaries)

    const spyListDuplicateCases = vi
      .spyOn(participantDuplicateService, 'listDuplicateCases')
      .mockResolvedValue([])

    const spyListMergeEvents = vi
      .spyOn(participantDuplicateService, 'listMergeEvents')
      .mockResolvedValue([])

    // Launch directly into Attendance Adjustments & Corrections -> Attendance Adjustments
    let container!: HTMLElement
    await act(async () => {
      const res = render(
        <ReportingWorkspace
          units={data.units}
          activities={data.activities}
          sessions={data.sessions}
          members={data.members}
          usersList={[mockSystemAdminUser]}
          initialSection="adjustments"
          initialAdjustmentsSubtab="adjustments"
        />
      )
      container = res.container
    })

    // 1. Standard Attendance Registers query MUST NOT run when launched into 'adjustments'
    expect(spyComprehensiveReport).not.toHaveBeenCalled()
    // 2. Full Gathering Place month attendance fetch MUST NOT run in adjustments_only mode
    expect(spyFetchMonthAttendanceData).not.toHaveBeenCalled()
    expect(spyListSignatures).not.toHaveBeenCalled()
    expect(spyListCorrections).not.toHaveBeenCalled()
    expect(spyListAdjustments).toHaveBeenCalledTimes(1)

    const clickTabOrButton = async (label: string) => {
      const buttons = Array.from(container.querySelectorAll('button'))
      const btn =
        buttons.find((b) => b.textContent?.trim() === label && !b.closest('[hidden]')) ||
        buttons.find((b) => b.textContent?.includes(label) && !b.closest('[hidden]')) ||
        buttons.find((b) => b.textContent?.trim() === label)
      if (!btn) throw new Error(`Button not found: ${label}`)
      await act(async () => {
        fireEvent.click(btn)
      })
    }

    // Switch to Attendance Corrections sub-tab -> loads corrections once, does not re-fetch adjustments
    await clickTabOrButton('Attendance Corrections')
    expect(spyListCorrections).toHaveBeenCalledTimes(1)
    expect(spyListAdjustments).toHaveBeenCalledTimes(1)
    expect(spyFetchMonthAttendanceData).not.toHaveBeenCalled()

    // Switch to Duplicate Reconciliation sub-tab -> loads reconciliation dataset once
    await clickTabOrButton('Duplicate Reconciliation')
    expect(spyFetchReconciliationDataset).toHaveBeenCalledTimes(1)
    expect(spyListDuplicateCases).toHaveBeenCalledTimes(1)
    expect(spyListMergeEvents).toHaveBeenCalledTimes(1)

    // Warm roundtrip across all 3 sub-tabs MUST fire ZERO additional queries
    await clickTabOrButton('Attendance Adjustments')
    await clickTabOrButton('Attendance Corrections')
    await clickTabOrButton('Duplicate Reconciliation')
    expect(spyListAdjustments).toHaveBeenCalledTimes(1)
    expect(spyListCorrections).toHaveBeenCalledTimes(1)
    expect(spyFetchReconciliationDataset).toHaveBeenCalledTimes(1)
    expect(spyListDuplicateCases).toHaveBeenCalledTimes(1)
    expect(spyListMergeEvents).toHaveBeenCalledTimes(1)

    // Switch to Standard Attendance Registers -> now loads comprehensive report once
    await clickTabOrButton('Standard Attendance Registers')
    expect(spyComprehensiveReport).toHaveBeenCalledTimes(1)

    // Switch back to Attendance Adjustments & Corrections and back to Standard -> ZERO duplicate calls
    await clickTabOrButton('Attendance Adjustments & Corrections')
    await clickTabOrButton('Standard Attendance Registers')
    expect(spyComprehensiveReport).toHaveBeenCalledTimes(1)
    expect(spyFetchReconciliationDataset).toHaveBeenCalledTimes(1)

    cleanup()
  })
})
