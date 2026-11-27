import { supabase } from '../lib/supabase'
import { getLagosParts } from '../lib/timezone'
import {
  AttendanceAdjustment,
  AttendanceCorrectionRecord,
  AttendanceRecord,
  ActivitySession,
  RetentionDryRunReport,
  RetentionPolicy,
  RetentionUnitBreakdownItem,
  SessionVisitor,
  StakeUnit,
  UserProfile
} from '../types/database'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Computes exact Africa/Lagos (UTC+1) 45-day and 15-month retention cutoff boundaries.
 */
export function computeLagosRetentionCutoffs(referenceTime: Date = new Date()): {
  lagosToday: string
  cutoff45dDate: string
  cutoff45dIso: string
  cutoff15mDate: string
  cutoff15mIso: string
} {
  const lagosParts = getLagosParts(referenceTime)
  const lagosToday = `${lagosParts.year}-${pad2(lagosParts.month)}-${pad2(lagosParts.day)}`

  // Base date in UTC representing Lagos calendar day for clean date arithmetic
  const d45 = new Date(Date.UTC(lagosParts.year, lagosParts.month - 1, lagosParts.day))
  d45.setUTCDate(d45.getUTCDate() - 45)
  const cutoff45dDate = `${d45.getUTCFullYear()}-${pad2(d45.getUTCMonth() + 1)}-${pad2(d45.getUTCDate())}`

  // Calendar-exact 15-month subtraction (clamping end-of-month dates like Oct 31 -> Jul 31/Apr 30)
  const targetTotalMonths = lagosParts.year * 12 + (lagosParts.month - 1) - 15
  const y15 = Math.floor(targetTotalMonths / 12)
  const m15ZeroBased = ((targetTotalMonths % 12) + 12) % 12
  const maxDayInTargetMonth = new Date(Date.UTC(y15, m15ZeroBased + 1, 0)).getUTCDate()
  const day15 = Math.min(lagosParts.day, maxDayInTargetMonth)
  const cutoff15mDate = `${y15}-${pad2(m15ZeroBased + 1)}-${pad2(day15)}`

  return {
    lagosToday,
    cutoff45dDate,
    cutoff45dIso: `${cutoff45dDate}T00:00:00+01:00`,
    cutoff15mDate,
    cutoff15mIso: `${cutoff15mDate}T00:00:00+01:00`
  }
}

export interface LocalDryRunInput {
  corrections: AttendanceCorrectionRecord[]
  adjustments: AttendanceAdjustment[]
  attendanceRecords: AttendanceRecord[]
  sessionVisitors: SessionVisitor[]
  sessions: ActivitySession[]
  units: StakeUnit[]
  auditLogsCount: number
  approvedReportsCount: number
  approvedReportItemsCount: number
  reportHistoryCount: number
  membersCount: number
  referenceTime?: Date
}

/**
 * Deterministic client/test mirror of rpc_run_data_retention_dry_run.
 * Strictly preserves:
 *  - security audit_logs
 *  - approved Gathering Place monthly reports & snapshot items & history
 *  - applied consent/admin-override corrections and their linked attendance/visitor records
 */
