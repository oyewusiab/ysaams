import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ActivityDefinition,
  ActivitySession,
  AttendanceRecord,
  EditGatheringPlaceReportResult,
  GatheringPlaceMonthlyReport,
  GatheringPlaceReportFilterCriteria,
  MemberRecord,
  SessionVisitor,
  StakeLeaderSignature,
  StakeUnit,
  UserProfile
} from '../../types/database'
import { gatheringPlaceReportService } from '../../services/gatheringPlaceReportService'
import { SearchableSelect } from '../common/SearchableSelect'
import { AlertTriangle, CheckCircle2, Edit3, Lock, RefreshCw, ShieldAlert, X } from 'lucide-react'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]

interface ReportEditModalProps {
  isOpen: boolean
  report: GatheringPlaceMonthlyReport | null
  units: StakeUnit[]
  activities: ActivityDefinition[]
  members: MemberRecord[]
  signatures: StakeLeaderSignature[]
  caller: UserProfile
  onClose: () => void
  onSaved: (result: EditGatheringPlaceReportResult, snapshot: GatheringPlaceMonthlyReport) => void
  onOpenReconciliation?: () => void
}

export const ReportEditModal: React.FC<ReportEditModalProps> = ({
  isOpen,
  report,
  units,
  activities,
  members,
  signatures,
  caller,
  onClose,
  onSaved,
  onOpenReconciliation
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  const [reportTitle, setReportTitle] = useState('')
  const [year, setYear] = useState(2026)
  const [month, setMonth] = useState(11)
  const [isAllUnits, setIsAllUnits] = useState(true)
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([])
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([])
  const [selectedClassesByActivity, setSelectedClassesByActivity] = useState<Record<string, string[]>>({})
  const [specificPeriod, setSpecificPeriod] = useState<'full_month' | 'specific_dates' | 'selected_occurrences'>('full_month')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([])
  const [memberClassification, setMemberClassification] = useState<'all' | 'members_only' | 'visitors_only'>('all')
  const [minimumVisitThreshold, setMinimumVisitThreshold] = useState(1)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedLeaderId, setSelectedLeaderId] = useState('')
  const [revisionReason, setRevisionReason] = useState('')

  const [monthSessions, setMonthSessions] = useState<ActivitySession[]>([])
  const [monthAttendance, setMonthAttendance] = useState<AttendanceRecord[]>([])
  const [monthVisitors, setMonthVisitors] = useState<SessionVisitor[]>([])
  const [loadingAttendance, setLoadingAttendance] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen && report) {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal()
      } else {
        dialog.setAttribute('open', '')
      }
    } else {
      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close()
      }
      dialog.removeAttribute('open')
    }
  }, [isOpen, report])

  useEffect(() => {
    if (!isOpen || !report) return
    const fc = report.filterCriteria || ({} as GatheringPlaceReportFilterCriteria)
    setReportTitle(report.reportTitle || '')
    setYear(report.reportingYear)
    setMonth(report.reportingMonth)
    setIsAllUnits(fc.isAllUnits ?? true)
    setSelectedUnitIds(fc.selectedUnitIds?.length ? fc.selectedUnitIds : report.unitIds || [])
    setSelectedActivityIds(fc.selectedActivityIds || [])
    setSelectedClassesByActivity(fc.selectedClassesByActivity || {})
    setSpecificPeriod(fc.specificPeriod || 'full_month')
    setStartDate(fc.startDate || '')
    setEndDate(fc.endDate || '')
    setSelectedSessionIds(fc.selectedSessionIds || [])
    setMemberClassification(fc.memberClassification || 'all')
    setMinimumVisitThreshold(report.minimumVisitThreshold ?? fc.minimumVisitThreshold ?? 1)
    setSelectedMemberIds(fc.selectedMemberIds || [])
    setSearchQuery(fc.searchQuery || '')
    setSelectedLeaderId(fc.selectedLeaderId || report.leaderSnapshot?.userId || caller.id)
    setRevisionReason('')
    setErrorMsg(null)
  }, [isOpen, report, caller.id])

  useEffect(() => {
    if (!isOpen || !report) return
    let cancelled = false
    const loadMonthData = async () => {
      setLoadingAttendance(true)
      setErrorMsg(null)
      try {
        const res = await gatheringPlaceReportService.fetchMonthAttendanceData(year, month)
        if (!cancelled) {
          setMonthSessions(res.sessions)
          setMonthAttendance(res.attendanceRecords)
          setMonthVisitors(res.sessionVisitors)
        }
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(err?.message || 'Failed to load authoritative attendance records for period.')
        }
      } finally {
        if (!cancelled) setLoadingAttendance(false)
      }
    }
    void loadMonthData()
    return () => {
      cancelled = true
    }
  }, [isOpen, report, year, month])

  const monthName = MONTHS[month - 1] || 'Month'

  const effectiveLeaderSnapshot = useMemo(() => {
    const matched = signatures.find((s) => s.userId === selectedLeaderId)
    if (matched) {
      return {
        userId: matched.userId,
        fullName: matched.fullName,
        phoneNumber: matched.phoneNumber,
        signatureDataUrl: matched.signatureDataUrl,
        role: report?.leaderSnapshot?.role || 'stake_presidency',
        signedAt: new Date().toISOString()
      }
    }
    if (report?.leaderSnapshot) {
      return {
        ...report.leaderSnapshot,
        signedAt: new Date().toISOString()
      }
    }
    return {
      userId: caller.id,
      fullName: caller.fullName,
      phoneNumber: caller.phoneNumber || '',
      signatureDataUrl: '',
      role: 'stake_presidency',
      signedAt: new Date().toISOString()
    }
  }, [signatures, selectedLeaderId, report, caller])

  const liveRecalculatedSnapshot = useMemo(() => {
    if (!report) return null
    try {
      const resolvedUnitIds = isAllUnits
        ? units.filter((u) => u.isActive).map((u) => u.id)
        : selectedUnitIds

      const criteria: GatheringPlaceReportFilterCriteria = {
        year,
        month,
        monthName,
        selectedUnitIds: resolvedUnitIds,
        isAllUnits,
        selectedActivityIds,
        selectedClassesByActivity,
        specificPeriod,
        startDate: specificPeriod === 'specific_dates' ? startDate : undefined,
        endDate: specificPeriod === 'specific_dates' ? endDate : undefined,
        selectedSessionIds:
          specificPeriod === 'selected_occurrences' ? selectedSessionIds : undefined,
        memberClassification,
        minimumVisitThreshold: Math.max(0, Number(minimumVisitThreshold) || 0),
        selectedMemberIds: selectedMemberIds.length > 0 ? selectedMemberIds : undefined,
        searchQuery: searchQuery.trim() || undefined,
        selectedLeaderId: effectiveLeaderSnapshot.userId
      }

      return gatheringPlaceReportService.buildReportSnapshot({
        year,
        month,
        monthName,
        units,
        activities,
        sessions: monthSessions,
        attendanceRecords: monthAttendance,
        sessionVisitors: monthVisitors,
        members,
        criteria,
        selectedLeader: effectiveLeaderSnapshot,
        generatedBy: caller,
        existingVersion: report.status === 'approved' ? report.version : Math.max(0, report.version - 1),
        parentReportId: report.status === 'approved' ? report.id : report.parentReportId || null,
        reportTitle,
        revisionReason: revisionReason.trim() || null,
        unresolvedDuplicateWarning: report.unresolvedDuplicateWarning || null
      })
    } catch {
      return null
    }
  }, [
    report,
    isAllUnits,
    units,
    activities,
    selectedUnitIds,
    year,
    month,
    monthName,
    selectedActivityIds,
    selectedClassesByActivity,
    specificPeriod,
    startDate,
    endDate,
    selectedSessionIds,
    memberClassification,
    minimumVisitThreshold,
    selectedMemberIds,
    searchQuery,
    effectiveLeaderSnapshot,
    monthSessions,
    monthAttendance,
    monthVisitors,
    members,
    caller,
    reportTitle,
    revisionReason
  ])

  if (!isOpen || !report) return null

  const isApproved = report.status === 'approved'
  const scopedMembers = members.filter(
    (m) =>
      !m.isMerged &&
      (isAllUnits || selectedUnitIds.length === 0 || selectedUnitIds.includes(m.homeUnitId))
  )

  const handleToggleUnit = (unitId: string) => {
    setIsAllUnits(false)
    setSelectedUnitIds((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    )
  }

  const handleToggleActivity = (activityId: string) => {
    setSelectedActivityIds((prev) =>
      prev.includes(activityId) ? prev.filter((id) => id !== activityId) : [...prev, activityId]
    )
  }

  const handleToggleMemberInclusion = (memberId: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]
    )
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!liveRecalculatedSnapshot) {
      setErrorMsg('Unable to compute authoritative attendance snapshot.')
      return
    }
    if (revisionReason.trim().length < 5) {
      setErrorMsg('Please enter a mandatory reason for this edit or revision (minimum 5 characters).')
      return
    }
    if ((isAllUnits ? units.filter((u) => u.isActive).length : selectedUnitIds.length) === 0) {
      setErrorMsg('At least one unit must be selected.')
      return
    }

    setSubmitting(true)
    setErrorMsg(null)
    try {
      const result = await gatheringPlaceReportService.editOrReviseReport({
        existingReport: report,
        updatedSnapshot: liveRecalculatedSnapshot,
        revisionReason: revisionReason.trim(),
        caller
      })
      onSaved(result, liveRecalculatedSnapshot)
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save report modifications.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      closedby="closerequest"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        if (!submitting) onClose()
      }}
      className="m-auto w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-700 text-slate-100 shadow-2xl p-0 backdrop:bg-slate-950/80"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300">
            <Edit3 className="w-4 h-4" />
          </div>
          <div>
            <h2 id={titleId} className="text-base font-bold text-white">
              {isApproved
                ? `Create Revised Version from Approved Report (v${report.version})`
                : `Edit Gathering Place Monthly Report (v${report.version})`}
            </h2>
            <p className="text-xs text-slate-400">
              All attendance totals are automatically recalculated from validated attendance records.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => !submitting && onClose()}
          aria-label="Close report edit dialog"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={handleSave} className="p-6 space-y-5 text-xs">
        {isApproved && (
          <div className="p-3.5 rounded-xl bg-amber-950/60 border border-amber-500/50 text-amber-200 flex items-start gap-3">
            <Lock className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-amber-100">Approved Report Immutability Enforced</p>
              <p className="text-[11px] mt-0.5 text-amber-200/90">
                Approved snapshot v{report.version} will remain untouched as historical evidence. Saving
                creates a new <span className="font-semibold">Pending Approval</span> version (v
                {report.version + 1}) linked via <code>parent_report_id</code> that becomes visible to unit
                leaders only after Stake President or System Admin approval.
              </p>
            </div>
          </div>
        )}

        <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
          <span>
            Need to fix an underlying member identity or duplicate check-in? Totals are strictly derived from
            validated attendance records and approved adjustments.
          </span>
          {onOpenReconciliation && (
            <button
              type="button"
              onClick={onOpenReconciliation}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold border border-slate-700 cursor-pointer"
            >
              Open Duplicate Reconciliation
            </button>
          )}
        </div>

        {/* Title & Reporting Period */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-300 mb-1">Report Title</label>
            <input
              type="text"
              required
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-300 mb-1">Month</label>
            <SearchableSelect
              value={String(month)}
              onChange={(val) => setMonth(Number(val))}
              ariaLabel="Reporting Month"
              searchPlaceholder="Search month..."
              options={MONTHS.map((mName, idx) => ({
                value: String(idx + 1),
                label: mName
              }))}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-300 mb-1">Year</label>
            <input
              type="number"
              min={2024}
              max={2035}
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
            />
          </div>
        </div>

        {/* Period Scope, Threshold, Classification */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-300 mb-1">Reporting Period</label>
            <select
              value={specificPeriod}
              onChange={(e) => setSpecificPeriod(e.target.value as any)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
            >
              <option value="full_month">Full Month</option>
              <option value="specific_dates">Specific Date Range</option>
              <option value="selected_occurrences">Selected Sessions</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-300 mb-1">Minimum Visit Threshold</label>
            <input
              type="number"
              min={0}
              max={31}
              value={minimumVisitThreshold}
              onChange={(e) => setMinimumVisitThreshold(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-300 mb-1">Classification Filter</label>
            <select
              value={memberClassification}
              onChange={(e) => setMemberClassification(e.target.value as any)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
            >
              <option value="all">Members &amp; Visitors</option>
              <option value="members_only">Registered Members Only</option>
              <option value="visitors_only">Visitors / Non-Members Only</option>
            </select>
          </div>
        </div>

        {specificPeriod === 'specific_dates' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-300 mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-300 mb-1">End Date</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
              />
            </div>
          </div>
        )}

        {/* Included Units */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="font-semibold text-slate-300">Included Wards &amp; Branches</label>
            <button
              type="button"
              onClick={() => {
                setIsAllUnits(true)
                setSelectedUnitIds(units.filter((u) => u.isActive).map((u) => u.id))
              }}
              className="text-[11px] text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
            >
              Select All Active Units
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2.5 rounded-lg bg-slate-950 border border-slate-800">
            {units.map((u) => {
              const checked = isAllUnits || selectedUnitIds.includes(u.id)
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => handleToggleUnit(u.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer ${
                    checked
                      ? 'bg-emerald-950 border-emerald-600 text-emerald-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {u.unitName}
                </button>
              )
            })}
          </div>
        </div>

        {/* Included Activities & Classes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-300 mb-1.5">Included Activities</label>
            <div className="flex flex-wrap gap-1.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 max-h-28 overflow-y-auto">
              {activities.map((act) => {
                const checked = selectedActivityIds.includes(act.id)
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => handleToggleActivity(act.id)}
                    className={`px-2 py-1 rounded text-[11px] border cursor-pointer ${
                      checked
                        ? 'bg-indigo-950 border-indigo-500 text-indigo-200 font-semibold'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    {act.title}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-300 mb-1.5">
              Participant Inclusion Filter ({selectedMemberIds.length === 0 ? 'All Qualifying' : `${selectedMemberIds.length} Selected`})
            </label>
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 max-h-28 overflow-y-auto space-y-1">
              {scopedMembers.slice(0, 40).map((m) => {
                const selected = selectedMemberIds.includes(m.id)
                return (
                  <label key={m.id} className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => handleToggleMemberInclusion(m.id)}
                      className="rounded border-slate-600 bg-slate-900 text-emerald-500"
                    />
                    <span className="truncate">{m.fullName}</span>
                    <span className="text-[10px] text-slate-500 ml-auto">{m.homeUnitName}</span>
                  </label>
                )
              })}
              {selectedMemberIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedMemberIds([])}
                  className="text-[10px] text-amber-300 underline cursor-pointer pt-1"
                >
                  Clear filter (include all qualifying participants)
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Authoritative Live Recalculation Summary */}
        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
              Authoritative Recalculation Preview (Read-Only)
            </p>
            {loadingAttendance ? (
              <p className="text-xs text-amber-300 flex items-center gap-1.5 mt-1">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Loading attendance records...
              </p>
            ) : liveRecalculatedSnapshot ? (
              <p className="text-xs text-white mt-1 flex items-center gap-3">
                <span>
                  Participants: <strong className="text-emerald-300">{liveRecalculatedSnapshot.summaryMetrics.totalParticipants}</strong>
                </span>
                <span>
                  Total Visits: <strong className="text-emerald-300">{liveRecalculatedSnapshot.summaryMetrics.totalVisits}</strong>
                </span>
                <span>
                  Expected YA Visits: <strong className="text-amber-300">{liveRecalculatedSnapshot.expectedVisitsPerYa}</strong>
                </span>
              </p>
            ) : null}
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 text-[10px] font-semibold">
            <CheckCircle2 className="w-3 h-3" /> Attendance Totals Validated
          </span>
        </div>

        {/* Mandatory Reason */}
        <div>
          <label htmlFor={`${titleId}-reason`} className="block font-semibold text-slate-300 mb-1">
            Reason for Edit / Revision <span className="text-rose-400">*</span>
          </label>
          <textarea
            id={`${titleId}-reason`}
            rows={2}
            required
            placeholder="Explain why this report is being edited or revised (minimum 5 characters)..."
            value={revisionReason}
            onChange={(e) => setRevisionReason(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white placeholder-slate-500"
          />
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-950/80 border border-rose-700 text-rose-200 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || loadingAttendance || !liveRecalculatedSnapshot}
            className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold flex items-center gap-2 cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>
              {submitting
                ? 'Recalculating & Saving...'
                : isApproved
                ? `Create Pending Version v${report.version + 1}`
                : 'Save Authoritative Update'}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  )
}
