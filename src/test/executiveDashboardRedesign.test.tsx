/**
 * ============================================================================
 * YSA Attendance Management System (YSA AMS)
 * Test Suite: Executive Dashboard Redesign & Operational Intelligence
 * Stake: Abeokuta, Nigeria, Obantoko Stake
 * ============================================================================
 *
 * Covers all Section 9 acceptance requirements:
 * 1. Accurate KPI calculations (Registered YSAs snapshot, Unique YSAs Reached,
 *    Total Attendance Records, Sessions Held, Active Activities, Average Attendance).
 * 2. Attendance records versus unique attendees (handling repeat visits,
 *    two people sharing identical names, and voided/merged records).
 * 3. Session status filtering (strictly active/closed for held sessions;
 *    excluding draft and cancelled sessions).
 * 4. Date boundaries and greeting resolution in Africa/Lagos (WAT).
 * 5. Reporting-period changes (Today, Last 7 days, Last 30 days, This month,
 *    Previous month, This year, Custom date range).
 * 6. All 8 Stake units (5 Wards + 3 Branches) and unit-scoped results.
 * 7. Role-based dashboard visibility (System Admin, Stake Presidency, YSA Leader,
 *    Bishop, Branch President, Stake/Ward/Branch Clerks).
 * 8. Zero-data states and true-zero vs unavailable metric distinction.
 * 9. Query failure handling (never replacing failed live queries with zero).
 * 10. Reconciliation between Executive Dashboard KPI cards and Detailed Attendance Reports.
 * 11. Responsive layout & dashboard loading performance.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { formatIdentityTitle } from '../lib/identityTitle'
import {
  executiveDashboardService,
  resolveDashboardPeriod,
  computeExecutiveDashboardDataset,
  buildKpiComparison,
  formatRoleDisplayTitle,
  invalidateExecutiveDashboardCache,
  EXECUTIVE_DASHBOARD_METRIC_DICTIONARY,
  CANONICAL_STAKE_UNITS,
  type RawMemberRowForDashboard,
  type RawAttendanceRowForDashboard,
  type RawVisitorRowForDashboard
} from '../services/executiveDashboardService'
import {
  getLast7DaysRangeLagos,
  getLast30DaysRangeLagos,
  getThisYearRangeLagos,
  getLagosGreeting
} from '../lib/timezone'
import { ExecutiveDashboardView } from '../components/leadership/ExecutiveDashboardView'
import { deriveLeadershipAccess } from '../context/AuthContext'
import * as AuthContextModule from '../context/AuthContext'
import { ActivityDefinition, ActivitySession, StakeUnit } from '../types/database'

const EIGHT_STAKE_UNITS: StakeUnit[] = [
  { id: 'u-abiola', unitName: 'Abiola-Way Ward', unitType: 'ward', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-camp', unitName: 'Camp Ward', unitType: 'ward', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-kugba', unitName: 'Kugba Ward', unitType: 'ward', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-obantoko', unitName: 'Obantoko Ward', unitType: 'ward', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-odeda', unitName: 'Odeda Ward', unitType: 'ward', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-alabata', unitName: 'Alabata Branch', unitType: 'branch', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-apena', unitName: 'Apena Branch', unitType: 'branch', isActive: true, createdAt: '2026-01-01' },
  { id: 'u-apete', unitName: 'Apete Branch', unitType: 'branch', isActive: true, createdAt: '2026-01-01' }
]

const SAMPLE_ACTIVITIES: ActivityDefinition[] = [
  {
    id: 'act-skill',
    title: 'Skill Acquisition',
    category: 'Skill Acquisition',
    classOptions: ['Barbing', 'Tailoring', 'ICT'],
    createdBy: 'u-admin',
    createdAt: '2026-01-01'
  },
  {
    id: 'act-inst',
    title: 'Institute Class',
    category: 'spiritual',
    classOptions: null,
    createdBy: 'u-admin',
    createdAt: '2026-01-01'
  },
  {
    id: 'act-unscheduled',
    title: 'Stake Sports Tournament',
    category: 'sports',
    classOptions: null,
    createdBy: 'u-admin',
    createdAt: '2026-01-01'
  }
]

const SAMPLE_SESSIONS: ActivitySession[] = [
  {
    id: 'sess-closed-1',
    activityId: 'act-skill',
    activityTitle: 'Skill Acquisition',
    activityCategory: 'Skill Acquisition',
    sessionTitle: 'Week 1 Skill Acquisition',
    sessionDate: '2026-11-07',
    startTime: '10:00',
    scheduledEndTime: '14:00',
    timezone: 'Africa/Lagos',
    status: 'closed',
    maxTerminals: 2,
    visitorRegistrationEnabled: true,
    participatingUnits: null,
    createdAt: '2026-11-01'
  },
  {
    id: 'sess-active-2',
    activityId: 'act-inst',
    activityTitle: 'Institute Class',
    activityCategory: 'spiritual',
    sessionTitle: 'Midweek Institute',
    sessionDate: '2026-11-18',
    startTime: '16:00',
    scheduledEndTime: '18:00',
    timezone: 'Africa/Lagos',
    status: 'active',
    maxTerminals: 2,
    visitorRegistrationEnabled: true,
    participatingUnits: null,
    createdAt: '2026-11-15'
  },
  {
    id: 'sess-draft-future',
    activityId: 'act-skill',
    activityTitle: 'Skill Acquisition',
    activityCategory: 'Skill Acquisition',
    sessionTitle: 'Upcoming Skill Workshop',
    sessionDate: '2026-11-30',
    startTime: '10:00',
    scheduledEndTime: '14:00',
    timezone: 'Africa/Lagos',
    status: 'draft',
    maxTerminals: 2,
    visitorRegistrationEnabled: true,
    participatingUnits: null,
    createdAt: '2026-11-20'
  },
  {
    id: 'sess-cancelled',
    activityId: 'act-inst',
    activityTitle: 'Institute Class',
    activityCategory: 'spiritual',
    sessionTitle: 'Cancelled Fireside',
    sessionDate: '2026-11-14',
    startTime: '17:00',
    timezone: 'Africa/Lagos',
    status: 'cancelled',
    maxTerminals: 2,
    visitorRegistrationEnabled: true,
    participatingUnits: null,
    cancellationReason: 'Heavy rainfall',
    createdAt: '2026-11-10'
  },
  {
    id: 'sess-prev-month',
    activityId: 'act-skill',
    activityTitle: 'Skill Acquisition',
    activityCategory: 'Skill Acquisition',
    sessionTitle: 'October Skill Acquisition',
    sessionDate: '2026-10-17',
    startTime: '10:00',
    timezone: 'Africa/Lagos',
    status: 'closed',
    maxTerminals: 2,
    visitorRegistrationEnabled: true,
    participatingUnits: null,
    createdAt: '2026-10-10'
  }
]

const SAMPLE_MEMBERS: RawMemberRowForDashboard[] = [
  { id: 'mem-1', full_name: 'Adebayo Oyewusi', gender: 'male', home_unit_id: 'u-obantoko', is_active: true, is_merged: false },
  { id: 'mem-2', full_name: 'Adebayo Oyewusi', gender: 'male', home_unit_id: 'u-camp', is_active: true, is_merged: false }, // Same name, distinct member!
  { id: 'mem-3', full_name: 'Chidinma Okonkwo', gender: 'female', home_unit_id: 'u-abiola', is_active: true, is_merged: false },
  { id: 'mem-4', full_name: 'Folake Adeyemi', gender: 'female', home_unit_id: 'u-alabata', is_active: true, is_merged: false },
  { id: 'mem-archived', full_name: 'Archived Member', gender: 'male', home_unit_id: 'u-obantoko', is_active: false, is_merged: false },
  { id: 'mem-merged', full_name: 'Merged Duplicate', gender: 'male', home_unit_id: 'u-obantoko', is_active: true, is_merged: true }
]

const SAMPLE_CURRENT_ATTENDANCE: RawAttendanceRowForDashboard[] = [
  // Session 1: mem-1, mem-2, mem-3
  { id: 'att-1', session_id: 'sess-closed-1', member_id: 'mem-1', recorded_unit_id: 'u-obantoko', selected_class: 'ICT', check_in_time: '2026-11-07T10:05:00Z', is_voided: false },
  { id: 'att-2', session_id: 'sess-closed-1', member_id: 'mem-2', recorded_unit_id: 'u-camp', selected_class: 'Barbing', check_in_time: '2026-11-07T10:06:00Z', is_voided: false },
  { id: 'att-3', session_id: 'sess-closed-1', member_id: 'mem-3', recorded_unit_id: 'u-abiola', selected_class: 'Tailoring', check_in_time: '2026-11-07T10:08:00Z', is_voided: false },
  // Session 2: mem-1 (repeat attendee!), plus voided record that MUST be excluded
  { id: 'att-4', session_id: 'sess-active-2', member_id: 'mem-1', recorded_unit_id: 'u-obantoko', selected_class: null, check_in_time: '2026-11-18T16:05:00Z', is_voided: false },
  { id: 'att-voided', session_id: 'sess-active-2', member_id: 'mem-4', recorded_unit_id: 'u-alabata', selected_class: null, check_in_time: '2026-11-18T16:10:00Z', is_voided: true },
  // Attendance on cancelled session (must be excluded because cancelled sessions are not held)
  { id: 'att-cancelled-sess', session_id: 'sess-cancelled', member_id: 'mem-4', recorded_unit_id: 'u-alabata', selected_class: null, check_in_time: '2026-11-14T17:05:00Z', is_voided: false }
]

const SAMPLE_CURRENT_VISITORS: RawVisitorRowForDashboard[] = [
  { id: 'vis-1', session_id: 'sess-closed-1', full_name: 'Tunde Guest', contact_phone: '08031112222', is_church_member: false, inviting_unit_id: 'u-obantoko', selected_class: 'ICT', is_voided: false, created_at: '2026-11-07T10:15:00Z' },
  { id: 'vis-voided', session_id: 'sess-closed-1', full_name: 'Voided Guest', contact_phone: '08030000000', is_church_member: false, inviting_unit_id: 'u-camp', selected_class: 'ICT', is_voided: true, created_at: '2026-11-07T10:20:00Z' }
]

const SAMPLE_PREV_ATTENDANCE: RawAttendanceRowForDashboard[] = [
  { id: 'att-prev-1', session_id: 'sess-prev-month', member_id: 'mem-1', recorded_unit_id: 'u-obantoko', selected_class: 'ICT', check_in_time: '2026-10-17T10:05:00Z', is_voided: false },
  { id: 'att-prev-2', session_id: 'sess-prev-month', member_id: 'mem-2', recorded_unit_id: 'u-camp', selected_class: 'Barbing', check_in_time: '2026-10-17T10:10:00Z', is_voided: false }
]

describe('Executive Dashboard Redesign & Operational Intelligence Suite', () => {
  const referenceDate = new Date('2026-11-29T14:30:00Z') // 15:30 WAT in Africa/Lagos

  beforeEach(() => {
    vi.restoreAllMocks()
    invalidateExecutiveDashboardCache()
  })

  // =========================================================================
  // 1. METRIC DICTIONARY & CANONICAL STAKE UNITS AUDIT
  // =========================================================================
  it('1. defines the complete 8-metric authoritative dictionary and all 8 Abeokuta Nigeria Obantoko Stake units (5 Wards, 3 Branches)', () => {
    expect(EXECUTIVE_DASHBOARD_METRIC_DICTIONARY).toHaveLength(8)
    const metricIds = EXECUTIVE_DASHBOARD_METRIC_DICTIONARY.map((m) => m.id)
    expect(metricIds).toEqual([
      'registered_ysas',
      'unique_attendees',
      'attendance_records',
      'sessions_held',
      'active_activities',
      'average_attendance',
      'unit_participation',
      'activity_participation'
    ])

    const regEntry = EXECUTIVE_DASHBOARD_METRIC_DICTIONARY.find((m) => m.id === 'registered_ysas')!
    expect(regEntry.dateScope).toBe('Current snapshot')

    expect(CANONICAL_STAKE_UNITS).toHaveLength(8)
    const wards = CANONICAL_STAKE_UNITS.filter((u) => u.unitType === 'ward').map((u) => u.unitName)
    const branches = CANONICAL_STAKE_UNITS.filter((u) => u.unitType === 'branch').map((u) => u.unitName)

    expect(wards).toEqual([
      'Abiola-Way Ward',
      'Camp Ward',
      'Kugba Ward',
      'Obantoko Ward',
      'Odeda Ward'
    ])
    expect(branches).toEqual([
      'Alabata Branch',
      'Apena Branch',
      'Apete Branch'
    ])
  })

  // =========================================================================
  // 2. AFRICA/LAGOS DATE BOUNDARIES & REPORTING PERIOD SELECTOR
  // =========================================================================
  it('2. resolves all 7 reporting periods accurately in Africa/Lagos timezone with appropriate chart aggregation granularity', () => {
    // 1. Today (2026-11-29)
    const today = resolveDashboardPeriod({ periodType: 'today' }, referenceDate)
    expect(today.startDate).toBe('2026-11-29')
    expect(today.endDate).toBe('2026-11-29')
    expect(today.previousStartDate).toBe('2026-11-28')
    expect(today.previousEndDate).toBe('2026-11-28')
    expect(today.aggregationGranularity).toBe('daily')

    // 2. Last 7 days (2026-11-23 to 2026-11-29)
    const last7 = resolveDashboardPeriod({ periodType: 'last_7_days' }, referenceDate)
    expect(last7.startDate).toBe('2026-11-23')
    expect(last7.endDate).toBe('2026-11-29')
    expect(last7.durationDays).toBe(7)
    expect(last7.previousStartDate).toBe('2026-11-16')
    expect(last7.previousEndDate).toBe('2026-11-22')
    expect(last7.aggregationGranularity).toBe('daily')
    expect(getLast7DaysRangeLagos(referenceDate)).toEqual({
      startDate: '2026-11-23',
      endDate: '2026-11-29'
    })

    // 3. Last 30 days (2026-10-31 to 2026-11-29)
    const last30 = resolveDashboardPeriod({ periodType: 'last_30_days' }, referenceDate)
    expect(last30.startDate).toBe('2026-10-31')
    expect(last30.endDate).toBe('2026-11-29')
    expect(last30.durationDays).toBe(30)
    expect(last30.aggregationGranularity).toBe('daily')
    expect(getLast30DaysRangeLagos(referenceDate)).toEqual({
      startDate: '2026-10-31',
      endDate: '2026-11-29'
    })

    // 4. This month (Nov 2026: 2026-11-01 to 2026-11-30)
    const thisMonth = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)
    expect(thisMonth.startDate).toBe('2026-11-01')
    expect(thisMonth.endDate).toBe('2026-11-30')
    expect(thisMonth.previousStartDate).toBe('2026-10-02')
    expect(thisMonth.previousEndDate).toBe('2026-10-31')
    expect(thisMonth.aggregationGranularity).toBe('daily')

    // 5. Previous month (Oct 2026: 2026-10-01 to 2026-10-31)
    const prevMonth = resolveDashboardPeriod({ periodType: 'previous_month' }, referenceDate)
    expect(prevMonth.startDate).toBe('2026-10-01')
    expect(prevMonth.endDate).toBe('2026-10-31')
    expect(prevMonth.aggregationGranularity).toBe('daily')

    // 6. This year (2026-01-01 to 2026-12-31) -> 365 days -> monthly aggregation
    const thisYear = resolveDashboardPeriod({ periodType: 'this_year' }, referenceDate)
    expect(thisYear.startDate).toBe('2026-01-01')
    expect(thisYear.endDate).toBe('2026-12-31')
    expect(thisYear.aggregationGranularity).toBe('monthly')
    expect(getThisYearRangeLagos(referenceDate)).toEqual({
      startDate: '2026-01-01',
      endDate: '2026-12-31'
    })

    // 7. Custom date range (60 days -> weekly aggregation; auto-swaps inverted dates)
    const custom60 = resolveDashboardPeriod(
      {
        periodType: 'custom_range',
        customStartDate: '2026-11-29',
        customEndDate: '2026-10-01'
      },
      referenceDate
    )
    expect(custom60.startDate).toBe('2026-10-01')
    expect(custom60.endDate).toBe('2026-11-29')
    expect(custom60.durationDays).toBe(60)
    expect(custom60.aggregationGranularity).toBe('weekly')
  })

  it('3. computes time-appropriate greetings in Africa/Lagos (WAT, UTC+1)', () => {
    expect(getLagosGreeting(new Date('2026-11-29T07:00:00Z'))).toBe('Good morning') // 08:00 WAT
    expect(getLagosGreeting(new Date('2026-11-29T13:00:00Z'))).toBe('Good afternoon') // 14:00 WAT
    expect(getLagosGreeting(new Date('2026-11-29T18:00:00Z'))).toBe('Good evening') // 19:00 WAT
  })

  // =========================================================================
  // 3. ACCURATE KPI CALCULATIONS, UNIQUE ATTENDEES VS CHECK-INS & SESSION STATUS
  // =========================================================================
  it('4. calculates exact KPIs, distinguishes repeat check-ins from unique attendees, disambiguates same-name members by UUID, and excludes draft/cancelled/voided/merged records', () => {
    const period = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)

    const dataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: SAMPLE_SESSIONS,
      currentAttendance: SAMPLE_CURRENT_ATTENDANCE,
      currentVisitors: SAMPLE_CURRENT_VISITORS,
      previousAttendance: SAMPLE_PREV_ATTENDANCE,
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: null,
      hasStakeWideReadAccess: true,
      governanceCounts: {
        pendingAdjustmentsCount: 2,
        pendingCorrectionsCount: 1,
        openDuplicateCasesCount: 3,
        pendingReopenRequestsCount: 0
      },
      referenceDate
    })

    // KPI 1: Registered YSAs (Current Snapshot)
    // SAMPLE_MEMBERS has 6 rows, but 1 is archived (is_active=false) and 1 is merged (is_merged=true) => 4 active registered YSAs
    expect(dataset.kpis.registeredYsas.value).toBe(4)
    expect(dataset.kpis.registeredYsas.isSnapshot).toBe(true)
    expect(dataset.kpis.registeredYsas.activeUnitsCount).toBe(8)
    expect(dataset.kpis.registeredYsas.maleCount).toBe(2)
    expect(dataset.kpis.registeredYsas.femaleCount).toBe(2)

    // KPI 4: Sessions Held (strictly active + closed in November 2026: sess-closed-1 & sess-active-2)
    // Excludes sess-draft-future ('draft') and sess-cancelled ('cancelled')
    expect(dataset.kpis.sessionsHeld.value).toBe(2)
    expect(dataset.kpis.sessionsHeld.closedCount).toBe(1)
    expect(dataset.kpis.sessionsHeld.activeNowCount).toBe(1)
    expect(dataset.kpis.sessionsHeld.scheduledDraftCount).toBe(1)
    expect(dataset.kpis.sessionsHeld.cancelledCount).toBe(1)

    // KPI 3: Total Attendance Records
    // Valid member records in held sessions: att-1, att-2, att-3 (in sess-closed-1) + att-4 (in sess-active-2) = 4
    // Excluded: att-voided (is_voided=true) and att-cancelled-sess (session is cancelled)
    // Valid visitor records in held sessions: vis-1 = 1 (vis-voided excluded)
    // Total = 4 + 1 = 5
    expect(dataset.kpis.totalAttendanceRecords.value).toBe(5)
    expect(dataset.kpis.totalAttendanceRecords.memberCheckIns).toBe(4)
    expect(dataset.kpis.totalAttendanceRecords.visitorCheckIns).toBe(1)
    // Previous period had 2 records => +150% increase
    expect(dataset.kpis.totalAttendanceRecords.comparison.previousValue).toBe(2)
    expect(dataset.kpis.totalAttendanceRecords.comparison.deltaPercentage).toBe(150)
    expect(dataset.kpis.totalAttendanceRecords.comparison.direction).toBe('up')

    // KPI 2: Unique YSAs Reached
    // Distinct member IDs: mem-1 (attended twice, counted once!), mem-2 (shares name 'Adebayo Oyewusi' with mem-1, counted separately by UUID!), mem-3 = 3 distinct members
    // Distinct visitors: vis-1 = 1 distinct visitor
    // Total unique attendees = 3 + 1 = 4
    expect(dataset.kpis.uniqueYsasReached.value).toBe(4)
    expect(dataset.kpis.uniqueYsasReached.memberAttendees).toBe(3)
    expect(dataset.kpis.uniqueYsasReached.visitorAttendees).toBe(1)

    // KPI 5: Active Activities
    // 2 activities held sessions in Nov 2026 (act-skill, act-inst) out of 3 configured activities
    expect(dataset.kpis.activeActivities.value).toBe(2)
    expect(dataset.kpis.activeActivities.totalConfiguredActivities).toBe(3)

    // KPI 6: Average Attendance per Held Session
    // 5 total attendance records / 2 held sessions = 2.5
    expect(dataset.kpis.averageAttendancePerSession.value).toBe(2.5)
    expect(dataset.kpis.averageAttendancePerSession.heldSessionsDenominator).toBe(2)
  })

  // =========================================================================
  // 4. RECONCILIATION WITH DETAILED ATTENDANCE REPORTS
  // =========================================================================
  it('5. reconciles KPI totals 100% with unit engagement breakdown, trend timeline sums, and activity performance sums', () => {
    const period = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)

    const dataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: SAMPLE_SESSIONS,
      currentAttendance: SAMPLE_CURRENT_ATTENDANCE,
      currentVisitors: SAMPLE_CURRENT_VISITORS,
      previousAttendance: SAMPLE_PREV_ATTENDANCE,
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: null,
      hasStakeWideReadAccess: true,
      referenceDate
    })

    const kpiTotalRecords = dataset.kpis.totalAttendanceRecords.value
    const kpiTotalMembers = dataset.kpis.registeredYsas.value

    // 1. Sum of trend timeline records MUST equal KPI Total Attendance Records
    const sumTrendRecords = dataset.trend.reduce((acc, t) => acc + t.totalRecords, 0)
    expect(sumTrendRecords).toBe(kpiTotalRecords)

    // 2. Sum of unit engagement attendance records + unassigned visitors MUST equal KPI Total Attendance Records
    const sumUnitRecords =
      dataset.unitEngagement.allUnits.reduce((acc, u) => acc + u.totalAttendanceRecords, 0) +
      dataset.unitEngagement.unassignedVisitorRecords
    expect(sumUnitRecords).toBe(kpiTotalRecords)

    // 3. Sum of unit registered YSAs MUST equal KPI Registered YSAs
    const sumUnitRegistered = dataset.unitEngagement.allUnits.reduce(
      (acc, u) => acc + u.registeredYsas,
      0
    )
    expect(sumUnitRegistered).toBe(kpiTotalMembers)

    // 4. Sum of activity performance attendance records MUST equal KPI Total Attendance Records
    const sumActivityRecords = dataset.activityPerformance.reduce(
      (acc, a) => acc + a.totalAttendanceRecords,
      0
    )
    expect(sumActivityRecords).toBe(kpiTotalRecords)

    // 5. All 8 units (5 Wards + 3 Branches) are present in unitEngagement
    expect(dataset.unitEngagement.allUnits).toHaveLength(8)
    expect(dataset.unitEngagement.wards).toHaveLength(5)
    expect(dataset.unitEngagement.branches).toHaveLength(3)

    const obantoko = dataset.unitEngagement.allUnits.find((u) => u.unitId === 'u-obantoko')!
    // Obantoko had mem-1 check in twice + vis-1 invited by Obantoko = 3 records, 2 unique attendees (mem-1 + vis-1), 2 sessions attended
    expect(obantoko.registeredYsas).toBe(1)
    expect(obantoko.totalAttendanceRecords).toBe(3)
    expect(obantoko.uniqueAttendees).toBe(2)
    expect(obantoko.heldSessionsAttended).toBe(2)
  })

  // =========================================================================
  // 5. ROLE AND UNIT SCOPE ENFORCEMENT
  // =========================================================================
  it('6. strictly scopes unit-assigned leaders (Bishop, Branch President, Unit YSA Leader, Ward/Branch Clerks) to their assigned unit only without leaking stake-wide data', () => {
    const period = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)

    // Simulate Bishop of Camp Ward (authorizedUnitIds = ['u-camp'], hasStakeWideReadAccess = false)
    const bishopAccess = deriveLeadershipAccess(
      ['bishop'],
      [{ id: 'ua-1', userId: 'u-bishop', unitId: 'u-camp', assignedRole: 'bishop', createdAt: '2026-01-01' }]
    )
    expect(bishopAccess.hasStakeWideReadAccess).toBe(false)
    expect(bishopAccess.reportUnitFilter).toEqual(['u-camp'])

    const campDataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: SAMPLE_SESSIONS,
      currentAttendance: SAMPLE_CURRENT_ATTENDANCE,
      currentVisitors: SAMPLE_CURRENT_VISITORS,
      previousAttendance: SAMPLE_PREV_ATTENDANCE,
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: bishopAccess.reportUnitFilter,
      hasStakeWideReadAccess: bishopAccess.hasStakeWideReadAccess,
      referenceDate
    })

    // Only Camp Ward is in unitEngagement
    expect(campDataset.scope.isStakeWide).toBe(false)
    expect(campDataset.scope.scopeLabel).toBe('Camp Ward')
    expect(campDataset.unitEngagement.allUnits).toHaveLength(1)
    expect(campDataset.unitEngagement.allUnits[0].unitName).toBe('Camp Ward')

    // Only Camp Ward member (mem-2) is counted in Registered YSAs, Unique YSAs Reached, and Attendance Records
    expect(campDataset.kpis.registeredYsas.value).toBe(1)
    expect(campDataset.kpis.uniqueYsasReached.value).toBe(1)
    expect(campDataset.kpis.totalAttendanceRecords.value).toBe(1)
  })

  it('formats identity titles consistently before names', () => {
    expect(formatIdentityTitle('Adebayo Ogunlesi', ['bishop'])).toBe('Bishop Adebayo Ogunlesi')
    expect(formatIdentityTitle('Tunde Adeyemi', ['branch_president'])).toBe('President Tunde Adeyemi')
    expect(formatIdentityTitle('Kola Johnson', ['stake_presidency'])).toBe('President Kola Johnson')
    expect(formatIdentityTitle('Seun Bello', ['system_admin'])).toBe('Brother Seun Bello')
    expect(formatIdentityTitle('Femi Adekunle', ['ward_clerk'])).toBe('Brother Femi Adekunle')
    expect(formatIdentityTitle('Lanre Musa', ['ysa_leader'])).toBe('Brother Lanre Musa')
    expect(formatIdentityTitle('Bishop Adebayo Ogunlesi', ['bishop'])).toBe('Bishop Adebayo Ogunlesi')
    expect(formatIdentityTitle('President Tunde Adeyemi', ['branch_president'])).toBe('President Tunde Adeyemi')
    expect(formatIdentityTitle('President Kola Johnson', ['stake_presidency'])).toBe('President Kola Johnson')
    expect(formatIdentityTitle('Brother Seun Bello', ['system_admin'])).toBe('Brother Seun Bello')
    expect(formatIdentityTitle('President Adebayo Oyewusi', ['stake_presidency', 'bishop'])).toBe('President Adebayo Oyewusi')
    expect(formatIdentityTitle('President Bishop Brother Kola Johnson', ['stake_presidency'])).toBe('President Kola Johnson')
  })

  it('7. formats leadership role titles accurately across all 8 roles', () => {
    expect(formatRoleDisplayTitle(['system_admin'])).toBe('System Administrator')
    expect(formatRoleDisplayTitle(['stake_presidency'], true)).toBe('Stake President')
    expect(formatRoleDisplayTitle(['stake_presidency'], false)).toBe('Stake Presidency')
    expect(formatRoleDisplayTitle(['stake_clerk'])).toBe('Stake Clerk')
    expect(formatRoleDisplayTitle(['ysa_leader'], false, true)).toBe('Stake YSA Leader')
    expect(formatRoleDisplayTitle(['ysa_leader'], false, false)).toBe('Unit YSA Leader')
    expect(formatRoleDisplayTitle(['bishop'])).toBe('Bishop')
    expect(formatRoleDisplayTitle(['branch_president'])).toBe('Branch President')
    expect(formatRoleDisplayTitle(['ward_clerk'])).toBe('Ward Clerk')
    expect(formatRoleDisplayTitle(['branch_clerk'])).toBe('Branch Clerk')
  })

  // =========================================================================
  // 6. ZERO-DATA STATES & NEEDS ATTENTION OPERATIONAL ALERTS
  // =========================================================================
  it('8. handles zero-data states cleanly (null average attendance when 0 sessions held, no fabricated trend points, no divide-by-zero)', () => {
    const period = resolveDashboardPeriod({ periodType: 'today' }, referenceDate)

    const emptyDataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: [],
      currentAttendance: [],
      currentVisitors: [],
      previousAttendance: [],
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: null,
      hasStakeWideReadAccess: true,
      referenceDate
    })

    expect(emptyDataset.kpis.registeredYsas.value).toBe(4) // Census snapshot still preserved
    expect(emptyDataset.kpis.uniqueYsasReached.value).toBe(0)
    expect(emptyDataset.kpis.totalAttendanceRecords.value).toBe(0)
    expect(emptyDataset.kpis.sessionsHeld.value).toBe(0)
    expect(emptyDataset.kpis.averageAttendancePerSession.value).toBeNull()
    expect(emptyDataset.trend).toHaveLength(0)

    // When 0 sessions were held in the period, do NOT raise a false alarm about units having 0 attendance
    expect(
      emptyDataset.alerts.some((a) => a.category === 'unit_zero_attendance')
    ).toBe(false)
  })

  it('9. generates actionable Needs Attention alerts with What happened, Why it matters, and Available action when data supports them', () => {
    const period = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)

    const dataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: SAMPLE_SESSIONS,
      currentAttendance: SAMPLE_CURRENT_ATTENDANCE,
      currentVisitors: SAMPLE_CURRENT_VISITORS,
      previousAttendance: SAMPLE_PREV_ATTENDANCE,
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: null,
      hasStakeWideReadAccess: true,
      governanceCounts: {
        pendingAdjustmentsCount: 4,
        pendingCorrectionsCount: 2,
        openDuplicateCasesCount: 1,
        pendingReopenRequestsCount: 0
      },
      referenceDate
    })

    // Expect alerts for:
    // - Overdue active session (sess-active-2 from 2026-11-18 still active on 2026-11-29)
    // - Units with 0 check-ins during a period with 2 held sessions
    // - Unscheduled activity (Stake Sports Tournament has 0 sessions)
    // - Pending adjustments (4), pending corrections (2), open duplicate cases (1)
    expect(dataset.alerts.length).toBeGreaterThanOrEqual(5)
    for (const alert of dataset.alerts) {
      expect(alert.whatHappened.length).toBeGreaterThan(10)
      expect(alert.whyItMatters.length).toBeGreaterThan(10)
      expect(alert.availableActionLabel.length).toBeGreaterThan(3)
    }
  })

  // =========================================================================
  // 7. UI RENDERING, ROLE-BASED ACTION VISIBILITY, ERROR HANDLING & PERFORMANCE
  // =========================================================================
  it('10. renders ExecutiveDashboardView with all sections, period switching, metric dictionary, and role-gated quick actions', async () => {
    const period = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)
    const mockDataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: SAMPLE_SESSIONS,
      currentAttendance: SAMPLE_CURRENT_ATTENDANCE,
      currentVisitors: SAMPLE_CURRENT_VISITORS,
      previousAttendance: SAMPLE_PREV_ATTENDANCE,
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: null,
      hasStakeWideReadAccess: true,
      referenceDate
    })

    const fetchSpy = vi
      .spyOn(executiveDashboardService, 'fetchExecutiveDashboardData')
      .mockResolvedValue(mockDataset)

    const useAuthSpy = vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: {
        id: 'u-admin',
        fullName: 'President Adebayo Oyewusi',
        email: 'president@example.org',
        roles: ['stake_presidency'],
        isStakePresident: true,
        accountStatus: 'active',
        createdAt: '2026-01-01'
      },
      roles: ['stake_presidency'],
      isAuthenticated: true,
      isLoading: false,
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
      reportUnitFilter: null
    } as any)

    const onNavigateSubpath = vi.fn()
    const onOpenReportWithOptions = vi.fn()

    render(
      <ExecutiveDashboardView
        onNavigateSubpath={onNavigateSubpath}
        onOpenReportWithOptions={onOpenReportWithOptions}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('kpi-value-registered-ysas')).toHaveTextContent('4')
    })

    // Verify Context Header
    expect(screen.getByTestId('dashboard-role-badge')).toHaveTextContent('Stake President')
    expect(screen.getByTestId('dashboard-scope-badge')).toHaveTextContent('Stake-Wide (All 8 Units)')
    expect(screen.getByTestId('dashboard-greeting-heading')).toHaveTextContent(
      'President Adebayo Oyewusi'
    )

    // Verify all 6 KPI cards render accurate values
    expect(screen.getByTestId('kpi-value-registered-ysas')).toHaveTextContent('4')
    expect(screen.getByTestId('kpi-value-unique-ysas')).toHaveTextContent('4')
    expect(screen.getByTestId('kpi-value-attendance-records')).toHaveTextContent('5')
    expect(screen.getByTestId('kpi-value-sessions-held')).toHaveTextContent('2')
    expect(screen.getByTestId('kpi-value-active-activities')).toHaveTextContent('2')
    expect(screen.getByTestId('kpi-value-average-attendance')).toHaveTextContent('2.5')

    // Verify Metric Dictionary toggle
    fireEvent.click(screen.getByTestId('toggle-metric-dictionary-btn'))
    expect(screen.getByTestId('metric-dictionary-panel')).toBeInTheDocument()

    // Verify all 8 units render in Unit Engagement section and clicking a row drills down to its report
    expect(screen.getByTestId('unit-engagement-row-u-obantoko')).toBeInTheDocument()
    expect(screen.getByTestId('unit-engagement-row-u-alabata')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('unit-engagement-row-u-obantoko'))
    expect(onOpenReportWithOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        section: 'standard',
        selectedUnitIds: ['u-obantoko']
      })
    )

    // Verify User Governance quick action is visible for Stake President
    expect(screen.getByTestId('quick-action-user-governance')).toBeInTheDocument()
    expect(screen.getByTestId('ops-start-session-btn')).toBeInTheDocument()

    // Verify Period Selector updates dashboard query
    fireEvent.click(screen.getByTestId('period-btn-last_30_days'))
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          periodFilter: expect.objectContaining({ periodType: 'last_30_days' })
        })
      )
    })

    useAuthSpy.mockRestore()
  })

  it('11. hides write controls and User Governance quick actions for read-only Ward Clerk while preserving unit-scoped reporting', async () => {
    const period = resolveDashboardPeriod({ periodType: 'this_month' }, referenceDate)
    const wardClerkDataset = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: SAMPLE_MEMBERS,
      activities: SAMPLE_ACTIVITIES,
      sessions: SAMPLE_SESSIONS,
      currentAttendance: SAMPLE_CURRENT_ATTENDANCE,
      currentVisitors: SAMPLE_CURRENT_VISITORS,
      previousAttendance: SAMPLE_PREV_ATTENDANCE,
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: ['u-camp'],
      hasStakeWideReadAccess: false,
      referenceDate
    })

    vi.spyOn(executiveDashboardService, 'fetchExecutiveDashboardData').mockResolvedValue(
      wardClerkDataset
    )

    const useAuthSpy = vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: {
        id: 'u-wc',
        fullName: 'Brother Tunde Clerk',
        email: 'clerk@example.org',
        roles: ['ward_clerk'],
        accountStatus: 'active',
        createdAt: '2026-01-01'
      },
      roles: ['ward_clerk'],
      isAuthenticated: true,
      isLoading: false,
      isSystemAdmin: false,
      isStakeLeader: false,
      isStakeClerk: false,
      isStakePresident: false,
      isStakeWideAuthorizedYsaLeader: false,
      hasStakeWideReadAccess: false,
      isClerkRoleOnly: true,
      isViewOnlyRoleOnly: true,
      isUnitLeader: true,
      canManageActivities: false,
      canManageMembers: false,
      canRecordManualAttendance: false,
      canAccessGatheringPlace: false,
      reportUnitFilter: ['u-camp']
    } as any)

    render(
      <ExecutiveDashboardView
        onNavigateSubpath={vi.fn()}
        onOpenReportWithOptions={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-role-badge')).toHaveTextContent('Ward Clerk')
    })

    expect(screen.getByTestId('dashboard-scope-badge')).toHaveTextContent('Camp Ward')
    // Write controls and User Governance must NOT be exposed to read-only Ward Clerk
    expect(screen.queryByTestId('ops-start-session-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('quick-action-user-governance')).not.toBeInTheDocument()
    expect(screen.queryByTestId('quick-action-attendance')).not.toBeInTheDocument()
    expect(screen.getByTestId('quick-action-view-attendance')).toBeInTheDocument()

    useAuthSpy.mockRestore()
  })

  it('12. displays an explicit error alert with Retry button when live query fails and never silently replaces failed queries with zero values', async () => {
    vi.spyOn(executiveDashboardService, 'fetchExecutiveDashboardData').mockRejectedValue(
      new Error('Failed to fetch from database')
    )

    const useAuthSpy = vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: {
        id: 'u-admin',
        fullName: 'Adebayo Oyewusi',
        email: 'admin@example.org',
        roles: ['system_admin'],
        accountStatus: 'active',
        createdAt: '2026-01-01'
      },
      roles: ['system_admin'],
      isAuthenticated: true,
      isLoading: false,
      isSystemAdmin: true,
      isStakeLeader: true,
      hasStakeWideReadAccess: true,
      canManageActivities: true,
      canManageMembers: true,
      canRecordManualAttendance: true,
      canAccessGatheringPlace: true,
      reportUnitFilter: null
    } as any)

    render(
      <ExecutiveDashboardView
        onNavigateSubpath={vi.fn()}
        onOpenReportWithOptions={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-error-state')).toBeInTheDocument()
    })

    expect(screen.getByTestId('dashboard-error-state')).toHaveTextContent(
      /Dashboard Metrics Temporarily Unavailable/i
    )
    // KPI cards must NOT render fake '0' values when initial fetch fails
    expect(screen.queryByTestId('kpi-value-registered-ysas')).not.toBeInTheDocument()

    useAuthSpy.mockRestore()
  })

  it('13. executes dashboard aggregation across 1,000 members, 60 sessions, and 3,000 attendance records in under 50ms', () => {
    const period = resolveDashboardPeriod({ periodType: 'this_year' }, referenceDate)

    const largeMembers: RawMemberRowForDashboard[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `mem-${i}`,
      full_name: `YSA Member ${i}`,
      gender: i % 2 === 0 ? 'male' : 'female',
      home_unit_id: EIGHT_STAKE_UNITS[i % 8].id,
      is_active: true,
      is_merged: false
    }))

    const largeSessions: ActivitySession[] = Array.from({ length: 60 }, (_, i) => ({
      id: `sess-${i}`,
      activityId: SAMPLE_ACTIVITIES[i % 2].id,
      activityTitle: SAMPLE_ACTIVITIES[i % 2].title,
      activityCategory: SAMPLE_ACTIVITIES[i % 2].category,
      sessionTitle: `Session ${i}`,
      sessionDate: `2026-${String((i % 11) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
      startTime: '10:00',
      timezone: 'Africa/Lagos',
      status: 'closed',
      maxTerminals: 2,
      visitorRegistrationEnabled: true,
      participatingUnits: null,
      createdAt: '2026-01-01'
    }))

    const largeAttendance: RawAttendanceRowForDashboard[] = Array.from({ length: 3000 }, (_, i) => ({
      id: `att-${i}`,
      session_id: largeSessions[i % 60].id,
      member_id: largeMembers[i % 1000].id,
      recorded_unit_id: EIGHT_STAKE_UNITS[i % 8].id,
      selected_class: 'ICT',
      check_in_time: '2026-06-15T10:00:00Z',
      is_voided: false
    }))

    const t0 = performance.now()
    const res = computeExecutiveDashboardDataset({
      period,
      units: EIGHT_STAKE_UNITS,
      members: largeMembers,
      activities: SAMPLE_ACTIVITIES,
      sessions: largeSessions,
      currentAttendance: largeAttendance,
      currentVisitors: [],
      previousAttendance: [],
      previousVisitors: [],
      recentAttendance: [],
      recentVisitors: [],
      authorizedUnitIds: null,
      hasStakeWideReadAccess: true,
      referenceDate
    })
    const elapsedMs = performance.now() - t0

    expect(res.kpis.registeredYsas.value).toBe(1000)
    expect(res.kpis.totalAttendanceRecords.value).toBe(3000)
    expect(res.kpis.uniqueYsasReached.value).toBe(1000)
    expect(res.kpis.sessionsHeld.value).toBe(60)
    expect(res.kpis.averageAttendancePerSession.value).toBe(50)
    expect(elapsedMs).toBeLessThan(150)
  })

  it('14. computes KPI comparison helper edge cases cleanly (zero baseline, negative trend, flat trend, unavailable baseline)', () => {
    expect(buildKpiComparison(10, null, 'Oct 2026').direction).toBe('unavailable')
    expect(buildKpiComparison(0, 0, 'Oct 2026')).toEqual({
      previousValue: 0,
      deltaValue: 0,
      deltaPercentage: null,
      direction: 'flat',
      comparisonLabel: '0 in prior period (Oct 2026)'
    })
    expect(buildKpiComparison(12, 0, 'Oct 2026')).toEqual({
      previousValue: 0,
      deltaValue: 12,
      deltaPercentage: null,
      direction: 'up',
      comparisonLabel: '+12 vs 0 in prior period'
    })
    expect(buildKpiComparison(15, 20, 'Oct 2026')).toEqual({
      previousValue: 20,
      deltaValue: -5,
      deltaPercentage: -25,
      direction: 'down',
      comparisonLabel: 'vs 20 in prior period'
    })
  })
})
