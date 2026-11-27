import React, { useEffect, useState } from 'react'
import {
  ShieldCheck,
  Play,
  Lock,
  Clock,
  Database,
  AlertCircle,
  CheckCircle2
} from 'lucide-react'
import { RetentionDryRunReport, RetentionPolicy, UserProfile } from '../../types/database'
import { dataRetentionService } from '../../services/dataRetentionService'

interface DataRetentionPanelProps {
  currentUser: UserProfile
}

export const DataRetentionPanel: React.FC<DataRetentionPanelProps> = ({ currentUser }) => {
  const [policies, setPolicies] = useState<RetentionPolicy[]>([])
  const [runs, setRuns] = useState<RetentionDryRunReport[]>([])
  const [latestReport, setLatestReport] = useState<RetentionDryRunReport | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRunningDryRun, setIsRunningDryRun] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const loadRetentionState = async () => {
    setIsLoading(true)
    setErrorMsg(null)
    try {
      const [pols, runHistory] = await Promise.all([
        dataRetentionService.getRetentionPolicies(),
        dataRetentionService.getRetentionJobRuns(15)
      ])
      setPolicies(pols)
      setRuns(runHistory)
      if (runHistory.length > 0 && !latestReport) {
        setLatestReport(runHistory[0])
      }
    } catch (err: any) {
      setErrorMsg(
        err.message ||
          'Retention governance tables are not yet deployed on this database instance.'
      )
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void loadRetentionState()
  }, [])

  const handleRunDryRun = async () => {
    setIsRunningDryRun(true)
    setErrorMsg(null)
    setStatusMsg(null)
    try {
      const report = await dataRetentionService.runRetentionDryRun(currentUser, 'admin_portal_ui')
      setLatestReport(report)
      setStatusMsg(
        `Dry-run impact report completed (${report.triggerSource}). Zero production records were modified or deleted.`
      )
      await loadRetentionState()
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to run data retention dry-run check.')
    } finally {
      setIsRunningDryRun(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Governance Safeguard Banner */}
      <div className="p-4 bg-emerald-950/50 border border-emerald-700/80 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start space-x-3">
          <Lock className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <div className="font-bold text-emerald-200 uppercase tracking-wide">
              Automatic Deletion: DISABLED &bull; Dry-Run Impact Mode Active
            </div>
            <p className="text-slate-300 leading-relaxed">
              Governance Directive 4 guarantees zero automatic purging of production records. Daily
              scheduled checks (<span className="font-mono text-white">02:00 Africa/Lagos</span>)
              only generate dry-run impact reports. Immutable security audit logs, approved monthly
              reports, report history, and applied consent/override evidence are permanently
              preserved.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={isRunningDryRun}
          onClick={handleRunDryRun}
          className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center space-x-2 shrink-0 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{isRunningDryRun ? 'Running Dry-Run...' : 'Run Dry-Run Impact Report'}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="p-3 bg-emerald-950/70 border border-emerald-800 rounded-xl text-xs text-emerald-200 flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-amber-950/70 border border-amber-800 rounded-xl text-xs text-amber-200 flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Configured Retention Tiers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {policies.map((pol) => (
          <div
            key={pol.policyKey}
            className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-white">{pol.policyName}</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-950 border border-amber-700 text-amber-300">
                {pol.dryRunOnly && !pol.isExecutionEnabled ? 'Dry-Run Only' : 'Active'}
              </span>
            </div>
            <p className="text-slate-400 leading-relaxed">{pol.description}</p>
            <div className="pt-1 flex flex-wrap gap-3 text-[11px] font-mono text-slate-300">
              <span>
                Window:{' '}
                {pol.retentionDays
                  ? `${pol.retentionDays} days`
                  : `${pol.retentionMonths} months`}
              </span>
              <span>TZ: {pol.timezone}</span>
              <span>Cron: {pol.scheduleCron} UTC</span>
            </div>
          </div>
        ))}
        {!isLoading && policies.length === 0 && (
          <div className="md:col-span-2 p-6 bg-slate-950 border border-slate-800 rounded-xl text-center text-xs text-slate-500">
            No retention policy rows returned. Apply Migration 20 when authorized for production deployment.
          </div>
        )}
      </div>

      {/* Latest Dry-Run Impact Breakdown */}
      {latestReport && (
        <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center space-x-2">
                <Database className="w-4 h-4 text-emerald-400" />
                <span>Latest Dry-Run Impact Report</span>
              </h4>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                45d Cutoff: {latestReport.lagosCutoff45d} &bull; 15m Cutoff:{' '}
                {latestReport.lagosCutoff15m}
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              Executed: {new Date(latestReport.completedAt).toLocaleString('en-GB')}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl space-y-1">
              <div className="text-[11px] font-bold uppercase text-amber-300">
                45-Day Operational Queue Eligible
              </div>
              <div>
                Expired/Unapplied Corrections:{' '}
                <strong className="text-white">
                  {latestReport.eligibleCounts.operationalCorrections45d ?? 0}
                </strong>
              </div>
              <div>
                Expired OTP Dispatches:{' '}
                <strong className="text-white">
                  {latestReport.eligibleCounts.consentDispatches45d ?? 0}
                </strong>
              </div>
              <div>
                Unapplied/Rejected Adjustments:{' '}
                <strong className="text-white">
                  {latestReport.eligibleCounts.operationalAdjustments45d ?? 0}
                </strong>
              </div>
            </div>

            <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl space-y-1">
              <div className="text-[11px] font-bold uppercase text-indigo-300">
                15-Month Raw Records Eligible (After Archiving)
              </div>
              <div>
                Raw Attendance Records:{' '}
                <strong className="text-white">
                  {latestReport.eligibleCounts.attendanceRecords15m ?? 0}
                </strong>
              </div>
              <div>
                Raw Visitor Records:{' '}
                <strong className="text-white">
                  {latestReport.eligibleCounts.sessionVisitors15m ?? 0}
                </strong>
              </div>
              <div>
                Monthly Aggregate Buckets:{' '}
                <strong className="text-white">
                  {latestReport.eligibleCounts.monthlyAggregateBucketsToArchive ?? 0}
                </strong>
              </div>
            </div>

            <div className="p-3 bg-slate-900 border border-emerald-900/60 rounded-xl space-y-1">
              <div className="text-[11px] font-bold uppercase text-emerald-300 flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Strictly Preserved Forever</span>
              </div>
              <div>
                Security Audit Logs:{' '}
                <strong className="text-white">
                  {latestReport.preservedCounts.auditLogs ?? 0}
                </strong>
              </div>
              <div>
                Approved Report Snapshots / Items:{' '}
                <strong className="text-white">
                  {latestReport.preservedCounts.approvedReports ?? 0} /{' '}
                  {latestReport.preservedCounts.approvedReportItems ?? 0}
                </strong>
              </div>
              <div>
                Applied Consent / Admin Overrides:{' '}
                <strong className="text-white">
                  {latestReport.preservedCounts.appliedConsentCorrections ?? 0} /{' '}
                  {latestReport.preservedCounts.appliedAdminOverrides ?? 0}
                </strong>
              </div>
            </div>
          </div>

          {latestReport.unitBreakdown && latestReport.unitBreakdown.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-300">
                <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Stake Unit</th>
                    <th className="px-3 py-2 text-right">15m Member Attendance</th>
                    <th className="px-3 py-2 text-right">15m Visitors</th>
                    <th className="px-3 py-2 text-right">Projected Eligible</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {latestReport.unitBreakdown.map((u) => (
                    <tr key={u.unitId}>
                      <td className="px-3 py-2 font-semibold text-white">{u.unitName}</td>
                      <td className="px-3 py-2 text-right">{u.eligibleAttendance15m}</td>
                      <td className="px-3 py-2 text-right">{u.eligibleVisitors15m}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-200">
                        {u.totalEligible}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Dry-Run History Table */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center space-x-2 text-xs font-bold text-slate-200">
          <Clock className="w-4 h-4 text-slate-400" />
          <span>Dry-Run Execution History ({runs.length})</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left text-slate-300">
            <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Mode</th>
                <th className="px-4 py-2.5">Trigger</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Projected Eligible (45d / 15m)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900">
              {runs.map((run) => (
                <tr key={run.runId} className="hover:bg-slate-900/50">
                  <td className="px-4 py-2 font-mono text-[11px]">
                    {new Date(run.startedAt).toLocaleString('en-GB')}
                  </td>
                  <td className="px-4 py-2 uppercase text-[10px] font-bold text-emerald-300">
                    {run.runMode}
                  </td>
                  <td className="px-4 py-2 text-slate-300">{run.triggerSource}</td>
                  <td className="px-4 py-2 uppercase text-[10px]">{run.status}</td>
                  <td className="px-4 py-2 font-mono text-[11px]">
                    {run.eligibleCounts.totalOperationalEligible ?? 0} /{' '}
                    {run.eligibleCounts.totalHistoricalAttendanceEligible ?? 0}
                  </td>
                </tr>
              ))}
              {runs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No dry-run jobs recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
