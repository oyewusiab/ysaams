import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  DuplicateConfidenceLevel,
  DuplicateIdentificationSource,
  DuplicateMatchReason,
  GatheringPlaceMonthlyReport,
  MergeExecutionResult,
  MergeFieldSelection,
  MergeReconciliationPreview,
  ParticipantIdentitySummary,
  StakeUnit,
  UserProfile
} from '../../types/database'
import {
  computeLocalMergePreview,
  participantDuplicateService,
  toSqlParticipantRef
} from '../../services/participantDuplicateService'
import { SearchableSelect } from '../common/SearchableSelect'
import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  GitMerge,
  ShieldAlert,
  UserCheck,
  Users,
  X,
  XCircle
} from 'lucide-react'

interface ParticipantComparisonModalProps {
  isOpen: boolean
  participants: ParticipantIdentitySummary[]
  source: DuplicateIdentificationSource
  caller: UserProfile
  units: StakeUnit[]
  canMerge: boolean
  canViewVerifiedContact?: boolean
  existingCaseId?: string | null
  confidenceScore?: number | null
  confidenceLevel?: DuplicateConfidenceLevel | null
  matchReasons?: DuplicateMatchReason[]
  reports?: GatheringPlaceMonthlyReport[]
  onClose: () => void
  onMerged: (result: MergeExecutionResult) => void
  onFlagged?: (caseId: string) => void
  onDismissed?: (fingerprint: string) => void
}

const EMPTY_MATCH_REASONS: DuplicateMatchReason[] = []
const EMPTY_REPORTS: GatheringPlaceMonthlyReport[] = []

