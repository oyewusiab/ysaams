import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  DuplicateCaseRecord,
  DuplicateApprovalRequest,
  DuplicateSuggestion,
  GatheringPlaceMonthlyReport,
  ParticipantIdentitySummary,
  ParticipantMergeEventRecord,
  StakeUnit,
  UserProfile
} from '../../types/database'
import { participantDuplicateService } from '../../services/participantDuplicateService'
import { ParticipantComparisonModal } from './ParticipantComparisonModal'
import { SearchableSelect } from '../common/SearchableSelect'
import {
  AlertTriangle,
  CheckCircle2,
  GitCompare,
  GitMerge,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  UserPlus,
  X
} from 'lucide-react'

import { formatLagosTimestampDisplay } from '../../lib/timezone'

interface ParticipantReconciliationWorkspaceProps {
  caller: UserProfile
  units: StakeUnit[]
  canIdentifyDuplicateParticipants: boolean
  canMergeDuplicateParticipants: boolean
  canReverseParticipantMerge: boolean
  canApproveDuplicateRequests?: boolean
  canCreateDuplicateApprovalRequests?: boolean
  unitScopeIds: string[] | null
  canViewVerifiedContact?: boolean
  reports?: GatheringPlaceMonthlyReport[]
  initialTab?: ReconciliationTab
  focusRequestId?: string | null
  initialSearchQuery?: string
  initialSelectedKeys?: string[]
  launchKey?: number
  onMergeCompleted?: () => void
}

type ReconciliationTab = 'suggestions' | 'manual' | 'cases' | 'history' | 'pending'

const EMPTY_KEYS: string[] = []
const EMPTY_REPORTS: GatheringPlaceMonthlyReport[] = []

export const ParticipantReconciliationWorkspace: React.FC<
  ParticipantReconciliationWorkspaceProps
