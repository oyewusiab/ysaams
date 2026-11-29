import React, { useEffect, useState } from 'react'
import {
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock,
  Lock,
  ArrowRight
} from 'lucide-react'
import { ConsentLookupResult } from '../../types/database'
import { attendanceCorrectionService } from '../../services/attendanceCorrectionService'

interface ParticipantConsentViewProps {
  token: string
}

export const ParticipantConsentView: React.FC<ParticipantConsentViewProps> = ({ token }) => {
  const [lookup, setLookup] = useState<ConsentLookupResult | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [confirmationCode, setConfirmationCode] = useState('')
  const [contactInput, setContactInput] = useState('')
  const [channelOtp, setChannelOtp] = useState('')
  const [note, setNote] = useState('')

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [completedStatus, setCompletedStatus] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const load = async () => {
      setIsLoading(true)
      setLoadError(null)
      try {
        const result = await attendanceCorrectionService.lookupConsentByToken(token)
        if (active) {
          setLookup(result)
        }
      } catch (err: any) {
        if (active) {
          setLoadError(err.message || 'Unable to load attendance correction details.')
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [token])

  const handleDecision = async (decision: 'approve' | 'reject') => {
    setSubmitError(null)
    setIsSubmitting(true)
    try {
      const result = await attendanceCorrectionService.respondToConsent({
        token,
        confirmationCode,
        channelOtp,
        contactInput,
        decision,
        note,
        clientMetadata: {
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'
        }
      })

      if (!result.success) {
        setSubmitError(result.error || 'Verification failed. Please check your details.')
        if (result.status === 'expired' && lookup) {
          setLookup({ ...lookup, status: 'expired', isExpired: true })
        }
        return
      }

      setCompletedStatus(result.status)
    } catch (err: any) {
      setSubmitError(err.message || 'Failed to submit consent response.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const canVerifyIdentity = Boolean(
    lookup &&
      lookup.status === 'pending_consent' &&
      !lookup.isExpired &&
      lookup.verificationChannel !== 'unverified' &&
      lookup.channelOtpDispatched
  )

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-5">
        <div className="border-b border-slate-800 pb-4">
          <div className="text-[11px] uppercase tracking-wider font-bold text-emerald-400">
            Obantoko Stake &bull; YSA Attendance Management System
          </div>
          <h1 className="text-lg font-bold text-white mt-1 flex items-center space-x-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <span>Attendance Correction Participant Consent</span>
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Review the proposed correction carefully. No user account is required, but your
            verified contact identity and out-of-band verification code must match before any
            change takes effect.
          </p>
        </div>

        {isLoading ? (
          <div className="py-10 text-center text-xs text-slate-400">
            Loading correction request...
          </div>
        ) : loadError ? (
          <div className="p-4 bg-rose-950/70 border border-rose-800 rounded-xl text-xs text-rose-200 flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{loadError}</span>
          </div>
        ) : !lookup ? (
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-300 text-center">
            This attendance correction consent link is invalid or could not be found.
          </div>
        ) : completedStatus ? (
          <div className="p-5 bg-emerald-950/50 border border-emerald-700 rounded-xl text-center space-y-2">
            {completedStatus === 'applied' ? (
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
            ) : (
              <XCircle className="w-8 h-8 text-amber-400 mx-auto" />
            )}
            <div className="text-sm font-bold text-white">
              {completedStatus === 'applied'
                ? 'Consent Recorded & Correction Applied'
                : 'Correction Request Rejected'}
            </div>
            <p className="text-xs text-slate-300">
              {completedStatus === 'applied'
                ? 'Your verified consent has been logged. The original record remains preserved in the stake audit trail and the corrected entry is now active.'
                : 'Your rejection has been recorded and no attendance records were altered.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Session & Requester Details */}
            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-400">Session:</span>
                <span className="font-semibold text-white">
                  {lookup.sessionTitle} ({lookup.sessionDate})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Requested By:</span>
                <span className="font-semibold text-white">{lookup.requesterName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Correction Scope:</span>
                <span className="font-semibold text-indigo-300 capitalize">
                  {lookup.correctionType.replace('_', ' ')}
                </span>
              </div>
              <div className="pt-1 border-t border-slate-800">
                <span className="text-slate-400">Leader Reason: </span>
                <span className="text-slate-200">{lookup.reason}</span>
              </div>
            </div>

            {/* Side-by-side Old vs Proposed */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 bg-rose-950/30 border border-rose-900/60 rounded-xl space-y-1">
                <div className="text-[11px] font-bold uppercase text-rose-300">
                  Original Recorded Entry
                </div>
                <div>Name: <strong className="text-white">{lookup.oldValues.attendeeName || '—'}</strong></div>
                <div>Unit: <strong className="text-white">{lookup.oldValues.unitName || '—'}</strong></div>
                <div>
                  Status:{' '}
                  <strong className="text-white">
                    {lookup.oldValues.classification === 'non_member' ? 'Non-Member' : 'Member'}
                  </strong>
                </div>
              </div>

              <div className="p-3 bg-emerald-950/30 border border-emerald-900/60 rounded-xl space-y-1">
                <div className="text-[11px] font-bold uppercase text-emerald-300 flex items-center space-x-1">
                  <ArrowRight className="w-3 h-3" />
                  <span>Proposed Correction</span>
                </div>
                <div>Name: <strong className="text-white">{lookup.newValues.attendeeName || '—'}</strong></div>
                <div>Unit: <strong className="text-white">{lookup.newValues.unitName || '—'}</strong></div>
                <div>
                  Status:{' '}
                  <strong className="text-white">
                    {lookup.newValues.classification === 'non_member' ? 'Non-Member' : 'Member'}
                  </strong>
                </div>
              </div>
            </div>

            {/* Status / Blockers */}
            {lookup.status !== 'pending_consent' || lookup.isExpired ? (
              <div className="p-3 bg-slate-950 border border-slate-700 rounded-xl flex items-center space-x-2 text-amber-300">
                <Clock className="w-4 h-4 shrink-0" />
                <span>
                  This request status is <strong>{lookup.isExpired ? 'expired' : lookup.status}</strong> and
                  can no longer accept participant consent responses.
                </span>
              </div>
            ) : lookup.verificationChannel === 'unverified' ? (
              <div className="p-4 bg-amber-950/60 border border-amber-700 rounded-xl flex items-start space-x-2 text-amber-200">
                <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Identity Verification Unavailable</div>
                  <p className="mt-0.5">
                    No verified email or phone number exists in the stake directory for this
                    participant. Possession of this link and confirmation code alone is
                    insufficient, so this request must remain pending or be escalated to a System
                    Administrator.
                  </p>
                </div>
              </div>
            ) : !lookup.channelOtpDispatched ? (
              <div className="p-4 bg-amber-950/60 border border-amber-700 rounded-xl flex items-start space-x-2 text-amber-200">
                <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Awaiting Channel Verification Code Dispatch</div>
                  <p className="mt-0.5">
                    Please ask your authorized Stake/YSA leader to dispatch the out-of-band
                    verification code to your verified {lookup.verificationChannel} (
                    <span className="font-mono">{lookup.maskedContact}</span>) before submitting.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3 pt-1">
                {submitError && (
                  <div className="p-3 bg-rose-950/80 border border-rose-700 rounded-xl text-rose-200">
                    {submitError}
                  </div>
                )}

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    One-Time Request Confirmation Code
                  </label>
                  <input
                    type="text"
                    placeholder="8-character confirmation code"
                    value={confirmationCode}
                    onChange={(e) => setConfirmationCode(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg font-mono tracking-widest text-white"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Confirm Your Verified {lookup.verificationChannel === 'email' ? 'Email' : 'Phone'}{' '}
                    <span className="font-mono text-emerald-300">({lookup.maskedContact})</span>
                  </label>
                  <input
                    type="text"
                    placeholder={
                      lookup.verificationChannel === 'email'
                        ? 'Enter your full registered email address'
                        : 'Enter your full registered phone number'
                    }
                    value={contactInput}
                    onChange={(e) => setContactInput(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Out-of-Band 6-Digit Verification OTP
                  </label>
                  <input
                    type="text"
                    placeholder={`6-digit OTP sent to ${lookup.maskedContact}`}
                    value={channelOtp}
                    onChange={(e) => setChannelOtp(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg font-mono tracking-widest text-white"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Participant Note (Optional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Optional comment..."
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-2 pt-2">
                  <button
                    type="button"
                    disabled={!canVerifyIdentity || isSubmitting}
                    onClick={() => handleDecision('approve')}
                    className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl font-semibold"
                  >
                    {isSubmitting ? 'Verifying...' : 'Confirm & Apply Correction'}
                  </button>
                  <button
                    type="button"
                    disabled={!canVerifyIdentity || isSubmitting}
                    onClick={() => handleDecision('reject')}
                    className="flex-1 py-2.5 bg-rose-700 hover:bg-rose-600 disabled:opacity-50 text-white rounded-xl font-semibold"
                  >
                    Reject Correction
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
