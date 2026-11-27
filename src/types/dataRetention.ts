export interface RetentionPolicy {
  policyKey: string
  policyName: string
  description: string
  retentionDays?: number | null
  retentionMonths?: number | null
  isExecutionEnabled: boolean
  dryRunOnly: boolean
  scheduleCron: string
  timezone: string
  updatedAt: string
}

export interface RetentionEligibleCounts {
  operationalCorrections45d: number
  consentDispatches45d: number
  operationalAdjustments45d: number
  attendanceRecords15m: number
  sessionVisitors15m: number
  monthlyAggregateBucketsToArchive: number
  totalOperationalEligible: number
  totalHistoricalAttendanceEligible: number
}

export interface RetentionPreservedCounts {
  auditLogs: number
  approvedReports: number
  approvedReportItems: number
  reportHistory: number
  appliedConsentCorrections: number
  appliedAdminOverrides: number
  memberProfiles: number
}

export interface RetentionUnitBreakdownItem {
  unitId: string
  unitName: string
  eligibleAttendance15m: number
  eligibleVisitors15m: number
  totalEligible: number
}

export interface RetentionDryRunReport {
  runId: string
  runMode: 'dry_run' | 'blocked_live_attempt'
  status: 'completed' | 'skipped_concurrent_run' | 'blocked'
  triggerSource: string
  referenceTimestamp: string
  lagosCutoff45d: string
  lagosCutoff15m: string
  automaticDeletionEnabled: boolean
  eligibleCounts: RetentionEligibleCounts
  preservedCounts: RetentionPreservedCounts
  unitBreakdown: RetentionUnitBreakdownItem[]
  startedAt: string
  completedAt: string
  errorMessage?: string | null
}
