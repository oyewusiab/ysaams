import React, { useMemo, useState } from 'react'
import { SearchableSelect } from '../common/SearchableSelect'
import {
  X,
  ShieldAlert,
  ShieldCheck,
  Copy,
  CheckCircle2,
  Send,
  AlertTriangle,
  UserCheck
} from 'lucide-react'
import {
  ActivitySession,
  AttendanceRecord,
  ConsentVerificationChannel,
  CorrectionTargetRecordType,
  CorrectionType,
  CreateAttendanceCorrectionResult,
  MemberRecord,
  SessionVisitor,
  StakeUnit,
  UserProfile
} from '../../types/database'
import { attendanceCorrectionService } from '../../services/attendanceCorrectionService'

interface AttendanceCorrectionModalProps {
  isOpen: boolean
  onClose: () => void
  currentUser: UserProfile
  canOverride: boolean
  allowedUnitIds: string[] | null // null = stake-wide
  units: StakeUnit[]
  sessions: ActivitySession[]
  attendanceRecords: AttendanceRecord[]
  sessionVisitors: SessionVisitor[]
  members: MemberRecord[]
  onCompleted: () => void
}

export const AttendanceCorrectionModal: React.FC<AttendanceCorrectionModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  canOverride,
  allowedUnitIds,
  units,
  sessions,
  attendanceRecords,
  sessionVisitors,
  members,
  onCompleted
}) => {
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [recordKind, setRecordKind] = useState<CorrectionTargetRecordType>('member_attendance')
  const [selectedRecordId, setSelectedRecordId] = useState('')
  const [correctionType, setCorrectionType] = useState<CorrectionType>('unit_reassignment')
  const [targetUnitId, setTargetUnitId] = useState('')
  const [targetClassification, setTargetClassification] = useState<'member' | 'non_member'>('member')
  const [targetMemberId, setTargetMemberId] = useState('')
  const [targetAttendeeName, setTargetAttendeeName] = useState('')
  const [memberSearch, setMemberSearch] = useState('')
  const [reason, setReason] = useState('')
  const [useAdminOverride, setUseAdminOverride] = useState(false)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDispatchingOtp, setIsDispatchingOtp] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [createdResult, setCreatedResult] = useState<CreateAttendanceCorrectionResult | null>(null)
  const [dispatchStatusMsg, setDispatchStatusMsg] = useState<{
    type: 'success' | 'warning'
    text: string
  } | null>(null)
  const [overrideCompletedId, setOverrideCompletedId] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'link' | 'code' | null>(null)

  const eligibleSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.status !== 'cancelled')
        .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate)),
    [sessions]
  )

  const unitMap = useMemo(() => new Map(units.map((u) => [u.id, u.unitName])), [units])

  const activeSessionMemberRecords = useMemo(() => {
    if (!selectedSessionId) return []
    return attendanceRecords.filter((ar) => {
      if (ar.sessionId !== selectedSessionId || ar.isVoided) return false
      if (allowedUnitIds && allowedUnitIds.length > 0 && ar.unitId) {
        return allowedUnitIds.includes(ar.unitId)
      }
      return true
    })
  }, [attendanceRecords, selectedSessionId, allowedUnitIds])

  const activeSessionVisitorRecords = useMemo(() => {
    if (!selectedSessionId) return []
    return sessionVisitors.filter((sv) => {
      if (sv.sessionId !== selectedSessionId || sv.isVoided) return false
      if (allowedUnitIds && allowedUnitIds.length > 0 && sv.invitingUnitId) {
        return allowedUnitIds.includes(sv.invitingUnitId)
      }
      return true
    })
  }, [sessionVisitors, selectedSessionId, allowedUnitIds])

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase()
    const base = members.filter((m) => m.isActive)
    if (!q) return base.slice(0, 60)
    return base.filter((m) => m.fullName.toLowerCase().includes(q)).slice(0, 60)
  }, [members, memberSearch])

  const selectedSourceSummary = useMemo(() => {
    if (!selectedRecordId) return null
    if (recordKind === 'member_attendance') {
      const ar = activeSessionMemberRecords.find((r) => r.id === selectedRecordId)
      if (!ar) return null
      return {
        name: ar.attendeeName,
        unitName: ar.unitName || (ar.unitId ? unitMap.get(ar.unitId) : '') || 'Unknown Unit',
        classification: 'Church Member'
      }
    }
    const sv = activeSessionVisitorRecords.find((r) => r.id === selectedRecordId)
    if (!sv) return null
    return {
      name: sv.fullName,
      unitName: sv.invitingUnitName || (sv.invitingUnitId ? unitMap.get(sv.invitingUnitId) : '') || 'Visitor',
      classification: sv.isChurchMember ? 'Member Visitor' : 'Non-Member / Visitor'
    }
  }, [selectedRecordId, recordKind, activeSessionMemberRecords, activeSessionVisitorRecords, unitMap])

  if (!isOpen) return null

  const resetAndClose = () => {
    setSelectedRecordId('')
    setTargetUnitId('')
    setTargetMemberId('')
    setTargetAttendeeName('')
    setReason('')
    setUseAdminOverride(false)
    setErrorMsg(null)
    setCreatedResult(null)
    setDispatchStatusMsg(null)
    setOverrideCompletedId(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    setDispatchStatusMsg(null)

    if (!selectedSessionId || !selectedRecordId) {
      setErrorMsg('Please select the session and the exact attendance record to correct.')
      return
    }

    const payload = {
      targetRecordType: recordKind,
      attendanceRecordId: recordKind === 'member_attendance' ? selectedRecordId : null,
      sessionVisitorId: recordKind === 'visitor_attendance' ? selectedRecordId : null,
      correctionType,
      targetMemberId:
        correctionType === 'participant_reassignment' ||
        (correctionType === 'membership_classification' && targetClassification === 'member')
          ? targetMemberId || null
          : null,
      targetUnitId: targetUnitId || null,
      targetClassification:
        correctionType === 'membership_classification' ? targetClassification : null,
      targetAttendeeName:
        correctionType === 'name_identity' ||
        (correctionType === 'membership_classification' && targetClassification === 'non_member')
          ? targetAttendeeName.trim() || null
          : null,
      reason: reason.trim()
    }

    setIsSubmitting(true)
    try {
      if (useAdminOverride && canOverride) {
        const res = await attendanceCorrectionService.applyAdminOverride(payload, currentUser)
        setOverrideCompletedId(res.correctionId)
        onCompleted()
      } else {
        const res = await attendanceCorrectionService.createCorrectionRequest(payload, currentUser)
        setCreatedResult(res)
        onCompleted()
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to submit attendance correction.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDispatchOtp = async () => {
    if (!createdResult) return
    setIsDispatchingOtp(true)
    setDispatchStatusMsg(null)
    try {
      const dispatchRes = await attendanceCorrectionService.dispatchVerificationOtp(
        createdResult.correctionId
      )
      if (dispatchRes.dispatched) {
        setDispatchStatusMsg({
          type: 'success',
          text: `Out-of-band 6-digit OTP sent to ${dispatchRes.maskedContact || 'verified contact'} via ${dispatchRes.channel}.`
        })
      } else {
        setDispatchStatusMsg({
          type: 'warning',
          text:
            dispatchRes.error ||
            'Out-of-band OTP could not be delivered. Request remains pending.'
        })
      }
    } catch (err: any) {
      setDispatchStatusMsg({
        type: 'warning',
        text: err.message || 'Failed to trigger verification OTP dispatch.'
      })
    } finally {
      setIsDispatchingOtp(false)
    }
  }

  const shareableConsentUrl =
    createdResult && typeof window !== 'undefined'
      ? `${window.location.origin}/consent/${createdResult.consentToken}`
      : createdResult
      ? `/consent/${createdResult.consentToken}`
      : ''

  const copyValue = (key: 'link' | 'code', value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 1500)
    }
  }

  const channelBadgeText = (channel: ConsentVerificationChannel, masked?: string | null) => {
    if (channel === 'unverified') return 'No Verified Contact on File (Must Stay Pending)'
    return `${channel.toUpperCase()}: ${masked || '***'}`
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Consent-Based Attendance Correction"
    >
      <div className="attendance-modal-dark bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 text-slate-100 space-y-5">
        <div className="flex items-start justify-between border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-bold text-white flex items-center space-x-2">
              <UserCheck className="w-5 h-5 text-emerald-400" />
              <span>Propose Audited Attendance Correction</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Preserves original check-in history. Requires participant consent + verified contact OTP
              unless executed as an audited System Administrator override.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {overrideCompletedId ? (
          <div className="space-y-4">
            <div className="p-4 bg-amber-950/60 border border-amber-700 rounded-xl flex items-start space-x-3">
              <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-bold text-amber-200">
                  Administrator Override Applied &amp; Logged
                </div>
                <p className="text-slate-300">
                  Correction ID <span className="font-mono text-white">{overrideCompletedId}</span>{' '}
                  has replaced the active record non-destructively, preserved original values in
                  audit logs, and flagged any affected approved monthly reports for a new revision.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        ) : createdResult ? (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-950/50 border border-emerald-700/80 rounded-xl flex items-start space-x-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-bold text-emerald-200">
                  Consent Request Created (Status: pending_consent)
                </div>
                <p className="text-slate-300">
                  The correction is NOT active yet. Share the review link and confirmation code
                  with the participant and dispatch the independent channel OTP to their verified
                  contact on file. You cannot consent on the participant&apos;s behalf.
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Verified Channel:</span>
                <span
                  className={`font-mono font-bold ${
                    createdResult.verificationChannel === 'unverified'
                      ? 'text-amber-400'
                      : 'text-emerald-300'
                  }`}
                >
                  {channelBadgeText(
                    createdResult.verificationChannel,
                    createdResult.maskedContact
                  )}
                </span>
              </div>

              <div>
                <div className="text-slate-400 mb-1">Participant Consent Review Link</div>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    readOnly
                    value={shareableConsentUrl}
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg font-mono text-[11px] text-white"
                  />
                  <button
                    type="button"
                    onClick={() => copyValue('link', shareableConsentUrl)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg flex items-center space-x-1 shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedKey === 'link' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div>
                <div className="text-slate-400 mb-1">One-Time Confirmation Code</div>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    readOnly
                    value={createdResult.confirmationCode}
                    className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg font-mono font-bold tracking-widest text-sm text-amber-300"
                  />
                  <button
                    type="button"
                    onClick={() => copyValue('code', createdResult.confirmationCode)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg flex items-center space-x-1 shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedKey === 'code' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>

            {createdResult.canDispatchChannelOtp ? (
              <div className="p-3 bg-indigo-950/40 border border-indigo-800/70 rounded-xl space-y-2 text-xs">
                <div className="font-semibold text-indigo-200">
                  Independent Identity Verification (Required Before Consent)
                </div>
                <p className="text-slate-300">
                  Send a server-generated 6-digit OTP directly to{' '}
                  <span className="font-mono text-white">{createdResult.maskedContact}</span>.
                  For security, leaders cannot see or retrieve this OTP.
                </p>
                <button
                  type="button"
                  disabled={isDispatchingOtp}
                  onClick={handleDispatchOtp}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl font-semibold flex items-center space-x-2"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {isDispatchingOtp ? 'Sending OTP...' : 'Dispatch Participant Verification OTP'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="p-3 bg-amber-950/60 border border-amber-700 rounded-xl flex items-start space-x-2 text-xs text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  This participant has no verified email or phone on file. Per security policy,
                  link possession alone cannot verify identity, so the request will remain pending
                  until verified or resolved via System Administrator override.
                </span>
              </div>
            )}

            {dispatchStatusMsg && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  dispatchStatusMsg.type === 'success'
                    ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
                    : 'bg-amber-950/60 border-amber-700 text-amber-200'
                }`}
              >
                {dispatchStatusMsg.text}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            {errorMsg && (
              <div className="p-3 bg-rose-950/80 border border-rose-700 rounded-xl text-rose-200">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  1. Activity Session
                </label>
                <SearchableSelect
                  value={selectedSessionId}
                  onChange={(val) => {
                    setSelectedSessionId(val)
                    setSelectedRecordId('')
                  }}
                  ariaLabel="Activity Session"
                  searchPlaceholder="Search activity sessions..."
                  required
                  options={[
                    { value: '', label: 'Select session...' },
                    ...eligibleSessions.map((s) => ({
                      value: s.id,
                      label: `${s.sessionDate} — ${s.sessionTitle}`
                    }))
                  ]}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  2. Record Classification
                </label>
                <select
                  value={recordKind}
                  onChange={(e) => {
                    setRecordKind(e.target.value as CorrectionTargetRecordType)
                    setSelectedRecordId('')
                  }}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                >
                  <option value="member_attendance">Registered Member Check-In</option>
                  <option value="visitor_attendance">Non-Member / Visitor Check-In</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-slate-300 font-semibold mb-1">
                3. Incorrect Attendance Entry
              </label>
              <SearchableSelect
                value={selectedRecordId}
                onChange={(val) => setSelectedRecordId(val)}
                ariaLabel="Incorrect Attendance Entry"
                searchPlaceholder="Search attendance entries..."
                required
                disabled={!selectedSessionId}
                options={[
                  {
                    value: '',
                    label: selectedSessionId ? 'Select attendance entry...' : 'Choose session first'
                  },
                  ...(recordKind === 'member_attendance'
                    ? activeSessionMemberRecords.map((r) => ({
                        value: r.id,
                        label: `${r.attendeeName} — ${r.unitName || 'Unit'}${
                          r.selectedClass ? ` (${r.selectedClass})` : ''
                        }`
                      }))
                    : activeSessionVisitorRecords.map((v) => ({
                        value: v.id,
                        label: `${v.fullName} — ${v.invitingUnitName || 'Visitor'}${
                          v.selectedClass ? ` (${v.selectedClass})` : ''
                        }`
                      })))
                ]}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>

            {selectedSourceSummary && (
              <div className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg flex flex-wrap gap-3 text-[11px] text-slate-300">
                <span>
                  Current Name: <strong className="text-white">{selectedSourceSummary.name}</strong>
                </span>
                <span>
                  Current Unit:{' '}
                  <strong className="text-white">{selectedSourceSummary.unitName}</strong>
                </span>
                <span>
                  Classification:{' '}
                  <strong className="text-white">{selectedSourceSummary.classification}</strong>
                </span>
              </div>
            )}

            <div>
              <label className="block text-slate-300 font-semibold mb-1">4. Correction Type</label>
              <select
                value={correctionType}
                onChange={(e) => setCorrectionType(e.target.value as CorrectionType)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
              >
                <option value="unit_reassignment">Incorrect Ward or Branch</option>
                <option value="name_identity">Participant Name or Identity Typo</option>
                <option value="membership_classification">
                  Incorrect Membership Classification (Member / Non-Member)
                </option>
                <option value="participant_reassignment">
                  Incorrect Participant Association with Record
                </option>
              </select>
            </div>

            {(correctionType === 'unit_reassignment' ||
              correctionType === 'membership_classification') && (
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Target Ward / Branch
                </label>
                <SearchableSelect
                  value={targetUnitId}
                  onChange={(val) => setTargetUnitId(val)}
                  ariaLabel="Target Ward or Branch"
                  searchPlaceholder="Search ward or branch..."
                  required={correctionType === 'unit_reassignment'}
                  options={[
                    { value: '', label: 'Keep current / choose Ward or Branch...' },
                    ...units.map((u) => ({
                      value: u.id,
                      label: `${u.unitName} (${u.unitType})`
                    }))
                  ]}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                />
              </div>
            )}

            {correctionType === 'membership_classification' && (
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Target Membership Classification
                </label>
                <select
                  value={targetClassification}
                  onChange={(e) =>
                    setTargetClassification(e.target.value as 'member' | 'non_member')
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                >
                  <option value="member">Church Member (Registered Member)</option>
                  <option value="non_member">Non-Member / Visitor</option>
                </select>
              </div>
            )}

            {(correctionType === 'participant_reassignment' ||
              (correctionType === 'membership_classification' &&
                targetClassification === 'member')) && (
              <div className="space-y-1.5">
                <label className="block text-slate-300 font-semibold">
                  Target Registered Member
                </label>
                <input
                  type="text"
                  placeholder="Search member by name..."
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                />
                <SearchableSelect
                  value={targetMemberId}
                  onChange={(val) => setTargetMemberId(val)}
                  ariaLabel="Target Registered Member"
                  searchPlaceholder="Search registered members..."
                  required
                  options={[
                    { value: '', label: 'Select registered member...' },
                    ...filteredMembers.map((m) => ({
                      value: m.id,
                      label: `${m.fullName} — ${m.homeUnitName || unitMap.get(m.homeUnitId) || 'Unit'}`
                    }))
                  ]}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                />
              </div>
            )}

            {(correctionType === 'name_identity' ||
              (correctionType === 'membership_classification' &&
                targetClassification === 'non_member')) && (
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Corrected Full Name
                </label>
                <input
                  type="text"
                  placeholder="Enter exact corrected participant name..."
                  value={targetAttendeeName}
                  onChange={(e) => setTargetAttendeeName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                  required={correctionType === 'name_identity'}
                />
              </div>
            )}

            <div>
              <label className="block text-slate-300 font-semibold mb-1">
                5. Mandatory Correction Reason
              </label>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain what was recorded in error and the verified correction basis (min 5 chars)..."
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                required
              />
            </div>

            {canOverride && (
              <div className="p-3 bg-amber-950/40 border border-amber-800/70 rounded-xl space-y-2">
                <label className="flex items-center space-x-2 cursor-pointer text-amber-200 font-semibold">
                  <input
                    type="checkbox"
                    checked={useAdminOverride}
                    onChange={(e) => setUseAdminOverride(e.target.checked)}
                    className="rounded border-amber-700 bg-slate-950 text-amber-500"
                  />
                  <ShieldCheck className="w-4 h-4 text-amber-400" />
                  <span>System Administrator Override (Apply Immediately Without Consent)</span>
                </label>
                {useAdminOverride && (
                  <p className="text-[11px] text-amber-300/90">
                    Recorded permanently as an administrator override with your mandatory reason,
                    timestamp, and actor identity. Original records remain intact in audit logs.
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className={`px-4 py-2 rounded-xl font-semibold text-white disabled:opacity-50 ${
                  useAdminOverride && canOverride
                    ? 'bg-amber-600 hover:bg-amber-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {isSubmitting
                  ? 'Processing...'
                  : useAdminOverride && canOverride
                  ? 'Execute Administrator Override'
                  : 'Create Consent Request'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