> = ({
  caller,
  units,
  canIdentifyDuplicateParticipants,
  canMergeDuplicateParticipants,
  canReverseParticipantMerge,
  canApproveDuplicateRequests = false,
  canCreateDuplicateApprovalRequests = false,
  unitScopeIds,
  canViewVerifiedContact = false,
  reports = EMPTY_REPORTS,
  initialTab,
  focusRequestId = null,
  initialSearchQuery = '',
  initialSelectedKeys = EMPTY_KEYS,
  launchKey,
  onMergeCompleted
}) => {
  const [activeTab, setActiveTab] = useState<ReconciliationTab>(
    initialTab || (initialSelectedKeys.length > 0 ? 'manual' : 'suggestions')
  )
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<'pending' | 'all'>('pending')
  const [highlightedRequestId, setHighlightedRequestId] = useState<string | null>(focusRequestId)
  const [participants, setParticipants] = useState<ParticipantIdentitySummary[]>([])
  const [cases, setCases] = useState<DuplicateCaseRecord[]>([])
  const [mergeEvents, setMergeEvents] = useState<ParticipantMergeEventRecord[]>([])
  const [approvalRequests, setApprovalRequests] = useState<DuplicateApprovalRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  const [confidenceFilter, setConfidenceFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all')
  const [suggestionSearch, setSuggestionSearch] = useState(initialSearchQuery)

  const [manualSearch, setManualSearch] = useState(initialSearchQuery)
  const [manualUnitFilter, setManualUnitFilter] = useState('all')
  const [manualClassFilter, setManualClassFilter] = useState<'all' | 'member' | 'visitor'>('all')
  const [selectedManualKeys, setSelectedManualKeys] = useState<string[]>(initialSelectedKeys)

  const lastHandledLaunchKeyRef = useRef<number | undefined>(launchKey)
  useEffect(() => {
    if (launchKey !== undefined && launchKey !== lastHandledLaunchKeyRef.current) {
      lastHandledLaunchKeyRef.current = launchKey
      setSuggestionSearch(initialSearchQuery || '')
      setManualSearch(initialSearchQuery || '')
      setSelectedManualKeys(initialSelectedKeys || EMPTY_KEYS)
      setHighlightedRequestId(focusRequestId || null)
      if (focusRequestId) {
        setApprovalStatusFilter('all')
      }
      setActiveTab(
        initialTab || (initialSelectedKeys && initialSelectedKeys.length > 0 ? 'manual' : 'suggestions')
      )
    }
  }, [launchKey, initialTab, focusRequestId, initialSearchQuery, initialSelectedKeys])

  const [comparisonState, setComparisonState] = useState<{
    isOpen: boolean
    participants: ParticipantIdentitySummary[]
    source: 'system_suggested' | 'user_submitted'
    existingCaseId?: string | null
    confidenceScore?: number | null
    confidenceLevel?: 'high' | 'medium' | 'low' | null
    matchReasons?: any[]
  }>({
    isOpen: false,
    participants: [],
    source: 'system_suggested'
  })

  // Reversal <dialog> state
  const reversalDialogRef = useRef<HTMLDialogElement>(null)
  const reversalTitleId = useId()
  const [reversalEventTarget, setReversalEventTarget] =
    useState<ParticipantMergeEventRecord | null>(null)
  const [reversalReason, setReversalReason] = useState('')
  const [reversing, setReversing] = useState(false)
  const [approvalReasons, setApprovalReasons] = useState<Record<string, string>>({})
  const [reviewingRequestId, setReviewingRequestId] = useState<string | null>(null)

  useEffect(() => {
    const dialog = reversalDialogRef.current
    if (!dialog) return
    if (reversalEventTarget) {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal()
      } else {
        dialog.setAttribute('open', '')
      }
    } else {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close()
      dialog.removeAttribute('open')
    }
  }, [reversalEventTarget])

  const unitScopeIdsRef = useRef(unitScopeIds)
  unitScopeIdsRef.current = unitScopeIds
  const unitsRef = useRef(units)
  unitsRef.current = units

  const unitScopeKey = unitScopeIds === null ? 'ALL' : unitScopeIds.join(',')
  const unitsKey = units.map((u) => u.id).join(',')

  const loadWorkspaceData = useCallback(async () => {
    if (!canIdentifyDuplicateParticipants) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const [dataset, caseRows, eventRows, approvalRows] = await Promise.all([
        participantDuplicateService.fetchReconciliationDataset({
          unitScopeIds: unitScopeIdsRef.current,
          canViewVerifiedContact,
          units: unitsRef.current
        }),
        participantDuplicateService.listDuplicateCases(),
        participantDuplicateService.listMergeEvents(),
        participantDuplicateService.listDuplicateApprovalRequests().catch(() => [])
      ])
      setParticipants(dataset)
      setCases(caseRows)
      setMergeEvents(eventRows)
      setApprovalRequests(approvalRows)
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Failed to load participant reconciliation dataset.'
      })
    } finally {
      setLoading(false)
    }
  }, [canIdentifyDuplicateParticipants, canViewVerifiedContact, unitScopeKey, unitsKey])

  useEffect(() => {
    void loadWorkspaceData()
  }, [loadWorkspaceData])

  const suggestions = useMemo<DuplicateSuggestion[]>(() => {
    return participantDuplicateService.detectDuplicateParticipants({
      participants,
      existingCases: cases,
      unitScopeIds
    })
  }, [participants, cases, unitScopeIds])

  const [suggestionsPage, setSuggestionsPage] = useState(1)
  const [manualPage, setManualPage] = useState(1)
  const SUGGESTIONS_PAGE_SIZE = 20
  const MANUAL_PAGE_SIZE = 40

  const filteredSuggestions = useMemo(() => {
    const q = suggestionSearch.trim().toLowerCase()
    return suggestions.filter((s) => {
      if (confidenceFilter !== 'all' && s.confidenceLevel !== confidenceFilter) return false
      if (q) {
        const text = s.participants.map((p) => `${p.fullName} ${p.homeUnitName || ''}`).join(' ').toLowerCase()
        if (!text.includes(q)) return false
      }
      return true
    })
  }, [suggestions, confidenceFilter, suggestionSearch])

  const totalSuggestionPages = Math.max(
    1,
    Math.ceil(filteredSuggestions.length / SUGGESTIONS_PAGE_SIZE)
  )

  const paginatedSuggestions = useMemo(() => {
    const safePage = Math.min(suggestionsPage, totalSuggestionPages)
    const start = (safePage - 1) * SUGGESTIONS_PAGE_SIZE
    return filteredSuggestions.slice(start, start + SUGGESTIONS_PAGE_SIZE)
  }, [filteredSuggestions, suggestionsPage, totalSuggestionPages])

  const filteredManualParticipants = useMemo(() => {
    const q = manualSearch.trim().toLowerCase()
    return participants.filter((p) => {
      if (manualUnitFilter !== 'all' && p.homeUnitId !== manualUnitFilter) return false
      if (manualClassFilter !== 'all' && p.membershipClassification !== manualClassFilter) return false
      if (q) {
        const searchable = `${p.fullName} ${p.preferredName || ''} ${p.homeUnitName || ''} ${p.classesAttended.join(' ')} ${p.activitiesAttended.join(' ')}`.toLowerCase()
        if (!searchable.includes(q)) return false
      }
      return true
    })
  }, [participants, manualSearch, manualUnitFilter, manualClassFilter])

  const totalManualPages = Math.max(
    1,
    Math.ceil(filteredManualParticipants.length / MANUAL_PAGE_SIZE)
  )

  const paginatedManualParticipants = useMemo(() => {
    const safePage = Math.min(manualPage, totalManualPages)
    const start = (safePage - 1) * MANUAL_PAGE_SIZE
    return filteredManualParticipants.slice(start, start + MANUAL_PAGE_SIZE)
  }, [filteredManualParticipants, manualPage, totalManualPages])

  const selectedManualParticipants = useMemo(() => {
    const map = new Map(participants.map((p) => [p.key, p]))
    return selectedManualKeys
      .map((k) => map.get(k))
      .filter((p): p is ParticipantIdentitySummary => Boolean(p))
  }, [participants, selectedManualKeys])

  if (!canIdentifyDuplicateParticipants) {
    return (
      <div className="p-6 rounded-2xl bg-rose-950/50 border border-rose-700 text-rose-200 text-xs flex items-center gap-3">
        <ShieldAlert className="w-5 h-5 text-rose-400 flex-shrink-0" />
        <div>
          <p className="font-bold text-white">Unauthorized Access</p>
          <p className="mt-0.5">
            Your current leadership role or unit scope does not permit access to Participant Duplicate Reconciliation.
          </p>
        </div>
      </div>
    )
  }

  const handleToggleManualSelection = (key: string) => {
    setSelectedManualKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    )
  }

  const handleQuickDismiss = async (s: DuplicateSuggestion) => {
    setStatusBanner(null)
    try {
      await participantDuplicateService.dismissDuplicateCase({
        caseId: s.existingCase?.id || null,
        participants: s.participants,
        candidateFingerprint: s.fingerprint,
        reason: 'Marked distinct individual from System Suggestions queue.'
      })
      setStatusBanner({
        type: 'success',
        text: 'Suggestion marked as false positive and moved to Dismissed Cases.'
      })
      await loadWorkspaceData()
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Unable to dismiss suggestion.' })
    }
  }

  const handleManualFlagOnly = async () => {
    if (selectedManualParticipants.length < 2) return
    try {
      const res = await participantDuplicateService.flagDuplicateCase({
        source: 'user_submitted',
        participants: selectedManualParticipants,
        submissionNote: `Manually submitted by ${caller.fullName} from Participant Reconciliation Workspace.`
      })
      const distinctUnits = Array.from(
        new Set(selectedManualParticipants.map((p) => p.homeUnitId).filter(Boolean))
      )
      const isUnitLeaderCrossUnitEscalation =
        caller.roles.some((r) => r === 'bishop' || r === 'branch_president') &&
        !caller.roles.some((r) => r === 'system_admin' || r === 'stake_presidency') &&
        distinctUnits.length > 1

      if (canCreateDuplicateApprovalRequests || isUnitLeaderCrossUnitEscalation) {
        await participantDuplicateService.createDuplicateApprovalRequest({
          duplicateCaseId: res.caseId,
          reason: `Manual duplicate reconciliation submitted by ${caller.fullName}.`,
          evidence: {
            selectedParticipantKeys: selectedManualParticipants.map((p) => p.key),
            participantSummaries: selectedManualParticipants.map((p) => ({
              fullName: p.fullName,
              unitName: p.homeUnitName || 'Unassigned',
              classification: p.membershipClassification,
              distinctSessionsAttended: p.distinctSessionsAttended
            }))
          }
        })
      }
      setStatusBanner({
        type: 'success',
        text: `User-submitted duplicate case (${res.caseId.slice(0, 8)})${
          isUnitLeaderCrossUnitEscalation
            ? ' escalated to Stake Presidency / System Administrator for approval'
            : canCreateDuplicateApprovalRequests
            ? ' submitted for approval and approver notified'
            : ' recorded for review'
        }.`
      })
      setSelectedManualKeys([])
      await loadWorkspaceData()
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed to flag duplicate case.' })
    }
  }

  const handleReviewApprovalRequest = async (
    requestId: string,
    decision: 'approved' | 'rejected'
  ) => {
    const rejectionReason = decision === 'rejected' ? (approvalReasons[requestId] || '').trim() : undefined
    if (decision === 'rejected' && (!rejectionReason || rejectionReason.length < 5)) {
      setStatusBanner({
        type: 'error',
        text: 'A rejection reason of at least 5 characters is required before rejecting a request.'
      })
      return
    }
    try {
      setReviewingRequestId(requestId)
      await participantDuplicateService.reviewDuplicateApprovalRequest({
        requestId,
        decision,
        rejectionReason
      })
      setStatusBanner({
        type: 'success',
        text: decision === 'approved'
          ? 'Duplicate reconciliation request approved and executed.'
          : 'Duplicate reconciliation request rejected and requester notified.'
      })
      await loadWorkspaceData()
      if (decision === 'approved' && onMergeCompleted) {
        onMergeCompleted()
      }
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Unable to review approval request.' })
    } finally {
      setReviewingRequestId(null)
    }
  }

  const handleExecuteReversal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reversalEventTarget) return
    if (reversalReason.trim().length < 5) {
      setStatusBanner({
        type: 'error',
        text: 'A mandatory reversal reason (minimum 5 characters) is required.'
      })
      return
    }
    setReversing(true)
    try {
      const res = await participantDuplicateService.reverseParticipantMerge({
        mergeEventId: reversalEventTarget.id,
        reason: reversalReason.trim()
      })
      setStatusBanner({
        type: 'success',
        text: `Reversed merge cleanly: restored ${res.restoredMembersCount} profile(s) and ${res.restoredAttendanceCount} historical attendance mapping(s) while preserving post-merge records.`
      })
      setReversalEventTarget(null)
      setReversalReason('')
      await loadWorkspaceData()
      if (onMergeCompleted) onMergeCompleted()
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Merge reversal failed.' })
    } finally {
      setReversing(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Workspace Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 flex-shrink-0">
            <GitCompare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              Participant Duplicate Identification &amp; Reconciliation
            </h2>
            <p className="text-xs text-slate-400">
              Identify possible duplicates via system suggestions or independent manual search, inspect attendance timelines, and preserve historical links cleanly.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-2.5 py-1 rounded-lg border font-semibold ${
              canMergeDuplicateParticipants
                ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            {canMergeDuplicateParticipants
              ? 'Authorized: Identify, Compare & Execute Merge'
              : 'Scope: Identify & Flag Only (Merge Gated)'}
          </span>
          <button
            type="button"
            onClick={() => loadWorkspaceData()}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
              : 'bg-rose-950/70 border-rose-700 text-rose-200'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('suggestions')}
          className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'suggestions'
              ? 'bg-emerald-600 text-white'
              : 'bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>System Suggestions ({suggestions.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('manual')}
          className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'manual'
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>Manual Identification (2+ Records)</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cases')}
          className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'cases'
              ? 'bg-amber-600 text-slate-950'
              : 'bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Flagged &amp; Dismissed Cases ({cases.length})</span>
        </button>
        {(canApproveDuplicateRequests || canCreateDuplicateApprovalRequests) && (
          <button
            type="button"
            onClick={() => setActiveTab('pending')}
            className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'pending'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Pending Approvals ({approvalRequests.filter(r => r.status === 'pending').length})</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'history'
              ? 'bg-slate-700 text-white'
              : 'bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Merge History &amp; Reversal ({mergeEvents.length})</span>
        </button>
      </div>

      {/* TAB 1: SYSTEM SUGGESTIONS */}
      {activeTab === 'suggestions' && (
        <div className="space-y-4 text-xs">
          <div className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-600/40 text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <strong>Advisory Suggestions Only — Never Auto-Merged:</strong> Similar names,
              reordered words, class overlaps, or unit movements suggest possible duplicates for
              human inspection. Similarity alone is never proof of identity.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Filter suggestions by name or unit..."
                value={suggestionSearch}
                onChange={(e) => setSuggestionSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white"
              />
            </div>
            <select
              value={confidenceFilter}
              onChange={(e) => setConfidenceFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white"
            >
              <option value="all">All Confidence Tiers</option>
              <option value="high">High Confidence (82%+)</option>
              <option value="medium">Medium Confidence (68–81%)</option>
              <option value="low">Low Confidence (55–67%)</option>
            </select>
          </div>

          {filteredSuggestions.length === 0 ? (
            <div className="p-8 text-center rounded-2xl bg-slate-900 border border-slate-800 text-slate-400">
              <CheckCircle2 className="w-8 h-8 text-emerald-500/70 mx-auto mb-2" />
              No unresolved system duplicate suggestions matched your current scope and filters. Use{' '}
              <strong>Manual Identification</strong> to compare any participants directly.
            </div>
          ) : (
            <div className="space-y-3 report-contain-section">
              <div className="grid grid-cols-1 gap-3">
                {paginatedSuggestions.map((s) => (
                  <div
                    key={s.fingerprint}
                    className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                            s.confidenceLevel === 'high'
                              ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                              : s.confidenceLevel === 'medium'
                              ? 'bg-amber-950 border-amber-600 text-amber-300'
                              : 'bg-slate-800 border-slate-600 text-slate-300'
                          }`}
                        >
                          Suggestion: {s.confidenceLevel} ({s.confidenceScore}%)
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Est. Distinct Sessions: <strong className="text-white">{s.combinedDistinctSessionsEstimate}</strong>{' '}
                          {s.overlappingSessionsCount > 0 && (
                            <span className="text-amber-300">
                              ({s.overlappingSessionsCount} overlapping session check-in)
                            </span>
                          )}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {s.participants.map((p) => (
                          <div
                            key={p.key}
                            className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-bold text-white">{p.fullName}</div>
                              <div className="text-[11px] text-slate-400">
                                {p.homeUnitName} &middot;{' '}
                                <span className="uppercase">{p.membershipClassification}</span>
                              </div>
                            </div>
                            <div className="text-right font-mono text-[11px] text-emerald-300">
                              {p.distinctSessionsAttended} sess.
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {s.reasons.map((r) => (
                          <span
                            key={r.code}
                            className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]"
                          >
                            {r.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap lg:flex-col gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setComparisonState({
                            isOpen: true,
                            participants: s.participants,
                            source: 'system_suggested',
                            existingCaseId: s.existingCase?.id || null,
                            confidenceScore: s.confidenceScore,
                            confidenceLevel: s.confidenceLevel,
                            matchReasons: s.reasons
                          })
                        }
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <GitCompare className="w-3.5 h-3.5" />
                        <span>Compare &amp; Reconcile</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickDismiss(s)}
                        className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold cursor-pointer"
                      >
                        Not a Duplicate
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {totalSuggestionPages > 1 && (
                <div className="px-4 py-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    Showing{' '}
                    {(Math.min(suggestionsPage, totalSuggestionPages) - 1) * SUGGESTIONS_PAGE_SIZE + 1}
                    –
                    {Math.min(
                      Math.min(suggestionsPage, totalSuggestionPages) * SUGGESTIONS_PAGE_SIZE,
                      filteredSuggestions.length
                    )}{' '}
                    of {filteredSuggestions.length} suggestions
                  </span>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      disabled={suggestionsPage <= 1}
                      onClick={() => setSuggestionsPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded cursor-pointer"
                    >
                      Previous
                    </button>
                    <span className="text-slate-300">
                      Page {Math.min(suggestionsPage, totalSuggestionPages)} of{' '}
                      {totalSuggestionPages}
                    </span>
                    <button
                      type="button"
                      disabled={suggestionsPage >= totalSuggestionPages}
                      onClick={() =>
                        setSuggestionsPage((p) => Math.min(totalSuggestionPages, p + 1))
                      }
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: USER-INITIATED MANUAL IDENTIFICATION */}
      {activeTab === 'manual' && (
        <div className="space-y-4 text-xs">
          <div className="p-4 rounded-2xl bg-indigo-950/30 border border-indigo-700/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-white">
                  Manual Selection Queue ({selectedManualParticipants.length} selected — select 2 or more)
                </h3>
                <p className="text-[11px] text-slate-300">
                  Initiate reconciliation independently even when names do not appear in System Suggestions. Supports 2, 3, or more records.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedManualParticipants.length >= 2 && (
                  <>
                    <button
                      type="button"
                      onClick={handleManualFlagOnly}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-semibold cursor-pointer"
                    >
                      Flag Case as User Submitted
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setComparisonState({
                          isOpen: true,
                          participants: selectedManualParticipants,
                          source: 'user_submitted'
                        })
                      }
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>Open Comparison Workspace ({selectedManualParticipants.length})</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {selectedManualParticipants.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {selectedManualParticipants.map((p, idx) => (
                  <span
                    key={p.key}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-indigo-500/50 text-white"
                  >
                    <span className="text-[10px] font-bold text-indigo-300">#{idx + 1}</span>
                    <span className="font-semibold">{p.fullName}</span>
                    <span className="text-[10px] text-slate-400">
                      ({p.homeUnitName} &middot; {p.membershipClassification})
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${p.fullName}`}
                      onClick={() => handleToggleManualSelection(p.key)}
                      className="text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search any participant name, unit, or class..."
                value={manualSearch}
                onChange={(e) => setManualSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white"
              />
            </div>
            <SearchableSelect
              value={manualUnitFilter}
              onChange={(val) => setManualUnitFilter(val)}
              ariaLabel="Filter participants by unit"
              clearValue="all"
              searchPlaceholder="Search ward or branch..."
              options={[
                { value: 'all', label: 'All Permitted Units' },
                ...units
                  .filter((u) => !unitScopeIds || unitScopeIds.includes(u.id))
                  .map((u) => ({ value: u.id, label: u.unitName }))
              ]}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white"
            />
            <select
              value={manualClassFilter}
              onChange={(e) => setManualClassFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white"
            >
              <option value="all">Members &amp; Visitors</option>
              <option value="member">Members Only</option>
              <option value="visitor">Visitors Only</option>
            </select>
          </div>

          <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
            <table className="w-full text-left text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="p-3">Participant Name</th>
                  <th className="p-3">Unit</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Classes / Activities</th>
                  <th className="p-3 text-center">Distinct Visits</th>
                  <th className="p-3 text-right">Select</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {paginatedManualParticipants.map((p) => {
                  const isSelected = selectedManualKeys.includes(p.key)
                  return (
                    <tr key={p.key} className={isSelected ? 'bg-indigo-950/30' : 'hover:bg-slate-800/40'}>
                      <td className="p-3 font-bold text-white">
                        {p.fullName}
                        {p.preferredName && (
                          <span className="block text-[10px] font-normal text-slate-400">
                            Preferred: {p.preferredName}
                          </span>
                        )}
                      </td>
                      <td className="p-3">{p.homeUnitName || 'Unassigned'}</td>
                      <td className="p-3 uppercase text-[10px] font-bold">
                        {p.membershipClassification}
                      </td>
                      <td className="p-3 text-[11px] text-slate-400">
                        {p.classesAttended.join(', ') || p.activitiesAttended.join(', ') || '—'}
                      </td>
                      <td className="p-3 text-center font-mono text-emerald-300">
                        {p.distinctSessionsAttended}
                      </td>
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleManualSelection(p.key)}
                          className={`px-3 py-1 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1 ${
                            isSelected
                              ? 'bg-rose-900/60 text-rose-200 border border-rose-700'
                              : 'bg-slate-800 hover:bg-indigo-600 text-white'
                          }`}
                        >
                          <Plus className="w-3 h-3" />
                          <span>{isSelected ? 'Selected' : 'Add to Compare'}</span>
                        </button>
                      </td>
                    </tr>
                  )
                })}
                {filteredManualParticipants.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-500">
                      No participants matched your search filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {totalManualPages > 1 && (
              <div className="px-4 py-3 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span>
                  Showing{' '}
                  {(Math.min(manualPage, totalManualPages) - 1) * MANUAL_PAGE_SIZE + 1}–
                  {Math.min(
                    Math.min(manualPage, totalManualPages) * MANUAL_PAGE_SIZE,
                    filteredManualParticipants.length
                  )}{' '}
                  of {filteredManualParticipants.length} participants
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    disabled={manualPage <= 1}
                    onClick={() => setManualPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="text-slate-300">
                    Page {Math.min(manualPage, totalManualPages)} of {totalManualPages}
                  </span>
                  <button
                    type="button"
                    disabled={manualPage >= totalManualPages}
                    onClick={() => setManualPage((p) => Math.min(totalManualPages, p + 1))}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: FLAGGED & DISMISSED CASES */}
      {activeTab === 'cases' && (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden text-xs">
          <table className="w-full text-left text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
              <tr>
                <th className="p-3">Source</th>
                <th className="p-3">Status</th>
                <th className="p-3">Participants</th>
                <th className="p-3">Notes / Reason</th>
                <th className="p-3">Updated</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {cases.map((c) => {
                const resolvedSummaries = c.participantRefs
                  .map((ref) => {
                    if (ref.kind === 'member' && ref.memberId) {
                      return participants.find((p) => p.memberId === ref.memberId)
                    }
                    return participants.find(
                      (p) =>
                        p.kind === 'visitor' &&
                        p.fullName.toLowerCase() === (ref.fullName || '').trim().toLowerCase()
                    )
                  })
                  .filter((p): p is ParticipantIdentitySummary => Boolean(p))
                return (
                  <tr key={c.id} className="hover:bg-slate-800/40">
                    <td className="p-3 uppercase font-bold text-[10px] text-indigo-300">
                      {c.source.replace('_', ' ')}
                    </td>
                    <td className="p-3 uppercase font-bold text-[10px]">{c.status}</td>
                    <td className="p-3 text-white">
                      {resolvedSummaries.length > 0
                        ? resolvedSummaries.map((r) => r.fullName).join(' / ')
                        : `${c.participantRefs.length} participant ref(s)`}
                    </td>
                    <td className="p-3 text-[11px] text-slate-400">
                      {c.dismissalReason || c.submissionNote || '—'}
                    </td>
                    <td className="p-3 font-mono text-[11px] text-slate-400">
                      {new Date(c.updatedAt).toLocaleDateString('en-GB')}
                    </td>
                    <td className="p-3 text-right">
                      {resolvedSummaries.length >= 2 && c.status !== 'merged' && (
                        <button
                          type="button"
                          onClick={() =>
                            setComparisonState({
                              isOpen: true,
                              participants: resolvedSummaries,
                              source: c.source,
                              existingCaseId: c.id,
                              confidenceScore: c.confidenceScore,
                              confidenceLevel: c.confidenceLevel,
                              matchReasons: c.matchReasons
                            })
                          }
                          className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                        >
                          Compare
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
              {cases.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    No flagged or dismissed duplicate cases recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 4: PENDING APPROVALS */}
      {activeTab === 'pending' && (
        <div className="space-y-4 text-xs" data-testid="pending-approvals-workspace">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <div>
              <h3 className="font-bold text-white text-sm">Duplicate Reconciliation Approval Queue</h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Unit clerk requests route to the responsible Bishop or Branch President. Cross-unit and stake escalations route to Stake Presidency and System Administrators.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setApprovalStatusFilter('pending')}
                className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer ${
                  approvalStatusFilter === 'pending'
                    ? 'bg-amber-600 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Pending ({approvalRequests.filter((r) => r.status === 'pending').length})
              </button>
              <button
                type="button"
                onClick={() => setApprovalStatusFilter('all')}
                className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer ${
                  approvalStatusFilter === 'all'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                All Requests ({approvalRequests.length})
              </button>
            </div>
          </div>

          {(() => {
            const visibleRequests =
              approvalStatusFilter === 'pending'
                ? approvalRequests.filter((r) => r.status === 'pending')
                : approvalRequests

            if (visibleRequests.length === 0) {
              return (
                <div className="p-8 text-center rounded-2xl bg-slate-900 border border-slate-800 text-slate-400">
                  {approvalStatusFilter === 'pending'
                    ? 'No pending duplicate reconciliation requests require action.'
                    : 'No duplicate reconciliation approval requests have been submitted yet.'}
                </div>
              )
            }

            return visibleRequests.map((request) => {
              const refCode =
                request.reference_code || `DUP-REQ-${request.id.slice(0, 8).toUpperCase()}`
              const requestTypeLabel =
                request.request_type === 'unit_clerk'
                  ? 'Unit Duplicate Reconciliation'
                  : request.request_type === 'cross_unit'
                  ? 'Cross-Unit Duplicate Escalation'
                  : 'Stake Duplicate Escalation'
              const unitNameResolved =
                request.unit_name ||
                (request.unit_id
                  ? units.find((u) => u.id === request.unit_id)?.unitName || 'Assigned Unit'
                  : 'Stake Wide / Cross-Unit')
              const isOwnRequest = request.requested_by === caller.id
              const canActOnThisRequest =
                request.status === 'pending' &&
                canApproveDuplicateRequests &&
                !isOwnRequest &&
                request.can_approve !== false
              const isHighlighted = highlightedRequestId === request.id

              const resolvedParticipants = (request.participant_refs || [])
                .map((ref) => {
                  if (ref.kind === 'member' && ref.memberId) {
                    return participants.find((p) => p.memberId === ref.memberId)
                  }
                  return participants.find(
                    (p) =>
                      p.kind === 'visitor' &&
                      p.fullName.toLowerCase() === (ref.fullName || '').trim().toLowerCase()
                  )
                })
                .filter((p): p is ParticipantIdentitySummary => Boolean(p))

              const evidenceSummaries: Array<{
                fullName: string
                unitName?: string
                classification?: string
                distinctSessionsAttended?: number
              }> = Array.isArray(request.evidence?.participantSummaries)
                ? request.evidence.participantSummaries
                : []

              return (
                <div
                  key={request.id}
                  data-testid={`approval-request-card-${request.id}`}
                  className={`p-4 rounded-2xl bg-slate-900 border space-y-3 transition ${
                    isHighlighted
                      ? 'border-emerald-500 ring-2 ring-emerald-500/30'
                      : 'border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-emerald-300 font-bold">
                          {refCode}
                        </span>
                        <span className="font-bold text-white">{requestTypeLabel}</span>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                        <span>
                          Requested by:{' '}
                          <strong className="text-slate-200">
                            {request.requested_by_name || request.requested_by.slice(0, 8)}
                          </strong>{' '}
                          ({request.requested_by_role.replace(/_/g, ' ')})
                        </span>
                        <span>
                          Unit: <strong className="text-slate-200">{unitNameResolved}</strong>
                        </span>
                        <span>
                          Submitted:{' '}
                          <strong className="text-slate-200">
                            {formatLagosTimestampDisplay(request.created_at)}
                          </strong>
                        </span>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg border font-semibold uppercase text-[10px] ${
                        request.status === 'pending'
                          ? 'bg-amber-950/50 border-amber-700 text-amber-300'
                          : request.status === 'approved' || request.status === 'completed'
                          ? 'bg-emerald-950/50 border-emerald-700 text-emerald-300'
                          : 'bg-rose-950/50 border-rose-700 text-rose-300'
                      }`}
                    >
                      {request.status}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block">
                        Reason &amp; Supporting Information
                      </span>
                      <p className="text-slate-200 mt-0.5">{request.reason}</p>
                    </div>

                    {(resolvedParticipants.length > 0 ||
                      evidenceSummaries.length > 0 ||
                      (request.participant_refs && request.participant_refs.length > 0)) && (
                      <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                            Involved Participant Records (
                            {resolvedParticipants.length ||
                              evidenceSummaries.length ||
                              request.participant_refs.length}
                            )
                          </span>
                          {resolvedParticipants.length >= 2 && (
                            <button
                              type="button"
                              onClick={() =>
                                setComparisonState({
                                  isOpen: true,
                                  participants: resolvedParticipants,
                                  source: 'user_submitted',
                                  existingCaseId: request.duplicate_case_id
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold cursor-pointer text-[11px]"
                            >
                              <GitCompare className="w-3 h-3" />
                              <span>Inspect Side-by-Side</span>
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {resolvedParticipants.length > 0
                            ? resolvedParticipants.map((p) => (
                                <div
                                  key={p.key}
                                  className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                                >
                                  <div>
                                    <div className="font-semibold text-white">{p.fullName}</div>
                                    <div className="text-[10px] text-slate-400">
                                      {p.homeUnitName || 'Unassigned'} ·{' '}
                                      <span className="uppercase">{p.membershipClassification}</span>
                                    </div>
                                  </div>
                                  <span className="font-mono text-[10px] text-emerald-300">
                                    {p.distinctSessionsAttended} sess.
                                  </span>
                                </div>
                              ))
                            : evidenceSummaries.length > 0
                            ? evidenceSummaries.map((item, idx) => (
                                <div
                                  key={`${item.fullName}-${idx}`}
                                  className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                                >
                                  <div>
                                    <div className="font-semibold text-white">{item.fullName}</div>
                                    <div className="text-[10px] text-slate-400">
                                      {item.unitName || 'Unassigned'}
                                      {item.classification
                                        ? ` · ${item.classification.toUpperCase()}`
                                        : ''}
                                    </div>
                                  </div>
                                  {typeof item.distinctSessionsAttended === 'number' && (
                                    <span className="font-mono text-[10px] text-emerald-300">
                                      {item.distinctSessionsAttended} sess.
                                    </span>
                                  )}
                                </div>
                              ))
                            : request.participant_refs.map((ref, idx) => (
                                <div
                                  key={`${ref.kind}-${ref.memberId || ref.fullName || idx}`}
                                  className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
                                >
                                  <span className="font-semibold text-white">
                                    {ref.fullName || ref.memberId || `Record #${idx + 1}`}
                                  </span>{' '}
                                  <span className="text-[10px] uppercase text-slate-400">
                                    ({ref.kind})
                                  </span>
                                </div>
                              ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {request.status !== 'pending' && (
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                      {request.reviewed_by_name && (
                        <span>
                          Reviewed by:{' '}
                          <strong className="text-slate-200">{request.reviewed_by_name}</strong>
                        </span>
                      )}
                      {request.reviewed_at && (
                        <span>
                          Decision date:{' '}
                          <strong className="text-slate-200">
                            {formatLagosTimestampDisplay(request.reviewed_at)}
                          </strong>
                        </span>
                      )}
                      {request.rejection_reason && (
                        <span className="text-rose-300">
                          Rejection reason: <strong>{request.rejection_reason}</strong>
                        </span>
                      )}
                    </div>
                  )}

                  {request.status === 'pending' &&
                    (canActOnThisRequest ? (
                      <div className="space-y-2 pt-1">
                        <textarea
                          aria-label={`Rejection reason for ${refCode}`}
                          value={approvalReasons[request.id] || ''}
                          onChange={(event) =>
                            setApprovalReasons((prev) => ({
                              ...prev,
                              [request.id]: event.target.value
                            }))
                          }
                          placeholder="For rejection, enter a mandatory reason (minimum 5 characters)..."
                          className="w-full min-h-20 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={reviewingRequestId === request.id}
                            onClick={() => handleReviewApprovalRequest(request.id, 'approved')}
                            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                          >
                            {reviewingRequestId === request.id
                              ? 'Processing...'
                              : 'Approve & Reconcile'}
                          </button>
                          <button
                            type="button"
                            disabled={reviewingRequestId === request.id}
                            onClick={() => handleReviewApprovalRequest(request.id, 'rejected')}
                            className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 disabled:opacity-50 text-white font-bold cursor-pointer"
                          >
                            Reject Request
                          </button>
                        </div>
                      </div>
                    ) : isOwnRequest ? (
                      <p className="text-[11px] text-amber-300/90">
                        You submitted this request. Self-approval is prohibited — awaiting review by an authorized approver.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        This account can monitor this request but is not the designated approver for its scope.
                      </p>
                    ))}
                </div>
              )
            })
          })()}
        </div>
      )}

      {/* TAB 5: MERGE HISTORY & CONTROLLED REVERSAL */}
      {activeTab === 'history' && (
        <div className="space-y-3 text-xs">
          {mergeEvents.length === 0 ? (
            <div className="p-8 text-center rounded-2xl bg-slate-900 border border-slate-800 text-slate-400">
              No participant merge events have been executed yet.
            </div>
          ) : (
            mergeEvents.map((ev) => (
              <div
                key={ev.id}
                className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                        ev.status === 'applied'
                          ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                          : 'bg-amber-950 border-amber-600 text-amber-300'
                      }`}
                    >
                      {ev.status}
                    </span>
                    <span className="font-bold text-white">
                      Survivor: {ev.survivingSnapshotAfter?.full_name || ev.survivingSnapshotAfter?.fullName || ev.survivingMemberId}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      ({ev.source.replace('_', ' ')} &middot; Role: {ev.executedByRole})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-400">
                      {new Date(ev.createdAt).toLocaleString('en-GB')}
                    </span>
                    {ev.status === 'applied' && canReverseParticipantMerge && (
                      <button
                        type="button"
                        onClick={() => {
                          setReversalEventTarget(ev)
                          setReversalReason('')
                        }}
                        className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reverse Merge</span>
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-slate-300">
                  <strong>Reason:</strong> {ev.reason}
                </p>
                <div className="text-[11px] text-slate-400 flex flex-wrap gap-3">
                  <span>
                    Merged Records:{' '}
                    {ev.mergedRecordsSnapshot
                      .map((m: any) => m.fullName || m.id)
                      .join(', ')}
                  </span>
                  <span>
                    Transferred Visits: {ev.attendanceReconciliationSummary?.transferredMemberAttendanceCount ?? 0}
                  </span>
                  <span>
                    Dedup Same-Session: {ev.attendanceReconciliationSummary?.sameSessionDeduplicatedCount ?? 0}
                  </span>
                  <span>
                    Multi-Class Kept: {ev.attendanceReconciliationSummary?.multiclassConsolidatedCount ?? 0}
                  </span>
                </div>
                {ev.reversalReason && (
                  <p className="text-[11px] text-amber-300">
                    <strong>Reversal Note:</strong> {ev.reversalReason}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Side-by-Side Comparison Modal */}
      <ParticipantComparisonModal
        isOpen={comparisonState.isOpen}
        participants={comparisonState.participants}
        source={comparisonState.source}
        caller={caller}
        units={units}
        canMerge={canMergeDuplicateParticipants}
        canViewVerifiedContact={canViewVerifiedContact}
        existingCaseId={comparisonState.existingCaseId}
        confidenceScore={comparisonState.confidenceScore}
        confidenceLevel={comparisonState.confidenceLevel}
        matchReasons={comparisonState.matchReasons}
        reports={reports}
        onClose={() =>
          setComparisonState({
            isOpen: false,
            participants: [],
            source: 'system_suggested'
          })
        }
        onMerged={async (res) => {
          setComparisonState({ isOpen: false, participants: [], source: 'system_suggested' })
          setSelectedManualKeys([])
          setStatusBanner({
            type: 'success',
            text: `Participant records merged safely (${res.projectedDistinctVisits} distinct visits reconciled; ${res.affectedReportIds.length} approved report(s) flagged for review).`
          })
          await loadWorkspaceData()
          if (onMergeCompleted) onMergeCompleted()
        }}
        onFlagged={async (caseId) => {
          setStatusBanner({
            type: 'success',
            text: `Duplicate case ${caseId.slice(0, 8)} saved for authorized leader review.`
          })
          await loadWorkspaceData()
        }}
        onDismissed={async () => {
          setStatusBanner({
            type: 'success',
            text: 'Candidate marked as Not a Duplicate and recorded cleanly.'
          })
          await loadWorkspaceData()
        }}
      />

      {/* Controlled Merge Reversal Native <dialog> */}
      <dialog
        ref={reversalDialogRef}
        closedby="closerequest"
        aria-labelledby={reversalTitleId}
        onCancel={(e) => {
          e.preventDefault()
          if (!reversing) setReversalEventTarget(null)
        }}
        className="m-auto w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 text-slate-100 shadow-2xl p-0 backdrop:bg-slate-950/80"
      >
        {reversalEventTarget && (
          <form onSubmit={handleExecuteReversal} className="p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 id={reversalTitleId} className="text-sm font-bold text-white flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-amber-400" />
                <span>Controlled Participant Merge Reversal</span>
              </h3>
              <button
                type="button"
                onClick={() => !reversing && setReversalEventTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Reverses merge event <code>{reversalEventTarget.id.slice(0, 8)}</code>, restores archived duplicate participant profiles, and restores original historical attendance associations. Any valid attendance recorded AFTER the merge will be completely preserved.
            </p>
            <div>
              <label className="block font-semibold text-slate-200 mb-1">
                Mandatory Reversal Reason <span className="text-rose-400">*</span>
              </label>
              <textarea
                rows={3}
                required
                placeholder="Explain why this merge is being reversed (minimum 5 characters)..."
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={reversing}
                onClick={() => setReversalEventTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reversing}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold cursor-pointer"
              >
                {reversing ? 'Reversing...' : 'Confirm & Reverse Merge'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  )
}
