import React, { useState, useMemo, useEffect, useRef } from 'react'
import { SearchableSelect } from '../common/SearchableSelect'
import {
  CheckSquare,
  Square,
  Search,
  Filter,
  FileCheck2,
  AlertCircle,
  CheckCircle2,
  Printer,
  RotateCcw,
  Clock,
  XCircle,
  FileSpreadsheet,
  Edit3,
  RefreshCw,
  Info,
  Zap,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  UserCheck,
  Send,
  Archive,
  History,
  Trash2,
  GitCompare
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { getLagosParts } from '../../lib/timezone'
import {
  StakeUnit,
  ActivityDefinition,
  ActivitySession,
  AttendanceRecord,
  SessionVisitor,
  MemberRecord,
  UserProfile,
  GatheringPlaceMonthlyReport,
  GatheringPlaceReportFilterCriteria,
  GatheringPlaceReportLeaderSnapshot,
  StakeLeaderSignature,
  AttendanceAdjustment,
  AttendanceCorrectionRecord,
  AppRole
} from '../../types/database'
import {
  gatheringPlaceReportService,
  normalizeReportItemsByUnit
} from '../../services/gatheringPlaceReportService'
import { attendanceAdjustmentService } from '../../services/attendanceAdjustmentService'
import { attendanceCorrectionService } from '../../services/attendanceCorrectionService'
import { participantDuplicateService } from '../../services/participantDuplicateService'
import { GatheringPlaceReportDocument } from './GatheringPlaceReportDocument'
import { SignatureManagementModal } from './SignatureManagementModal'
import { AttendanceAdjustmentModal } from './AttendanceAdjustmentModal'
import { AttendanceCorrectionModal } from './AttendanceCorrectionModal'
import { ReportEditModal } from './ReportEditModal'
import {
  ReportLifecycleActionModal,
  ReportLifecycleActionMode
} from './ReportLifecycleActionModal'
import { ReportVersionHistoryModal } from './ReportVersionHistoryModal'
import { exportToCsvAdvanced, exportToXlsxAdvanced, triggerPrintReport } from '../../lib/exportUtils'

interface GatheringPlaceMonthlyReportWorkspaceProps {
  units: StakeUnit[]
  activities: ActivityDefinition[]
  sessions: ActivitySession[]
  attendanceRecords?: AttendanceRecord[]
  sessionVisitors?: SessionVisitor[]
  members?: MemberRecord[]
  usersList?: UserProfile[]
  initialTab?: 'workspace' | 'history' | 'adjustments'
  adjustmentsViewMode?: 'both' | 'adjustments_only' | 'corrections_only'
  hideTopHeaderBar?: boolean
  onNavigateToReconciliation?: (opts?: { searchQuery?: string; selectedKeys?: string[] }) => void
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]

export const GatheringPlaceMonthlyReportWorkspace: React.FC<
  GatheringPlaceMonthlyReportWorkspaceProps
> = ({
  units,
  activities,
  sessions,
  attendanceRecords = [],
  sessionVisitors = [],
  members = [],
  usersList = [],
  initialTab = 'workspace',
  adjustmentsViewMode = 'both',
  hideTopHeaderBar = false,
  onNavigateToReconciliation
}) => {
  const {
    user,
    isStakeLeader,
    hasStakeWideReadAccess,
    assignedUnitIds,
    reportUnitFilter,
    canGenerateGatheringPlaceReport,
    canManageGatheringPlaceReports,
    canApproveGatheringPlaceReport,
    canInitiateAttendanceAdjustment,
    canApproveAttendanceAdjustment,
    canInitiateAttendanceCorrection,
    canOverrideAttendanceCorrection,
    canIdentifyDuplicateParticipants,
    duplicateReconciliationUnitFilter
  } = useAuth()

  // Authorized Approver Check: strictly system_admin or verified Stake President (never ysa_leader)
  const canApprove = canApproveGatheringPlaceReport

  // Fail-closed unit scope for report generation:
  // Stake-wide roles & explicitly stake-wide authorized YSA Leaders see all units;
  // Unit-assigned YSA Leaders see strictly their assigned units;
  // Unassigned YSA Leaders without explicit stake-wide authorization get 0 units.
  const authorizedUnits = useMemo(() => {
    if (hasStakeWideReadAccess) return units
    if (user?.roles.includes('ysa_leader')) {
      return units.filter((u) => assignedUnitIds.includes(u.id))
    }
    return []
  }, [units, hasStakeWideReadAccess, user?.roles, assignedUnitIds])

  // Current year & month defaults dynamically derived from Africa/Lagos
  const lagosNow = getLagosParts(new Date())
  const currentYear = lagosNow.year
  const [selectedYear, setSelectedYear] = useState<number>(lagosNow.year)
  const [selectedMonth, setSelectedMonth] = useState<number>(lagosNow.month)

  // Unit Selection State (scoped to authorizedUnits)
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>(() =>
    authorizedUnits.map((u) => u.id)
  )

  useEffect(() => {
    const allowedIds = new Set(authorizedUnits.map((u) => u.id))
    setSelectedUnitIds((prev) => {
      const filtered = prev.filter((id) => allowedIds.has(id))
      if (filtered.length === 0 && authorizedUnits.length > 0 && prev.length === 0) {
        return authorizedUnits.map((u) => u.id)
      }
      if (filtered.length !== prev.length) {
        return filtered.length > 0 ? filtered : authorizedUnits.map((u) => u.id)
      }
      return prev
    })
  }, [authorizedUnits])

  const isAllUnitsSelected =
    authorizedUnits.length > 0 &&
    selectedUnitIds.length === authorizedUnits.length &&
    hasStakeWideReadAccess

  // Activity Selection State
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([])
  const [selectedClassesByActivity, setSelectedClassesByActivity] = useState<
    Record<string, string[]>
  >({})

  // Period / Occurrence Filters
  const [specificPeriod, setSpecificPeriod] = useState<
    'full_month' | 'specific_dates' | 'selected_occurrences'
  >('full_month')
  const [startDate, setStartDate] = useState<string>('')
  const [endDate, setEndDate] = useState<string>('')
  const [selectedSessionIds, _setSelectedSessionIds] = useState<string[]>([])

  // Participant Filters
  const [memberClassification, setMemberClassification] = useState<
    'all' | 'members_only' | 'visitors_only'
  >('all')
  const [minimumVisitThreshold, setMinimumVisitThreshold] = useState<number>(5)
  const [participantSearchQuery, setParticipantSearchQuery] = useState<string>('')

  // Leader & Signature State
  const [signatures, setSignatures] = useState<StakeLeaderSignature[]>([])
  const [selectedLeaderId, setSelectedLeaderId] = useState<string>('')
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false)

  // Reports State
  const [reportsList, setReportsList] = useState<GatheringPlaceMonthlyReport[]>([])
  const [activeReport, setActiveReport] =
    useState<GatheringPlaceMonthlyReport | null>(null)
  const [viewUnitFilter, setViewUnitFilter] = useState<string | null>(null) // null = all stake
  const [activeTab, setActiveTab] = useState<'workspace' | 'history' | 'adjustments'>(initialTab)
  const [historyFilter, setHistoryFilter] = useState<'active' | 'archived' | 'withdrawn' | 'all'>('active')
  const [editModalReport, setEditModalReport] = useState<GatheringPlaceMonthlyReport | null>(null)
  const [lifecycleModalState, setLifecycleModalState] = useState<{
    mode: ReportLifecycleActionMode
    report: GatheringPlaceMonthlyReport
  } | null>(null)
  const [versionHistoryReport, setVersionHistoryReport] =
    useState<GatheringPlaceMonthlyReport | null>(null)
  const [acknowledgePreflightDuplicates, setAcknowledgePreflightDuplicates] = useState(false)

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab)
    }
  }, [initialTab])
  const [isAdjustmentModalOpen, setIsAdjustmentModalOpen] = useState(false)
  const [adjustmentsList, setAdjustmentsList] = useState<AttendanceAdjustment[]>([])
  const [_isLoadingAdjustments, setIsLoadingAdjustments] = useState(false)
  const [selectedAdjustmentIds, setSelectedAdjustmentIds] = useState<string[]>([])
  const [adjustmentActionComment, setAdjustmentActionComment] = useState('')
  const [isReviewingAdjustments, setIsReviewingAdjustments] = useState(false)
  const [isCorrectionModalOpen, setIsCorrectionModalOpen] = useState(false)
  const [correctionsList, setCorrectionsList] = useState<AttendanceCorrectionRecord[]>([])
  const [_isLoadingCorrections, setIsLoadingCorrections] = useState(false)

  // Live data state with DB fetch fallback
  const [liveAttendanceRecords, setLiveAttendanceRecords] = useState<AttendanceRecord[]>(attendanceRecords)
  const [liveSessionVisitors, setLiveSessionVisitors] = useState<SessionVisitor[]>(sessionVisitors)
  const [liveSessions, setLiveSessions] = useState<ActivitySession[]>(sessions)
  const [isLoadingMonthData, setIsLoadingMonthData] = useState<boolean>(false)
  const [monthDataError, setMonthDataError] = useState<string | null>(null)

  const reloadMonthData = async (
    yr: number,
    mo: number
  ): Promise<{
    sessions: ActivitySession[]
    attendanceRecords: AttendanceRecord[]
    sessionVisitors: SessionVisitor[]
  } | null> => {
    setIsLoadingMonthData(true)
    setMonthDataError(null)
    try {
      const res = await gatheringPlaceReportService.fetchMonthAttendanceData(yr, mo, {
        units,
        members
      })
      setLiveSessions(res.sessions)
      setLiveAttendanceRecords(res.attendanceRecords)
      setLiveSessionVisitors(res.sessionVisitors)
      return res
    } catch (err: any) {
      setMonthDataError(err.message || 'We could not retrieve the requested attendance information. Please try again.')
      return null
    } finally {
      setIsLoadingMonthData(false)
    }
  }

  useEffect(() => {
    if (attendanceRecords && attendanceRecords.length > 0) {
      setLiveAttendanceRecords(attendanceRecords)
      setLiveSessionVisitors(sessionVisitors || [])
      setLiveSessions(sessions || [])
      return
    }
    if (
      activeTab === 'workspace' ||
      isAdjustmentModalOpen ||
      isCorrectionModalOpen
    ) {
      void reloadMonthData(selectedYear, selectedMonth)
    }
  }, [
    selectedYear,
    selectedMonth,
    attendanceRecords.length,
    activeTab,
    isAdjustmentModalOpen,
    isCorrectionModalOpen
  ])

  // Pre-flight attendance frequency distribution calculation (computed only when Report Workspace tab is active)
  const attendanceDistribution = useMemo(() => {
    if (activeTab !== 'workspace') {
      return gatheringPlaceReportService.calculateAttendanceDistribution({
        attendanceRecords: [],
        sessionVisitors: [],
        eligibleSessions: [],
        minimumVisitThreshold,
        selectedUnitIds: [],
        isAllUnits: false,
        memberClassification
      })
    }
    return gatheringPlaceReportService.calculateAttendanceDistribution({
      attendanceRecords: liveAttendanceRecords,
      sessionVisitors: liveSessionVisitors,
      eligibleSessions: liveSessions,
      minimumVisitThreshold,
      selectedUnitIds,
      isAllUnits: isAllUnitsSelected,
      memberClassification
    })
  }, [
    activeTab,
    liveAttendanceRecords,
    liveSessionVisitors,
    liveSessions,
    minimumVisitThreshold,
    selectedUnitIds,
    isAllUnitsSelected,
    memberClassification
  ])

  // Review & Correction Modals
  const [showReviewModal, setShowReviewModal] = useState<
    'approve' | 'disapprove' | 'request_correction' | null
  >(null)
  const [reviewComment, setReviewComment] = useState('')
  const [isProcessingAction, setIsProcessingAction] = useState(false)
  const [feedbackMessage, setFeedbackMessage] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  // Derive Stake YSA Leaders list for selector:
  // Strictly stake_presidency or ysa_leader.
  // system_admin is EXCLUDED unless they also hold stake_presidency or ysa_leader.
  // Combines usersList and active stake_leader_signatures without equating generator with signatory.
  const availableLeaders = useMemo(() => {
    const byId = new Map<string, UserProfile>()

    usersList
      .filter((u) => u.roles.includes('ysa_leader') || u.roles.includes('stake_presidency'))
      .forEach((u) => byId.set(u.id, u))

    signatures
      .filter((s) => s.isActive)
      .forEach((s) => {
        if (!byId.has(s.userId)) {
          const fallbackRoles: AppRole[] = ['ysa_leader']
          byId.set(s.userId, {
            id: s.userId,
            fullName: s.fullName,
            email: '',
            phoneNumber: s.phoneNumber,
            roles: fallbackRoles,
            accountStatus: 'active' as const,
            createdAt: s.createdAt
          })
        }
      })

    if (
      user &&
      (user.roles.includes('ysa_leader') || user.roles.includes('stake_presidency')) &&
      !byId.has(user.id)
    ) {
      byId.set(user.id, user)
    }

    return Array.from(byId.values())
  }, [usersList, signatures, user])

  // Load signatures and past reports
  const loadSignaturesAndReports = async () => {
    if (!user) return
    try {
      const sigs = await gatheringPlaceReportService.listSignatures()
      setSignatures(sigs)
      const activeSigs = sigs.filter((s) => s.isActive)
      if (activeSigs.length > 0 && !selectedLeaderId) {
        setSelectedLeaderId(activeSigs[0].userId)
      } else if (sigs.length > 0 && !selectedLeaderId) {
        setSelectedLeaderId(sigs[0].userId)
      } else if (!selectedLeaderId && availableLeaders.length > 0) {
        setSelectedLeaderId(availableLeaders[0].id)
      }

      const list = await gatheringPlaceReportService.listReports(user)
      setReportsList(list)
    } catch {
      // Non-blocking
    }
  }

  const loadAdjustments = async () => {
    setIsLoadingAdjustments(true)
    try {
      const list = await attendanceAdjustmentService.listAdjustments()
      setAdjustmentsList(list)
    } catch {
      // Non-blocking
    } finally {
      setIsLoadingAdjustments(false)
    }
  }

  const loadCorrections = async () => {
    setIsLoadingCorrections(true)
    try {
      const list = await attendanceCorrectionService.listCorrections()
      setCorrectionsList(list)
    } catch {
      // Non-blocking
    } finally {
      setIsLoadingCorrections(false)
    }
  }

  const hasLoadedSignaturesRef = useRef(false)
  const hasLoadedAdjustmentsRef = useRef(false)
  const hasLoadedCorrectionsRef = useRef(false)

  useEffect(() => {
    if (
      (activeTab === 'workspace' || activeTab === 'history') &&
      !hasLoadedSignaturesRef.current
    ) {
      hasLoadedSignaturesRef.current = true
      void loadSignaturesAndReports()
    }
    if (
      activeTab === 'adjustments' &&
      adjustmentsViewMode !== 'corrections_only' &&
      !hasLoadedAdjustmentsRef.current
    ) {
      hasLoadedAdjustmentsRef.current = true
      void loadAdjustments()
    }
    if (
      activeTab === 'adjustments' &&
      adjustmentsViewMode !== 'adjustments_only' &&
      !hasLoadedCorrectionsRef.current
    ) {
      hasLoadedCorrectionsRef.current = true
      void loadCorrections()
    }
  }, [user, activeTab, adjustmentsViewMode])

  const handleReviewAdjustments = async (action: 'approve' | 'reject') => {
    if (!user || selectedAdjustmentIds.length === 0) return
    setIsReviewingAdjustments(true)
    setFeedbackMessage(null)
    try {
      const res = await attendanceAdjustmentService.reviewAdjustments(
        selectedAdjustmentIds,
        action,
        adjustmentActionComment,
        user
      )
      setFeedbackMessage({
        type: 'success',
        text: `Successfully ${action === 'approve' ? 'approved and applied' : 'rejected'} ${res.count} adjustment request(s).`
      })
      setSelectedAdjustmentIds([])
      setAdjustmentActionComment('')
      loadAdjustments()
      reloadMonthData(selectedYear, selectedMonth)
      loadSignaturesAndReports()
    } catch (err: any) {
      setFeedbackMessage({
        type: 'error',
        text: err.message || 'Failed to review adjustments.'
      })
    } finally {
      setIsReviewingAdjustments(false)
    }
  }

  const handleGenerateRevisedReport = async (oldReport: GatheringPlaceMonthlyReport) => {
    if (!user) return
    setFeedbackMessage(null)

    const freshData = await reloadMonthData(oldReport.reportingYear, oldReport.reportingMonth)
    const sessionsToUse = freshData?.sessions || liveSessions
    const recordsToUse = freshData?.attendanceRecords || liveAttendanceRecords
    const visitorsToUse = freshData?.sessionVisitors || liveSessionVisitors

    const revisedSnapshot = gatheringPlaceReportService.buildReportSnapshot({
      year: oldReport.reportingYear,
      month: oldReport.reportingMonth,
      monthName: oldReport.monthName,
      units,
      activities,
      sessions: sessionsToUse,
      attendanceRecords: recordsToUse,
      sessionVisitors: visitorsToUse,
      members,
      criteria: oldReport.filterCriteria,
      selectedLeader: resolvedLeaderSnapshot,
      generatedBy: user,
      existingVersion: oldReport.version,
      parentReportId: oldReport.id
    })

    try {
      const persisted = await gatheringPlaceReportService.createReport(
        revisedSnapshot,
        user
      )
      setActiveReport(persisted)
      loadSignaturesAndReports()
      setFeedbackMessage({
        type: 'success',
        text:
          persisted.status === 'approved'
            ? `Revised Report (v${persisted.version}) generated and approved. Previous v${oldReport.version} remains archived as an immutable snapshot.`
            : `Revised Report (v${persisted.version}) submitted for Stake President approval. Previous v${oldReport.version} remains preserved as an immutable snapshot.`
      })
    } catch (err: any) {
      setFeedbackMessage({
        type: 'error',
        text: err.message || 'Failed to generate revised report.'
      })
    }
  }

  const handleResubmitUnapprovedReport = async (existingReport: GatheringPlaceMonthlyReport) => {
    if (!user || existingReport.status === 'approved') return
    setFeedbackMessage(null)

    const freshData = await reloadMonthData(selectedYear, selectedMonth)
    const sessionsToUse = freshData?.sessions || liveSessions
    const recordsToUse = freshData?.attendanceRecords || liveAttendanceRecords
    const visitorsToUse = freshData?.sessionVisitors || liveSessionVisitors

    const updatedSnapshot = gatheringPlaceReportService.buildReportSnapshot({
      year: selectedYear,
      month: selectedMonth,
      monthName: MONTH_NAMES[selectedMonth - 1],
      units,
      activities,
      sessions: sessionsToUse,
      attendanceRecords: recordsToUse,
      sessionVisitors: visitorsToUse,
      members,
      criteria: currentCriteria,
      selectedLeader: resolvedLeaderSnapshot,
      generatedBy: user,
      existingVersion: existingReport.version,
      parentReportId: existingReport.parentReportId || null
    })

    try {
      const regenerated = await gatheringPlaceReportService.regenerateReport(
        existingReport,
        updatedSnapshot,
        user,
        'Revised and resubmitted per review feedback.'
      )
      setActiveReport(regenerated)
      loadSignaturesAndReports()
      setFeedbackMessage({
        type: 'success',
        text:
          regenerated.status === 'approved'
            ? `Report v${regenerated.version} updated and approved.`
            : `Report v${regenerated.version} updated and resubmitted for Stake President approval.`
      })
    } catch (err: any) {
      setFeedbackMessage({
        type: 'error',
        text: err.message || 'Failed to resubmit report.'
      })
    }
  }

  // Resolved Leader Snapshot
  const resolvedLeaderSnapshot: GatheringPlaceReportLeaderSnapshot = useMemo(() => {
    const sig = signatures.find((s) => s.userId === selectedLeaderId)
    const leaderUser = availableLeaders.find((l) => l.id === selectedLeaderId)
    const role = leaderUser?.roles.includes('stake_presidency')
      ? 'stake_presidency'
      : leaderUser?.roles.includes('ysa_leader')
      ? 'ysa_leader'
      : undefined

    return {
      userId: selectedLeaderId,
      fullName: sig?.fullName || leaderUser?.fullName || 'Stake YSA Leadership',
      phoneNumber: sig?.phoneNumber || leaderUser?.phoneNumber || '08083238902',
      signatureDataUrl: sig?.signatureDataUrl || '',
      role: role || null,
      signedAt: new Date().toISOString()
    }
  }, [selectedLeaderId, signatures, availableLeaders])

  // Derived Title
  const derivedReportTitle = `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear} Gathering Place Monthly Report`

  // Toggle All Units (strictly within authorizedUnits)
  const handleToggleAllUnits = () => {
    const allAuthorizedSelected =
      authorizedUnits.length > 0 && selectedUnitIds.length === authorizedUnits.length
    if (allAuthorizedSelected) {
      setSelectedUnitIds([])
    } else {
      setSelectedUnitIds(authorizedUnits.map((u) => u.id))
    }
  }

  // Toggle Single Unit
  const handleToggleUnit = (unitId: string) => {
    setSelectedUnitIds((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    )
  }

  // Toggle Activity Selection
  const handleToggleActivity = (actId: string) => {
    setSelectedActivityIds((prev) =>
      prev.includes(actId) ? prev.filter((id) => id !== actId) : [...prev, actId]
    )
  }

  // Toggle Class for Activity
  const handleToggleClassForActivity = (actId: string, cls: string) => {
    setSelectedClassesByActivity((prev) => {
      const current = prev[actId] || []
      const updated = current.includes(cls)
        ? current.filter((c) => c !== cls)
        : [...current, cls]
      return { ...prev, [actId]: updated }
    })
  }

  // Live Expected Visits Calculation
  const liveExpectedVisitsResult = useMemo(() => {
    return gatheringPlaceReportService.calculateExpectedVisits({
      year: selectedYear,
      month: selectedMonth,
      sessions: liveSessions,
      selectedActivityIds,
      selectedClassesByActivity,
      specificPeriod,
      startDate: specificPeriod === 'specific_dates' ? startDate : undefined,
      endDate: specificPeriod === 'specific_dates' ? endDate : undefined,
      selectedSessionIds:
        specificPeriod === 'selected_occurrences' ? selectedSessionIds : undefined
    })
  }, [
    selectedYear,
    selectedMonth,
    liveSessions,
    selectedActivityIds,
    selectedClassesByActivity,
    specificPeriod,
    startDate,
    endDate,
    selectedSessionIds
  ])

  // Current Criteria Object
  const currentCriteria: GatheringPlaceReportFilterCriteria = useMemo(() => {
    return {
      year: selectedYear,
      month: selectedMonth,
      monthName: MONTH_NAMES[selectedMonth - 1],
      selectedUnitIds,
      isAllUnits: isAllUnitsSelected,
      selectedActivityIds,
      selectedClassesByActivity,
      specificPeriod,
      startDate: specificPeriod === 'specific_dates' ? startDate : undefined,
      endDate: specificPeriod === 'specific_dates' ? endDate : undefined,
      selectedSessionIds:
        specificPeriod === 'selected_occurrences' ? selectedSessionIds : undefined,
      memberClassification,
      minimumVisitThreshold,
      searchQuery: participantSearchQuery,
      selectedLeaderId
    }
  }, [
    selectedYear,
    selectedMonth,
    selectedUnitIds,
    isAllUnitsSelected,
    selectedActivityIds,
    selectedClassesByActivity,
    specificPeriod,
    startDate,
    endDate,
    selectedSessionIds,
    memberClassification,
    minimumVisitThreshold,
    participantSearchQuery,
    selectedLeaderId
  ])

  const preflightDuplicates = useMemo(() => {
    if (activeTab !== 'workspace') return []
    if (selectedUnitIds.length === 0) return []
    const effectiveUnits =
      duplicateReconciliationUnitFilter !== null
        ? selectedUnitIds.filter((uid) => duplicateReconciliationUnitFilter.includes(uid))
        : selectedUnitIds

    if (effectiveUnits.length === 0) return []

    const summaries = participantDuplicateService.buildParticipantIdentitySummaries({
      members,
      attendanceRecords: liveAttendanceRecords,
      sessionVisitors: liveSessionVisitors,
      sessions: liveSessions,
      units
    })

    return participantDuplicateService.detectDuplicateParticipants({
      participants: summaries,
      unitScopeIds: effectiveUnits
    })
  }, [
    activeTab,
    selectedUnitIds,
    duplicateReconciliationUnitFilter,
    members,
    liveAttendanceRecords,
    liveSessionVisitors,
    liveSessions,
    units
  ])

  useEffect(() => {
    setAcknowledgePreflightDuplicates(false)
  }, [selectedYear, selectedMonth, selectedUnitIds])

  const filteredReportsList = useMemo(() => {
    return reportsList.filter((rep) => {
      if (rep.status === 'withdrawn' && !canManageGatheringPlaceReports) {
        return false
      }
      if (historyFilter === 'active') {
        return rep.status !== 'archived' && rep.status !== 'withdrawn'
      }
      if (historyFilter === 'archived') {
        return rep.status === 'archived'
      }
      if (historyFilter === 'withdrawn') {
        return rep.status === 'withdrawn' && canManageGatheringPlaceReports
      }
      return true
    })
  }, [reportsList, historyFilter, canManageGatheringPlaceReports])

  // Handle Generate Report
  const handleGenerateReport = async () => {
    if (!user) return
    if (selectedUnitIds.length === 0) {
      setFeedbackMessage({
        type: 'error',
        text: 'Please select at least one unit to include in the report.'
      })
      return
    }

    if (preflightDuplicates.length > 0 && !acknowledgePreflightDuplicates) {
      setFeedbackMessage({
        type: 'error',
        text: `${preflightDuplicates.length} unresolved potential duplicate participant pair(s) detected in the selected units/period. Inspect & reconcile duplicates or check the acknowledgment confirmation before generating.`
      })
      return
    }

    setFeedbackMessage(null)
    const unresolvedDuplicateWarning =
      preflightDuplicates.length > 0
        ? {
            candidateCount: preflightDuplicates.length,
            highConfidenceCount: preflightDuplicates.filter(
              (d) => d.confidenceLevel === 'high'
            ).length,
            acknowledgedBy: user.id,
            acknowledgedAt: new Date().toISOString(),
            acknowledgedNote:
              'Confirmed by report generator while unresolved duplicate suggestions remained open; records were not auto-merged.',
            samplePairs: preflightDuplicates.slice(0, 5).map((d) => ({
              fingerprint: d.fingerprint,
              names: d.participants.map((p) => p.fullName),
              confidenceLevel: d.confidenceLevel
            }))
          }
        : null

    const reportSnapshot = gatheringPlaceReportService.buildReportSnapshot({
      year: selectedYear,
      month: selectedMonth,
      monthName: MONTH_NAMES[selectedMonth - 1],
      units,
      activities,
      sessions: liveSessions,
      attendanceRecords: liveAttendanceRecords,
      sessionVisitors: liveSessionVisitors,
      members,
      criteria: currentCriteria,
      selectedLeader: resolvedLeaderSnapshot,
      generatedBy: user,
      unresolvedDuplicateWarning
    })

    try {
      const persisted = await gatheringPlaceReportService.createReport(
        reportSnapshot,
        user
      )
      setActiveReport(persisted)
      setViewUnitFilter(null)
      loadSignaturesAndReports()
      setFeedbackMessage({
        type: 'success',
        text:
          persisted.status === 'approved'
            ? 'Report successfully generated and approved!'
            : 'Report successfully generated and submitted for Stake President approval.'
      })
    } catch (err: any) {
      setFeedbackMessage({
        type: 'error',
        text: err.message || 'Failed to generate report.'
      })
    }
  }

  // Handle Review Action (Approve / Disapprove / Request Correction)
  const handleExecuteReview = async () => {
    if (!activeReport || !user || !showReviewModal) return
    setIsProcessingAction(true)
    try {
      const result = await gatheringPlaceReportService.reviewReport(
        activeReport.id,
        showReviewModal,
        reviewComment,
        user
      )
      setActiveReport((prev) =>
        prev
          ? {
              ...prev,
              status: result.status as any,
              approvedBy: showReviewModal === 'approve' ? user.id : null,
              approvedByName: showReviewModal === 'approve' ? user.fullName : null,
              approvedAt:
                showReviewModal === 'approve' ? new Date().toISOString() : null,
              approvalNote: showReviewModal === 'approve' ? reviewComment : null,
              disapprovedBy: showReviewModal === 'disapprove' ? user.id : null,
              disapprovalReason:
                showReviewModal === 'disapprove' ? reviewComment : null,
              correctionRequestedBy:
                showReviewModal === 'request_correction' ? user.id : null,
              correctionComment:
                showReviewModal === 'request_correction' ? reviewComment : null
            }
          : null
      )
      setShowReviewModal(null)
      setReviewComment('')
      loadSignaturesAndReports()
      setFeedbackMessage({
        type: 'success',
        text: `Report status updated to ${result.status}.`
      })
    } catch (err: any) {
      setFeedbackMessage({
        type: 'error',
        text: err.message || 'Failed to submit review action.'
      })
    } finally {
      setIsProcessingAction(false)
    }
  }

  // Print Handler (Disabled when unapproved)
  const handlePrintReport = () => {
    if (!activeReport || activeReport.status !== 'approved') return
    triggerPrintReport(activeReport.reportTitle, 'gathering-place-report-document')
  }

  // Export to Excel / CSV
  const handleExportSpreadsheet = (format: 'xlsx' | 'csv') => {
    if (!activeReport || activeReport.status !== 'approved') return
    const filename = `${activeReport.reportTitle.replace(/\s+/g, '_')}_Approved`
    const columns = [
      { key: 'serialNumber', label: 'S/N' },
      { key: 'attendeeName', label: 'Member Name' },
      { key: 'unitName', label: 'Ward/Branch' },
      { key: 'classGroupDisplay', label: 'Class/Group' },
      { key: 'totalVisits', label: 'Total Visits' }
    ]
    const rawItems = viewUnitFilter
      ? (activeReport.items || []).filter(
          (i) => i.unitId === viewUnitFilter || i.unitName === viewUnitFilter
        )
      : activeReport.items || []
    const items = normalizeReportItemsByUnit(rawItems)

    const metadata = {
      title: activeReport.reportTitle,
      subtitle: `EXPECTED VISIT FOR THE MONTH FOR EACH YA IS ${activeReport.expectedVisitsPerYa}`,
      generatedAt: activeReport.generatedAt,
      periodLabel: `${activeReport.monthName} ${activeReport.reportingYear}`,
      scopeLabel:
        viewUnitFilter ||
        (activeReport.unitIds.length === units.length
          ? 'All 8 Stake Units (Abeokuta, Nigeria, Obantoko Stake)'
          : `${activeReport.unitIds.length} Units (Abeokuta, Nigeria, Obantoko Stake)`),
      totalRecords: items.length,
      uniqueAttendees: items.length
    }

    if (format === 'xlsx') {
      exportToXlsxAdvanced(filename, metadata, columns, items as any)
    } else {
      exportToCsvAdvanced(filename, metadata, columns, items as any)
    }
  }

  return (
    <div className="space-y-6">
      {/* Signature Management Modal */}
      {user && (
        <SignatureManagementModal
          isOpen={isSignatureModalOpen}
          onClose={() => setIsSignatureModalOpen(false)}
          currentUser={user}
          leaders={availableLeaders}
          existingSignatures={signatures}
          onSignatureUpdated={loadSignaturesAndReports}
        />
      )}

      {/* Attendance Adjustment Modal */}
      {user && (
        <AttendanceAdjustmentModal
          isOpen={isAdjustmentModalOpen}
          onClose={() => setIsAdjustmentModalOpen(false)}
          sessions={liveSessions}
          members={members}
          units={units}
          allMonthAttendance={liveAttendanceRecords}
          currentUser={user}
          onAdjustmentApplied={() => {
            reloadMonthData(selectedYear, selectedMonth)
            loadAdjustments()
            loadSignaturesAndReports()
          }}
        />
      )}

      {/* Consent-Based Attendance Correction Modal */}
      {user && (
        <AttendanceCorrectionModal
          isOpen={isCorrectionModalOpen}
          onClose={() => setIsCorrectionModalOpen(false)}
          currentUser={user}
          canOverride={canOverrideAttendanceCorrection}
          allowedUnitIds={reportUnitFilter}
          units={units}
          sessions={liveSessions}
          attendanceRecords={liveAttendanceRecords}
          sessionVisitors={liveSessionVisitors}
          members={members}
          onCompleted={() => {
            reloadMonthData(selectedYear, selectedMonth)
            loadCorrections()
            loadSignaturesAndReports()
          }}
        />
      )}

      {/* Review Modal (Approve, Disapprove, Request Correction) */}
      {showReviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 text-slate-100 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white capitalize">
              {showReviewModal === 'approve'
                ? 'Approve Gathering Place Report'
                : showReviewModal === 'disapprove'
                ? 'Disapprove Gathering Place Report'
                : 'Request Report Corrections'}
            </h3>
            <p className="text-xs text-slate-400">
              {showReviewModal === 'approve'
                ? 'Approving this report will finalize visit calculations and immediately release unit-specific copies to the respective Bishops and Branch Presidents.'
                : showReviewModal === 'disapprove'
                ? 'Disapproving this report prevents distribution and locks downloads. Please state the reason for disapproval.'
                : 'Explain what corrections the report generator must make before resubmitting for approval.'}
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                {showReviewModal === 'approve' ? 'Approval Note (Optional)' : 'Reason / Comment (Required)'}
              </label>
              <textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder={
                  showReviewModal === 'approve'
                    ? 'e.g. Verified and approved for stake reimbursement distribution.'
                    : 'e.g. Please recalculate including ICT class attendance.'
                }
                rows={3}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="flex justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowReviewModal(null)
                  setReviewComment('')
                }}
                disabled={isProcessingAction}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteReview}
                disabled={
                  isProcessingAction ||
                  (showReviewModal !== 'approve' && !reviewComment.trim())
                }
                className={`px-4 py-2 rounded-xl text-xs font-semibold transition ${
                  showReviewModal === 'approve'
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : showReviewModal === 'disapprove'
                    ? 'bg-red-600 hover:bg-red-500 text-white'
                    : 'bg-amber-600 hover:bg-amber-500 text-white'
                }`}
              >
                {isProcessingAction ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Header & Section Switcher */}
      {!hideTopHeaderBar && (
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-lg">
        <div>
          <div className="flex items-center space-x-2">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
              Gathering Place
            </span>
            <span className="text-xs text-slate-400">
              Official Area Reimbursement & Attendance Module
            </span>
          </div>
          <h2 className="text-lg font-black text-white tracking-wide mt-1">
            Gathering Place Monthly Report Workspace
          </h2>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={() => setActiveTab('workspace')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'workspace'
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-900/40'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Generate & Preview</span>
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'history'
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-900/40'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Past Reports ({reportsList.length})</span>
          </button>
          {(canInitiateAttendanceAdjustment ||
            canApproveAttendanceAdjustment ||
            isStakeLeader ||
            canInitiateAttendanceCorrection) && (
            <button
              onClick={() => setActiveTab('adjustments')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1.5 ${
                activeTab === 'adjustments'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-900/40'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>
                Adjustments &amp; Corrections
                {adjustmentsList.filter((a) => a.status === 'pending_approval').length +
                  correctionsList.filter((c) => c.status === 'pending_consent').length >
                  0 && (
                  <span className="ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-slate-950 font-bold">
                    {adjustmentsList.filter((a) => a.status === 'pending_approval').length +
                      correctionsList.filter((c) => c.status === 'pending_consent').length}
                  </span>
                )}
              </span>
            </button>
          )}
        </div>
      </div>
      )}

      {feedbackMessage && (
        <div
          className={`p-4 rounded-xl flex items-center space-x-3 text-xs border ${
            feedbackMessage.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-800 text-emerald-200'
              : 'bg-red-950/60 border-red-800 text-red-200'
          }`}
        >
          {feedbackMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{feedbackMessage.text}</span>
        </div>
      )}

      {/* Main Tab 1: Configuration Workspace & Document Preview */}
      {activeTab === 'workspace' && (
        <div className="space-y-6">
          {/* Configuration Grid */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-6">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                <Filter className="w-4 h-4 text-emerald-400" />
                <span>1. Report Configuration & Criteria</span>
              </h3>
              <div className="text-xs text-slate-400 font-mono">
                Title:{' '}
                <span className="text-emerald-400 font-bold">
                  {derivedReportTitle}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Section A: Reporting Month and Year */}
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <label className="block text-xs font-bold text-slate-200">
                  A. Reporting Month & Year
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">
                      Month
                    </span>
                    <SearchableSelect
                      value={String(selectedMonth)}
                      onChange={(val) => setSelectedMonth(Number(val))}
                      ariaLabel="Reporting Month"
                      searchPlaceholder="Search month..."
                      options={MONTH_NAMES.map((m, idx) => ({
                        value: String(idx + 1),
                        label: m
                      }))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">
                      Year
                    </span>
                    <select
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    >
                      {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400">
                  Derived Title:{' '}
                  <span className="text-slate-200 font-medium">
                    {derivedReportTitle}
                  </span>
                </div>
              </div>

              {/* Section B: Units to Include */}
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-200">
                    B. Units to Include ({selectedUnitIds.length} / {authorizedUnits.length})
                  </label>
                  {authorizedUnits.length > 1 && (
                    <button
                      type="button"
                      onClick={handleToggleAllUnits}
                      className="text-[11px] text-emerald-400 hover:underline font-semibold"
                    >
                      {selectedUnitIds.length === authorizedUnits.length ? 'Deselect All' : 'Select All Authorized'}
                    </button>
                  )}
                </div>
                {authorizedUnits.length === 0 ? (
                  <div className="p-3 bg-amber-950/60 border border-amber-700/70 rounded-lg text-[11px] text-amber-200">
                    Fail-closed scope: Your YSA Leader account has no assigned units and no explicit stake-wide authorization. Contact a System Administrator to assign unit scope.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto pr-1">
                    {authorizedUnits.map((unit) => {
                      const isSelected = selectedUnitIds.includes(unit.id)
                      return (
                        <button
                          key={unit.id}
                          type="button"
                          onClick={() => handleToggleUnit(unit.id)}
                          className={`px-2 py-1.5 rounded-lg text-[11px] font-medium text-left transition flex items-center space-x-1.5 cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-950 border border-emerald-700 text-emerald-200'
                              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-600 flex-shrink-0" />
                          )}
                          <span className="truncate">{unit.unitName}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Section F: Stake YSA Leader & E-Signature */}
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-200">
                    F. Stake YSA Leader Sign-Off
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsSignatureModalOpen(true)}
                    className="text-[11px] text-emerald-400 hover:underline font-semibold"
                  >
                    Manage Signatures
                  </button>
                </div>
                <div>
                  <SearchableSelect
                    value={selectedLeaderId}
                    onChange={(val) => setSelectedLeaderId(val)}
                    ariaLabel="Select Stake YSA Leader Sign-Off"
                    searchPlaceholder="Search leaders..."
                    options={availableLeaders.map((ldr) => ({
                      value: ldr.id,
                      label: ldr.fullName
                    }))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div className="text-[11px] text-slate-400 space-y-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                  <div>
                    <span className="text-slate-500">Name:</span>{' '}
                    <span className="text-slate-200 font-semibold">
                      {resolvedLeaderSnapshot.fullName}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Contact:</span>{' '}
                    <span className="text-slate-200 font-mono">
                      {resolvedLeaderSnapshot.phoneNumber}
                    </span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span className="text-slate-500">Signature:</span>
                    {resolvedLeaderSnapshot.signatureDataUrl ? (
                      <span className="text-emerald-400 text-[10px] font-bold">
                        Attached (PNG)
                      </span>
                    ) : (
                      <span className="text-amber-400 text-[10px]">
                        Pending Upload
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Activities and Period Filters */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-slate-800/80">
              {/* Section C: Activities & Classes to Include */}
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-200">
                    C. Activities & Classes to Include
                  </label>
                  <div className="text-[10px] text-slate-400">
                    {selectedActivityIds.length === 0
                      ? 'All activities included'
                      : `${selectedActivityIds.length} activities selected`}
                  </div>
                </div>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {activities.map((act) => {
                    const isSelected =
                      selectedActivityIds.length === 0 ||
                      selectedActivityIds.includes(act.id)
                    const hasClasses =
                      act.classOptions && act.classOptions.length > 0
                    return (
                      <div
                        key={act.id}
                        className="p-2.5 bg-slate-900 border border-slate-800 rounded-lg space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => handleToggleActivity(act.id)}
                            className="flex items-center space-x-2 text-xs text-left cursor-pointer"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 text-slate-600 flex-shrink-0" />
                            )}
                            <span className="font-semibold text-white">
                              {act.title}
                            </span>
                            <span className="text-[10px] text-slate-400 font-normal">
                              ({act.category})
                            </span>
                          </button>
                        </div>
                        {/* If Activity has multi-classes (e.g. Skill Acquisition), allow granular class checkboxes */}
                        {hasClasses && isSelected && (
                          <div className="pl-5 pt-1 border-t border-slate-800/60 grid grid-cols-2 gap-1 text-[11px]">
                            {act.classOptions!.map((cls) => {
                              const selectedClasses =
                                selectedClassesByActivity[act.id] || []
                              const isClassSelected =
                                selectedClasses.length === 0 ||
                                selectedClasses.includes(cls)
                              return (
                                <button
                                  key={cls}
                                  type="button"
                                  onClick={() =>
                                    handleToggleClassForActivity(act.id, cls)
                                  }
                                  className={`px-2 py-1 rounded text-left text-[10px] flex items-center space-x-1 transition ${
                                    isClassSelected
                                      ? 'text-emerald-300 font-semibold'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  <span>{isClassSelected ? '•' : '○'}</span>
                                  <span className="truncate">{cls}</span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Section D & E: Occurrence Periods & Participant Filters */}
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <label className="block text-xs font-bold text-slate-200">
                  D & E. Occurrence Periods & Participant Thresholds
                </label>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">
                      Period Scope
                    </span>
                    <select
                      value={specificPeriod}
                      onChange={(e) => setSpecificPeriod(e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="full_month">Full Reporting Month</option>
                      <option value="specific_dates">Specific Date Range</option>
                    </select>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">
                      Min. Visit Threshold
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={minimumVisitThreshold}
                      onChange={(e) =>
                        setMinimumVisitThreshold(Math.max(0, Number(e.target.value)))
                      }
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                      placeholder="e.g. 5 and above"
                    />
                  </div>
                </div>

                {specificPeriod === 'specific_dates' && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">
                        Start Date
                      </span>
                      <input
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">
                        End Date
                      </span>
                      <input
                        type="date"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">
                    Participant Classification
                  </span>
                  <div className="flex space-x-2 text-xs">
                    {(['all', 'members_only', 'visitors_only'] as const).map(
                      (mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setMemberClassification(mode)}
                          className={`flex-1 py-1.5 rounded-lg capitalize text-[11px] font-semibold border ${
                            memberClassification === mode
                              ? 'bg-emerald-950 border-emerald-600 text-emerald-200'
                              : 'bg-slate-900 border-slate-800 text-slate-400'
                          }`}
                        >
                          {mode.replace('_', ' ')}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">
                    Search Participant
                  </span>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={participantSearchQuery}
                      onChange={(e) => setParticipantSearchQuery(e.target.value)}
                      placeholder="Filter by name..."
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Data Retrieval Error Alert */}
            {monthDataError && (
              <div className="p-4 bg-red-950/70 border border-red-800 rounded-xl flex items-center justify-between text-xs text-red-200">
                <div className="flex items-center space-x-3">
                  <AlertCircle className="w-5 h-5 flex-shrink-0 text-red-400" />
                  <div>
                    <span className="font-bold">Data Retrieval Error: </span>
                    <span>{monthDataError}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => reloadMonthData(selectedYear, selectedMonth)}
                  disabled={isLoadingMonthData}
                  className="px-3 py-1 bg-red-900 hover:bg-red-800 text-white rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMonthData ? 'animate-spin' : ''}`} />
                  <span>Retry Fetch</span>
                </button>
              </div>
            )}

            {/* Pre-flight Attendance Reconciliation & Diagnostics Panel */}
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center space-x-2">
                  <Info className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Pre-Flight Reconciliation & Diagnostics ({MONTH_NAMES[selectedMonth - 1]} {selectedYear})
                  </span>
                </div>
                <div className="flex items-center space-x-2">
                  {isLoadingMonthData ? (
                    <span className="text-[11px] text-amber-400 flex items-center space-x-1">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Loading attendance records...</span>
                    </span>
                  ) : (
                    <span className="text-[11px] text-emerald-400 font-medium">
                      ✓ Synchronized with live records
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => reloadMonthData(selectedYear, selectedMonth)}
                    disabled={isLoadingMonthData}
                    className="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded text-xs transition"
                    title="Reload live month attendance records"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMonthData ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Metric Breakdown Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-900/80 border border-slate-800 p-2.5 rounded-lg">
                  <span className="text-[10px] text-slate-400 uppercase block font-semibold">Held Sessions</span>
                  <div className="text-base font-black text-white mt-0.5">
                    {liveExpectedVisitsResult.eligibleSessions.length}{' '}
                    <span className="text-[11px] font-normal text-slate-400">
                      of {liveSessions.filter((s) => s.status !== 'cancelled').length} in month
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {selectedActivityIds.length === 0
                      ? 'All activities included'
                      : `${selectedActivityIds.length} activity selected`}
                  </span>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 p-2.5 rounded-lg">
                  <span className="text-[10px] text-slate-400 uppercase block font-semibold">Total Check-Ins</span>
                  <div className="text-base font-black text-white mt-0.5">
                    {attendanceDistribution.totalRecords}
                  </div>
                  <span className="text-[10px] text-slate-500">
                    Recorded check-in events
                  </span>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 p-2.5 rounded-lg">
                  <span className="text-[10px] text-slate-400 uppercase block font-semibold">Distinct Attendees</span>
                  <div className="text-base font-black text-white mt-0.5">
                    {attendanceDistribution.totalDistinctAttendees}
                  </div>
                  <span className="text-[10px] text-slate-500">
                    Unique participants in DB
                  </span>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 p-2.5 rounded-lg">
                  <span className="text-[10px] text-emerald-400 uppercase block font-semibold">Qualifying Attendees</span>
                  <div className="text-base font-black text-emerald-300 mt-0.5">
                    {attendanceDistribution.qualifyingCount}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Visits &ge; {minimumVisitThreshold} threshold
                  </span>
                </div>
              </div>

              {/* Audited Attendance Source Reconciliation Grid */}
              <div className="pt-2 border-t border-slate-800/80 space-y-2">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-1">
                  <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Audited Attendance Source Reconciliation:
                  </span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-semibold border ${
                    attendanceDistribution.reconciliation?.isReconciled
                      ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                      : 'bg-amber-950/60 border-amber-500/60 text-amber-300'
                  }`}>
                    {attendanceDistribution.reconciliation?.isReconciled
                      ? '✓ 100% Mathematically Reconciled'
                      : '⚠️ Reconciliation Variance Detected'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                  <div className="bg-slate-900/90 border border-slate-800 p-2 rounded-lg">
                    <span className="text-[10px] text-slate-400 uppercase block font-semibold">Original Check-Ins</span>
                    <strong className="text-sm font-mono text-white">
                      {attendanceDistribution.reconciliation?.originalValidAttendance ?? attendanceDistribution.totalRecords}
                    </strong>
                    <span className="text-[9px] block text-slate-500">terminal check-ins</span>
                  </div>

                  <div className="bg-slate-900/90 border border-emerald-900/40 p-2 rounded-lg">
                    <span className="text-[10px] text-emerald-400 uppercase block font-semibold">+ Applied Additions</span>
                    <strong className="text-sm font-mono text-emerald-300">
                      +{attendanceDistribution.reconciliation?.appliedManualAdditions ?? 0}
                    </strong>
                    <span className="text-[9px] block text-emerald-500/80">audited manual additions</span>
                  </div>

                  <div className="bg-slate-900/90 border border-rose-900/40 p-2 rounded-lg">
                    <span className="text-[10px] text-rose-400 uppercase block font-semibold">- Applied Removals</span>
                    <strong className="text-sm font-mono text-rose-300">
                      -{attendanceDistribution.reconciliation?.appliedRemovals ?? 0}
                    </strong>
                    <span className="text-[9px] block text-rose-500/80">voided records</span>
                  </div>

                  <div className="bg-emerald-950/40 border border-emerald-600/60 p-2 rounded-lg">
                    <span className="text-[10px] text-emerald-300 uppercase block font-semibold">= Final Valid Attendance</span>
                    <strong className="text-sm font-mono text-emerald-200">
                      {attendanceDistribution.reconciliation?.finalValidAttendance ?? attendanceDistribution.totalRecords}
                    </strong>
                    <span className="text-[9px] block text-emerald-400">net reportable visits</span>
                  </div>
                </div>

                <div className="text-[10px] text-slate-400 bg-slate-950/60 px-3 py-1.5 rounded-lg border border-slate-800/80 flex items-center justify-between">
                  <span className="font-mono">
                    Reconciliation: {attendanceDistribution.reconciliation?.originalValidAttendance ?? 0} (Original) + {attendanceDistribution.reconciliation?.appliedManualAdditions ?? 0} (Additions) - {attendanceDistribution.reconciliation?.appliedRemovals ?? 0} (Removals) = {attendanceDistribution.reconciliation?.finalValidAttendance ?? 0} Valid Visits
                  </span>
                  <span className="text-slate-500">Gross: {attendanceDistribution.reconciliation?.totalGrossRecorded ?? 0}</span>
                </div>
              </div>

              {/* Threshold Filter Warning Notice */}
              {attendanceDistribution.totalDistinctAttendees > 0 && attendanceDistribution.qualifyingCount === 0 && (
                <div className="p-3.5 bg-amber-950/60 border border-amber-500/70 rounded-xl flex items-start gap-3 text-amber-200 text-xs shadow-md">
                  <AlertTriangle className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
                  <div className="flex-1 space-y-1">
                    <div className="font-bold text-amber-300 text-sm flex items-center gap-1.5">
                      <span>Threshold Filter Alert: 0 Qualifying Attendees at Threshold ≥ {minimumVisitThreshold}</span>
                    </div>
                    <p className="text-amber-200/90 leading-relaxed">
                      There are <strong>{attendanceDistribution.totalDistinctAttendees}</strong> distinct attendees with valid attendance (<strong>{attendanceDistribution.totalRecords}</strong> total visits) in this period. Because your current Minimum Visit Threshold is set to <strong>≥ {minimumVisitThreshold}</strong>, all attendees with fewer than {minimumVisitThreshold} visits are excluded from the report table.
                    </p>
                    <div className="pt-1 flex items-center gap-2">
                      <span className="text-slate-300">To include all attendees who attended:</span>
                      <button
                        type="button"
                        onClick={() => setMinimumVisitThreshold(1)}
                        className="px-3 py-1 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-lg text-xs transition cursor-pointer shadow"
                      >
                        Set Minimum Threshold to ≥ 1
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Attendee Frequency Distribution Pills */}
              <div className="space-y-2 pt-1 border-t border-slate-800/80">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-1">
                  <span className="text-[11px] font-bold text-slate-300">
                    Visit Frequency Distribution (Unique Attendees by Occurrence Count):
                  </span>
                  <div className="flex items-center space-x-1.5 text-[10px]">
                    <span className="text-slate-400">Quick Threshold:</span>
                    {[
                      { label: 'All (0)', val: 0 },
                      { label: '≥ 1', val: 1 },
                      { label: '≥ 3', val: 3 },
                      { label: '≥ 5 (Standard)', val: 5 }
                    ].map((btn) => (
                      <button
                        key={btn.val}
                        type="button"
                        onClick={() => setMinimumVisitThreshold(btn.val)}
                        className={`px-2 py-0.5 rounded font-semibold transition ${
                          minimumVisitThreshold === btn.val
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                  <div className={`p-2 rounded-lg border ${minimumVisitThreshold <= 1 ? 'bg-slate-900 border-emerald-800/60' : 'bg-slate-900/50 border-slate-800 text-slate-500'}`}>
                    <span className="text-[10px] block text-slate-400">1 Visit</span>
                    <strong className="text-sm font-mono text-white">{attendanceDistribution.distribution.visits1}</strong>
                    <span className="text-[9px] block text-slate-500">attendees</span>
                  </div>
                  <div className={`p-2 rounded-lg border ${minimumVisitThreshold <= 2 ? 'bg-slate-900 border-emerald-800/60' : 'bg-slate-900/50 border-slate-800 text-slate-500'}`}>
                    <span className="text-[10px] block text-slate-400">2 Visits</span>
                    <strong className="text-sm font-mono text-white">{attendanceDistribution.distribution.visits2}</strong>
                    <span className="text-[9px] block text-slate-500">attendees</span>
                  </div>
                  <div className={`p-2 rounded-lg border ${minimumVisitThreshold <= 3 ? 'bg-slate-900 border-emerald-800/60' : 'bg-slate-900/50 border-slate-800 text-slate-500'}`}>
                    <span className="text-[10px] block text-slate-400">3 Visits</span>
                    <strong className="text-sm font-mono text-white">{attendanceDistribution.distribution.visits3}</strong>
                    <span className="text-[9px] block text-slate-500">attendees</span>
                  </div>
                  <div className={`p-2 rounded-lg border ${minimumVisitThreshold <= 4 ? 'bg-slate-900 border-emerald-800/60' : 'bg-slate-900/50 border-slate-800 text-slate-500'}`}>
                    <span className="text-[10px] block text-slate-400">4 Visits</span>
                    <strong className="text-sm font-mono text-white">{attendanceDistribution.distribution.visits4}</strong>
                    <span className="text-[9px] block text-slate-500">attendees</span>
                  </div>
                  <div className="p-2 rounded-lg border bg-emerald-950/40 border-emerald-700/80">
                    <span className="text-[10px] block text-emerald-400 font-semibold">5+ Visits</span>
                    <strong className="text-sm font-mono text-emerald-200">{attendanceDistribution.distribution.visits5Plus}</strong>
                    <span className="text-[9px] block text-emerald-400">attendees</span>
                  </div>
                </div>

                <p className="text-[10px] text-slate-400 italic pt-1">
                  * Note: For November 2026, 175 total check-ins were logged across 59 distinct attendees in 13 held sessions. Selecting 'Skill Acquisition' accounts for 9 held sessions (expected visits = 9). The standard Gathering Place report specifies a minimum threshold of 5 visits; attendees with 1 to 4 visits are excluded when threshold is 5.
                </p>
              </div>
            </div>

            {/* Section 3.7 Pre-Flight Duplicate Participant Warning (Never Auto-Merges) */}
            {preflightDuplicates.length > 0 && (
              <div className="p-4 rounded-xl bg-amber-950/50 border-2 border-amber-500/60 space-y-2.5 text-xs text-amber-100">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-amber-200">
                        Pre-Flight Duplicate Check: {preflightDuplicates.length} Unresolved Potential Duplicate Pair(s)
                      </div>
                      <p className="text-[11px] text-amber-200/90 mt-0.5">
                        Attendance figures for the same young adult may be split across multiple profiles. Records are{' '}
                        <strong>never merged automatically</strong>.
                      </p>
                      <ul className="list-disc ml-4 mt-1 text-[11px] text-amber-300/90">
                        {preflightDuplicates.slice(0, 3).map((d) => (
                          <li key={d.fingerprint}>
                            {d.participants.map((p) => p.fullName).join(' vs ')} ({d.confidenceLevel}{' '}
                            suggestion, {d.confidenceScore}%)
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  {canIdentifyDuplicateParticipants && onNavigateToReconciliation && (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateToReconciliation({
                          searchQuery: preflightDuplicates[0]?.participants[0]?.fullName
                        })
                      }
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      <span>Inspect &amp; Reconcile Duplicates</span>
                    </button>
                  )}
                </div>

                <label className="flex items-start gap-2 pt-2 border-t border-amber-500/30 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acknowledgePreflightDuplicates}
                    onChange={(e) => setAcknowledgePreflightDuplicates(e.target.checked)}
                    className="mt-0.5 rounded border-amber-500 bg-slate-950 text-amber-500"
                  />
                  <span className="text-[11px] text-amber-100">
                    I acknowledge these unresolved duplicate suggestions and want to generate this
                    report without silently merging records (audit warning will be attached to the report).
                  </span>
                </label>
              </div>
            )}

            {/* Expected Visits Dynamic Calculation Banner */}
            <div className="bg-gradient-to-r from-amber-950/60 to-slate-900 border-2 border-amber-500/40 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-center gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider text-amber-400 block">
                  Calculated Metric (Section 4)
                </span>
                <div className="text-sm sm:text-base font-black text-white uppercase">
                  EXPECTED VISIT FOR THE MONTH FOR EACH YA IS{' '}
                  <span className="underline decoration-2 text-amber-300">
                    {liveExpectedVisitsResult.expectedVisits}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Based on sum of eligible held occurrences across{' '}
                  {selectedUnitIds.length} units ({liveExpectedVisitsResult.eligibleSessions.length} sessions).
                </p>
              </div>

              <button
                type="button"
                onClick={handleGenerateReport}
                disabled={!canGenerateGatheringPlaceReport || authorizedUnits.length === 0 || selectedUnitIds.length === 0}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold transition shadow-lg shadow-emerald-950 cursor-pointer flex items-center space-x-2 flex-shrink-0"
              >
                <FileCheck2 className="w-4 h-4" />
                <span>Generate & Preview Report</span>
              </button>
            </div>
          </div>

          {/* Active Report Preview & Actions */}
          {activeReport && (
            <div className="space-y-4">
              {/* Revision Alert Banner for Approved Reports affected by Adjustments */}
              {activeReport.status === 'approved' && activeReport.hasPendingRevision && (
                <div className="p-4 bg-amber-950/70 border-2 border-amber-500 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-amber-200 shadow-xl">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <strong className="text-amber-300 block text-sm">
                        Pending Revision Triggered (Approved Version {activeReport.version})
                      </strong>
                      <span>
                        {activeReport.revisionTriggerReason || 'Manual attendance adjustments have modified the records for this month.'}{' '}
                        The original approved snapshot remains immutable as Version {activeReport.version}. A formal revised report (Version {activeReport.version + 1}) must be generated and re-approved before replacing the active report.
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleGenerateRevisedReport(activeReport)}
                    className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl text-xs transition flex-shrink-0 flex items-center gap-1.5 shadow-md cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Generate Revised Report (v{activeReport.version + 1})</span>
                  </button>
                </div>
              )}

              {/* Document Toolbar & Approval Lifecycle */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row justify-between items-center gap-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase border ${
                      activeReport.status === 'approved'
                        ? 'bg-emerald-950/80 border-emerald-500 text-emerald-300'
                        : activeReport.status === 'disapproved'
                        ? 'bg-red-950/80 border-red-500 text-red-300'
                        : activeReport.status === 'withdrawn'
                        ? 'bg-rose-950/80 border-rose-500 text-rose-300'
                        : activeReport.status === 'archived'
                        ? 'bg-slate-800 border-slate-500 text-slate-300'
                        : activeReport.status === 'correction_requested'
                        ? 'bg-amber-950/80 border-amber-500 text-amber-300'
                        : 'bg-blue-950/80 border-blue-500 text-blue-300'
                    }`}
                  >
                    Status: {activeReport.status.replace(/_/g, ' ')}
                  </span>
                  <span className="text-xs text-slate-400">
                    Version: <strong className="text-white">v{activeReport.version}</strong>
                  </span>
                  {activeReport.parentReportId && (
                    <span className="px-2 py-0.5 rounded bg-indigo-950 border border-indigo-700 text-indigo-300 text-[10px] font-bold">
                      Revision
                    </span>
                  )}
                </div>

                {/* Unit Selector Filter for Preview */}
                <div className="flex items-center space-x-2 text-xs">
                  <span className="text-slate-400">View Unit:</span>
                  <div className="min-w-[200px]">
                    <SearchableSelect
                      value={viewUnitFilter || 'all'}
                      onChange={(val) => setViewUnitFilter(val === 'all' ? null : val)}
                      ariaLabel="View Unit"
                      clearValue="all"
                      searchPlaceholder="Search unit..."
                      options={[
                        { value: 'all', label: 'All Stake Units (Consolidated)' },
                        ...units.map((u) => ({ value: u.unitName, label: u.unitName }))
                      ]}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
                    />
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Post-Generation Management Actions (system_admin & stake_presidency only) */}
                  {canManageGatheringPlaceReports && (
                    <div className="flex flex-wrap items-center gap-1.5 pr-2 border-r border-slate-800">
                      {activeReport.status !== 'archived' &&
                        activeReport.status !== 'withdrawn' && (
                          <button
                            type="button"
                            onClick={() => setEditModalReport(activeReport)}
                            className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold transition flex items-center space-x-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>
                              {activeReport.status === 'approved' ? 'Revise (New Version)' : 'Edit Report'}
                            </span>
                          </button>
                        )}
                      {activeReport.status !== 'archived' &&
                        activeReport.status !== 'withdrawn' && (
                          <button
                            type="button"
                            onClick={() =>
                              setLifecycleModalState({ mode: 'archive', report: activeReport })
                            }
                            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 rounded-lg text-xs font-semibold transition flex items-center space-x-1 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Archive</span>
                          </button>
                        )}
                      {(activeReport.status === 'archived' ||
                        activeReport.status === 'withdrawn') && (
                        <button
                          type="button"
                          onClick={() =>
                            setLifecycleModalState({ mode: 'restore', report: activeReport })
                          }
                          className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold transition flex items-center space-x-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      )}
                      {activeReport.status !== 'withdrawn' && (
                        <button
                          type="button"
                          onClick={() =>
                            setLifecycleModalState({ mode: 'withdraw', report: activeReport })
                          }
                          className="px-2.5 py-1.5 bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-700/60 rounded-lg text-xs font-semibold transition flex items-center space-x-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Withdraw</span>
                        </button>
                      )}
                    </div>
                  )}

                  {(canManageGatheringPlaceReports || canGenerateGatheringPlaceReport) && (
                    <button
                      type="button"
                      onClick={() => setVersionHistoryReport(activeReport)}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg text-xs font-semibold transition flex items-center space-x-1 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Version History</span>
                    </button>
                  )}

                  {/* Approval Actions (Admin or verified Stake President ONLY; never counselors) */}
                  {canApprove &&
                    activeReport.status !== 'approved' &&
                    activeReport.status !== 'archived' &&
                    activeReport.status !== 'withdrawn' && (
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={() => setShowReviewModal('approve')}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition flex items-center space-x-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowReviewModal('request_correction')}
                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-bold transition flex items-center space-x-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Request Correction</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowReviewModal('disapprove')}
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold transition flex items-center space-x-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Disapprove</span>
                      </button>
                    </div>
                  )}

                  {/* Export / Print (Only enabled when approved) */}
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={handlePrintReport}
                      disabled={activeReport.status !== 'approved'}
                      title={
                        activeReport.status !== 'approved'
                          ? 'Printing disabled until report is approved'
                          : 'Print / Save PDF'
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1 transition ${
                        activeReport.status === 'approved'
                          ? 'bg-slate-800 hover:bg-slate-700 text-white cursor-pointer'
                          : 'bg-slate-950 text-slate-600 border border-slate-800 cursor-not-allowed opacity-50'
                      }`}
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print / PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSpreadsheet('xlsx')}
                      disabled={activeReport.status !== 'approved'}
                      title={
                        activeReport.status !== 'approved'
                          ? 'Export disabled until report is approved'
                          : 'Export Excel'
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1 transition ${
                        activeReport.status === 'approved'
                          ? 'bg-slate-800 hover:bg-slate-700 text-white cursor-pointer'
                          : 'bg-slate-950 text-slate-600 border border-slate-800 cursor-not-allowed opacity-50'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Notice Banners for Lifecycle & Unapproved Report States */}
              {activeReport.status === 'archived' && (
                <div className="p-3 bg-slate-800/80 border border-slate-600 rounded-xl flex items-center justify-between gap-3 text-xs text-slate-200">
                  <div>
                    <strong>Archived Historical Snapshot:</strong> Preserved with all participant rows,
                    signatures, and versions (Reason: {activeReport.archiveReason || 'Archived'}).
                  </div>
                </div>
              )}

              {activeReport.status === 'withdrawn' && (
                <div className="p-3 bg-rose-950/60 border border-rose-700 rounded-xl flex items-center justify-between gap-3 text-xs text-rose-200">
                  <div>
                    <strong>Withdrawn / Soft-Deleted Report:</strong> Excluded from unit-leader distribution
                    while preserving historical evidence and audit records (Reason:{' '}
                    {activeReport.withdrawalReason || 'Withdrawn'}).
                  </div>
                </div>
              )}

              {activeReport.unresolvedDuplicateWarning && (
                <div className="p-3 bg-amber-950/35 border border-amber-700/50 rounded-xl text-xs text-amber-200">
                  <strong>Audit Note (Section 3.7):</strong> Generated with{' '}
                  {activeReport.unresolvedDuplicateWarning.candidateCount} unresolved duplicate suggestion(s)
                  explicitly acknowledged without silent merging.
                </div>
              )}

              {/* Notice Banners for Unapproved Report States */}
              {activeReport.status === 'generated_pending_approval' && (
                <div className="p-3 bg-amber-950/40 border border-amber-800/80 rounded-xl flex items-center space-x-3 text-xs text-amber-300">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-400" />
                  <span>
                    <strong>Pending Approval:</strong> This report is pending review and approval by the Stake President or System Administrator. Printing, downloading, and unit-leader distribution are locked until approved.
                  </span>
                </div>
              )}

              {activeReport.status === 'correction_requested' && (
                <div className="p-4 bg-amber-950/60 border border-amber-600 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-200">
                  <div className="flex items-start space-x-3">
                    <RotateCcw className="w-4 h-4 flex-shrink-0 text-amber-400 mt-0.5" />
                    <div>
                      <strong className="text-amber-300 block">Corrections Requested by Reviewer</strong>
                      <span>{activeReport.correctionComment || 'Please update the configuration or attendance data and resubmit for approval.'}</span>
                    </div>
                  </div>
                  {canGenerateGatheringPlaceReport && (
                    <button
                      type="button"
                      onClick={() => handleResubmitUnapprovedReport(activeReport)}
                      className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl text-xs transition flex-shrink-0 cursor-pointer"
                    >
                      Revise & Resubmit
                    </button>
                  )}
                </div>
              )}

              {activeReport.status === 'disapproved' && (
                <div className="p-4 bg-red-950/60 border border-red-700 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-200">
                  <div className="flex items-start space-x-3">
                    <XCircle className="w-4 h-4 flex-shrink-0 text-red-400 mt-0.5" />
                    <div>
                      <strong className="text-red-300 block">Report Disapproved — Official Download & Distribution Locked</strong>
                      <span>Reason: {activeReport.disapprovalReason || 'No reason provided.'}</span>
                    </div>
                  </div>
                  {canGenerateGatheringPlaceReport && (
                    <button
                      type="button"
                      onClick={() => handleResubmitUnapprovedReport(activeReport)}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition flex-shrink-0 cursor-pointer border border-slate-700"
                    >
                      Revise & Resubmit
                    </button>
                  )}
                </div>
              )}

              {/* On-Screen High-Fidelity Landscape Document */}
              <div className="overflow-x-auto pb-4">
                <GatheringPlaceReportDocument
                  report={activeReport}
                  unitFilter={viewUnitFilter}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Tab 2: Past Reports History & Distribution List */}
      {activeTab === 'history' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center space-x-2">
              <Clock className="w-4 h-4 text-emerald-400" />
              <span>Gathering Place Monthly Reports Register &amp; Distribution</span>
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(['active', 'archived'] as const).map((tabKey) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setHistoryFilter(tabKey)}
                  className={`px-3 py-1 rounded-lg font-semibold capitalize cursor-pointer ${
                    historyFilter === tabKey
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {tabKey}
                </button>
              ))}
              {canManageGatheringPlaceReports && (
                <button
                  type="button"
                  onClick={() => setHistoryFilter('withdrawn')}
                  className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${
                    historyFilter === 'withdrawn'
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Withdrawn
                </button>
              )}
              <button
                type="button"
                onClick={() => setHistoryFilter('all')}
                className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${
                  historyFilter === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                All ({reportsList.length})
              </button>
            </div>
          </div>

          {filteredReportsList.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs italic">
              No Gathering Place monthly reports matched the selected filter ({historyFilter}).
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-300">
                <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="p-3">Report Title</th>
                    <th className="p-3">Period</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Expected Visits</th>
                    <th className="p-3">Participants</th>
                    <th className="p-3">Version</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredReportsList.map((rep) => {
                    const loadFull = async () => {
                      if (!user) return null
                      return await gatheringPlaceReportService.getReportById(rep.id, user)
                    }
                    return (
                    <tr
                      key={rep.id}
                      className="hover:bg-slate-800/50 transition text-slate-200"
                    >
                      <td className="p-3 font-semibold text-white">
                        <div>{rep.reportTitle}</div>
                        {rep.hasPendingRevision && rep.status === 'approved' && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-950 border border-amber-700 text-amber-300 text-[9px] font-bold">
                            Revision Recommended
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-slate-400">
                        {rep.monthName} {rep.reportingYear}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                            rep.status === 'approved'
                              ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                              : rep.status === 'disapproved'
                              ? 'bg-red-950 border-red-600 text-red-300'
                              : rep.status === 'withdrawn'
                              ? 'bg-rose-950 border-rose-600 text-rose-300'
                              : rep.status === 'archived'
                              ? 'bg-slate-800 border-slate-600 text-slate-300'
                              : 'bg-amber-950 border-amber-600 text-amber-300'
                          }`}
                        >
                          {rep.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="p-3 font-mono font-bold text-white">
                        {rep.expectedVisitsPerYa}
                      </td>
                      <td className="p-3 font-mono">
                        {rep.summaryMetrics?.totalParticipants || 0}
                      </td>
                      <td className="p-3 text-slate-400 font-mono">
                        v{rep.version}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              const full = await loadFull()
                              if (full) {
                                setActiveReport(full)
                                setSelectedYear(full.reportingYear)
                                setSelectedMonth(full.reportingMonth)
                                setMinimumVisitThreshold(full.minimumVisitThreshold)
                                setSelectedUnitIds(full.unitIds || [])
                                if (full.filterCriteria?.selectedActivityIds) {
                                  setSelectedActivityIds(full.filterCriteria.selectedActivityIds)
                                }
                                if (full.filterCriteria?.selectedClassesByActivity) {
                                  setSelectedClassesByActivity(full.filterCriteria.selectedClassesByActivity)
                                }
                                if (full.leaderSnapshot?.userId) {
                                  setSelectedLeaderId(full.leaderSnapshot.userId)
                                }
                                setActiveTab('workspace')
                              }
                            }}
                            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 rounded-lg text-xs font-semibold transition cursor-pointer"
                          >
                            View
                          </button>

                          {(canManageGatheringPlaceReports || canGenerateGatheringPlaceReport) && (
                            <button
                              type="button"
                              onClick={async () => {
                                const full = await loadFull()
                                setVersionHistoryReport(full || rep)
                              }}
                              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold transition cursor-pointer"
                            >
                              History
                            </button>
                          )}

                          {canManageGatheringPlaceReports && (
                            <>
                              {rep.status !== 'archived' && rep.status !== 'withdrawn' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const full = await loadFull()
                                    setEditModalReport(full || rep)
                                  }}
                                  className="px-2.5 py-1 bg-indigo-950 hover:bg-indigo-900 border border-indigo-700 text-indigo-200 rounded-lg text-xs font-semibold transition cursor-pointer"
                                >
                                  {rep.status === 'approved' ? 'Revise' : 'Edit'}
                                </button>
                              )}
                              {rep.status !== 'archived' && rep.status !== 'withdrawn' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLifecycleModalState({ mode: 'archive', report: rep })
                                  }
                                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg text-xs font-semibold transition cursor-pointer"
                                >
                                  Archive
                                </button>
                              )}
                              {(rep.status === 'archived' || rep.status === 'withdrawn') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLifecycleModalState({ mode: 'restore', report: rep })
                                  }
                                  className="px-2.5 py-1 bg-emerald-950 hover:bg-emerald-900 border border-emerald-700 text-emerald-300 rounded-lg text-xs font-semibold transition cursor-pointer"
                                >
                                  Restore
                                </button>
                              )}
                              {rep.status !== 'withdrawn' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLifecycleModalState({ mode: 'withdraw', report: rep })
                                  }
                                  className="px-2.5 py-1 bg-rose-950 hover:bg-rose-900 border border-rose-700 text-rose-300 rounded-lg text-xs font-semibold transition cursor-pointer"
                                >
                                  Withdraw
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )})}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Main Tab 3: Attendance Adjustments & Corrections */}
      {activeTab === 'adjustments' && (
        <div className="space-y-6">
          {adjustmentsViewMode !== 'corrections_only' &&
            (canInitiateAttendanceAdjustment || canApproveAttendanceAdjustment || isStakeLeader) && (
            <>
          {/* Header Bar */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                <Zap className="w-4 h-4 text-emerald-400" />
                <span>Audited Attendance Adjustments</span>
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Non-destructive manual adjustments. Historical attendance records are void-stamped and preserved.
              </p>
            </div>
            {canInitiateAttendanceAdjustment && (
              <button
                type="button"
                onClick={() => setIsAdjustmentModalOpen(true)}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-2 shadow-lg shadow-indigo-950 cursor-pointer"
              >
                <Zap className="w-4 h-4" />
                <span>Initiate Attendance Adjustment</span>
              </button>
            )}
          </div>

          {/* Pending Approval Queue */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-3">
              <div>
                <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  Pending Approval Queue ({adjustmentsList.filter((a) => a.status === 'pending_approval').length})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Submissions requiring Stake Presidency or System Admin review and application.
                </p>
              </div>

              {/* Bulk Actions for Approvers */}
              {canApprove && selectedAdjustmentIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={adjustmentActionComment}
                    onChange={(e) => setAdjustmentActionComment(e.target.value)}
                    placeholder="Review comment / note..."
                    className="px-2.5 py-1 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleReviewAdjustments('approve')}
                    disabled={isReviewingAdjustments || selectedAdjustmentIds.some((id) => adjustmentsList.find((a) => a.id === id)?.requestedBy === user?.id)}
                    className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Approve ({selectedAdjustmentIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReviewAdjustments('reject')}
                    disabled={isReviewingAdjustments || !adjustmentActionComment.trim()}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Reject ({selectedAdjustmentIds.length})
                  </button>
                </div>
              )}
            </div>

            {canApprove && selectedAdjustmentIds.some((id) => adjustmentsList.find((a) => a.id === id)?.requestedBy === user?.id) && (
              <div className="p-2.5 bg-amber-950/60 border border-amber-800 rounded-xl text-xs text-amber-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>
                  Self-approval blocked: One or more selected adjustments were requested by your account. Another leader must review them.
                </span>
              </div>
            )}

            {adjustmentsList.filter((a) => a.status === 'pending_approval').length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 italic">
                No adjustments pending approval.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left text-slate-300">
                  <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                    <tr>
                      {canApprove && <th className="p-3 w-8"></th>}
                      <th className="p-3">Member</th>
                      <th className="p-3">Session</th>
                      <th className="p-3">Action</th>
                      <th className="p-3">Reason</th>
                      <th className="p-3">Requested By</th>
                      <th className="p-3">Requested At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {adjustmentsList
                      .filter((a) => a.status === 'pending_approval')
                      .map((adj) => {
                        const isChecked = selectedAdjustmentIds.includes(adj.id)
                        return (
                          <tr key={adj.id} className="hover:bg-slate-800/40 transition">
                            {canApprove && (
                              <td className="p-3">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {
                                    setSelectedAdjustmentIds((prev) =>
                                      prev.includes(adj.id)
                                        ? prev.filter((id) => id !== adj.id)
                                        : [...prev, adj.id]
                                    )
                                  }}
                                  className="rounded text-indigo-600 focus:ring-indigo-500"
                                />
                              </td>
                            )}
                            <td className="p-3 font-semibold text-white">
                              {adj.memberName || adj.metadata?.member_name || 'Member'}
                            </td>
                            <td className="p-3 text-slate-300">
                              {adj.sessionTitle || adj.metadata?.session_title || 'Session'} ({adj.sessionDate || adj.metadata?.session_date})
                            </td>
                            <td className="p-3">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                  adj.adjustmentType === 'add_attendance'
                                    ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                                    : 'bg-rose-950 border-rose-600 text-rose-300'
                                }`}
                              >
                                {adj.adjustmentType === 'add_attendance' ? '+ Add' : '- Void'}
                              </span>
                            </td>
                            <td className="p-3 text-slate-400 max-w-xs truncate" title={adj.reason}>
                              {adj.reason}
                            </td>
                            <td className="p-3 text-slate-400">
                              {adj.requestedByName || 'Authorized User'}
                            </td>
                            <td className="p-3 text-slate-400 font-mono text-[11px]">
                              {new Date(adj.requestedAt).toLocaleDateString('en-GB')}
                            </td>
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Applied & Historical Adjustments */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="border-b border-slate-800 pb-3">
              <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                Adjustment Audit History ({adjustmentsList.filter((a) => a.status !== 'pending_approval').length})
              </h4>
              <p className="text-[11px] text-slate-500">
                Immutable audit trail of applied and rejected adjustments.
              </p>
            </div>

            {adjustmentsList.filter((a) => a.status !== 'pending_approval').length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 italic">
                No historical adjustments on record.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left text-slate-300">
                  <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="p-3">Member</th>
                      <th className="p-3">Session</th>
                      <th className="p-3">Action</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Reason</th>
                      <th className="p-3">Reviewed By</th>
                      <th className="p-3">Applied At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {adjustmentsList
                      .filter((a) => a.status !== 'pending_approval')
                      .map((adj) => (
                        <tr key={adj.id} className="hover:bg-slate-800/40 transition">
                          <td className="p-3 font-semibold text-white">
                            {adj.memberName || adj.metadata?.member_name || 'Member'}
                          </td>
                          <td className="p-3 text-slate-300">
                            {adj.sessionTitle || adj.metadata?.session_title || 'Session'} ({adj.sessionDate || adj.metadata?.session_date})
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                adj.adjustmentType === 'add_attendance'
                                  ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                                  : 'bg-rose-950 border-rose-600 text-rose-300'
                              }`}
                            >
                              {adj.adjustmentType === 'add_attendance' ? '+ Add' : '- Void'}
                            </span>
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                adj.status === 'applied'
                                  ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                                  : 'bg-rose-950 border-rose-600 text-rose-300'
                              }`}
                            >
                              {adj.status}
                            </span>
                          </td>
                          <td className="p-3 text-slate-400 max-w-xs truncate" title={adj.reason}>
                            {adj.reason}
                          </td>
                          <td className="p-3 text-slate-400">
                            {adj.reviewedByName || adj.appliedByName || 'Executive'}
                          </td>
                          <td className="p-3 text-slate-400 font-mono text-[11px]">
                            {adj.appliedAt ? new Date(adj.appliedAt).toLocaleDateString('en-GB') : '—'}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
            </>
          )}

          {/* Consent-Based Attendance Corrections & Admin Overrides */}
          {adjustmentsViewMode !== 'adjustments_only' && canInitiateAttendanceCorrection && (
            <div className="space-y-6 pt-2">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                    <UserCheck className="w-4 h-4 text-emerald-400" />
                    <span>Consent-Based Attendance Corrections &amp; Admin Overrides</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Correct wrongly attributed participant names, Ward/Branch assignments, or
                    member/non-member status. Requires independent participant OTP verification
                    unless executed as an audited System Administrator override.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCorrectionModalOpen(true)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-2 shadow-lg shadow-emerald-950 cursor-pointer shrink-0"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>Propose Attendance Correction</span>
                </button>
              </div>

              {/* Pending Participant Consent Queue */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
                <div className="border-b border-slate-800 pb-3">
                  <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                    Pending Participant Consent Requests (
                    {correctionsList.filter((c) => c.status === 'pending_consent').length})
                  </h4>
                </div>
                {correctionsList.filter((c) => c.status === 'pending_consent').length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 italic">
                    No attendance corrections awaiting participant consent.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left text-slate-300">
                      <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                        <tr>
                          <th className="p-3">Participant</th>
                          <th className="p-3">Change</th>
                          <th className="p-3">Verification Channel</th>
                          <th className="p-3">Reason</th>
                          <th className="p-3">Expires</th>
                          <th className="p-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {correctionsList
                          .filter((c) => c.status === 'pending_consent')
                          .map((corr) => (
                            <tr key={corr.id} className="hover:bg-slate-800/40">
                              <td className="p-3 font-semibold text-white">
                                {corr.oldValues.attendeeName || 'Participant'}
                                <div className="text-[10px] text-slate-400 font-normal">
                                  {corr.sessionTitle} ({corr.sessionDate})
                                </div>
                              </td>
                              <td className="p-3">
                                <span className="capitalize text-indigo-300 font-semibold">
                                  {corr.correctionType.replace('_', ' ')}
                                </span>
                                <div className="text-[11px] text-slate-400">
                                  {corr.oldValues.unitName || '—'} &rarr;{' '}
                                  <span className="text-emerald-300">
                                    {corr.newValues.attendeeName !== corr.oldValues.attendeeName
                                      ? `${corr.newValues.attendeeName} / `
                                      : ''}
                                    {corr.newValues.unitName || '—'} (
                                    {corr.newValues.classification === 'non_member'
                                      ? 'Non-Member'
                                      : 'Member'}
                                    )
                                  </span>
                                </div>
                              </td>
                              <td className="p-3 font-mono text-[11px]">
                                {corr.verificationChannel === 'unverified' ? (
                                  <span className="text-amber-400">Unverified (No Contact)</span>
                                ) : (
                                  <span className="text-emerald-300">
                                    {corr.verificationChannel}: {corr.verifiedContactMasked}{' '}
                                    {corr.channelOtpDispatchedAt ? '(OTP Sent)' : '(OTP Not Sent)'}
                                  </span>
                                )}
                              </td>
                              <td className="p-3 text-slate-400 max-w-xs truncate" title={corr.reason}>
                                {corr.reason}
                              </td>
                              <td className="p-3 font-mono text-[11px] text-slate-400">
                                {corr.consentExpiresAt
                                  ? new Date(corr.consentExpiresAt).toLocaleString('en-GB')
                                  : '—'}
                              </td>
                              <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                                {corr.verificationChannel !== 'unverified' && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setFeedbackMessage(null)
                                      try {
                                        const res =
                                          await attendanceCorrectionService.dispatchVerificationOtp(
                                            corr.id
                                          )
                                        setFeedbackMessage({
                                          type: res.dispatched ? 'success' : 'error',
                                          text: res.dispatched
                                            ? `Verification OTP sent to ${res.maskedContact}.`
                                            : res.error || 'OTP dispatch failed.'
                                        })
                                        loadCorrections()
                                      } catch (err: any) {
                                        setFeedbackMessage({
                                          type: 'error',
                                          text: err.message || 'Unable to send OTP.'
                                        })
                                      }
                                    }}
                                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-[11px] font-semibold inline-flex items-center space-x-1"
                                  >
                                    <Send className="w-3 h-3" />
                                    <span>Send OTP</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setFeedbackMessage(null)
                                    try {
                                      await attendanceCorrectionService.cancelCorrectionRequest(
                                        corr.id,
                                        'Cancelled from leadership queue'
                                      )
                                      loadCorrections()
                                      setFeedbackMessage({
                                        type: 'success',
                                        text: 'Pending correction request cancelled.'
                                      })
                                    } catch (err: any) {
                                      setFeedbackMessage({
                                        type: 'error',
                                        text: err.message || 'Failed to cancel request.'
                                      })
                                    }
                                  }}
                                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] font-semibold"
                                >
                                  Cancel
                                </button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Correction History */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
                <div className="border-b border-slate-800 pb-3">
                  <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                    Correction Audit History (
                    {correctionsList.filter((c) => c.status !== 'pending_consent').length})
                  </h4>
                </div>
                {correctionsList.filter((c) => c.status !== 'pending_consent').length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 italic">
                    No historical attendance corrections recorded.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left text-slate-300">
                      <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                        <tr>
                          <th className="p-3">Participant / Change</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">Evidence / Override</th>
                          <th className="p-3">Reason</th>
                          <th className="p-3">Requested By</th>
                          <th className="p-3">Completed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {correctionsList
                          .filter((c) => c.status !== 'pending_consent')
                          .map((corr) => (
                            <tr key={corr.id} className="hover:bg-slate-800/40">
                              <td className="p-3">
                                <div className="font-semibold text-white">
                                  {corr.oldValues.attendeeName} &rarr;{' '}
                                  {corr.newValues.attendeeName}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {corr.oldValues.unitName} &rarr; {corr.newValues.unitName}
                                </div>
                              </td>
                              <td className="p-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                    corr.status === 'applied'
                                      ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                                      : corr.status === 'applied_admin_override'
                                      ? 'bg-amber-950 border-amber-600 text-amber-300'
                                      : 'bg-rose-950 border-rose-600 text-rose-300'
                                  }`}
                                >
                                  {corr.status}
                                </span>
                              </td>
                              <td className="p-3 text-[11px] text-slate-300">
                                {corr.isAdminOverride
                                  ? 'Administrator Override'
                                  : corr.participantResponse
                                  ? `Participant ${corr.participantResponse} (${corr.verificationChannel})`
                                  : '—'}
                              </td>
                              <td className="p-3 text-slate-400 max-w-xs truncate" title={corr.reason}>
                                {corr.reason}
                              </td>
                              <td className="p-3 text-slate-400">{corr.requestedByName}</td>
                              <td className="p-3 font-mono text-[11px] text-slate-400">
                                {corr.appliedAt
                                  ? new Date(corr.appliedAt).toLocaleDateString('en-GB')
                                  : corr.consentedAt
                                  ? new Date(corr.consentedAt).toLocaleDateString('en-GB')
                                  : new Date(corr.updatedAt).toLocaleDateString('en-GB')}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Post-Generation Report Management Modals (Native <dialog>) */}
      {user && (
        <>
          <ReportEditModal
            isOpen={Boolean(editModalReport)}
            report={editModalReport}
            units={units}
            activities={activities}
            members={members}
            signatures={signatures}
            caller={user}
            onClose={() => setEditModalReport(null)}
            onOpenReconciliation={() => {
              setEditModalReport(null)
              if (onNavigateToReconciliation) {
                onNavigateToReconciliation()
              }
            }}
            onSaved={async (res, revisedSnapshot) => {
              setEditModalReport(null)
              const refreshed = await gatheringPlaceReportService.getReportById(
                res.reportId,
                user
              )
              setActiveReport(refreshed || { ...revisedSnapshot, id: res.reportId, status: res.status, version: res.version })
              setActiveTab('workspace')
              loadSignaturesAndReports()
              setFeedbackMessage({
                type: 'success',
                text:
                  res.mode === 'new_version'
                    ? `Immutable approved report preserved. Created new Pending Approval version v${res.version} linked to prior snapshot.`
                    : `Report v${res.version} updated cleanly using validated attendance records.`
              })
            }}
          />

          <ReportLifecycleActionModal
            isOpen={Boolean(lifecycleModalState)}
            mode={lifecycleModalState?.mode || null}
            report={lifecycleModalState?.report || null}
            caller={user}
            onClose={() => setLifecycleModalState(null)}
            onCompleted={async (res) => {
              const prevMode = lifecycleModalState?.mode
              setLifecycleModalState(null)
              if (activeReport && activeReport.id === res.reportId) {
                const refreshed = await gatheringPlaceReportService.getReportById(
                  res.reportId,
                  user
                )
                if (refreshed) setActiveReport(refreshed)
              }
              loadSignaturesAndReports()
              setFeedbackMessage({
                type: 'success',
                text: `Report ${prevMode === 'archive' ? 'archived' : prevMode === 'restore' ? 'restored' : 'withdrawn'} safely (${res.status}) with full historical evidence preserved.`
              })
            }}
          />

          <ReportVersionHistoryModal
            isOpen={Boolean(versionHistoryReport)}
            report={versionHistoryReport}
            caller={user}
            onClose={() => setVersionHistoryReport(null)}
            onLoadVersion={(vRep) => {
              setVersionHistoryReport(null)
              setActiveReport(vRep)
              setActiveTab('workspace')
            }}
          />
        </>
      )}
    </div>
  )
}