export const ParticipantComparisonModal: React.FC<ParticipantComparisonModalProps> = ({
  isOpen,
  participants,
  source,
  caller,
  units,
  canMerge,
  canViewVerifiedContact = false,
  existingCaseId = null,
  confidenceScore = null,
  confidenceLevel = null,
  matchReasons = EMPTY_MATCH_REASONS,
  reports = EMPTY_REPORTS,
  onClose,
  onMerged,
  onFlagged,
  onDismissed
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  const defaultSurvivorKey = useMemo(() => {
    if (participants.length === 0) return ''
    const sorted = [...participants].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'member' ? -1 : 1
      if (a.distinctSessionsAttended !== b.distinctSessionsAttended) {
        return b.distinctSessionsAttended - a.distinctSessionsAttended
      }
      return (a.createdAt || '').localeCompare(b.createdAt || '')
    })
    return sorted[0].key
  }, [participants])

  const [survivingKey, setSurvivingKey] = useState('')
  const [nameSourceKey, setNameSourceKey] = useState('')
  const [customFullName, setCustomFullName] = useState('')
  const [useCustomName, setUseCustomName] = useState(false)

  const [prefNameSourceKey, setPrefNameSourceKey] = useState('')
  const [customPrefName, setCustomPrefName] = useState('')
  const [useCustomPrefName, setUseCustomPrefName] = useState(false)

  const [unitSourceKey, setUnitSourceKey] = useState('')
  const [customUnitId, setCustomUnitId] = useState('')
  const [useCustomUnit, setUseCustomUnit] = useState(false)

  const [classSourceKey, setClassSourceKey] = useState('')
  const [selectedClassification, setSelectedClassification] = useState<'member' | 'visitor'>('member')

  const [phoneSourceKey, setPhoneSourceKey] = useState('')
  const [emailSourceKey, setEmailSourceKey] = useState('')
  const [memberNumSourceKey, setMemberNumSourceKey] = useState('')
  const [genderSourceKey, setGenderSourceKey] = useState('')

  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [showDismissBox, setShowDismissBox] = useState(false)
  const [dismissReason, setDismissReason] = useState('')

  const [preview, setPreview] = useState<MergeReconciliationPreview | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen && participants.length >= 2) {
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
  }, [isOpen, participants.length])

  useEffect(() => {
    if (!isOpen || participants.length < 2) return
    const primary = participants.find((p) => p.key === defaultSurvivorKey) || participants[0]
    setSurvivingKey(primary.key)
    setNameSourceKey(primary.key)
    setCustomFullName(primary.fullName)
    setUseCustomName(false)

    const withPref = participants.find((p) => p.preferredName) || primary
    setPrefNameSourceKey(withPref.key)
    setCustomPrefName(withPref.preferredName || '')
    setUseCustomPrefName(false)

    const withUnit = participants.find((p) => p.homeUnitId) || primary
    setUnitSourceKey(withUnit.key)
    setCustomUnitId(withUnit.homeUnitId || '')
    setUseCustomUnit(false)

    const memberRec = participants.find((p) => p.membershipClassification === 'member') || primary
    setClassSourceKey(memberRec.key)
    setSelectedClassification(memberRec.membershipClassification)

    const withPhone = participants.find((p) => p.verifiedPhone || p.verifiedPhoneMasked) || primary
    setPhoneSourceKey(withPhone.key)

    const withEmail = participants.find((p) => p.verifiedEmail || p.verifiedEmailMasked) || primary
    setEmailSourceKey(withEmail.key)

    const withMemNum = participants.find((p) => p.memberNumber) || primary
    setMemberNumSourceKey(withMemNum.key)

    const withGender = participants.find((p) => p.gender) || primary
    setGenderSourceKey(withGender.key)

    setReason('')
    setConfirmed(false)
    setShowDismissBox(false)
    setDismissReason('')
    setErrorMsg(null)
  }, [isOpen, participants, defaultSurvivorKey])

  const survivingParticipant = useMemo(
    () => participants.find((p) => p.key === survivingKey) || participants[0] || null,
    [participants, survivingKey]
  )

  const duplicateParticipants = useMemo(
    () => participants.filter((p) => p.key !== survivingParticipant?.key),
    [participants, survivingParticipant]
  )

  useEffect(() => {
    if (!isOpen || !survivingParticipant || duplicateParticipants.length === 0) return
    let cancelled = false

    const localFallback = computeLocalMergePreview(
      survivingParticipant,
      duplicateParticipants,
      reports
    )
    setPreview(localFallback)

    const loadServerPreview = async () => {
      setLoadingPreview(true)
      try {
        const remote = await participantDuplicateService.previewParticipantMerge({
          surviving: survivingParticipant,
          duplicates: duplicateParticipants
        })
        if (!cancelled && remote) {
          setPreview(remote)
        }
      } catch {
        // Fallback preview already computed locally
      } finally {
        if (!cancelled) setLoadingPreview(false)
      }
    }
    void loadServerPreview()
    return () => {
      cancelled = true
    }
  }, [isOpen, survivingParticipant, duplicateParticipants, reports])

  const callerAssignedUnitIds = useMemo(
    () =>
      Array.from(
        new Set((caller.unitAssignments || []).map((ua) => ua.unitId).filter(Boolean))
      ),
    [caller.unitAssignments]
  )

  const distinctParticipantUnitIds = useMemo(
    () =>
      Array.from(
        new Set(participants.map((p) => p.homeUnitId).filter((uid): uid is string => Boolean(uid)))
      ),
    [participants]
  )

  if (!isOpen || participants.length < 2 || !survivingParticipant) return null

  const resolvedFieldSelection = (): MergeFieldSelection => {
    const byKey = new Map(participants.map((p) => [p.key, p]))
    const nameP = byKey.get(nameSourceKey) || survivingParticipant
    const prefP = byKey.get(prefNameSourceKey) || survivingParticipant
    const unitP = byKey.get(unitSourceKey) || survivingParticipant
    const phoneP = byKey.get(phoneSourceKey) || survivingParticipant
    const emailP = byKey.get(emailSourceKey) || survivingParticipant
    const memNumP = byKey.get(memberNumSourceKey) || survivingParticipant
    const genderP = byKey.get(genderSourceKey) || survivingParticipant

    return {
      fullName: useCustomName ? customFullName.trim() : nameP.fullName,
      preferredName: useCustomPrefName
        ? customPrefName.trim() || null
        : prefP.preferredName || null,
      homeUnitId: useCustomUnit ? customUnitId || null : unitP.homeUnitId || null,
      classification: selectedClassification,
      phoneNumber: phoneP.verifiedPhone || null,
      email: emailP.verifiedEmail || null,
      memberNumber: memNumP.memberNumber || null,
      gender: genderP.gender || null,
      sources: {
        fullName: useCustomName ? 'custom_edit' : nameP.key,
        preferredName: useCustomPrefName ? 'custom_edit' : prefP.key,
        homeUnitId: useCustomUnit ? 'custom_edit' : unitP.key,
        classification: classSourceKey || survivingParticipant.key,
        phoneNumber: phoneP.key,
        email: emailP.key,
        memberNumber: memNumP.key,
        gender: genderP.key
      },
      customEdits: {
        fullName: useCustomName,
        preferredName: useCustomPrefName,
        homeUnitId: useCustomUnit
      }
    }
  }

  const isStakeWideCaller =
    caller.roles.includes('system_admin') ||
    caller.roles.includes('stake_presidency') ||
    caller.roles.includes('stake_clerk') ||
    Boolean(caller.isStakeWideAuthorized)

  const isUnitLeaderCrossUnit =
    !isStakeWideCaller &&
    canMerge &&
    (distinctParticipantUnitIds.length > 1 ||
      distinctParticipantUnitIds.some((uid) => !callerAssignedUnitIds.includes(uid)))

  const canExecuteDirectMerge = canMerge && !isUnitLeaderCrossUnit

  const isClerkOrEscalationSubmitter = caller.roles.some((role) =>
    ['ward_clerk', 'branch_clerk', 'stake_clerk', 'ysa_leader'].includes(role)
  )

  const handleConfirmMerge = async () => {
    if (!canExecuteDirectMerge) return
    const selection = resolvedFieldSelection()
    if (!selection.fullName) {
      setErrorMsg('A final Full Name must be selected or entered.')
      return
    }
    if (reason.trim().length < 5) {
      setErrorMsg('Please enter a mandatory merge justification (minimum 5 characters).')
      return
    }
    if (!confirmed) {
      setErrorMsg('Explicit confirmation is required before merging duplicate participant records.')
      return
    }

    setSubmitting(true)
    setErrorMsg(null)
    try {
      const result = await participantDuplicateService.executeParticipantMerge({
        surviving: survivingParticipant,
        duplicates: duplicateParticipants,
        fieldSelections: selection,
        reason: reason.trim(),
        source,
        duplicateCaseId: existingCaseId,
        caller
      })
      onMerged(result)
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to execute participant merge.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmitFlagOnly = async () => {
    if (reason.trim().length < 5) {
      setErrorMsg('Please provide a brief note (minimum 5 characters) explaining why these records belong together.')
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await participantDuplicateService.flagDuplicateCase({
        source,
        participants,
        confidenceScore,
        confidenceLevel,
        matchReasons,
        submissionNote: reason.trim()
      })
      const requiresApproval = isClerkOrEscalationSubmitter || isUnitLeaderCrossUnit
      if (requiresApproval) {
        await participantDuplicateService.createDuplicateApprovalRequest({
          duplicateCaseId: res.caseId,
          reason: reason.trim(),
          mergePayload: {
            survivingRef: toSqlParticipantRef(survivingParticipant),
            duplicateRefs: duplicateParticipants.map(toSqlParticipantRef),
            fieldSelections: resolvedFieldSelection()
          },
          evidence: {
            participantKeys: participants.map((p) => p.key),
            participantSummaries: participants.map((p) => ({
              fullName: p.fullName,
              unitName: p.homeUnitName || 'Unassigned',
              classification: p.membershipClassification,
              distinctSessionsAttended: p.distinctSessionsAttended
            })),
            confidenceScore,
            confidenceLevel,
            matchReasons
          }
        })
      }
      if (onFlagged) onFlagged(res.caseId)
      onClose()
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to submit duplicate case for review.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDismiss = async () => {
    if (dismissReason.trim().length < 5) {
      setErrorMsg('Please provide a mandatory reason (minimum 5 characters) for dismissing this candidate.')
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const fp = participantDuplicateService.buildCandidateFingerprint(participants)
      await participantDuplicateService.dismissDuplicateCase({
        caseId: existingCaseId,
        participants,
        candidateFingerprint: fp,
        reason: dismissReason.trim()
      })
      if (onDismissed) onDismissed(fp)
      onClose()
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to dismiss duplicate candidate.')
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
      className="m-auto w-full max-w-6xl max-h-[94vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-700 text-slate-100 shadow-2xl p-0 backdrop:bg-slate-950/85"
    >
      {/* Header */}
      <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 id={titleId} className="text-base font-bold text-white flex items-center gap-2">
              <span>Participant Side-by-Side Comparison ({participants.length} Records)</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border border-indigo-600/50 bg-indigo-950 text-indigo-300">
                {source === 'system_suggested' ? 'System Suggested' : 'User Submitted'}
              </span>
            </h2>
            <p className="text-xs text-slate-400">
              Inspect identity details, full attendance histories, select survivor fields, and preview attendance reconciliation before confirming any action.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => !submitting && onClose()}
          aria-label="Close comparison dialog"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-6 space-y-6 text-xs">
        {source === 'system_suggested' && (
          <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-600/40 text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">System Suggestion Only{confidenceScore ? ` (${confidenceScore}% confidence)` : ''}: </span>
              Name or attendance overlap is never treated as proof of identity. Review attendance dates, units, and classes carefully before confirming.
              {matchReasons.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {matchReasons.map((r) => (
                    <span
                      key={r.code}
                      className="px-2 py-0.5 rounded bg-amber-900/40 border border-amber-700/50 text-[10px]"
                    >
                      {r.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Side-by-Side Participant Cards */}
        <div
          className={`grid gap-4 ${
            participants.length === 2
              ? 'grid-cols-1 md:grid-cols-2'
              : 'grid-cols-1 md:grid-cols-3'
          }`}
        >
          {participants.map((p, idx) => {
            const isSurvivor = p.key === survivingParticipant.key
            return (
              <div
                key={p.key}
                className={`rounded-xl border p-4 space-y-3 transition ${
                  isSurvivor
                    ? 'bg-emerald-950/25 border-emerald-500/60 shadow-lg shadow-emerald-950/30'
                    : 'bg-slate-950 border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Record {String.fromCharCode(65 + idx)} ({p.kind})
                    </span>
                    <h3 className="text-sm font-bold text-white mt-0.5">{p.fullName}</h3>
                    {p.preferredName && (
                      <p className="text-[11px] text-slate-400">Preferred: {p.preferredName}</p>
                    )}
                  </div>
                  <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 cursor-pointer text-[11px] font-semibold">
                    <input
                      type="radio"
                      name="surviving-participant"
                      checked={isSurvivor}
                      onChange={() => setSurvivingKey(p.key)}
                      className="text-emerald-500"
                    />
                    <span className={isSurvivor ? 'text-emerald-300' : 'text-slate-300'}>
                      {isSurvivor ? 'Surviving Primary' : 'Make Survivor'}
                    </span>
                  </label>
                </div>

                {/* Identity Fields */}
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Unit / Ward / Branch:</span>
                    <span className="font-semibold text-white">{p.homeUnitName || 'Unassigned'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Classification:</span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 uppercase text-[10px] font-bold">
                      {p.membershipClassification}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Member ID / # :</span>
                    <span className="font-mono text-slate-200">{p.memberNumber || 'None'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Verified Contact:</span>
                    <span className="font-mono text-slate-300">
                      {canViewVerifiedContact
                        ? p.verifiedPhone || p.verifiedEmail || 'Not recorded'
                        : p.verifiedPhoneMasked || p.verifiedEmailMasked || 'Protected / None'}
                    </span>
                  </div>
                </div>

                {/* Attendance History Summary */}
                <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-2">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="text-[10px] text-slate-400">Total Recs</div>
                      <div className="font-bold text-white">{p.totalAttendanceRecords}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">Distinct Sess.</div>
                      <div className="font-bold text-emerald-300">{p.distinctSessionsAttended}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">Reports</div>
                      <div className="font-bold text-amber-300">{p.reportAppearancesCount ?? 0}</div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-300">
                    <span className="text-slate-400">Activities: </span>
                    {p.activitiesAttended.join(', ') || 'None'}
                  </div>
                  <div className="text-[11px] text-slate-300">
                    <span className="text-slate-400">Classes: </span>
                    {p.classesAttended.join(', ') || 'None'}
                  </div>
                  {p.attendanceByMonth.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {p.attendanceByMonth.map((m) => (
                        <span
                          key={m.monthKey}
                          className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300"
                        >
                          {m.monthKey}: {m.count}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="max-h-24 overflow-y-auto space-y-1 pt-1 border-t border-slate-800/80">
                    {p.recentSessions.slice(0, 6).map((rs, i) => (
                      <div
                        key={`${rs.sessionId}-${i}`}
                        className={`flex items-center justify-between text-[10px] ${
                          rs.isVoided ? 'text-slate-500 line-through' : 'text-slate-300'
                        }`}
                      >
                        <span className="truncate">
                          {rs.sessionDate} &middot; {rs.activityTitle}
                        </span>
                        <span className="ml-2 text-indigo-300 flex-shrink-0">
                          {rs.selectedClass || 'General'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Field-by-Field Identity Resolution */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-400" />
              <span>Select Final Reconciled Identity Fields (Field-by-Field)</span>
            </h3>
            <span className="text-[11px] text-slate-400">
              Fields can be chosen independently from any record or corrected with audit logging.
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Full Name */}
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-2">
              <div className="font-semibold text-slate-200">Full Name</div>
              {participants.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="radio"
                    name="merge-fullname"
                    checked={!useCustomName && nameSourceKey === p.key}
                    onChange={() => {
                      setUseCustomName(false)
                      setNameSourceKey(p.key)
                    }}
                  />
                  <span>{p.fullName}</span>
                </label>
              ))}
              <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                <input
                  type="radio"
                  name="merge-fullname"
                  checked={useCustomName}
                  onChange={() => setUseCustomName(true)}
                />
                <span>Custom / Corrected Full Name:</span>
              </label>
              {useCustomName && (
                <input
                  type="text"
                  value={customFullName}
                  onChange={(e) => setCustomFullName(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-white"
                />
              )}
            </div>

            {/* Preferred Name */}
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-2">
              <div className="font-semibold text-slate-200">Preferred Name</div>
              {participants.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="radio"
                    name="merge-prefname"
                    checked={!useCustomPrefName && prefNameSourceKey === p.key}
                    onChange={() => {
                      setUseCustomPrefName(false)
                      setPrefNameSourceKey(p.key)
                    }}
                  />
                  <span>{p.preferredName || `None (${p.fullName})`}</span>
                </label>
              ))}
              <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                <input
                  type="radio"
                  name="merge-prefname"
                  checked={useCustomPrefName}
                  onChange={() => setUseCustomPrefName(true)}
                />
                <span>Custom Preferred Name:</span>
              </label>
              {useCustomPrefName && (
                <input
                  type="text"
                  value={customPrefName}
                  onChange={(e) => setCustomPrefName(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-white"
                />
              )}
            </div>

            {/* Ward / Branch */}
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-2">
              <div className="font-semibold text-slate-200">Primary Ward / Branch</div>
              {participants.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="radio"
                    name="merge-unit"
                    checked={!useCustomUnit && unitSourceKey === p.key}
                    onChange={() => {
                      setUseCustomUnit(false)
                      setUnitSourceKey(p.key)
                    }}
                  />
                  <span>
                    {p.homeUnitName || 'Unassigned'} ({p.fullName})
                  </span>
                </label>
              ))}
              <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                <input
                  type="radio"
                  name="merge-unit"
                  checked={useCustomUnit}
                  onChange={() => setUseCustomUnit(true)}
                />
                <span>Select Another Unit:</span>
              </label>
              {useCustomUnit && (
                <SearchableSelect
                  value={customUnitId}
                  onChange={(val) => setCustomUnitId(val)}
                  ariaLabel="Choose Ward or Branch"
                  searchPlaceholder="Search ward or branch..."
                  options={[
                    { value: '', label: '-- Choose Ward / Branch --' },
                    ...units.map((u) => ({ value: u.id, label: u.unitName }))
                  ]}
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-white"
                />
              )}
            </div>

            {/* Membership Classification & Identifiers */}
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-2">
              <div className="font-semibold text-slate-200">Classification &amp; Verified Identifiers</div>
              <div className="flex items-center gap-4 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="merge-classification"
                    checked={selectedClassification === 'member'}
                    onChange={() => setSelectedClassification('member')}
                  />
                  <span>Member</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="merge-classification"
                    checked={selectedClassification === 'visitor'}
                    onChange={() => setSelectedClassification('visitor')}
                  />
                  <span>Visitor</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <span className="block text-[10px] text-slate-400">Contact Phone Source</span>
                  <select
                    value={phoneSourceKey}
                    onChange={(e) => setPhoneSourceKey(e.target.value)}
                    className="w-full mt-0.5 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-[11px]"
                  >
                    {participants.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.fullName}: {p.verifiedPhoneMasked || 'None'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">Membership # Source</span>
                  <select
                    value={memberNumSourceKey}
                    onChange={(e) => setMemberNumSourceKey(e.target.value)}
                    className="w-full mt-0.5 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-[11px]"
                  >
                    {participants.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.fullName}: {p.memberNumber || 'None'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Detailed Attendance Reconciliation Preview */}
        {preview && (
          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-indigo-400" />
                <span>Attendance Reconciliation Preview (Deduplication Safety)</span>
              </h3>
              {loadingPreview && (
                <span className="text-[11px] text-amber-300">Refreshing server preview...</span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">Projected Distinct Visits</div>
                <div className="text-base font-black text-emerald-300">
                  {preview.summary.projectedDistinctVisits}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">Valid Transfers</div>
                <div className="text-base font-bold text-white">
                  {preview.summary.validTransferredVisitsCount}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">Same-Session Dedup</div>
                <div className="text-base font-bold text-amber-300">
                  {preview.summary.sameSessionDeduplicatedCount}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">Multi-Class Kept</div>
                <div className="text-base font-bold text-indigo-300">
                  {preview.summary.multiclassConsolidatedCount}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">Voided Untouched</div>
                <div className="text-base font-bold text-slate-400">
                  {preview.summary.voidedUntouchedCount}
                </div>
              </div>
            </div>

            {preview.affectedApprovedReports.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-600/40 text-amber-200 flex items-start gap-2">
                <FileWarning className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    {preview.affectedApprovedReports.length} Approved Gathering Place Report(s) Affected:
                  </span>{' '}
                  They remain immutable historical snapshots and will automatically be flagged with{' '}
                  <code>Revision Required</code> so leaders can review a new version:
                  <ul className="list-disc ml-4 mt-1 text-[11px]">
                    {preview.affectedApprovedReports.map((ar) => (
                      <li key={ar.reportId}>
                        {ar.reportTitle} (v{ar.version})
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div className="overflow-x-auto max-h-44 rounded-lg border border-slate-800">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="p-2">Date</th>
                    <th className="p-2">Activity / Session</th>
                    <th className="p-2">Classes Preserved</th>
                    <th className="p-2">Reconciliation Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {preview.sessions.map((s) => (
                    <tr key={s.sessionId}>
                      <td className="p-2 font-mono">{s.sessionDate}</td>
                      <td className="p-2 text-white font-semibold">
                        {s.activityTitle} — {s.sessionTitle}
                      </td>
                      <td className="p-2 text-indigo-300">{s.classesInSession.join(', ') || 'General'}</td>
                      <td className="p-2">
                        <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-bold uppercase text-slate-200">
                          {s.reconciliationOutcome.replace(/_/g, ' ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Reason & Role-Gated Execution Footer */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3">
          <div>
            <label htmlFor={`${titleId}-reason`} className="block font-semibold text-slate-200 mb-1">
              Mandatory Reconciliation / Submission Reason <span className="text-rose-400">*</span>
            </label>
            <textarea
              id={`${titleId}-reason`}
              rows={2}
              placeholder="Document verification evidence confirming these records represent the same young adult..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white placeholder-slate-500"
            />
          </div>

          {!canExecuteDirectMerge && (
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 text-[11px]">
              {isUnitLeaderCrossUnit ? (
                <>
                  These records span multiple wards/branches outside your single unit. Ordinary same-unit duplicates can be merged directly by you, while{' '}
                  <strong>cross-unit cases must be escalated to Stake Presidency or System Administrator</strong> for approval.
                </>
              ) : caller.roles.some((r) => r === 'ward_clerk' || r === 'branch_clerk') ? (
                <>
                  Submitting this request will notify your unit&apos;s{' '}
                  <strong>{caller.roles.includes('ward_clerk') ? 'Bishop' : 'Branch President'}</strong>{' '}
                  for approval (or <strong>Stake Presidency / System Administrator</strong> if cross-unit). Clerks cannot approve their own requests.
                </>
              ) : (
                <>
                  Merge execution requires <strong>System Administrator</strong>,{' '}
                  <strong>Stake Presidency</strong>, the responsible <strong>Bishop / Branch President</strong> (within their unit), or explicitly delegated{' '}
                  <strong>YSA Leader / Stake Clerk</strong> authority. Submitting here creates an approval request and notifies authorized approvers.
                </>
              )}
            </div>
          )}

          {canExecuteDirectMerge && (
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-950/30 border border-emerald-700/40 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-emerald-500 bg-slate-900 text-emerald-500"
              />
              <span className="text-[11px] text-emerald-200">
                I confirm that these {participants.length} records represent the same individual,
                the attendance deduplication preview is accurate, and superseded records should be
                linked non-destructively to the surviving profile.
              </span>
            </label>
          )}

          {showDismissBox && (
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-700 space-y-2">
              <label className="block font-semibold text-slate-200 text-[11px]">
                Reason These Records Are Different People (Mandatory):
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g., Different wards and confirmed distinct ages/contacts..."
                  value={dismissReason}
                  onChange={(e) => setDismissReason(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-white"
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleDismiss}
                  className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                >
                  Confirm Dismiss
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-950/80 border border-rose-700 text-rose-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setShowDismissBox((prev) => !prev)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <XCircle className="w-4 h-4 text-rose-400" />
              <span>Not a Duplicate (Dismiss)</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              {canExecuteDirectMerge ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmMerge}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold flex items-center gap-2 cursor-pointer"
                >
                  <GitMerge className="w-4 h-4" />
                  <span>{submitting ? 'Executing Atomic Merge...' : 'Confirm & Merge Records'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitFlagOnly}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold flex items-center gap-2 cursor-pointer"
                >
                  <span>
                    {submitting
                      ? 'Submitting Request...'
                      : isUnitLeaderCrossUnit
                      ? 'Escalate to Stake Presidency for Approval'
                      : 'Submit Duplicate Case for Approval'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  )
}
