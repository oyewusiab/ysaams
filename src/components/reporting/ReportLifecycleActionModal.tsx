import React, { useEffect, useId, useRef, useState } from 'react'
import {
  GatheringPlaceMonthlyReport,
  ReportLifecycleActionResult,
  UserProfile
} from '../../types/database'
import { gatheringPlaceReportService } from '../../services/gatheringPlaceReportService'
import { Archive, RotateCcw, ShieldAlert, Trash2, X } from 'lucide-react'

export type ReportLifecycleActionMode = 'archive' | 'restore' | 'withdraw'

interface ReportLifecycleActionModalProps {
  isOpen: boolean
  mode: ReportLifecycleActionMode | null
  report: GatheringPlaceMonthlyReport | null
  caller: UserProfile
  onClose: () => void
  onCompleted: (result: ReportLifecycleActionResult) => void
}

export const ReportLifecycleActionModal: React.FC<ReportLifecycleActionModalProps> = ({
  isOpen,
  mode,
  report,
  caller,
  onClose,
  onCompleted
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen && report && mode) {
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
  }, [isOpen, report, mode])

  useEffect(() => {
    if (isOpen) {
      setReason('')
      setConfirmed(false)
      setErrorMsg(null)
    }
  }, [isOpen, mode, report?.id])

  if (!isOpen || !report || !mode) return null

  const metaByMode = {
    archive: {
      title: 'Archive Gathering Place Report',
      description:
        'Moves this report out of active listings while preserving the complete document, participant rows, signatures, approval history, and versions. Authorized leaders can inspect and restore archived reports at any time.',
      buttonLabel: 'Archive Report',
      buttonClass: 'bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold',
      icon: Archive
    },
    restore: {
      title: 'Restore Historical Report',
      description: `Restores this ${report.status} report back to its preserved status (${
        report.previousStatus || (report.approvedAt ? 'approved' : 'generated_pending_approval')
      }). All historical audit entries remain intact.`,
      buttonLabel: 'Restore Report',
      buttonClass: 'bg-emerald-600 hover:bg-emerald-500 text-white font-bold',
      icon: RotateCcw
    },
    withdraw: {
      title: 'Withdraw / Soft-Delete Report',
      description:
        'Non-destructively withdraws this report from active and unit distribution. Underlying attendance, report items, previous status, approval signatures, and full audit trail are strictly preserved — never physically deleted.',
      buttonLabel: 'Confirm & Withdraw Report',
      buttonClass: 'bg-rose-600 hover:bg-rose-500 text-white font-bold',
      icon: Trash2
    }
  }[mode]

  const Icon = metaByMode.icon

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = reason.trim()
    if (clean.length < 5) {
      setErrorMsg('Please enter a mandatory reason (minimum 5 characters).')
      return
    }
    if (mode === 'withdraw' && !confirmed) {
      setErrorMsg('Please check the explicit confirmation box before withdrawing this report.')
      return
    }

    setSubmitting(true)
    setErrorMsg(null)
    try {
      let result: ReportLifecycleActionResult
      if (mode === 'archive') {
        result = await gatheringPlaceReportService.archiveReport(report.id, clean, caller)
      } else if (mode === 'restore') {
        result = await gatheringPlaceReportService.restoreReport(report.id, clean, caller)
      } else {
        result = await gatheringPlaceReportService.withdrawReport(
          report.id,
          clean,
          confirmed,
          caller
        )
      }
      onCompleted(result)
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to ${mode} report.`)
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
      className="m-auto w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 text-slate-100 shadow-2xl p-0 backdrop:bg-slate-950/80"
    >
      <div className="flex items-center justify-between px-5 py-4 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <Icon className="w-5 h-5 text-amber-400" />
          <h2 id={titleId} className="text-sm font-bold text-white">
            {metaByMode.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => !submitting && onClose()}
          aria-label="Close lifecycle action dialog"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
          <div className="font-bold text-white">
            {report.reportTitle} (v{report.version})
          </div>
          <div className="text-[11px] text-slate-400">
            Current Status: <span className="font-semibold text-slate-200 uppercase">{report.status}</span>{' '}
            &middot; {report.summaryMetrics?.totalParticipants ?? 0} participants &middot;{' '}
            {report.summaryMetrics?.totalVisits ?? 0} total visits
          </div>
        </div>

        <p className="text-slate-300 leading-relaxed">{metaByMode.description}</p>

        <div>
          <label htmlFor={`${titleId}-reason`} className="block font-semibold text-slate-300 mb-1">
            Mandatory Reason <span className="text-rose-400">*</span>
          </label>
          <textarea
            id={`${titleId}-reason`}
            rows={3}
            required
            placeholder="Provide an audit-ready explanation (minimum 5 characters)..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white placeholder-slate-500"
          />
        </div>

        {mode === 'withdraw' && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/40 border border-rose-700/50 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-rose-500 bg-slate-950 text-rose-500"
            />
            <span className="text-[11px] text-rose-200">
              I confirm withdrawing this report from active and unit distribution while preserving all
              historical evidence, items, signatures, and audit history.
            </span>
          </label>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-lg bg-rose-950/80 border border-rose-700 text-rose-200 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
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
            disabled={submitting}
            className={`px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50 ${metaByMode.buttonClass}`}
          >
            {submitting ? 'Processing...' : metaByMode.buttonLabel}
          </button>
        </div>
      </form>
    </dialog>
  )
}