export function computeLocalRetentionDryRun(input: LocalDryRunInput): RetentionDryRunReport {
  const ref = input.referenceTime || new Date()
  const cutoffs = computeLagosRetentionCutoffs(ref)
  const cutoff45dMs = new Date(cutoffs.cutoff45dIso).getTime()

  const sessionMap = new Map(input.sessions.map((s) => [s.id, s]))

  const protectedCorrectionIds = new Set(
    input.corrections
      .filter((c) => c.status === 'applied' || c.status === 'applied_admin_override')
      .map((c) => c.id)
  )
  const protectedAttendanceIds = new Set(
    input.corrections
      .filter(
        (c) =>
          (c.status === 'applied' || c.status === 'applied_admin_override') &&
          c.attendanceRecordId
      )
      .map((c) => c.attendanceRecordId as string)
  )
  const protectedVisitorIds = new Set(
    input.corrections
      .filter(
        (c) =>
          (c.status === 'applied' || c.status === 'applied_admin_override') &&
          c.sessionVisitorId
      )
      .map((c) => c.sessionVisitorId as string)
  )

  const operationalCorrections45d = input.corrections.filter((c) => {
    if (c.status === 'applied' || c.status === 'applied_admin_override' || c.isAdminOverride) {
      return false
    }
    return new Date(c.createdAt).getTime() < cutoff45dMs
  }).length

  const operationalAdjustments45d = input.adjustments.filter((a) => {
    if (a.status === 'applied' || a.status === 'approved') return false
    return new Date(a.requestedAt).getTime() < cutoff45dMs
  }).length

  const eligibleAtt = input.attendanceRecords.filter((ar) => {
    if (protectedAttendanceIds.has(ar.id)) return false
    if (ar.correctionId && protectedCorrectionIds.has(ar.correctionId)) return false
    const sess = sessionMap.get(ar.sessionId)
    return Boolean(sess && sess.sessionDate < cutoffs.cutoff15mDate)
  })

  const eligibleVis = input.sessionVisitors.filter((sv) => {
    if (protectedVisitorIds.has(sv.id)) return false
    if (sv.correctionId && protectedCorrectionIds.has(sv.correctionId)) return false
    const sess = sessionMap.get(sv.sessionId)
    return Boolean(sess && sess.sessionDate < cutoffs.cutoff15mDate)
  })

  const bucketKeys = new Set<string>()
  eligibleAtt.forEach((ar) => {
    const sess = sessionMap.get(ar.sessionId)
    if (sess && ar.unitId) {
      bucketKeys.add(`${sess.sessionDate.slice(0, 7)}::${ar.unitId}::${sess.activityId}`)
    }
  })

  const unitBreakdown: RetentionUnitBreakdownItem[] = [...input.units]
    .sort((a, b) => a.unitName.localeCompare(b.unitName))
    .map((u) => {
      const attCnt = eligibleAtt.filter((a) => a.unitId === u.id).length
      const visCnt = eligibleVis.filter((v) => v.invitingUnitId === u.id).length
      return {
        unitId: u.id,
        unitName: u.unitName,
        eligibleAttendance15m: attCnt,
        eligibleVisitors15m: visCnt,
        totalEligible: attCnt + visCnt
      }
    })

  const appliedConsentCorrections = input.corrections.filter(
    (c) => c.status === 'applied'
  ).length
  const appliedAdminOverrides = input.corrections.filter(
    (c) => c.status === 'applied_admin_override'
  ).length

  const isoNow = ref.toISOString()
  return {
    runId: 'local-dry-run-preview',
    runMode: 'dry_run',
    status: 'completed',
    triggerSource: 'local_preview',
    referenceTimestamp: isoNow,
    lagosCutoff45d: cutoffs.cutoff45dIso,
    lagosCutoff15m: cutoffs.cutoff15mIso,
    automaticDeletionEnabled: false,
    eligibleCounts: {
      operationalCorrections45d,
      consentDispatches45d: 0,
      operationalAdjustments45d,
      attendanceRecords15m: eligibleAtt.length,
      sessionVisitors15m: eligibleVis.length,
      monthlyAggregateBucketsToArchive: bucketKeys.size,
      totalOperationalEligible: operationalCorrections45d + operationalAdjustments45d,
      totalHistoricalAttendanceEligible: eligibleAtt.length + eligibleVis.length
    },
    preservedCounts: {
      auditLogs: input.auditLogsCount,
      approvedReports: input.approvedReportsCount,
      approvedReportItems: input.approvedReportItemsCount,
      reportHistory: input.reportHistoryCount,
      appliedConsentCorrections,
      appliedAdminOverrides,
      memberProfiles: input.membersCount
    },
    unitBreakdown,
    startedAt: isoNow,
    completedAt: isoNow
  }
}

export const dataRetentionService = {
  async getRetentionPolicies(): Promise<RetentionPolicy[]> {
    const { data, error } = await supabase
      .from('retention_policies')
      .select('*')
      .order('policy_key', { ascending: true })

    if (error) {
      throw new Error(`Failed to fetch retention policies: ${error.message}`)
    }

    return (data || []).map((row: any) => ({
      policyKey: row.policy_key,
      policyName: row.policy_name,
      description: row.description,
      retentionDays: row.retention_days,
      retentionMonths: row.retention_months,
      isExecutionEnabled: Boolean(row.is_execution_enabled),
      dryRunOnly: Boolean(row.dry_run_only),
      scheduleCron: row.schedule_cron || '0 1 * * *',
      timezone: row.timezone || 'Africa/Lagos',
      updatedAt: row.updated_at
    }))
  },

  async getRetentionJobRuns(limit = 20): Promise<RetentionDryRunReport[]> {
    const { data, error } = await supabase
      .from('retention_job_runs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(limit)

    if (error) {
      throw new Error(`Failed to fetch retention run history: ${error.message}`)
    }

    return (data || []).map((row: any) => ({
      runId: row.id,
      runMode: row.run_mode,
      status: row.status,
      triggerSource: row.trigger_source,
      referenceTimestamp: row.reference_timestamp,
      lagosCutoff45d: row.lagos_cutoff_45d,
      lagosCutoff15m: row.lagos_cutoff_15m,
      automaticDeletionEnabled: Boolean(row.automatic_deletion_enabled),
      eligibleCounts: row.eligible_counts || {},
      preservedCounts: row.preserved_counts || {},
      unitBreakdown: row.unit_breakdown || [],
      startedAt: row.started_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message
    }))
  },

  async runRetentionDryRun(
    caller: UserProfile,
    triggerSource: string = 'manual'
  ): Promise<RetentionDryRunReport> {
    if (!caller.roles.includes('system_admin')) {
      throw new Error('Permission denied. Only System Administrators may execute retention dry runs.')
    }

    const { data, error } = await supabase.rpc('rpc_run_data_retention_dry_run', {
      p_trigger_source: triggerSource,
      p_reference_time: new Date().toISOString()
    })

    if (error) {
      throw new Error(`Dry-run execution failed: ${error.message}`)
    }

    return data as RetentionDryRunReport
  },

  async attemptLiveRetentionDeletion(): Promise<never> {
    const { error } = await supabase.rpc('rpc_execute_data_retention', {
      p_trigger_source: 'manual'
    })
    throw new Error(
      error?.message ||
        'Automatic data deletion is disabled by governance policy. Only dry-run impact reporting is permitted.'
    )
  }
}
