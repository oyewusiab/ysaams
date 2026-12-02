import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  GatheringPlaceMonthlyReport,
  GatheringPlaceReportHistory,
  ReportVersionDiffSummary,
  UserProfile
} from '../../types/database'
import {
  compareReportVersions,
  gatheringPlaceReportService
} from '../../services/gatheringPlaceReportService'
import { ArrowRight, GitBranch, History, ShieldAlert, X } from 'lucide-react'
import { SearchableSelect } from '../common/SearchableSelect'

interface ReportVersionHistoryModalProps {
  isOpen: boolean
  report: GatheringPlaceMonthlyReport | null
  caller: UserProfile
  onClose: () => void
  onLoadVersion?: (reportVersion: GatheringPlaceMonthlyReport) => void
}

export const ReportVersionHistoryModal: React.FC<ReportVersionHistoryModalProps> = ({
  isOpen,
  report,
  caller,
  onClose,
  onLoadVersion
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  const [versions, setVersions] = useState<GatheringPlaceMonthlyReport[]>([])
  const [history, setHistory] = useState<GatheringPlaceReportHistory[]>([])
  const [baseVersionId, setBaseVersionId] = useState('')
  const [targetVersionId, setTargetVersionId] = useState('')
  const [loading, setLoading] = useState(false)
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
    let cancelled = false
    const loadChain = async () => {
      setLoading(true)
      setErrorMsg(null)
      try {
        const res = await gatheringPlaceReportService.getReportVersionChain(report.id, caller)
        if (!cancelled) {
          const sorted = [...res.versions].sort((a, b) => a.version - b.version)
          setVersions(sorted.length > 0 ? sorted : [report])
          setHistory(res.history || [])
          if (sorted.length >= 2) {
            setBaseVersionId(sorted[sorted.length - 2].id)
            setTargetVersionId(sorted[sorted.length - 1].id)
          } else if (sorted.length === 1) {
            setBaseVersionId(sorted[0].id)
            setTargetVersionId(sorted[0].id)
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setVersions([report])
          setBaseVersionId(report.id)
          setTargetVersionId(report.id)
          setErrorMsg(err?.message || 'Unable to fetch full version lineage; showing current snapshot.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadChain()
    return () => {
      cancelled = true
    }
  }, [isOpen, report, caller])

  const diffSummary: ReportVersionDiffSummary | null = useMemo(() => {
    const base = versions.find((v) => v.id === baseVersionId)
    const target = versions.find((v) => v.id === targetVersionId)
    if (!base || !target || base.id === target.id) return null
    return compareReportVersions(base, target)
  }, [versions, baseVersionId, targetVersionId])

  if (!isOpen || !report) return null

  const highestVersion =
    versions.length > 0 ? Math.max(...versions.map((v) => v.version)) : report.version

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (!('closedBy' in HTMLDialogElement.prototype) && e.target === dialogRef.current) {
          onClose()
        }
      }}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className="m-auto w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-700 text-slate-100 shadow-2xl p-0 backdrop:bg-slate-950/80"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300">
            <GitBranch className="w-4 h-4" />
          </div>
          <div>
            <h2 id={titleId} className="text-base font-bold text-white">
              Report Version History &amp; Comparison
            </h2>
            <p className="text-xs text-slate-400">
              {report.reportTitle} &middot; {versions.length} recorded version(s)
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close version history dialog"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-6 space-y-6 text-xs">
        {errorMsg && (
          <div className="p-3 rounded-lg bg-amber-950/60 border border-amber-700 text-amber-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Version Chain Table */}
        <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 font-bold text-slate-200 flex items-center justify-between">
            <span>Version Lineage (Original, Previous, Current)</span>
            {loading && <span className="text-[11px] text-amber-300">Loading lineage...</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-slate-300">
              <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="p-3">Version</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Generated By / Created</th>
                  <th className="p-3">Approved By / Modified</th>
                  <th className="p-3">Revision / Lifecycle Reason</th>
                  <th className="p-3">Totals</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {versions.map((v, idx) => {
                  const isOriginal = idx === 0 && v.version === 1
                  const isCurrent = v.version === highestVersion
                  const reasonText =
                    v.withdrawalReason ||
                    v.archiveReason ||
                    v.revisionReason ||
                    v.restoreReason ||
                    v.revisionTriggerReason ||
                    'Initial generation'
                  return (
                    <tr key={v.id} className="hover:bg-slate-900/60">
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-bold text-white">v{v.version}</div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {isOriginal && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[9px] font-bold">
                              ORIGINAL
                            </span>
                          )}
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-950 border border-indigo-600 text-indigo-300 text-[9px] font-bold">
                              CURRENT
                            </span>
                          )}
                          {!isOriginal && !isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9px] font-bold">
                              PREVIOUS
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border border-slate-700 bg-slate-900 text-slate-200">
                          {v.status}
                        </span>
                      </td>
                      <td className="p-3 text-[11px]">
                        <div className="font-semibold text-white">
                          {v.generatedByName || v.generatedBy.slice(0, 8)}
                        </div>
                        <div className="text-slate-400">
                          {new Date(v.createdAt).toLocaleString('en-GB')}
                        </div>
                      </td>
                      <td className="p-3 text-[11px]">
                        <div className="font-semibold text-white">
                          {v.approvedByName || (v.approvedBy ? v.approvedBy.slice(0, 8) : 'Pending / N/A')}
                        </div>
                        <div className="text-slate-400">
                          Updated: {new Date(v.updatedAt).toLocaleString('en-GB')}
                        </div>
                      </td>
                      <td className="p-3 text-[11px] max-w-xs text-slate-300">{reasonText}</td>
                      <td className="p-3 text-[11px] font-mono">
                        {v.summaryMetrics?.totalParticipants ?? 0} YA /{' '}
                        {v.summaryMetrics?.totalVisits ?? 0} visits
                      </td>
                      <td className="p-3 text-right">
                        {onLoadVersion && (
                          <button
                            type="button"
                            onClick={() => onLoadVersion(v)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold cursor-pointer"
                          >
                            Inspect Snapshot
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Version Comparison Tool */}
        {versions.length >= 2 && (
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="font-bold text-white">Compare Report Versions</div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-[150px]">
                  <SearchableSelect
                    ariaLabel="Base version"
                    value={baseVersionId}
                    onChange={(val) => setBaseVersionId(val)}
                    searchPlaceholder="Search versions..."
                    options={versions.map((v) => ({
                      value: v.id,
                      label: `v${v.version} (${v.status})`
                    }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-500" />
                <div className="min-w-[150px]">
                  <SearchableSelect
                    ariaLabel="Target version"
                    value={targetVersionId}
                    onChange={(val) => setTargetVersionId(val)}
                    searchPlaceholder="Search versions..."
                    options={versions.map((v) => ({
                      value: v.id,
                      label: `v${v.version} (${v.status})`
                    }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  />
                </div>
              </div>
            </div>

            {diffSummary ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Participant Count Delta</div>
                    <div className="text-sm font-bold text-white">
                      {diffSummary.participantCountDelta >= 0
                        ? `+${diffSummary.participantCountDelta}`
                        : diffSummary.participantCountDelta}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Total Visits Delta</div>
                    <div className="text-sm font-bold text-white">
                      {diffSummary.totalVisitsDelta >= 0
                        ? `+${diffSummary.totalVisitsDelta}`
                        : diffSummary.totalVisitsDelta}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Changed Fields / Rows</div>
                    <div className="text-sm font-bold text-white">
                      {diffSummary.changedFields.length} fields / {diffSummary.itemChanges.length} rows
                    </div>
                  </div>
                </div>

                {diffSummary.changedFields.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-800">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
                        <tr>
                          <th className="p-2.5">Field</th>
                          <th className="p-2.5">v{diffSummary.baseVersionNumber}</th>
                          <th className="p-2.5">v{diffSummary.targetVersionNumber}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {diffSummary.changedFields.map((cf) => (
                          <tr key={cf.field}>
                            <td className="p-2.5 font-semibold text-white">{cf.label}</td>
                            <td className="p-2.5 text-rose-300">{cf.before}</td>
                            <td className="p-2.5 text-emerald-300">{cf.after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {diffSummary.itemChanges.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-800 max-h-48">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
                        <tr>
                          <th className="p-2.5">Participant</th>
                          <th className="p-2.5">Unit</th>
                          <th className="p-2.5">Change</th>
                          <th className="p-2.5">Visits (Before &rarr; After)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {diffSummary.itemChanges.map((ic, idx) => (
                          <tr key={`${ic.attendeeName}-${idx}`}>
                            <td className="p-2.5 font-semibold text-white">{ic.attendeeName}</td>
                            <td className="p-2.5 text-slate-400">{ic.unitName}</td>
                            <td className="p-2.5 uppercase text-[10px] font-bold text-indigo-300">
                              {ic.changeType.replace('_', ' ')}
                            </td>
                            <td className="p-2.5 font-mono">
                              {ic.previousVisits ?? '—'} &rarr; {ic.nextVisits ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                Select two distinct versions above to inspect structural and participant-level differences.
              </p>
            )}
          </div>
        )}

        {/* Append-Only Report History Log */}
        <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 font-bold text-slate-200 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-400" />
            <span>Audit &amp; Approval History Timeline ({history.length})</span>
          </div>
          {history.length === 0 ? (
            <div className="p-4 text-[11px] text-slate-500">
              No detailed history events recorded beyond the snapshot header.
            </div>
          ) : (
            <div className="divide-y divide-slate-800 max-h-56 overflow-y-auto">
              {history.map((h) => (
                <div key={h.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-indigo-300 font-bold uppercase text-[10px] mr-2">
                      {h.action} (v{h.version})
                    </span>
                    <span className="font-semibold text-white">{h.actorName || h.actorId}</span>
                    {h.actorRole && <span className="text-slate-400"> ({h.actorRole})</span>}
                    {h.comment && <p className="text-slate-300 mt-0.5">{h.comment}</p>}
                  </div>
                  <span className="text-slate-500 font-mono">
                    {new Date(h.createdAt).toLocaleString('en-GB')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}
