import React, { useState, useMemo, useEffect } from 'react'
import {
  FileText,
  Printer,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
  Calendar,
  Building2,
  Filter,
  History,
  Trash2,
  Eye,
  ChevronDown,
  ChevronUp,
  CheckSquare,
  Square,
  Sparkles,
  FileCheck2
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import {
  GatheringPlaceResponse,
  WARD_BRANCH_OPTIONS
} from '../../types/gatheringPlace'
import {
  NeedsAssessmentReportConfig,
  NeedsAssessmentGeneratedReport,
  NeedsAssessmentPeriodMode,
  NeedsAssessmentCompletenessMode
} from '../../types/needsAssessmentReport'
import {
  needsAssessmentReportService,
  getDefaultNeedsAssessmentReportConfig,
  evaluateNeedsAssessmentDataset,
  buildNeedsAssessmentReport
} from '../../services/needsAssessmentReportService'
import { DEFAULT_ASSESSMENT_ID } from '../../services/gatheringPlaceService'
import { NeedsAssessmentReportDocument } from './NeedsAssessmentReportDocument'
import { exportNeedsAssessmentReportPdf } from '../../lib/exportUtils'

interface NeedsAssessmentReportWorkspaceProps {
  responses: GatheringPlaceResponse[]
  assessmentId?: string
  isLoadingResponses?: boolean
  onRefreshResponses?: () => Promise<void> | void
}

export const NeedsAssessmentReportWorkspace: React.FC<NeedsAssessmentReportWorkspaceProps> = ({
  responses,
  assessmentId = DEFAULT_ASSESSMENT_ID,
  isLoadingResponses = false,
  onRefreshResponses
}) => {
  const {
    user,
    isSystemAdmin,
    isStakeLeader,
    canAccessGatheringPlace
  } = useAuth()

  // Strict authorization check (Part A.8):
  // System Admin, Stake Presidency, Stake Clerk, and authorized Stake YSA Leaders have Gathering Place access;
  // Bishops, Branch Presidents, Ward Clerks, Branch Clerks, and unauthenticated users are strictly denied.
  const isAuthorizedForWorkspace = Boolean(canAccessGatheringPlace || isSystemAdmin || isStakeLeader)

  const [config, setConfig] = useState<NeedsAssessmentReportConfig>(() =>
    getDefaultNeedsAssessmentReportConfig(assessmentId)
  )

  const [showReconciliationDetails, setShowReconciliationDetails] = useState<boolean>(true)
  const [showPreview, setShowPreview] = useState<boolean>(true)
  const [generatedHistory, setGeneratedHistory] = useState<NeedsAssessmentGeneratedReport[]>(() =>
    needsAssessmentReportService.listGeneratedReports()
  )
  const [activeGeneratedReport, setActiveGeneratedReport] =
    useState<NeedsAssessmentGeneratedReport | null>(null)
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  useEffect(() => {
    setConfig((prev) => ({ ...prev, assessmentId }))
  }, [assessmentId])

  // Memoized pre-generation data quality & reconciliation evaluation (Part A.6 & A.9)
  const liveEvaluation = useMemo(() => {
    if (!isAuthorizedForWorkspace) {
      return evaluateNeedsAssessmentDataset([], config)
    }
    return evaluateNeedsAssessmentDataset(responses, config)
  }, [responses, config, isAuthorizedForWorkspace])

  // Memoized live preview report document (recomputed only when responses or config change)
  const livePreviewReport = useMemo(() => {
    if (!isAuthorizedForWorkspace) return null
    const actor = {
      id: user?.id || 'system-admin',
      fullName: user?.fullName || 'System Administrator',
      role: user?.roles?.[0] || 'system_admin'
    }
    const nextVer =
      generatedHistory.length > 0
        ? Math.max(...generatedHistory.map((r) => r.version || 1)) + 1
        : 1
    return buildNeedsAssessmentReport(responses, config, actor, nextVer)
  }, [responses, config, isAuthorizedForWorkspace, user?.id, user?.fullName, user?.roles, generatedHistory])

  // The report currently displayed in the preview pane (either a selected historical snapshot or live configuration)
  const displayedReport = activeGeneratedReport || livePreviewReport

  if (!isAuthorizedForWorkspace) {
    return (
      <div
        data-testid="needs-assessment-report-unauthorized"
        className="p-8 bg-slate-900 border border-slate-800 rounded-2xl text-center max-w-lg mx-auto my-6 space-y-3"
      >
        <div className="w-12 h-12 bg-amber-950/70 border border-amber-700/80 rounded-xl flex items-center justify-center mx-auto text-amber-400">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-white">Access Restricted</h3>
        <p className="text-xs text-slate-400 leading-relaxed">
          The YSA Gathering Place Needs Assessment Report workspace is restricted to the System
          Administrator, Stake Presidency, and authorized Stake Gathering Place leadership.
        </p>
      </div>
    )
  }

  const isAllUnitsSelected = config.selectedUnits.length === WARD_BRANCH_OPTIONS.length

  const handleToggleAllUnits = () => {
    setActiveGeneratedReport(null)
    if (isAllUnitsSelected) {
      setConfig((prev) => ({ ...prev, selectedUnits: [] }))
    } else {
      setConfig((prev) => ({ ...prev, selectedUnits: [...WARD_BRANCH_OPTIONS] }))
    }
  }

  const handleToggleUnit = (unitName: string) => {
    setActiveGeneratedReport(null)
    setConfig((prev) => {
      const exists = prev.selectedUnits.includes(unitName)
      const next = exists
        ? prev.selectedUnits.filter((u) => u !== unitName)
        : [...prev.selectedUnits, unitName]
      return { ...prev, selectedUnits: next }
    })
  }

  const handlePeriodModeChange = (mode: NeedsAssessmentPeriodMode) => {
    setActiveGeneratedReport(null)
    setConfig((prev) => ({
      ...prev,
      periodMode: mode,
      ...(mode === 'all' ? { startDate: '', endDate: '' } : {})
    }))
  }

  const handleCompletenessModeChange = (mode: NeedsAssessmentCompletenessMode) => {
    setActiveGeneratedReport(null)
    setConfig((prev) => ({ ...prev, completenessMode: mode }))
  }

  const handleGenerateReportSnapshot = (triggerPdfExport = false) => {
    if (config.selectedUnits.length === 0) {
      setStatusBanner({
        type: 'error',
        text: 'Please select at least one Ward or Branch before generating the report.'
      })
      return
    }

    const actor = {
      id: user?.id || 'system-admin',
      fullName: user?.fullName || 'System Administrator',
      role: user?.roles?.[0] || 'system_admin'
    }

    const saved = needsAssessmentReportService.generateAndSaveReport(responses, config, actor)
    const updatedHistory = needsAssessmentReportService.listGeneratedReports()
    setGeneratedHistory(updatedHistory)
    setActiveGeneratedReport(saved)
    setShowPreview(true)
    setStatusBanner({
      type: 'success',
      text: `Generated YSA Gathering Place Needs Assessment Report (v${saved.version}) from ${saved.dataQuality.includedResponsesCount} verified respondent(s).`
    })

    if (triggerPdfExport) {
      setTimeout(() => {
        exportNeedsAssessmentReportPdf(
          'needs-assessment-report-document',
          `YSA_Gathering_Place_Needs_Assessment_Report_2027_v${saved.version}`,
          saved.reportData.coverPage.reportingPeriod
        )
      }, 60)
    }
  }

  const handleRegenerateWithLatestData = async () => {
    setStatusBanner(null)
    if (onRefreshResponses) {
      await onRefreshResponses()
    }
    setActiveGeneratedReport(null)
    handleGenerateReportSnapshot(false)
  }

  const handleExportCurrentPdf = () => {
    if (!displayedReport) return
    // If not yet saved in history, save a snapshot so generation date is logged
    if (!activeGeneratedReport) {
      handleGenerateReportSnapshot(true)
      return
    }
    exportNeedsAssessmentReportPdf(
      'needs-assessment-report-document',
      `YSA_Gathering_Place_Needs_Assessment_Report_2027_v${displayedReport.version}`,
      displayedReport.reportData.coverPage.reportingPeriod
    )
  }

  const handleDeleteHistoryItem = (id: string) => {
    const next = needsAssessmentReportService.deleteGeneratedReport(id)
    setGeneratedHistory(next)
    if (activeGeneratedReport?.id === id) {
      setActiveGeneratedReport(null)
    }
  }

  const { dataQuality: dq } = liveEvaluation

  return (
    <div className="space-y-6" data-testid="needs-assessment-report-workspace">
      {/* 1. Workspace Header & Primary Actions */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <div className="flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-emerald-400 font-bold mb-1">
              <Sparkles className="w-4 h-4" />
              <span>Abeokuta, Nigeria, Obantoko Stake • 2027 Stake Presidency Decision Report</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white">
              YSA Gathering Place Needs Assessment Report
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Configure reporting scope, inspect pre-generation statistical reconciliation, preview
              all 20 executive sections, and export a publication-grade PDF report for the Stake
              Presidency.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onRefreshResponses && (
              <button
                type="button"
                disabled={isLoadingResponses}
                onClick={handleRegenerateWithLatestData}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold transition flex items-center space-x-1.5 cursor-pointer"
                title="Refresh responses and regenerate report"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${isLoadingResponses ? 'animate-spin' : ''}`} />
                <span>Regenerate Report</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleGenerateReportSnapshot(false)}
              disabled={config.selectedUnits.length === 0}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer shadow-sm"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>Generate Report Snapshot</span>
            </button>

            <button
              type="button"
              onClick={handleExportCurrentPdf}
              disabled={config.selectedUnits.length === 0 || !displayedReport}
              data-testid="download-needs-assessment-pdf-btn"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer shadow-md shadow-emerald-950"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Generate &amp; Download PDF Report</span>
            </button>
          </div>
        </div>

        {statusBanner && (
          <div
            role="status"
            className={`p-3.5 rounded-xl text-xs flex items-center justify-between border ${
              statusBanner.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-800 text-emerald-200'
                : 'bg-red-950/70 border-red-800 text-red-200'
            }`}
          >
            <div className="flex items-center space-x-2">
              {statusBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              )}
              <span>{statusBanner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="font-bold ml-3 text-slate-400 hover:text-white"
            >
              ✕
            </button>
          </div>
        )}

        {/* 2. Pre-Generation Submission Counts Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Total Submissions
            </span>
            <span
              className="text-xl font-extrabold text-white mt-0.5 block"
              data-testid="nar-count-total"
            >
              {dq.totalSubmissions}
            </span>
            <span className="text-[10px] text-slate-500">Authoritative records</span>
          </div>

          <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Valid Submissions
            </span>
            <span
              className="text-xl font-extrabold text-emerald-400 mt-0.5 block"
              data-testid="nar-count-valid"
            >
              {dq.validResponses}
            </span>
            <span className="text-[10px] text-slate-500">Core constraints met</span>
          </div>

          <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Complete Responses
            </span>
            <span
              className="text-xl font-extrabold text-teal-400 mt-0.5 block"
              data-testid="nar-count-complete"
            >
              {dq.completeResponses}
            </span>
            <span className="text-[10px] text-slate-500">All conditional items</span>
          </div>

          <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Incomplete
            </span>
            <span
              className="text-xl font-extrabold text-amber-400 mt-0.5 block"
              data-testid="nar-count-incomplete"
            >
              {dq.incompleteResponses}
            </span>
            <span className="text-[10px] text-slate-500">Missing required/cond.</span>
          </div>

          <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Duplicates
            </span>
            <span
              className="text-xl font-extrabold text-amber-400 mt-0.5 block"
              data-testid="nar-count-duplicates"
            >
              {dq.duplicateSubmissionsCount}
            </span>
            <span className="text-[10px] text-slate-500">
              {dq.duplicateGroups.length} identical group(s)
            </span>
          </div>

          <div className="p-3.5 bg-emerald-950/50 border border-emerald-700/70 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 block">
              Included in Report (N)
            </span>
            <span
              className="text-xl font-extrabold text-white mt-0.5 block"
              data-testid="nar-count-included"
            >
              {dq.includedResponsesCount}
            </span>
            <span className="text-[10px] text-emerald-300" data-testid="nar-count-excluded">
              Excluded: {dq.excludedCount}
            </span>
          </div>
        </div>

        {/* 3. Report Configuration Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-2">
          {/* 3A. Submission Period Filter */}
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
            <div className="flex items-center space-x-2 text-xs font-bold text-white uppercase tracking-wider">
              <Calendar className="w-4 h-4 text-emerald-400" />
              <span>1. Submission Period</span>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-center space-x-2.5 text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="narPeriodMode"
                  checked={config.periodMode === 'all'}
                  onChange={() => handlePeriodModeChange('all')}
                  className="text-emerald-600 focus:ring-emerald-500"
                />
                <span>All Submitted Responses</span>
              </label>

              <label className="flex items-center space-x-2.5 text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="narPeriodMode"
                  checked={config.periodMode === 'custom_period'}
                  onChange={() => handlePeriodModeChange('custom_period')}
                  className="text-emerald-600 focus:ring-emerald-500"
                />
                <span>Defined Submission Period</span>
              </label>
            </div>

            {config.periodMode === 'custom_period' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="block text-[10px] uppercase text-slate-400 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    aria-label="Report Start Date"
                    value={config.startDate || ''}
                    onChange={(e) => {
                      setActiveGeneratedReport(null)
                      setConfig((prev) => ({ ...prev, startDate: e.target.value }))
                    }}
                    className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-slate-400 mb-1">
                    End Date
                  </label>
                  <input
                    type="date"
                    aria-label="Report End Date"
                    value={config.endDate || ''}
                    onChange={(e) => {
                      setActiveGeneratedReport(null)
                      setConfig((prev) => ({ ...prev, endDate: e.target.value }))
                    }}
                    className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 3B. Completeness & Deduplication Mode */}
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
            <div className="flex items-center space-x-2 text-xs font-bold text-white uppercase tracking-wider">
              <Filter className="w-4 h-4 text-emerald-400" />
              <span>2. Completeness &amp; Quality Rules</span>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-start space-x-2.5 text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="narCompletenessMode"
                  checked={config.completenessMode === 'all_valid'}
                  onChange={() => handleCompletenessModeChange('all_valid')}
                  className="text-emerald-600 focus:ring-emerald-500 mt-0.5"
                />
                <div>
                  <span className="font-semibold block">All Valid Submissions</span>
                  <span className="text-[11px] text-slate-400">
                    Includes all core-valid responses using question-specific denominators
                  </span>
                </div>
              </label>

              <label className="flex items-start space-x-2.5 text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="narCompletenessMode"
                  checked={config.completenessMode === 'complete_only'}
                  onChange={() => handleCompletenessModeChange('complete_only')}
                  className="text-emerald-600 focus:ring-emerald-500 mt-0.5"
                />
                <div>
                  <span className="font-semibold block">Complete Responses Only</span>
                  <span className="text-[11px] text-slate-400">
                    Excludes submissions missing conditional Q4a/Q4b answers
                  </span>
                </div>
              </label>
            </div>

            <div className="pt-2 border-t border-slate-800 space-y-2 text-xs">
              <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.excludeDuplicates}
                  onChange={(e) => {
                    setActiveGeneratedReport(null)
                    setConfig((prev) => ({ ...prev, excludeDuplicates: e.target.checked }))
                  }}
                  className="rounded border-slate-700 text-emerald-600"
                />
                <span>Exclude duplicate submissions ({dq.duplicateSubmissionsCount} found)</span>
              </label>

              {isSystemAdmin && (
                <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.includeRespondentAppendix}
                    onChange={(e) => {
                      setActiveGeneratedReport(null)
                      setConfig((prev) => ({
                        ...prev,
                        includeRespondentAppendix: e.target.checked
                      }))
                    }}
                    className="rounded border-slate-700 text-emerald-600"
                  />
                  <span>Include anonymised respondent appendix (Appendix D)</span>
                </label>
              )}
            </div>
          </div>

          {/* 3C. Stake Units Selection (All 8 Obantoko Stake Units) */}
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-xs font-bold text-white uppercase tracking-wider">
                <Building2 className="w-4 h-4 text-emerald-400" />
                <span>3. Stake Units ({config.selectedUnits.length}/8)</span>
              </div>
              <button
                type="button"
                onClick={handleToggleAllUnits}
                className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
              >
                {isAllUnitsSelected ? 'Clear Units' : 'Select All 8 Units'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs max-h-40 overflow-y-auto pr-1">
              {WARD_BRANCH_OPTIONS.map((unitName) => {
                const isSelected = config.selectedUnits.includes(unitName)
                return (
                  <button
                    key={unitName}
                    type="button"
                    onClick={() => handleToggleUnit(unitName)}
                    className={`flex items-center space-x-2 px-2.5 py-1.5 rounded-lg border text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200 font-semibold'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {isSelected ? (
                      <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    )}
                    <span className="truncate">{unitName}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* 4. Pre-Generation Data-Quality & Question Reconciliation Panel (Part A.6) */}
        <div
          className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden"
          data-testid="nar-reconciliation-panel"
        >
          <button
            type="button"
            onClick={() => setShowReconciliationDetails(!showReconciliationDetails)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-200 hover:bg-slate-900/60 transition cursor-pointer"
          >
            <div className="flex items-center space-x-2">
              <FileText className="w-4 h-4 text-emerald-400" />
              <span>
                Pre-Generation Data-Quality Validation &amp; Question Reconciliation Panel
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800 font-mono text-[10px]">
                Reconciled: {dq.includedResponsesCount} Included + {dq.excludedCount} Excluded ={' '}
                {dq.totalSubmissions} Total
              </span>
            </div>
            {showReconciliationDetails ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {showReconciliationDetails && (
            <div className="p-4 border-t border-slate-800 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3 bg-slate-900 border border-slate-800 rounded-lg space-y-1 text-slate-300">
                  <div className="font-bold text-white uppercase text-[11px] mb-1">
                    Exclusion &amp; Deduplication Breakdown
                  </div>
                  <div className="flex justify-between">
                    <span>Invalid / Malformed Core Records:</span>
                    <span className="font-mono font-bold">{dq.exclusionBreakdown.byInvalidCore}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Excluded by Submission Period Filter:</span>
                    <span className="font-mono font-bold">{dq.exclusionBreakdown.byPeriod}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Excluded by Ward / Branch Filter:</span>
                    <span className="font-mono font-bold">{dq.exclusionBreakdown.byUnit}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Excluded by Complete-Only Mode:</span>
                    <span className="font-mono font-bold">{dq.exclusionBreakdown.byCompleteness}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Excluded Exact Duplicate Submissions:</span>
                    <span className="font-mono font-bold text-amber-400">
                      {dq.exclusionBreakdown.byDuplicate}
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-slate-900 border border-slate-800 rounded-lg space-y-1 text-slate-300">
                  <div className="font-bold text-white uppercase text-[11px] mb-1">
                    Duplicate Submissions Requiring Review ({dq.duplicateGroups.length} Group
                    {dq.duplicateGroups.length === 1 ? '' : 's'})
                  </div>
                  {dq.duplicateGroups.length === 0 ? (
                    <p className="text-slate-400 text-[11px]">
                      Zero duplicate submissions detected in the assessment dataset.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                      {dq.duplicateGroups.map((dg, i) => (
                        <div
                          key={i}
                          className="p-2 bg-slate-950 border border-amber-900/60 rounded text-[11px]"
                        >
                          <div className="font-semibold text-amber-300">
                            {dg.wardBranch} — {dg.count} identical copies
                          </div>
                          <div className="text-slate-400 truncate">{dg.summaryLabel}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Question-by-Question Denominator & Missing Count Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] text-left text-slate-300 border-collapse">
                  <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] border-b border-slate-800">
                    <tr>
                      <th className="py-2 px-2.5">Question</th>
                      <th className="py-2 px-2.5">DB Field</th>
                      <th className="py-2 px-2.5">Base Population</th>
                      <th className="py-2 px-2.5 text-center">Eligible Base</th>
                      <th className="py-2 px-2.5 text-center">Responses Included (n)</th>
                      <th className="py-2 px-2.5 text-center">Missing Answers</th>
                      <th className="py-2 px-2.5 text-center">Completeness</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {dq.questionCompleteness.map((q) => (
                      <tr key={q.questionId} className="hover:bg-slate-900/40">
                        <td className="py-1.5 px-2.5 font-semibold text-white">
                          <span className="font-mono text-emerald-400 mr-1.5">{q.questionNumber}</span>
                          {q.questionLabel}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-slate-400">{q.dbColumn}</td>
                        <td className="py-1.5 px-2.5 text-slate-400">{q.eligiblePopulationLabel}</td>
                        <td className="py-1.5 px-2.5 text-center font-mono">
                          {q.eligibleDenominator}
                        </td>
                        <td className="py-1.5 px-2.5 text-center font-mono font-bold text-emerald-400">
                          {q.validAnsweredCount}
                        </td>
                        <td className="py-1.5 px-2.5 text-center font-mono text-amber-300">
                          {q.missingCount}
                        </td>
                        <td className="py-1.5 px-2.5 text-center font-mono">
                          {q.completenessPercentage}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* 5. Previously Generated Reports History */}
        <div
          className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3"
          data-testid="nar-generated-history"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2 text-xs font-bold text-white uppercase tracking-wider">
              <History className="w-4 h-4 text-indigo-400" />
              <span>Previously Generated Reports ({generatedHistory.length})</span>
            </div>
            {activeGeneratedReport && (
              <button
                type="button"
                onClick={() => setActiveGeneratedReport(null)}
                className="text-xs text-emerald-400 hover:text-emerald-300 underline font-semibold cursor-pointer"
              >
                Switch Back to Live Configuration Preview
              </button>
            )}
          </div>

          {generatedHistory.length === 0 ? (
            <p className="text-xs text-slate-500">
              No report snapshots have been saved yet. Click &ldquo;Generate Report Snapshot&rdquo;
              or &ldquo;Generate &amp; Download PDF Report&rdquo; to record a timestamped version.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-300">
                <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3">Version</th>
                    <th className="py-2 px-3">Date Generated</th>
                    <th className="py-2 px-3">Reporting Period</th>
                    <th className="py-2 px-3 text-center">Respondents (N)</th>
                    <th className="py-2 px-3 text-center">Units Scope</th>
                    <th className="py-2 px-3">Generated By</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {generatedHistory.map((item) => {
                    const isViewing = activeGeneratedReport?.id === item.id
                    return (
                      <tr
                        key={item.id}
                        className={isViewing ? 'bg-indigo-950/40' : 'hover:bg-slate-900/40'}
                      >
                        <td className="py-2 px-3 font-mono font-bold text-emerald-400">
                          v{item.version}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px]">
                          {new Date(item.generatedAt).toLocaleString('en-GB')}
                        </td>
                        <td className="py-2 px-3">{item.reportData.coverPage.reportingPeriod}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold text-white">
                          {item.dataQuality.includedResponsesCount}
                        </td>
                        <td className="py-2 px-3 text-center font-mono">
                          {item.config.selectedUnits.length} / 8
                        </td>
                        <td className="py-2 px-3">{item.generatedBy.fullName}</td>
                        <td className="py-2 px-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveGeneratedReport(item)
                              setShowPreview(true)
                            }}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                              isViewing
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                            }`}
                          >
                            {isViewing ? 'Viewing' : 'Preview'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveGeneratedReport(item)
                              setShowPreview(true)
                              setTimeout(() => {
                                exportNeedsAssessmentReportPdf(
                                  'needs-assessment-report-document',
                                  `YSA_Gathering_Place_Needs_Assessment_Report_2027_v${item.version}`,
                                  item.reportData.coverPage.reportingPeriod
                                )
                              }, 60)
                            }}
                            className="px-2.5 py-1 bg-emerald-900/60 hover:bg-emerald-800 text-emerald-200 border border-emerald-700 rounded text-[11px] font-semibold cursor-pointer"
                          >
                            PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteHistoryItem(item.id)}
                            aria-label={`Delete report v${item.version}`}
                            className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 6. Preview Toggle Bar */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-800">
          <div className="flex items-center space-x-2 text-xs text-slate-300">
            <Eye className="w-4 h-4 text-emerald-400" />
            <span>
              {activeGeneratedReport
                ? `Previewing Saved Report Snapshot v${activeGeneratedReport.version} (Generated ${new Date(
                    activeGeneratedReport.generatedAt
                  ).toLocaleString('en-GB')})`
                : `Live Interactive Report Preview (N = ${dq.includedResponsesCount} valid respondents)`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowPreview(!showPreview)}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
          >
            {showPreview ? 'Hide Report Preview' : 'Show Report Preview'}
          </button>
        </div>
      </div>

      {/* 7. Full Institutional Report Document Preview */}
      {showPreview && displayedReport && (
        <div className="overflow-x-auto">
          <NeedsAssessmentReportDocument report={displayedReport} />
        </div>
      )}
    </div>
  )
}
