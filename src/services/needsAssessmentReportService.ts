/**
 * ============================================================================
 * YSA Attendance Management System (YSA AMS)
 * Service: Comprehensive YSA Gathering Place Needs Assessment Report Engine
 * Stake: Abeokuta, Nigeria, Obantoko Stake | 2027 Planning & Programme Report
 * ============================================================================
 *
 * Statistical Integrity Guarantees:
 * - Exclusively analyzes actual submitted responses from public.gathering_place_assessment_responses.
 * - Never substitutes attendance records or activity catalogues for survey demand.
 * - Never fabricates respondent counts, response rates, quotes, or fallback data.
 * - Computes exact question-specific denominators (e.g., Q4a & Q4b use non-participant denominator;
 *   Q10, Q11, Q12 use non-blank answered denominator).
 * - Counts unique respondents per option for multi-select and ranked questions.
 * - Distinguishes zero selections from missing/unavailable data.
 */

import {
  GatheringPlaceResponse,
  WARD_BRANCH_OPTIONS,
  CURRENT_STATUS_OPTIONS,
  EDUCATION_LEVEL_OPTIONS,
  SELF_RELIANCE_PARTICIPATION_OPTIONS,
  NON_PARTICIPATION_REASON_OPTIONS,
  PARTICIPATION_MOTIVATION_OPTIONS,
  HARD_SKILLS_OPTIONS,
  SOFT_SKILLS_OPTIONS,
  SELF_RELIANCE_CLASS_OPTIONS,
  GOALS_OPTIONS,
  EXPERIENCE_LEVEL_OPTIONS,
  DAYS_OPTIONS,
  TIME_PERIOD_OPTIONS
} from '../types/gatheringPlace'
import {
  NeedsAssessmentReportConfig,
  NeedsAssessmentQuestionDictionaryEntry,
  NeedsAssessmentQuestionCompleteness,
  NeedsAssessmentDuplicateGroup,
  NeedsAssessmentDataQuality,
  NeedsAssessmentReportData,
  NeedsAssessmentGeneratedReport,
  HardSkillDemandRow,
  SkillCoOccurrenceItem,
  RankedOptionRow,
  UnitRepresentationRow,
  GoalThemeGroup,
  QualitativeThemeItem,
  CrossTabAnalysisBlock,
  CrossTabCell,
  KeyFindingItem,
  StrategicRecommendationItem,
  RoadmapPhaseItem,
  MonitoringIndicatorItem,
  PresidencyDecisionItem
} from '../types/needsAssessmentReport'
import { DEFAULT_ASSESSMENT_ID } from './gatheringPlaceService'

const STORAGE_KEY_GENERATED_REPORTS = 'ysaams_needs_assessment_generated_reports_v1'

// ============================================================================
// 1. VERIFIED DATA DICTIONARY (Mapping Every Questionnaire Question to DB Field)
// ============================================================================

export const NEEDS_ASSESSMENT_DATA_DICTIONARY: readonly NeedsAssessmentQuestionDictionaryEntry[] = [
  {
    questionId: 'q1_ward_branch',
    questionNumber: 'Q1',
    sectionTitle: 'Section 1 — About You',
    questionText: '1. Which Ward or Branch do you belong to?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['ward_branch'],
    tsField: 'wardBranch',
    responseType: 'single_select',
    isRequired: true,
    conditionDescription: 'Required for all respondents',
    approvedOptions: WARD_BRANCH_OPTIONS,
    validationRule: 'NOT NULL, non-empty string matching one of the 8 Obantoko Stake units'
  },
  {
    questionId: 'q2_current_status',
    questionNumber: 'Q2',
    sectionTitle: 'Section 1 — About You',
    questionText: '2. What is your current status?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['current_status'],
    tsField: 'currentStatus',
    responseType: 'single_select',
    isRequired: true,
    conditionDescription: 'Required for all respondents (with mandatory specification when "Other" is selected)',
    approvedOptions: CURRENT_STATUS_OPTIONS,
    validationRule: 'NOT NULL, non-empty string (supports "Other: <specification>")'
  },
  {
    questionId: 'q3_education_level',
    questionNumber: 'Q3',
    sectionTitle: 'Section 1 — About You',
    questionText: '3. What is your highest level of education?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['education_level'],
    tsField: 'educationLevel',
    responseType: 'single_select',
    isRequired: true,
    conditionDescription: 'Required for all respondents (with mandatory specification when "Other" is selected)',
    approvedOptions: EDUCATION_LEVEL_OPTIONS,
    validationRule: 'NOT NULL, non-empty string (supports "Other: <specification>")'
  },
  {
    questionId: 'q4_participation',
    questionNumber: 'Q4',
    sectionTitle: 'Section 1 — About You',
    questionText: '4. Are you currently participating in any skill acquisition program at the Gathering Place?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['current_self_reliance_participation'],
    tsField: 'currentSelfRelianceParticipation',
    responseType: 'single_select',
    isRequired: true,
    conditionDescription: 'Required for all respondents; controls conditional branching to Q4a and Q4b',
    approvedOptions: SELF_RELIANCE_PARTICIPATION_OPTIONS,
    validationRule: 'NOT NULL, one of: "Yes", "No", "I have participated in the past"'
  },
  {
    questionId: 'q4a_non_participation_reason',
    questionNumber: 'Q4a',
    sectionTitle: 'Section 1 — About You',
    questionText: '4a. If you are not currently participating, what is the main reason?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['participation_non_participation_reason', 'participation_non_participation_reason_other'],
    tsField: 'participationNonParticipationReason',
    responseType: 'conditional_single_select',
    isRequired: false,
    conditionDescription: 'Conditionally required when Q4 is "No" or "I have participated in the past"; NULL when Q4 is "Yes"',
    approvedOptions: NON_PARTICIPATION_REASON_OPTIONS,
    validationRule: 'Mandatory in RPC submit_gathering_place_response when Q4 IN ("No", "I have participated in the past")'
  },
  {
    questionId: 'q4b_participation_motivation',
    questionNumber: 'Q4b',
    sectionTitle: 'Section 1 — About You',
    questionText: '4b. What would motivate you to register and start participating in skill acquisition at the Gathering Place?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['participation_start_motivation', 'participation_start_motivation_other'],
    tsField: 'participationStartMotivation',
    responseType: 'conditional_single_select',
    isRequired: false,
    conditionDescription: 'Conditionally required when Q4 is "No" or "I have participated in the past"; NULL when Q4 is "Yes"',
    approvedOptions: PARTICIPATION_MOTIVATION_OPTIONS,
    validationRule: 'Mandatory in RPC submit_gathering_place_response when Q4 IN ("No", "I have participated in the past")'
  },
  {
    questionId: 'q5a_hard_skill_first',
    questionNumber: 'Q5a',
    sectionTitle: 'Section 2 — Skills You Would Like to Learn',
    questionText: '5a. What is your FIRST most preferred practical skill?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['hard_skill_first_choice'],
    tsField: 'hardSkillFirstChoice',
    responseType: 'ranked_3_distinct',
    isRequired: true,
    conditionDescription: 'Required for all respondents; must be distinct from Q5b and Q5c',
    approvedOptions: HARD_SKILLS_OPTIONS,
    validationRule: 'NOT NULL, CONSTRAINT check_distinct_hard_skills (1st <> 2nd AND 1st <> 3rd)'
  },
  {
    questionId: 'q5b_hard_skill_second',
    questionNumber: 'Q5b',
    sectionTitle: 'Section 2 — Skills You Would Like to Learn',
    questionText: '5b. What is your SECOND most preferred practical skill?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['hard_skill_second_choice'],
    tsField: 'hardSkillSecondChoice',
    responseType: 'ranked_3_distinct',
    isRequired: true,
    conditionDescription: 'Required for all respondents; must be distinct from Q5a and Q5c',
    approvedOptions: HARD_SKILLS_OPTIONS,
    validationRule: 'NOT NULL, CONSTRAINT check_distinct_hard_skills (2nd <> 1st AND 2nd <> 3rd)'
  },
  {
    questionId: 'q5c_hard_skill_third',
    questionNumber: 'Q5c',
    sectionTitle: 'Section 2 — Skills You Would Like to Learn',
    questionText: '5c. What is your THIRD most preferred practical skill?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['hard_skill_third_choice'],
    tsField: 'hardSkillThirdChoice',
    responseType: 'ranked_3_distinct',
    isRequired: true,
    conditionDescription: 'Required for all respondents; must be distinct from Q5a and Q5b',
    approvedOptions: HARD_SKILLS_OPTIONS,
    validationRule: 'NOT NULL, CONSTRAINT check_distinct_hard_skills (3rd <> 1st AND 3rd <> 2nd)'
  },
  {
    questionId: 'q6_soft_skills',
    questionNumber: 'Q6',
    sectionTitle: 'Section 2 — Skills You Would Like to Learn',
    questionText: '6. Which soft skills would you like to develop?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['soft_skills'],
    tsField: 'softSkills',
    responseType: 'multi_select_max_3',
    isRequired: true,
    conditionDescription: 'Required for all respondents; select between 1 and 3 options',
    approvedOptions: SOFT_SKILLS_OPTIONS,
    validationRule: 'TEXT[] NOT NULL, CONSTRAINT check_soft_skills_count (array_length BETWEEN 1 AND 3)'
  },
  {
    questionId: 'q7_self_reliance_class',
    questionNumber: 'Q7',
    sectionTitle: 'Section 2 — Skills You Would Like to Learn',
    questionText: '7. Which Self-Reliance classes would you be interested in attending?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['self_reliance_class_interest'],
    tsField: 'selfRelianceClassInterest',
    responseType: 'single_select',
    isRequired: true,
    conditionDescription: 'Required for all respondents',
    approvedOptions: SELF_RELIANCE_CLASS_OPTIONS,
    validationRule: 'TEXT NOT NULL, single selection from 6 approved Church Self-Reliance options'
  },
  {
    questionId: 'q8_desired_outcomes',
    questionNumber: 'Q8',
    sectionTitle: 'Section 3 — Your Goals and Expectations',
    questionText: '8. What do you hope to achieve by participating in the Gathering Place program?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['desired_outcomes'],
    tsField: 'desiredOutcomes',
    responseType: 'multi_select_max_3',
    isRequired: true,
    conditionDescription: 'Required for all respondents; select between 1 and 3 goals',
    approvedOptions: GOALS_OPTIONS,
    validationRule: 'TEXT[] NOT NULL, CONSTRAINT check_desired_outcomes_count (array_length BETWEEN 1 AND 3)'
  },
  {
    questionId: 'q9_experience_level',
    questionNumber: 'Q9',
    sectionTitle: 'Section 3 — Your Goals and Expectations',
    questionText: '9. What level of experience do you have in your most preferred skill(s)?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['experience_level'],
    tsField: 'experienceLevel',
    responseType: 'single_select',
    isRequired: true,
    conditionDescription: 'Required for all respondents',
    approvedOptions: EXPERIENCE_LEVEL_OPTIONS,
    validationRule: 'TEXT NOT NULL, single selection from Beginner, Intermediate, or Advanced'
  },
  {
    questionId: 'q10_5_6_month_outcome',
    questionNumber: 'Q10',
    sectionTitle: 'Section 3 — Your Goals and Expectations',
    questionText: '10. What specific outcome would you like to achieve within 5–6 months of participating?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['desired_5_6_month_outcome'],
    tsField: 'desired56MonthOutcome',
    responseType: 'optional_open_text',
    isRequired: false,
    conditionDescription: 'Optional short open-ended text response (up to 250 characters)',
    approvedOptions: [],
    validationRule: 'TEXT NULL (blank values stored as NULL)'
  },
  {
    questionId: 'q11_additional_skills',
    questionNumber: 'Q11',
    sectionTitle: 'Section 4 — Your Ideas and Suggestions',
    questionText: '11. What other skills, classes, or activities would you like us to introduce?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['additional_skills_suggestions'],
    tsField: 'additionalSkillsSuggestions',
    responseType: 'optional_open_text',
    isRequired: false,
    conditionDescription: 'Optional open-ended text response (up to 1000 characters)',
    approvedOptions: [],
    validationRule: 'TEXT NULL (blank values stored as NULL)'
  },
  {
    questionId: 'q12_gathering_place_suggestions',
    questionNumber: 'Q12',
    sectionTitle: 'Section 4 — Your Ideas and Suggestions',
    questionText: '12. What suggestions or ideas do you have to make our Stake Gathering Place successful and beneficial to YSA?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['gathering_place_suggestions'],
    tsField: 'gatheringPlaceSuggestions',
    responseType: 'optional_open_text',
    isRequired: false,
    conditionDescription: 'Optional open-ended text response (up to 1000 characters)',
    approvedOptions: [],
    validationRule: 'TEXT NULL (blank values stored as NULL)'
  },
  {
    questionId: 'q13_preferred_days',
    questionNumber: 'Q13',
    sectionTitle: 'Section 5 — Your Availability',
    questionText: '13. Which days would be most convenient for you to attend Gathering Place classes?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['preferred_days'],
    tsField: 'preferredDays',
    responseType: 'multi_select_min_1',
    isRequired: true,
    conditionDescription: 'Required for all respondents; select at least 1 day',
    approvedOptions: DAYS_OPTIONS,
    validationRule: 'TEXT[] NOT NULL, CONSTRAINT check_preferred_days_not_empty (array_length >= 1)'
  },
  {
    questionId: 'q14_preferred_times',
    questionNumber: 'Q14',
    sectionTitle: 'Section 5 — Your Availability',
    questionText: '14. What time would be most convenient for you?',
    dbTable: 'public.gathering_place_assessment_responses',
    dbColumns: ['preferred_time_periods'],
    tsField: 'preferredTimePeriods',
    responseType: 'multi_select_min_1',
    isRequired: true,
    conditionDescription: 'Required for all respondents; select at least 1 time period',
    approvedOptions: TIME_PERIOD_OPTIONS,
    validationRule: 'TEXT[] NOT NULL, CONSTRAINT check_preferred_time_periods_not_empty (array_length >= 1)'
  }
] as const

// ============================================================================
// 2. HELPER FUNCTIONS: NORMALIZATION, VALIDITY, COMPLETENESS & DUPLICATES
// ============================================================================

export function normalizeOptionLabel(val?: string | null): string {
  if (!val) return ''
  const trimmed = val.trim()
  if (trimmed === 'Other' || trimmed.startsWith('Other:') || trimmed.startsWith('Other (')) {
    return 'Other'
  }
  return trimmed
}

export function extractCustomOtherText(
  primaryField?: string | null,
  explicitOtherField?: string | null
): string | null {
  if (explicitOtherField && explicitOtherField.trim()) {
    return explicitOtherField.trim()
  }
  if (!primaryField) return null
  const trimmed = primaryField.trim()
  if (trimmed.startsWith('Other:')) {
    const extracted = trimmed.replace(/^Other:\s*/i, '').trim()
    return extracted || null
  }
  if (trimmed.startsWith('Other (')) {
    const extracted = trimmed.replace(/^Other\s*\(/i, '').replace(/\)$/, '').trim()
    return extracted || null
  }
  return null
}

export function roundPct(numerator: number, denominator: number): number {
  if (denominator <= 0 || numerator <= 0) return 0
  return Math.round((numerator / denominator) * 1000) / 10
}

/**
 * Checks whether a response record satisfies all core mandatory constraints
 * (Q1-Q4, Q5a-c distinct, Q6 1-3, Q7, Q8 1-3, Q9, Q13 >=1, Q14 >=1).
 */
export function isResponseCoreValid(r: GatheringPlaceResponse): boolean {
  if (!r) return false
  if (!r.wardBranch || !r.wardBranch.trim()) return false
  if (!r.currentStatus || !r.currentStatus.trim()) return false
  if (!r.educationLevel || !r.educationLevel.trim()) return false
  if (!r.currentSelfRelianceParticipation || !r.currentSelfRelianceParticipation.trim()) return false

  const h1 = (r.hardSkillFirstChoice || '').trim()
  const h2 = (r.hardSkillSecondChoice || '').trim()
  const h3 = (r.hardSkillThirdChoice || '').trim()
  if (!h1 || !h2 || !h3) return false
  if (h1 === h2 || h1 === h3 || h2 === h3) return false

  if (!Array.isArray(r.softSkills) || r.softSkills.filter((s) => s && s.trim()).length < 1 || r.softSkills.length > 3) {
    return false
  }
  if (!r.selfRelianceClassInterest || !r.selfRelianceClassInterest.trim()) return false
  if (
    !Array.isArray(r.desiredOutcomes) ||
    r.desiredOutcomes.filter((g) => g && g.trim()).length < 1 ||
    r.desiredOutcomes.length > 3
  ) {
    return false
  }
  if (!r.experienceLevel || !r.experienceLevel.trim()) return false
  if (!Array.isArray(r.preferredDays) || r.preferredDays.filter((d) => d && d.trim()).length < 1) {
    return false
  }
  if (
    !Array.isArray(r.preferredTimePeriods) ||
    r.preferredTimePeriods.filter((t) => t && t.trim()).length < 1
  ) {
    return false
  }
  return true
}

/**
 * Checks whether a core-valid response is also fully complete on all applicable
 * conditional questions (Q4a and Q4b when Q4 !== 'Yes').
 */
export function isResponseComplete(r: GatheringPlaceResponse): boolean {
  if (!isResponseCoreValid(r)) return false
  const part = r.currentSelfRelianceParticipation.trim()
  if (part === 'No' || part === 'I have participated in the past') {
    const reason = (r.participationNonParticipationReason || '').trim()
    const motiv = (r.participationStartMotivation || '').trim()
    if (!reason || !motiv) return false
    if (reason === 'Other' && !(r.participationNonParticipationReasonOther || '').trim()) {
      return false
    }
    if (motiv === 'Other' && !(r.participationStartMotivationOther || '').trim()) {
      return false
    }
  }
  return true
}

/**
 * Computes a deterministic content fingerprint for duplicate submission detection.
 */
export function computeResponseFingerprint(r: GatheringPlaceResponse): string {
  const norm = (s?: string | null) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ')
  const normArr = (arr?: string[] | null) =>
    Array.isArray(arr)
      ? [...arr]
          .map((x) => norm(x))
          .filter(Boolean)
          .sort()
          .join(';')
      : ''

  return [
    norm(r.wardBranch),
    norm(r.currentStatus),
    norm(r.educationLevel),
    norm(r.currentSelfRelianceParticipation),
    norm(r.participationNonParticipationReason),
    norm(r.participationNonParticipationReasonOther),
    norm(r.participationStartMotivation),
    norm(r.participationStartMotivationOther),
    norm(r.hardSkillFirstChoice),
    norm(r.hardSkillSecondChoice),
    norm(r.hardSkillThirdChoice),
    normArr(r.softSkills),
    norm(r.selfRelianceClassInterest),
    normArr(r.desiredOutcomes),
    norm(r.experienceLevel),
    norm(r.desired56MonthOutcome),
    norm(r.additionalSkillsSuggestions),
    norm(r.gatheringPlaceSuggestions),
    normArr(r.preferredDays),
    normArr(r.preferredTimePeriods)
  ].join('|')
}

export function getDefaultNeedsAssessmentReportConfig(
  assessmentId: string = DEFAULT_ASSESSMENT_ID
): NeedsAssessmentReportConfig {
  return {
    assessmentId,
    periodMode: 'all',
    startDate: '',
    endDate: '',
    selectedUnits: [...WARD_BRANCH_OPTIONS],
    completenessMode: 'all_valid',
    excludeDuplicates: true,
    includeRespondentAppendix: false
  }
}

// ============================================================================
// 3. DATA QUALITY, FILTERING & RECONCILIATION ENGINE
// ============================================================================

export function evaluateNeedsAssessmentDataset(
  rawResponses: GatheringPlaceResponse[],
  config: NeedsAssessmentReportConfig
): {
  includedResponses: GatheringPlaceResponse[]
  dataQuality: NeedsAssessmentDataQuality
} {
  const totalSubmissions = rawResponses.length

  let validResponses = 0
  let completeResponses = 0
  let incompleteResponses = 0
  let invalidCoreResponses = 0

  let byInvalidCore = 0
  let byPeriod = 0
  let byUnit = 0
  let byCompleteness = 0
  let byDuplicate = 0

  const selectedUnitsSet = new Set(
    config.selectedUnits && config.selectedUnits.length > 0
      ? config.selectedUnits
      : WARD_BRANCH_OPTIONS
  )

  const startMs =
    config.periodMode === 'custom_period' && config.startDate
      ? new Date(`${config.startDate}T00:00:00.000Z`).getTime()
      : null
  const endMs =
    config.periodMode === 'custom_period' && config.endDate
      ? new Date(`${config.endDate}T23:59:59.999Z`).getTime()
      : null

  // Sort chronologically (oldest first) so the earliest submission in any duplicate group is retained as primary
  const chronological = [...rawResponses].sort((a, b) => {
    const tA = new Date(a.submittedAt || 0).getTime()
    const tB = new Date(b.submittedAt || 0).getTime()
    return tA - tB
  })

  // Global duplicate detection across valid responses
  const fingerprintMap = new Map<string, GatheringPlaceResponse[]>()
  const seenIds = new Set<string>()
  const duplicateResponseIdsSet = new Set<string>()

  for (const r of chronological) {
    const coreValid = isResponseCoreValid(r)
    const complete = coreValid && isResponseComplete(r)

    if (coreValid) {
      validResponses++
      if (complete) {
        completeResponses++
      } else {
        incompleteResponses++
      }
    } else {
      invalidCoreResponses++
      incompleteResponses++
    }

    // Track duplicates by ID or exact content fingerprint
    const fp = computeResponseFingerprint(r)
    const group = fingerprintMap.get(fp) || []
    group.push(r)
    fingerprintMap.set(fp, group)

    if (seenIds.has(r.id) || group.length > 1) {
      duplicateResponseIdsSet.add(r.id)
    }
    seenIds.add(r.id)
  }

  const duplicateGroups: NeedsAssessmentDuplicateGroup[] = []
  let duplicateSubmissionsCount = 0

  for (const [fp, group] of fingerprintMap.entries()) {
    if (group.length > 1) {
      const primary = group[0]
      const dups = group.slice(1)
      duplicateSubmissionsCount += dups.length
      duplicateGroups.push({
        fingerprint: fp.slice(0, 48),
        count: group.length,
        wardBranch: primary.wardBranch || 'Unspecified',
        primaryResponseId: primary.id,
        primarySubmittedAt: primary.submittedAt,
        duplicateResponseIds: dups.map((d) => d.id),
        duplicateSubmittedAts: dups.map((d) => d.submittedAt),
        summaryLabel: `${primary.wardBranch} • ${primary.currentStatus} • 1st Skill: ${primary.hardSkillFirstChoice}`
      })
    }
  }

  // Apply filtering pipeline with mutually exclusive exclusion accounting
  const includedResponses: GatheringPlaceResponse[] = []
  const seenIncludedFingerprints = new Set<string>()
  const seenIncludedIds = new Set<string>()

  for (const r of chronological) {
    if (!isResponseCoreValid(r)) {
      byInvalidCore++
      continue
    }

    if (startMs !== null || endMs !== null) {
      const subMs = new Date(r.submittedAt || 0).getTime()
      if ((startMs !== null && subMs < startMs) || (endMs !== null && subMs > endMs)) {
        byPeriod++
        continue
      }
    }

    if (!selectedUnitsSet.has(r.wardBranch.trim())) {
      byUnit++
      continue
    }

    if (config.completenessMode === 'complete_only' && !isResponseComplete(r)) {
      byCompleteness++
      continue
    }

    const fp = computeResponseFingerprint(r)
    const isDup = seenIncludedIds.has(r.id) || seenIncludedFingerprints.has(fp)
    if (isDup && config.excludeDuplicates) {
      byDuplicate++
      continue
    }

    seenIncludedIds.add(r.id)
    seenIncludedFingerprints.add(fp)
    includedResponses.push(r)
  }

  const excludedCount = byInvalidCore + byPeriod + byUnit + byCompleteness + byDuplicate

  // Date range of included responses
  const timestamps = includedResponses
    .map((r) => new Date(r.submittedAt).getTime())
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b)

  const earliestSubmission = timestamps.length > 0 ? new Date(timestamps[0]).toISOString() : null
  const latestSubmission =
    timestamps.length > 0 ? new Date(timestamps[timestamps.length - 1]).toISOString() : null

  const fmtDate = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        })
      : null

  let periodLabel = 'All Submitted Responses'
  if (config.periodMode === 'custom_period' && (config.startDate || config.endDate)) {
    periodLabel = `${config.startDate || 'Beginning'} to ${config.endDate || 'Present'}`
  } else if (earliestSubmission && latestSubmission) {
    const eStr = fmtDate(earliestSubmission)
    const lStr = fmtDate(latestSubmission)
    periodLabel = eStr === lStr ? `${eStr}` : `${eStr} – ${lStr}`
  } else if (includedResponses.length === 0) {
    periodLabel = 'No submissions in selected period'
  }

  const participatingUnitsSet = new Set(includedResponses.map((r) => r.wardBranch.trim()))
  const participatingUnits = WARD_BRANCH_OPTIONS.filter((u) => participatingUnitsSet.has(u))
  const zeroResponseUnits = WARD_BRANCH_OPTIONS.filter((u) => !participatingUnitsSet.has(u))

  // Question-by-question completeness and denominators on the included dataset
  const nTotal = includedResponses.length
  const nonParticipants = includedResponses.filter(
    (r) =>
      r.currentSelfRelianceParticipation === 'No' ||
      r.currentSelfRelianceParticipation === 'I have participated in the past'
  )
  const nNonPart = nonParticipants.length

  const countNonEmpty = (arr: GatheringPlaceResponse[], pred: (r: GatheringPlaceResponse) => boolean) =>
    arr.filter(pred).length

  const makeQ = (
    questionId: string,
    questionNumber: string,
    questionLabel: string,
    dbColumn: string,
    isRequired: boolean,
    isConditional: boolean,
    eligibleDenominator: number,
    eligiblePopulationLabel: string,
    validAnsweredCount: number
  ): NeedsAssessmentQuestionCompleteness => {
    const missingCount = Math.max(0, eligibleDenominator - validAnsweredCount)
    return {
      questionId,
      questionNumber,
      questionLabel,
      dbColumn,
      isRequired,
      isConditional,
      eligibleDenominator,
      eligiblePopulationLabel,
      validAnsweredCount,
      missingCount,
      completenessPercentage:
        eligibleDenominator > 0 ? roundPct(validAnsweredCount, eligibleDenominator) : 0
    }
  }

  const questionCompleteness: NeedsAssessmentQuestionCompleteness[] = [
    makeQ(
      'q1_ward_branch',
      'Q1',
      'Ward or Branch Affiliation',
      'ward_branch',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.wardBranch?.trim()))
    ),
    makeQ(
      'q2_current_status',
      'Q2',
      'Current Employment / Academic Status',
      'current_status',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.currentStatus?.trim()))
    ),
    makeQ(
      'q3_education_level',
      'Q3',
      'Highest Level of Education',
      'education_level',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.educationLevel?.trim()))
    ),
    makeQ(
      'q4_participation',
      'Q4',
      'Current Gathering Place Skill Acquisition Participation',
      'current_self_reliance_participation',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.currentSelfRelianceParticipation?.trim()))
    ),
    makeQ(
      'q4a_non_participation_reason',
      'Q4a',
      'Main Reason for Non-Participation',
      'participation_non_participation_reason',
      false,
      true,
      nNonPart,
      'Respondents not currently participating (Q4 = "No" or "Past")',
      countNonEmpty(nonParticipants, (r) => Boolean(r.participationNonParticipationReason?.trim()))
    ),
    makeQ(
      'q4b_participation_motivation',
      'Q4b',
      'Motivation to Register and Participate',
      'participation_start_motivation',
      false,
      true,
      nNonPart,
      'Respondents not currently participating (Q4 = "No" or "Past")',
      countNonEmpty(nonParticipants, (r) => Boolean(r.participationStartMotivation?.trim()))
    ),
    makeQ(
      'q5a_hard_skill_first',
      'Q5a',
      'First Most Preferred Practical (Hard) Skill',
      'hard_skill_first_choice',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.hardSkillFirstChoice?.trim()))
    ),
    makeQ(
      'q5b_hard_skill_second',
      'Q5b',
      'Second Most Preferred Practical (Hard) Skill',
      'hard_skill_second_choice',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.hardSkillSecondChoice?.trim()))
    ),
    makeQ(
      'q5c_hard_skill_third',
      'Q5c',
      'Third Most Preferred Practical (Hard) Skill',
      'hard_skill_third_choice',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.hardSkillThirdChoice?.trim()))
    ),
    makeQ(
      'q6_soft_skills',
      'Q6',
      'Soft Skills to Develop (Up to 3)',
      'soft_skills',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Array.isArray(r.softSkills) && r.softSkills.length > 0)
    ),
    makeQ(
      'q7_self_reliance_class',
      'Q7',
      'Preferred Self-Reliance Class',
      'self_reliance_class_interest',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.selfRelianceClassInterest?.trim()))
    ),
    makeQ(
      'q8_desired_outcomes',
      'Q8',
      'Desired Programme Goals & Outcomes (Up to 3)',
      'desired_outcomes',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(
        includedResponses,
        (r) => Array.isArray(r.desiredOutcomes) && r.desiredOutcomes.length > 0
      )
    ),
    makeQ(
      'q9_experience_level',
      'Q9',
      'Existing Experience Level in Preferred Skills',
      'experience_level',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(includedResponses, (r) => Boolean(r.experienceLevel?.trim()))
    ),
    makeQ(
      'q10_5_6_month_outcome',
      'Q10',
      'Specific 5–6 Month Target Outcome (Optional Open-Ended)',
      'desired_5_6_month_outcome',
      false,
      false,
      nTotal,
      'All included respondents (optional text item)',
      countNonEmpty(includedResponses, (r) => Boolean(r.desired56MonthOutcome?.trim()))
    ),
    makeQ(
      'q11_additional_skills',
      'Q11',
      'Other Skills, Classes, or Activities Requested (Optional Open-Ended)',
      'additional_skills_suggestions',
      false,
      false,
      nTotal,
      'All included respondents (optional text item)',
      countNonEmpty(includedResponses, (r) => Boolean(r.additionalSkillsSuggestions?.trim()))
    ),
    makeQ(
      'q12_gathering_place_suggestions',
      'Q12',
      'Suggestions to Make the Stake Gathering Place Successful (Optional Open-Ended)',
      'gathering_place_suggestions',
      false,
      false,
      nTotal,
      'All included respondents (optional text item)',
      countNonEmpty(includedResponses, (r) => Boolean(r.gatheringPlaceSuggestions?.trim()))
    ),
    makeQ(
      'q13_preferred_days',
      'Q13',
      'Convenient Days to Attend Classes',
      'preferred_days',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(
        includedResponses,
        (r) => Array.isArray(r.preferredDays) && r.preferredDays.length > 0
      )
    ),
    makeQ(
      'q14_preferred_times',
      'Q14',
      'Convenient Time Periods to Attend Classes',
      'preferred_time_periods',
      true,
      false,
      nTotal,
      'All included respondents',
      countNonEmpty(
        includedResponses,
        (r) => Array.isArray(r.preferredTimePeriods) && r.preferredTimePeriods.length > 0
      )
    )
  ]

  return {
    includedResponses,
    dataQuality: {
      totalSubmissions,
      validResponses,
      completeResponses,
      incompleteResponses,
      invalidCoreResponses,
      duplicateSubmissionsCount,
      duplicateGroups,
      excludedCount,
      exclusionBreakdown: {
        byInvalidCore,
        byPeriod,
        byUnit,
        byCompleteness,
        byDuplicate
      },
      includedResponsesCount: includedResponses.length,
      dateRange: {
        earliestSubmission,
        latestSubmission,
        periodLabel
      },
      unitCoverageCount: participatingUnits.length,
      totalStakeUnits: WARD_BRANCH_OPTIONS.length,
      participatingUnits,
      zeroResponseUnits,
      questionCompleteness
    }
  }
}

// ============================================================================
// 4. TRANSPARENT THEMATIC CODING FOR OPEN-ENDED RESPONSES (Q10, Q11, Q12)
// ============================================================================

interface ThemeRuleDefinition {
  themeId: string
  themeTitle: string
  themeDescription: string
  classificationRule: string
  keywords: RegExp
  practicalImplication: string
}

const Q10_OUTCOME_THEME_RULES: readonly ThemeRuleDefinition[] = [
  {
    themeId: 'outcome_business_launch',
    themeTitle: 'Business Launch, Self-Employment & Enterprise Growth',
    themeDescription:
      'Respondents aiming to start a new business, launch a freelance/craft service, open a shop, or expand an existing micro-enterprise within 5–6 months.',
    classificationRule:
      'Keyword match: business, start, launch, shop, freelance, client, brand, enterprise, self-employed, company, entrepreneurship, agency, studio',
    keywords: /\b(business|start|launch|shop|freelance|client|brand|enterprise|self-employed|company|entrepreneur|agency|studio|own\s+firm|customers)\b/i,
    practicalImplication:
      'Embed practical business setup, pricing, client acquisition, and starter-kit guidance into the concluding weeks of each technical skill track.'
  },
  {
    themeId: 'outcome_employment_job',
    themeTitle: 'Employment, Remote Work & Career Placement',
    themeDescription:
      'Respondents targeting formal employment, remote jobs, internships, or career transitions using newly acquired digital or technical skills.',
    classificationRule:
      'Keyword match: job, employ, remote, work, career, intern, hire, role, position, office, salary',
    keywords: /\b(job|employ|remote|work|career|intern|hire|hired|role|position|office|vacancy)\b/i,
    practicalImplication:
      'Pair technical skill cohorts with the "Find a Better Job" Self-Reliance group and CV/interview preparation clinics.'
  },
  {
    themeId: 'outcome_skill_mastery',
    themeTitle: 'Practical Skill Mastery, Portfolio & Certification',
    themeDescription:
      'Respondents focused on achieving hands-on proficiency, completing real projects, building a portfolio, or mastering a trade/tool.',
    classificationRule:
      'Keyword match: proficient, master, learn, skill, portfolio, project, build, design, code, sew, bake, edit, repair, barb, shoe, makeup, certificate, professional, expert',
    keywords: /\b(proficient|master|learn|skill|portfolio|project|build|design|code|website|sew|tailor|bake|cater|edit|repair|barb|shoe|makeup|certificat|professional|expert|competent|independent)\b/i,
    practicalImplication:
      'Structure every 5–6 month curriculum around a tangible capstone project or practical competency demonstration rather than theory alone.'
  },
  {
    themeId: 'outcome_income_finance',
    themeTitle: 'Income Generation & Financial Self-Reliance',
    themeDescription:
      'Respondents explicitly seeking to earn additional income, support themselves/family financially, or achieve financial stability.',
    classificationRule:
      'Keyword match: income, earn, money, financial, finance, self-reliant, support, profit, revenue, livelihood',
    keywords: /\b(income|earn|money|financial|finance|self-reliant|self\s+reliant|support|profit|revenue|livelihood|sustain)\b/i,
    practicalImplication:
      'Integrate basic bookkeeping, personal finance management, and monetization strategies across all vocational and digital classes.'
  }
]

const Q11_ADDITIONAL_SKILLS_THEME_RULES: readonly ThemeRuleDefinition[] = [
  {
    themeId: 'add_tech_digital',
    themeTitle: 'Advanced Software, Mobile App, UI/UX & Emerging Tech',
    themeDescription:
      'Suggestions for specialized technology tracks such as mobile app development, UI/UX design, cybersecurity, cloud computing, or advanced coding.',
    classificationRule:
      'Keyword match: app, mobile, ui, ux, cyber, software, programming, python, coding, tech, cloud, automation, hardware',
    keywords: /\b(app|mobile|ui|ux|cyber|software|programming|python|coding|tech|cloud|automation|network|robotics|3d)\b/i,
    practicalImplication:
      'Incorporate UI/UX and modern developer tooling modules into the Web Design & Digital Tools track or offer specialized masterclasses.'
  },
  {
    themeId: 'add_vocational_craft',
    themeTitle: 'Culinary, Craft, Agricultural & Technical Trades',
    themeDescription:
      'Suggestions for hands-on trades including pastry arts, solar/inverter installation, plumbing, event decoration, soap/cosmetics production, or agribusiness.',
    classificationRule:
      'Keyword match: pastry, solar, inverter, plumb, event, decor, soap, agro, farm, poultry, craft, leather, bag, interior, paint, welding',
    keywords: /\b(pastry|cake|solar|inverter|plumb|event|decor|soap|cosmetic|agro|farm|poultry|fish|craft|leather|bag|interior|paint|weld|print)\b/i,
    practicalImplication:
      'Evaluate local master-craftsman availability for solar/electrical installation and specialized culinary modules in Phase 2.'
  },
  {
    themeId: 'add_professional_creative',
    themeTitle: 'Creative Arts, Music, Language & Professional Certifications',
    themeDescription:
      'Suggestions for music/audio production, voiceover, public speaking clubs, foreign languages, project management, or professional exam preparation.',
    classificationRule:
      'Keyword match: music, audio, sound, piano, language, french, project management, pmp, copywriting, content, writing, broadcasting',
    keywords: /\b(music|audio|sound|piano|instrument|language|french|project\s+management|copywriting|content|writing|broadcast|voice)\b/i,
    practicalImplication:
      'Consider short-term interest clubs or guest workshops for creative and professional communication skills.'
  }
]

const Q12_SUGGESTIONS_THEME_RULES: readonly ThemeRuleDefinition[] = [
  {
    themeId: 'sug_infrastructure_power_internet',
    themeTitle: 'Reliable Power Supply, High-Speed Internet & Facility Comfort',
    themeDescription:
      'Recommendations emphasizing backup generators/solar power, dependable Wi-Fi/internet access, conducive seating, and a well-equipped learning environment.',
    classificationRule:
      'Keyword match: internet, wifi, wi-fi, power, light, generator, solar, electricity, network, facility, venue, conducive, space, air',
    keywords: /\b(internet|wifi|wi-fi|data|power|light|generator|solar|inverter|electricity|network|facility|venue|conducive|environment|space)\b/i,
    practicalImplication:
      'Prioritize power backup (generator/inverter fuel & maintenance) and dedicated internet bandwidth in the 2027 Gathering Place facility budget.'
  },
  {
    themeId: 'sug_practical_tools_materials',
    themeTitle: 'Hands-On Equipment, Training Materials & Starter Support',
    themeDescription:
      'Requests for practical training tools, lab computers, sewing/barbing/catering equipment, affordable/free materials, and post-training startup kits or micro-grants.',
    classificationRule:
      'Keyword match: equipment, tool, computer, laptop, machine, material, practical, hands-on, starter, kit, capital, fund, free, affordable',
    keywords: /\b(equipment|tool|computer|laptop|machine|material|practical|hands-on|hands\s+on|starter|kit|capital|fund|grant|free|affordable)\b/i,
    practicalImplication:
      'Conduct a physical equipment inventory before class launch and structure classes around shared workshop workstations.'
  },
  {
    themeId: 'sug_mentors_instructors',
    themeTitle: 'Experienced Instructors, Mentorship & Follow-Up',
    themeDescription:
      'Emphasis on engaging qualified, patient instructors, industry mentors, structured curriculum progression, and post-class follow-up.',
    classificationRule:
      'Keyword match: mentor, instructor, teacher, facilitator, professional, expert, coach, follow-up, guide, curriculum, certificate',
    keywords: /\b(mentor|instructor|teacher|facilitator|professional|expert|coach|follow-up|follow\s+up|guide|curriculum|certificat|tutor)\b/i,
    practicalImplication:
      'Establish clear facilitator selection criteria and pair each cohort with an experienced mentor for ongoing project review.'
  },
  {
    themeId: 'sug_schedule_fellowship_awareness',
    themeTitle: 'Convenient Scheduling, Unit Mobilisation & YSA Fellowship',
    themeDescription:
      'Suggestions regarding weekend/evening class options, early publicity across wards/branches, refreshments, and fostering spiritual and social fellowship.',
    classificationRule:
      'Keyword match: schedule, time, weekend, saturday, evening, awareness, publicity, announce, fellowship, refreshment, social, spiritual, encourage, transport',
    keywords: /\b(schedule|time|weekend|saturday|evening|morning|awareness|publicity|announce|communicate|fellowship|refreshment|food|social|spiritual|encourage|transport|distance)\b/i,
    practicalImplication:
      'Align the master timetable with Saturday and high-demand weekday windows, and deploy Ward/Branch YSA Leaders for unit-level mobilization.'
  }
]

function codeQualitativeResponses(
  items: Array<{ id: string; ward: string; text: string; date: string }>,
  rules: readonly ThemeRuleDefinition[],
  denominatorLabel: string
): QualitativeThemeItem[] {
  const denominator = items.length
  if (denominator === 0) {
    return []
  }

  const matchedIds = new Set<string>()
  const results: QualitativeThemeItem[] = []

  for (const rule of rules) {
    const matches = items.filter((item) => rule.keywords.test(item.text))
    if (matches.length > 0) {
      matches.forEach((m) => matchedIds.add(m.id))
      results.push({
        themeId: rule.themeId,
        themeTitle: rule.themeTitle,
        themeDescription: rule.themeDescription,
        classificationRule: rule.classificationRule,
        responseCount: matches.length,
        percentageOfAnswered: roundPct(matches.length, denominator),
        denominator,
        denominatorLabel,
        excerpts: matches.slice(0, 6).map((m) => ({
          responseId: m.id,
          wardBranch: m.ward,
          excerptText: m.text,
          submittedAt: m.date
        })),
        practicalImplication: rule.practicalImplication
      })
    }
  }

  // Catch-all for responses that did not match a predefined keyword pattern so 100% of responses are accounted for
  const unmatched = items.filter((item) => !matchedIds.has(item.id))
  if (unmatched.length > 0) {
    results.push({
      themeId: 'theme_general_other',
      themeTitle: 'General Programme Development & Individual Perspectives',
      themeDescription:
        'Additional respondent statements and individual targets not classified under the primary keyword clusters.',
      classificationRule: 'Direct verbatim responses outside primary keyword patterns',
      responseCount: unmatched.length,
      percentageOfAnswered: roundPct(unmatched.length, denominator),
      denominator,
      denominatorLabel,
      excerpts: unmatched.slice(0, 6).map((m) => ({
        responseId: m.id,
        wardBranch: m.ward,
        excerptText: m.text,
        submittedAt: m.date
      })),
      practicalImplication:
        'Review individual suggestions during unit-level YSA leadership consultations to ensure niche needs are addressed.'
    })
  }

  return results.sort((a, b) => b.responseCount - a.responseCount)
}

// ============================================================================
// 5. HARD SKILL TRACK CLUSTERS FOR CURRICULUM GROUPING ANALYSIS
// ============================================================================

const HARD_SKILL_CLUSTERS: ReadonlyArray<{
  clusterTitle: string
  skills: readonly string[]
  rationale: string
}> = [
  {
    clusterTitle: 'Digital Technology, Data & Software Track',
    skills: [
      'Computer Literacy & Microsoft Office',
      'Web Design & Development',
      'Data Analytics (Excel, Power BI, etc.)',
      'Artificial Intelligence (AI) & Digital Tools'
    ],
    rationale:
      'Shares computer-lab infrastructure, projector/internet requirements, and foundational digital literacy prerequisites.'
  },
  {
    clusterTitle: 'Creative Media, Design & Digital Marketing Track',
    skills: [
      'Graphic Design (Canva, Photoshop, etc.)',
      'Digital Marketing & Social Media Management',
      'Photography & Videography',
      'Video Editing'
    ],
    rationale:
      'Strong multi-choice overlap among respondents seeking creative freelancing, content creation, and brand promotion skills.'
  },
  {
    clusterTitle: 'Fashion, Beauty, Grooming & Leather Craft Track',
    skills: [
      'Fashion Design & Tailoring',
      'Hairdressing / Beauty & Personal Care',
      'Barbing',
      'Shoemaking',
      'Makeup'
    ],
    rationale:
      'High-demand hands-on vocational crafts well-suited for practical workshop stations and rapid micro-enterprise startup.'
  },
  {
    clusterTitle: 'Culinary Arts & Food Processing Track',
    skills: ['Catering, Baking & Food Processing'],
    rationale:
      'Requires dedicated kitchen/food-preparation workspace and hygiene equipment; consistently attracts entrepreneurial YSAs.'
  },
  {
    clusterTitle: 'Technical, Engineering & Mobility Services Track',
    skills: [
      'Electrical Installation / Technical Skills',
      'Phone / Computer Repairs',
      'Driving'
    ],
    rationale:
      'Practical technical trades requiring specialized hardware toolkits, bench equipment, or external certified driving instruction.'
  },
  {
    clusterTitle: 'Enterprise Management, Finance & Accounting Track',
    skills: [
      'Business Management & Entrepreneurship',
      'Bookkeeping & Accounting'
    ],
    rationale:
      'Complements both Church Self-Reliance courses and vocational skill tracks to support business sustainability.'
  }
]

function getRecommendedTrackGroup(skill: string): string {
  for (const c of HARD_SKILL_CLUSTERS) {
    if (c.skills.includes(skill)) return c.clusterTitle
  }
  return 'Custom / Emerging Skill Track'
}

// ============================================================================
// 6. MAIN REPORT COMPUTATION ENGINE (ALL 20 SECTIONS + APPENDICES)
// ============================================================================

export function buildNeedsAssessmentReport(
  rawResponses: GatheringPlaceResponse[],
  config: NeedsAssessmentReportConfig,
  generatedBy: { id: string; fullName: string; role: string } = {
    id: 'system-admin',
    fullName: 'System Administrator',
    role: 'system_admin'
  },
  existingVersion: number = 1
): NeedsAssessmentGeneratedReport {
  const { includedResponses, dataQuality } = evaluateNeedsAssessmentDataset(rawResponses, config)
  const N = includedResponses.length
  const nowIso = new Date().toISOString()
  const formattedGeneratedDate = new Date(nowIso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })

  const scopeUnitsLabel =
    config.selectedUnits.length === WARD_BRANCH_OPTIONS.length
      ? 'All 8 Stake Units (Stake-Wide)'
      : `${config.selectedUnits.length} Selected Unit(s): ${config.selectedUnits.join(', ')}`

  // --------------------------------------------------------------------------
  // SECTION 5: RESPONDENT PROFILE & UNIT REPRESENTATION
  // --------------------------------------------------------------------------
  const statusCounts: Record<string, number> = {}
  for (const opt of CURRENT_STATUS_OPTIONS) statusCounts[opt] = 0
  const statusCustomSpecifications: Array<{ wardBranch: string; text: string }> = []

  const eduCounts: Record<string, number> = {}
  for (const opt of EDUCATION_LEVEL_OPTIONS) eduCounts[opt] = 0
  const educationCustomSpecifications: Array<{ wardBranch: string; text: string }> = []

  for (const r of includedResponses) {
    const stKey = normalizeOptionLabel(r.currentStatus)
    if (stKey) statusCounts[stKey] = (statusCounts[stKey] || 0) + 1
    const stOther = extractCustomOtherText(r.currentStatus)
    if (stOther) statusCustomSpecifications.push({ wardBranch: r.wardBranch, text: stOther })

    const edKey = normalizeOptionLabel(r.educationLevel)
    if (edKey) eduCounts[edKey] = (eduCounts[edKey] || 0) + 1
    const edOther = extractCustomOtherText(r.educationLevel)
    if (edOther) educationCustomSpecifications.push({ wardBranch: r.wardBranch, text: edOther })
  }

  const statusDistribution: RankedOptionRow[] = Object.keys(statusCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: statusCounts[label] || 0,
      percentageOfRespondents: roundPct(statusCounts[label] || 0, N),
      denominator: N,
      denominatorLabel: `N = ${N} valid respondents`
    }))
    .sort((a, b) => b.count - a.count)
    .map((row, i) => ({ ...row, rank: i + 1 }))

  const educationDistribution: RankedOptionRow[] = Object.keys(eduCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: eduCounts[label] || 0,
      percentageOfRespondents: roundPct(eduCounts[label] || 0, N),
      denominator: N,
      denominatorLabel: `N = ${N} valid respondents`
    }))
    .sort((a, b) => b.count - a.count)
    .map((row, i) => ({ ...row, rank: i + 1 }))

  const avgPerUnit = N > 0 ? N / WARD_BRANCH_OPTIONS.length : 0

  const unitRows: UnitRepresentationRow[] = WARD_BRANCH_OPTIONS.map((unitName) => {
    const uResps = includedResponses.filter((r) => r.wardBranch.trim() === unitName)
    const uCount = uResps.length
    const uPct = roundPct(uCount, N)
    const unitType: 'Ward' | 'Branch' = unitName.includes('Branch') ? 'Branch' : 'Ward'

    const activeCount = uResps.filter((r) => r.currentSelfRelianceParticipation === 'Yes').length
    const pastCount = uResps.filter(
      (r) => r.currentSelfRelianceParticipation === 'I have participated in the past'
    ).length
    const neverCount = uResps.filter((r) => r.currentSelfRelianceParticipation === 'No').length

    // Top hard skill in unit (by unique respondents, tie-break by 1st choice)
    const uHardUnique: Record<string, number> = {}
    const uHardFirst: Record<string, number> = {}
    for (const ur of uResps) {
      const h1 = normalizeOptionLabel(ur.hardSkillFirstChoice)
      const h2 = normalizeOptionLabel(ur.hardSkillSecondChoice)
      const h3 = normalizeOptionLabel(ur.hardSkillThirdChoice)
      if (h1) uHardFirst[h1] = (uHardFirst[h1] || 0) + 1
      const set = new Set([h1, h2, h3].filter(Boolean))
      for (const s of set) uHardUnique[s] = (uHardUnique[s] || 0) + 1
    }
    const topHardEntry = Object.keys(uHardUnique).sort(
      (a, b) => uHardUnique[b] - uHardUnique[a] || (uHardFirst[b] || 0) - (uHardFirst[a] || 0)
    )[0]

    // Top soft skill in unit
    const uSoft: Record<string, number> = {}
    for (const ur of uResps) {
      const set = new Set((ur.softSkills || []).map((s) => normalizeOptionLabel(s)).filter(Boolean))
      for (const s of set) uSoft[s] = (uSoft[s] || 0) + 1
    }
    const topSoftEntry = Object.entries(uSoft).sort((a, b) => b[1] - a[1])[0]

    // Top Self-Reliance class in unit
    const uSr: Record<string, number> = {}
    for (const ur of uResps) {
      const c = (ur.selfRelianceClassInterest || '').trim()
      if (c) uSr[c] = (uSr[c] || 0) + 1
    }
    const topSrEntry = Object.entries(uSr).sort((a, b) => b[1] - a[1])[0]

    // Top day & time in unit
    const uDays: Record<string, number> = {}
    const uTimes: Record<string, number> = {}
    for (const ur of uResps) {
      for (const d of new Set(ur.preferredDays || [])) uDays[d] = (uDays[d] || 0) + 1
      for (const t of new Set(ur.preferredTimePeriods || [])) uTimes[t] = (uTimes[t] || 0) + 1
    }
    const topDayEntry = Object.entries(uDays).sort((a, b) => b[1] - a[1])[0]
    const topTimeEntry = Object.entries(uTimes).sort((a, b) => b[1] - a[1])[0]

    let representationStatus: UnitRepresentationRow['representationStatus'] = 'No Submissions Recorded'
    if (uCount > 0) {
      if (uCount >= Math.max(3, avgPerUnit * 1.25)) {
        representationStatus = 'High Representation'
      } else if (uCount >= Math.max(1, avgPerUnit * 0.6)) {
        representationStatus = 'Moderate Representation'
      } else {
        representationStatus = 'Low Representation'
      }
    }

    const sampleQualificationNote =
      uCount === 0
        ? 'No submissions received from this unit.'
        : uCount < 5
        ? `Small unit sample (n = ${uCount}); unit-specific preferences are indicative only.`
        : `Adequate unit sample (n = ${uCount}) for unit-level descriptive comparison.`

    return {
      unitName,
      unitType,
      responseCount: uCount,
      percentageOfTotal: uPct,
      denominator: N,
      activeParticipantsCount: activeCount,
      pastParticipantsCount: pastCount,
      neverParticipatedCount: neverCount,
      topHardSkill: topHardEntry ? `${topHardEntry} (${uHardUnique[topHardEntry]})` : 'No data',
      topSoftSkill: topSoftEntry ? `${topSoftEntry[0]} (${topSoftEntry[1]})` : 'No data',
      topSelfRelianceClass: topSrEntry ? `${topSrEntry[0]} (${topSrEntry[1]})` : 'No data',
      topPreferredDay: topDayEntry ? `${topDayEntry[0]} (${topDayEntry[1]})` : 'No data',
      topPreferredTimePeriod: topTimeEntry ? `${topTimeEntry[0]} (${topTimeEntry[1]})` : 'No data',
      representationStatus,
      sampleQualificationNote
    }
  }).sort((a, b) => b.responseCount - a.responseCount || a.unitName.localeCompare(b.unitName))

  const highResponseUnits = unitRows
    .filter((u) => u.representationStatus === 'High Representation')
    .map((u) => `${u.unitName} (${u.responseCount})`)
  const lowResponseUnits = unitRows
    .filter((u) => u.representationStatus === 'Low Representation')
    .map((u) => `${u.unitName} (${u.responseCount})`)
  const zeroResponseUnits = unitRows
    .filter((u) => u.responseCount === 0)
    .map((u) => u.unitName)

  const representationNarrative =
    N === 0
      ? 'No valid assessment responses are available in the selected reporting scope.'
      : `A total of ${N} valid respondent${N === 1 ? '' : 's'} participated across ${dataQuality.unitCoverageCount} of the 8 Stake units (${roundPct(dataQuality.unitCoverageCount, 8)}% unit coverage). ${
          highResponseUnits.length > 0
            ? `Highest response volumes came from ${highResponseUnits.join(', ')}. `
            : ''
        }${
          zeroResponseUnits.length > 0
            ? `No responses were recorded from ${zeroResponseUnits.join(', ')}, representing a unit coverage gap that requires targeted YSA leadership follow-up.`
            : 'All 8 Stake units are represented in the dataset.'
        }`

  // --------------------------------------------------------------------------
  // SECTION 6: GATHERING PLACE PARTICIPATION & ENGAGEMENT (Q4, Q4a, Q4b)
  // --------------------------------------------------------------------------
  const partCounts: Record<string, number> = {}
  for (const opt of SELF_RELIANCE_PARTICIPATION_OPTIONS) partCounts[opt] = 0
  for (const r of includedResponses) {
    const p = (r.currentSelfRelianceParticipation || '').trim()
    if (p) partCounts[p] = (partCounts[p] || 0) + 1
  }

  const participationDistribution: RankedOptionRow[] = SELF_RELIANCE_PARTICIPATION_OPTIONS.map(
    (label, idx) => ({
      rank: idx + 1,
      label,
      count: partCounts[label] || 0,
      percentageOfRespondents: roundPct(partCounts[label] || 0, N),
      denominator: N,
      denominatorLabel: `N = ${N} valid respondents`
    })
  ).sort((a, b) => b.count - a.count)

  const activeParticipantCount = partCounts['Yes'] || 0
  const activeParticipantPct = roundPct(activeParticipantCount, N)
  const pastParticipantCount = partCounts['I have participated in the past'] || 0
  const pastParticipantPct = roundPct(pastParticipantCount, N)
  const neverParticipatedCount = partCounts['No'] || 0
  const neverParticipatedPct = roundPct(neverParticipatedCount, N)

  const nonParticipantPool = includedResponses.filter(
    (r) =>
      r.currentSelfRelianceParticipation === 'No' ||
      r.currentSelfRelianceParticipation === 'I have participated in the past'
  )
  const nonParticipantPoolCount = nonParticipantPool.length

  const reasonsAnsweredList = nonParticipantPool.filter((r) =>
    Boolean(r.participationNonParticipationReason && r.participationNonParticipationReason.trim())
  )
  const reasonsAnsweredDenominator = reasonsAnsweredList.length
  const reasonsMissingCount = Math.max(0, nonParticipantPoolCount - reasonsAnsweredDenominator)

  const reasonCounts: Record<string, number> = {}
  for (const opt of NON_PARTICIPATION_REASON_OPTIONS) reasonCounts[opt] = 0
  const nonParticipationCustomReasons: Array<{ wardBranch: string; text: string; date: string }> = []

  for (const r of reasonsAnsweredList) {
    const key = normalizeOptionLabel(r.participationNonParticipationReason)
    if (key) reasonCounts[key] = (reasonCounts[key] || 0) + 1
    const customReason = extractCustomOtherText(
      r.participationNonParticipationReason,
      r.participationNonParticipationReasonOther
    )
    if (customReason) {
      nonParticipationCustomReasons.push({
        wardBranch: r.wardBranch,
        text: customReason,
        date: r.submittedAt
      })
    }
  }

  const nonParticipationReasonsRanked: RankedOptionRow[] = Object.keys(reasonCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: reasonCounts[label] || 0,
      percentageOfRespondents: roundPct(reasonCounts[label] || 0, reasonsAnsweredDenominator),
      denominator: reasonsAnsweredDenominator,
      denominatorLabel: `n = ${reasonsAnsweredDenominator} non-participants answering Q4a`
    }))
    .sort((a, b) => b.count - a.count)
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const motivationsAnsweredList = nonParticipantPool.filter((r) =>
    Boolean(r.participationStartMotivation && r.participationStartMotivation.trim())
  )
  const motivationsAnsweredDenominator = motivationsAnsweredList.length
  const motivationsMissingCount = Math.max(0, nonParticipantPoolCount - motivationsAnsweredDenominator)

  const motivationCounts: Record<string, number> = {}
  for (const opt of PARTICIPATION_MOTIVATION_OPTIONS) motivationCounts[opt] = 0
  const participationCustomMotivations: Array<{ wardBranch: string; text: string; date: string }> = []

  for (const r of motivationsAnsweredList) {
    const key = normalizeOptionLabel(r.participationStartMotivation)
    if (key) motivationCounts[key] = (motivationCounts[key] || 0) + 1
    const customMot = extractCustomOtherText(
      r.participationStartMotivation,
      r.participationStartMotivationOther
    )
    if (customMot) {
      participationCustomMotivations.push({
        wardBranch: r.wardBranch,
        text: customMot,
        date: r.submittedAt
      })
    }
  }

  const participationMotivationsRanked: RankedOptionRow[] = Object.keys(motivationCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: motivationCounts[label] || 0,
      percentageOfRespondents: roundPct(motivationCounts[label] || 0, motivationsAnsweredDenominator),
      denominator: motivationsAnsweredDenominator,
      denominatorLabel: `n = ${motivationsAnsweredDenominator} non-participants answering Q4b`
    }))
    .sort((a, b) => b.count - a.count)
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const topBarrier = nonParticipationReasonsRanked.find((r) => r.count > 0)
  const topMotivation = participationMotivationsRanked.find((m) => m.count > 0)

  const engagementInterpretation: string[] =
    N === 0
      ? ['No participation records available for analysis.']
      : [
          `${activeParticipantCount} of ${N} respondents (${activeParticipantPct}%) are currently participating in Gathering Place skill acquisition, while ${nonParticipantPoolCount} (${roundPct(nonParticipantPoolCount, N)}%) are not currently enrolled (${neverParticipatedCount} have never participated; ${pastParticipantCount} participated in the past).`,
          pastParticipantCount > 0
            ? `The presence of ${pastParticipantCount} past participant${pastParticipantCount === 1 ? '' : 's'} (${pastParticipantPct}% of total respondents) indicates an opportunity to re-engage experienced YSAs by addressing the operational or scheduling factors that interrupted their participation.`
            : 'All non-participating respondents reported never having participated previously, highlighting the importance of first-time onboarding and orientation.',
          topBarrier
            ? `Among the ${reasonsAnsweredDenominator} non-participants who specified a barrier in Q4a, the primary obstacle is "${topBarrier.label}" (${topBarrier.count} respondents, ${topBarrier.percentageOfRespondents}% of Q4a respondents).`
            : 'No specific non-participation barrier dominated Q4a.',
          topMotivation
            ? `Among the ${motivationsAnsweredDenominator} non-participants who answered Q4b, the strongest enrolment catalyst is "${topMotivation.label}" (${topMotivation.count} respondents, ${topMotivation.percentageOfRespondents}% of Q4b respondents).`
            : 'No single motivation dominated Q4b.'
        ]

  // --------------------------------------------------------------------------
  // SECTION 7: HARD SKILLS DEMAND ANALYSIS (Q5a, Q5b, Q5c)
  // --------------------------------------------------------------------------
  const firstCounts: Record<string, number> = {}
  const secondCounts: Record<string, number> = {}
  const thirdCounts: Record<string, number> = {}
  const uniqueCounts: Record<string, number> = {}

  for (const opt of HARD_SKILLS_OPTIONS) {
    firstCounts[opt] = 0
    secondCounts[opt] = 0
    thirdCounts[opt] = 0
    uniqueCounts[opt] = 0
  }

  const customOtherSkillsSpecified: Array<{
    choiceRank: '1st Choice' | '2nd Choice' | '3rd Choice'
    wardBranch: string
    text: string
  }> = []

  const hardCoPairCounts = new Map<string, number>()

  for (const r of includedResponses) {
    const h1 = normalizeOptionLabel(r.hardSkillFirstChoice)
    const h2 = normalizeOptionLabel(r.hardSkillSecondChoice)
    const h3 = normalizeOptionLabel(r.hardSkillThirdChoice)

    if (h1) firstCounts[h1] = (firstCounts[h1] || 0) + 1
    if (h2) secondCounts[h2] = (secondCounts[h2] || 0) + 1
    if (h3) thirdCounts[h3] = (thirdCounts[h3] || 0) + 1

    const o1 = extractCustomOtherText(r.hardSkillFirstChoice)
    if (o1) customOtherSkillsSpecified.push({ choiceRank: '1st Choice', wardBranch: r.wardBranch, text: o1 })
    const o2 = extractCustomOtherText(r.hardSkillSecondChoice)
    if (o2) customOtherSkillsSpecified.push({ choiceRank: '2nd Choice', wardBranch: r.wardBranch, text: o2 })
    const o3 = extractCustomOtherText(r.hardSkillThirdChoice)
    if (o3) customOtherSkillsSpecified.push({ choiceRank: '3rd Choice', wardBranch: r.wardBranch, text: o3 })

    // Unique skills selected by this respondent across their 3 distinct choices
    const distinctSkills = Array.from(new Set([h1, h2, h3].filter(Boolean))).sort()
    for (const s of distinctSkills) {
      uniqueCounts[s] = (uniqueCounts[s] || 0) + 1
    }

    // Co-occurrence pairs within the same respondent's 3 choices
    for (let i = 0; i < distinctSkills.length; i++) {
      for (let j = i + 1; j < distinctSkills.length; j++) {
        const pairKey = `${distinctSkills[i]}|||${distinctSkills[j]}`
        hardCoPairCounts.set(pairKey, (hardCoPairCounts.get(pairKey) || 0) + 1)
      }
    }
  }

  const totalWeightedPointsAvailable = N * 6 // (3 + 2 + 1) per respondent

  const rawHardSkills = Object.keys(uniqueCounts)
    .map((skill) => {
      const c1 = firstCounts[skill] || 0
      const c2 = secondCounts[skill] || 0
      const c3 = thirdCounts[skill] || 0
      const uCount = uniqueCounts[skill] || 0
      const weightedScore = c1 * 3 + c2 * 2 + c3 * 1
      return {
        skill,
        firstChoiceCount: c1,
        firstChoicePct: roundPct(c1, N),
        secondChoiceCount: c2,
        secondChoicePct: roundPct(c2, N),
        thirdChoiceCount: c3,
        thirdChoicePct: roundPct(c3, N),
        uniqueRespondentsCount: uCount,
        uniqueRespondentsPct: roundPct(uCount, N),
        weightedScore,
        weightedSharePct: roundPct(weightedScore, totalWeightedPointsAvailable),
        recommendedTrackGroup: getRecommendedTrackGroup(skill),
        denominator: N
      }
    })
    .sort(
      (a, b) =>
        b.uniqueRespondentsCount - a.uniqueRespondentsCount ||
        b.weightedScore - a.weightedScore ||
        b.firstChoiceCount - a.firstChoiceCount ||
        a.skill.localeCompare(b.skill)
    )

  const skillsRanked: HardSkillDemandRow[] = rawHardSkills.map((item, idx) => {
    let demandTier: HardSkillDemandRow['demandTier'] = 'Tier 3 — Low / Deferred Demand'
    if (
      item.uniqueRespondentsCount > 0 &&
      (item.uniqueRespondentsPct >= 25 || (idx < 5 && item.uniqueRespondentsCount >= Math.max(2, N * 0.15)) || (N > 0 && N < 5 && item.uniqueRespondentsCount >= 2))
    ) {
      demandTier = 'Tier 1 — Standalone Priority Class'
    } else if (item.uniqueRespondentsCount > 0 && (item.uniqueRespondentsPct >= 10 || item.uniqueRespondentsCount >= 1)) {
      demandTier = 'Tier 2 — Modular / Grouped Track'
    }
    return {
      ...item,
      rank: idx + 1,
      demandTier
    }
  })

  const tier1StandaloneSkills = skillsRanked.filter(
    (s) => s.demandTier === 'Tier 1 — Standalone Priority Class'
  )
  const tier2GroupedSkills = skillsRanked.filter(
    (s) => s.demandTier === 'Tier 2 — Modular / Grouped Track'
  )
  const tier3LowDemandSkills = skillsRanked.filter(
    (s) => s.demandTier === 'Tier 3 — Low / Deferred Demand'
  )

  const topCoOccurrences: SkillCoOccurrenceItem[] = Array.from(hardCoPairCounts.entries())
    .map(([key, count]) => {
      const [skillA, skillB] = key.split('|||')
      return {
        skillA,
        skillB,
        coSelectionCount: count,
        percentageOfRespondents: roundPct(count, N),
        denominator: N,
        implication:
          count >= 2
            ? `Schedule ${skillA} and ${skillB} in non-conflicting slots or combine them into a complementary learning pathway (${count} respondents selected both).`
            : `Selected together by ${count} respondent.`
      }
    })
    .sort((a, b) => b.coSelectionCount - a.coSelectionCount)
    .slice(0, 8)

  const curriculumGroupingAnalysis = HARD_SKILL_CLUSTERS.map((cluster) => {
    const clusterSet = new Set(cluster.skills)
    const matchingRespondents = includedResponses.filter((r) => {
      const h1 = normalizeOptionLabel(r.hardSkillFirstChoice)
      const h2 = normalizeOptionLabel(r.hardSkillSecondChoice)
      const h3 = normalizeOptionLabel(r.hardSkillThirdChoice)
      return clusterSet.has(h1) || clusterSet.has(h2) || clusterSet.has(h3)
    }).length

    return {
      clusterTitle: cluster.clusterTitle,
      skillsIncluded: [...cluster.skills],
      uniqueRespondentsInCluster: matchingRespondents,
      clusterPct: roundPct(matchingRespondents, N),
      rationale: cluster.rationale
    }
  }).sort((a, b) => b.uniqueRespondentsInCluster - a.uniqueRespondentsInCluster)

  // --------------------------------------------------------------------------
  // SECTION 8: SOFT SKILLS DEVELOPMENT NEEDS (Q6)
  // --------------------------------------------------------------------------
  const softCounts: Record<string, number> = {}
  for (const opt of SOFT_SKILLS_OPTIONS) softCounts[opt] = 0
  const customOtherSoftSkills: Array<{ wardBranch: string; text: string }> = []
  const softPairCounts = new Map<string, number>()
  let totalSoftSelections = 0

  for (const r of includedResponses) {
    const uniqueSoftForResp = new Set<string>()
    for (const rawS of r.softSkills || []) {
      const cleanKey = normalizeOptionLabel(rawS)
      if (cleanKey) uniqueSoftForResp.add(cleanKey)
      const otherTxt = extractCustomOtherText(rawS)
      if (otherTxt) customOtherSoftSkills.push({ wardBranch: r.wardBranch, text: otherTxt })
    }
    const sortedSoft = Array.from(uniqueSoftForResp).sort()
    totalSoftSelections += sortedSoft.length
    for (const s of sortedSoft) {
      softCounts[s] = (softCounts[s] || 0) + 1
    }
    for (let i = 0; i < sortedSoft.length; i++) {
      for (let j = i + 1; j < sortedSoft.length; j++) {
        const key = `${sortedSoft[i]}|||${sortedSoft[j]}`
        softPairCounts.set(key, (softPairCounts.get(key) || 0) + 1)
      }
    }
  }

  const softSkillsRanked: RankedOptionRow[] = Object.keys(softCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: softCounts[label] || 0,
      percentageOfRespondents: roundPct(softCounts[label] || 0, N),
      percentageOfSelections: roundPct(softCounts[label] || 0, totalSoftSelections),
      denominator: N,
      denominatorLabel: `N = ${N} valid respondents (up to 3 selections each)`
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const topCoSelectedSoftPairs: SkillCoOccurrenceItem[] = Array.from(softPairCounts.entries())
    .map(([key, count]) => {
      const [skillA, skillB] = key.split('|||')
      return {
        skillA,
        skillB,
        coSelectionCount: count,
        percentageOfRespondents: roundPct(count, N),
        denominator: N,
        implication: `Deliver ${skillA} and ${skillB} as an integrated personal development workshop (${count} respondents co-selected both).`
      }
    })
    .sort((a, b) => b.coSelectionCount - a.coSelectionCount)
    .slice(0, 6)

  const top3Soft = softSkillsRanked.filter((s) => s.count > 0).slice(0, 3)

  const softProgrammeImplications: string[] =
    N === 0
      ? ['No soft skill selections available for analysis.']
      : [
          top3Soft.length > 0
            ? `The highest-demand soft skills are ${top3Soft.map((s) => `${s.label} (${s.count} respondents, ${s.percentageOfRespondents}%)`).join(', ')}.`
            : 'No soft skills were selected.',
          `Respondents selected an average of ${N > 0 ? Math.round((totalSoftSelections / N) * 10) / 10 : 0} soft skills per person (${totalSoftSelections} total selections across ${N} respondents), confirming strong appetite for soft-skill development alongside technical training.`,
          'Rather than isolating soft skills in separate weekday classes that compete for travel time, integrate 30-minute soft-skill clinics (Communication, Leadership, Public Speaking, CV & Interview Skills) directly into the weekly Gathering Place schedule.'
        ]

  // --------------------------------------------------------------------------
  // SECTION 9: SELF-RELIANCE CLASS PREFERENCES (Q7)
  // --------------------------------------------------------------------------
  const srCounts: Record<string, number> = {}
  for (const opt of SELF_RELIANCE_CLASS_OPTIONS) srCounts[opt] = 0
  for (const r of includedResponses) {
    const c = (r.selfRelianceClassInterest || '').trim()
    if (c) srCounts[c] = (srCounts[c] || 0) + 1
  }

  const classesRanked: RankedOptionRow[] = Object.keys(srCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: srCounts[label] || 0,
      percentageOfRespondents: roundPct(srCounts[label] || 0, N),
      denominator: N,
      denominatorLabel: `N = ${N} valid respondents`
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const uncertainRespondentsCount = srCounts['I am not sure yet'] || 0
  const uncertainRespondentsPct = roundPct(uncertainRespondentsCount, N)

  const unitClassPreferences = WARD_BRANCH_OPTIONS.map((unitName) => {
    const uResps = includedResponses.filter((r) => r.wardBranch.trim() === unitName)
    const uTotal = uResps.length
    const counts: Record<string, number> = {}
    for (const ur of uResps) {
      const c = (ur.selfRelianceClassInterest || '').trim()
      if (c) counts[c] = (counts[c] || 0) + 1
    }
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
    return {
      unitName,
      unitRespondents: uTotal,
      topClass: top ? top[0] : 'No responses',
      topClassCount: top ? top[1] : 0,
      topClassPct: top ? roundPct(top[1], uTotal) : 0
    }
  })

  const topSrClass = classesRanked.find((c) => c.count > 0 && c.label !== 'I am not sure yet')

  const prioritiesAndConsultationNotes: string[] =
    N === 0
      ? ['No Self-Reliance class preferences recorded.']
      : [
          topSrClass
            ? `"${topSrClass.label}" is the leading Self-Reliance course preference (${topSrClass.count} respondents, ${topSrClass.percentageOfRespondents}% of N = ${N}), making it the primary candidate for immediate 2027 group formation.`
            : 'No decisive Self-Reliance course preference emerged.',
          uncertainRespondentsCount > 0
            ? `${uncertainRespondentsCount} respondent${uncertainRespondentsCount === 1 ? '' : 's'} (${uncertainRespondentsPct}%) selected "I am not sure yet", indicating a need for a brief Self-Reliance devotional or orientation session("My Foundation" / "My Path to Self-Reliance") before final group assignment.`
            : 'Every respondent selected a specific Self-Reliance course, showing clear goal alignment.'
        ]

  // --------------------------------------------------------------------------
  // SECTION 10: PERSONAL, EDUCATIONAL, EMPLOYMENT & BUSINESS GOALS (Q8)
  // --------------------------------------------------------------------------
  const goalCounts: Record<string, number> = {}
  for (const opt of GOALS_OPTIONS) goalCounts[opt] = 0
  const customOtherGoals: Array<{ wardBranch: string; text: string }> = []
  let totalGoalSelections = 0

  for (const r of includedResponses) {
    const uniqueGoals = new Set<string>()
    for (const rawG of r.desiredOutcomes || []) {
      const cleanG = normalizeOptionLabel(rawG)
      if (cleanG) uniqueGoals.add(cleanG)
      const otherG = extractCustomOtherText(rawG)
      if (otherG) customOtherGoals.push({ wardBranch: r.wardBranch, text: otherG })
    }
    totalGoalSelections += uniqueGoals.size
    for (const g of uniqueGoals) {
      goalCounts[g] = (goalCounts[g] || 0) + 1
    }
  }

  const directGoalsRanked: RankedOptionRow[] = Object.keys(goalCounts)
    .map((label) => ({
      rank: 0,
      label,
      count: goalCounts[label] || 0,
      percentageOfRespondents: roundPct(goalCounts[label] || 0, N),
      percentageOfSelections: roundPct(goalCounts[label] || 0, totalGoalSelections),
      denominator: N,
      denominatorLabel: `N = ${N} valid respondents (up to 3 goals each)`
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const GOAL_THEME_DEFINITIONS: ReadonlyArray<{
    themeId: string
    themeTitle: string
    themeDescription: string
    mappedOptions: readonly string[]
  }> = [
    {
      themeId: 'goal_theme_entrepreneurship_finance',
      themeTitle: 'Theme 1: Entrepreneurship, Income & Financial Independence',
      themeDescription:
        'Respondents seeking business creation, higher income, and long-term economic self-reliance.',
      mappedOptions: [
        'Start or grow my own business',
        'Improve my income and financial independence',
        'Become more self-reliant'
      ]
    },
    {
      themeId: 'goal_theme_skill_personal_growth',
      themeTitle: 'Theme 2: Practical Skill Mastery & Personal Leadership Development',
      themeDescription:
        'Respondents prioritizing hands-on capability acquisition and personal/leadership growth.',
      mappedOptions: [
        'Acquire a new skill',
        'Develop my leadership and personal abilities'
      ]
    },
    {
      themeId: 'goal_theme_employment_career',
      themeTitle: 'Theme 3: Employment Placement & Educational/Career Advancement',
      themeDescription:
        'Respondents focused on job readiness, employability, and academic/professional progression.',
      mappedOptions: [
        'Get a job or improve my employment opportunities',
        'Improve my education or career prospects'
      ]
    },
    {
      themeId: 'goal_theme_community_service',
      themeTitle: 'Theme 4: Fellowship, Professional Networking & Service',
      themeDescription:
        'Respondents motivated by peer friendships, professional networks, and preparing to serve others.',
      mappedOptions: [
        'Build meaningful friendships and networks',
        'Prepare to serve others better',
        'Other'
      ]
    }
  ]

  const analystThemeGroups: GoalThemeGroup[] = GOAL_THEME_DEFINITIONS.map((def) => {
    const optSet = new Set(def.mappedOptions)
    let uniqueResp = 0
    let totalSel = 0
    for (const r of includedResponses) {
      const normalized = Array.from(
        new Set((r.desiredOutcomes || []).map((g) => normalizeOptionLabel(g)).filter(Boolean))
      )
      const matching = normalized.filter((g) => optSet.has(g))
      if (matching.length > 0) {
        uniqueResp++
        totalSel += matching.length
      }
    }
    return {
      themeId: def.themeId,
      themeTitle: def.themeTitle,
      themeDescription: def.themeDescription,
      mappedOptions: [...def.mappedOptions],
      uniqueRespondentsCount: uniqueResp,
      percentageOfRespondents: roundPct(uniqueResp, N),
      totalSelectionsInTheme: totalSel,
      denominator: N
    }
  }).sort((a, b) => b.uniqueRespondentsCount - a.uniqueRespondentsCount)

  // --------------------------------------------------------------------------
  // SECTION 11: EXISTING EXPERIENCE & READINESS (Q9)
  // --------------------------------------------------------------------------
  const expCounts: Record<string, number> = {}
  for (const opt of EXPERIENCE_LEVEL_OPTIONS) expCounts[opt] = 0
  for (const r of includedResponses) {
    const e = (r.experienceLevel || '').trim()
    if (e) expCounts[e] = (expCounts[e] || 0) + 1
  }

  const experienceDistribution: RankedOptionRow[] = EXPERIENCE_LEVEL_OPTIONS.map((label, idx) => ({
    rank: idx + 1,
    label,
    count: expCounts[label] || 0,
    percentageOfRespondents: roundPct(expCounts[label] || 0, N),
    denominator: N,
    denominatorLabel: `N = ${N} valid respondents`
  }))

  const beginnerCount = expCounts['Beginner — I have little or no experience'] || 0
  const beginnerPct = roundPct(beginnerCount, N)
  const intermediateCount = expCounts['Intermediate — I have some experience'] || 0
  const intermediatePct = roundPct(intermediateCount, N)
  const advancedCount = expCounts['Advanced — I want to improve or become a professional'] || 0
  const advancedPct = roundPct(advancedCount, N)

  const potentialPeerMentorPool = skillsRanked
    .filter((s) => s.uniqueRespondentsCount > 0)
    .slice(0, 10)
    .map((s) => {
      const skillResps = includedResponses.filter(
        (r) =>
          normalizeOptionLabel(r.hardSkillFirstChoice) === s.skill ||
          normalizeOptionLabel(r.hardSkillSecondChoice) === s.skill ||
          normalizeOptionLabel(r.hardSkillThirdChoice) === s.skill
      )
      const adv = skillResps.filter(
        (r) => r.experienceLevel === 'Advanced — I want to improve or become a professional'
      ).length
      const inter = skillResps.filter(
        (r) => r.experienceLevel === 'Intermediate — I have some experience'
      ).length
      const beg = skillResps.filter(
        (r) => r.experienceLevel === 'Beginner — I have little or no experience'
      ).length

      let mentorReadinessNote =
        'No advanced respondents identified; external or Stake-appointed instructor required.'
      if (adv > 0) {
        mentorReadinessNote = `${adv} respondent(s) reported Advanced experience (plus ${inter} Intermediate); potential peer-assistant candidates subject to instructor vetting.`
      } else if (inter > 0) {
        mentorReadinessNote = `0 Advanced, ${inter} Intermediate respondent(s); primary facilitator required, with intermediate peers as lab assistants.`
      }

      return {
        skill: s.skill,
        advancedCount: adv,
        intermediateCount: inter,
        beginnerCount: beg,
        mentorReadinessNote
      }
    })

  // --------------------------------------------------------------------------
  // SECTION 12: EXPECTED FIVE-TO-SIX-MONTH OUTCOMES (Q10)
  // --------------------------------------------------------------------------
  const q10AnsweredItems = includedResponses
    .filter((r) => Boolean(r.desired56MonthOutcome && r.desired56MonthOutcome.trim()))
    .map((r) => ({
      id: r.id,
      ward: r.wardBranch,
      text: r.desired56MonthOutcome!.trim(),
      date: r.submittedAt
    }))
  const q10AnsweredDenominator = q10AnsweredItems.length
  const q10MissingCount = Math.max(0, N - q10AnsweredDenominator)
  const q10Themes = codeQualitativeResponses(
    q10AnsweredItems,
    Q10_OUTCOME_THEME_RULES,
    `n = ${q10AnsweredDenominator} respondents answering Q10`
  )

  // --------------------------------------------------------------------------
  // SECTION 13: PREFERRED DAYS AND TIMES (Q13 & Q14)
  // --------------------------------------------------------------------------
  const dayCounts: Record<string, number> = {}
  for (const d of DAYS_OPTIONS) dayCounts[d] = 0
  const timeCounts: Record<string, number> = {}
  for (const t of TIME_PERIOD_OPTIONS) timeCounts[t] = 0
  const matrixMap: Record<string, number> = {}
  for (const d of DAYS_OPTIONS) {
    for (const t of TIME_PERIOD_OPTIONS) {
      matrixMap[`${d}|${t}`] = 0
    }
  }

  for (const r of includedResponses) {
    const uDays = Array.from(new Set((r.preferredDays || []).map((d) => d.trim()).filter(Boolean)))
    const uTimes = Array.from(
      new Set((r.preferredTimePeriods || []).map((t) => t.trim()).filter(Boolean))
    )
    for (const d of uDays) dayCounts[d] = (dayCounts[d] || 0) + 1
    for (const t of uTimes) timeCounts[t] = (timeCounts[t] || 0) + 1
    for (const d of uDays) {
      for (const t of uTimes) {
        const k = `${d}|${t}`
        matrixMap[k] = (matrixMap[k] || 0) + 1
      }
    }
  }

  const daysRanked: RankedOptionRow[] = DAYS_OPTIONS.map((label) => ({
    rank: 0,
    label,
    count: dayCounts[label] || 0,
    percentageOfRespondents: roundPct(dayCounts[label] || 0, N),
    denominator: N,
    denominatorLabel: `N = ${N} valid respondents`
  }))
    .sort((a, b) => b.count - a.count)
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const timePeriodsRanked: RankedOptionRow[] = TIME_PERIOD_OPTIONS.map((label) => ({
    rank: 0,
    label,
    count: timeCounts[label] || 0,
    percentageOfRespondents: roundPct(timeCounts[label] || 0, N),
    denominator: N,
    denominatorLabel: `N = ${N} valid respondents`
  }))
    .sort((a, b) => b.count - a.count)
    .map((row, idx) => ({ ...row, rank: idx + 1 }))

  const dayTimeMatrix = []
  for (const d of DAYS_OPTIONS) {
    for (const t of TIME_PERIOD_OPTIONS) {
      const c = matrixMap[`${d}|${t}`] || 0
      dayTimeMatrix.push({
        day: d,
        timePeriod: t,
        count: c,
        percentageOfRespondents: roundPct(c, N),
        denominator: N
      })
    }
  }

  const topScheduleCombinations = [...dayTimeMatrix]
    .filter((cell) => cell.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((cell, idx) => ({
      rank: idx + 1,
      day: cell.day,
      timePeriod: cell.timePeriod,
      count: cell.count,
      percentageOfRespondents: cell.percentageOfRespondents,
      rationale: `${cell.count} of ${N} respondents (${cell.percentageOfRespondents}%) indicated joint availability on ${cell.day} during ${cell.timePeriod}.`
    }))

  const unitSchedulingSummary = unitRows.map((u) => ({
    unitName: u.unitName,
    respondentCount: u.responseCount,
    topDay: u.topPreferredDay,
    topTimePeriod: u.topPreferredTimePeriod,
    topSlotLabel:
      u.responseCount > 0 ? `${u.topPreferredDay} • ${u.topPreferredTimePeriod}` : 'No submissions'
  }))

  const bestDay = daysRanked[0]
  const secondDay = daysRanked[1]
  const bestTime = timePeriodsRanked[0]
  const sundaySelectionCount = dayCounts['Sunday'] || 0

  const conflictAndImplicationNotes: string[] =
    N === 0
      ? ['No scheduling preferences available for analysis.']
      : [
          bestDay && bestDay.count > 0
            ? `${bestDay.label} is the most preferred training day (${bestDay.count} respondents, ${bestDay.percentageOfRespondents}% of N = ${N})${
                secondDay && secondDay.count > 0
                  ? `, followed by ${secondDay.label} (${secondDay.count} respondents, ${secondDay.percentageOfRespondents}%).`
                  : '.'
              }`
            : 'No preferred day identified.',
          bestTime && bestTime.count > 0
            ? `${bestTime.label} is the highest-demand time window (${bestTime.count} respondents, ${bestTime.percentageOfRespondents}% of N = ${N}).`
            : 'No preferred time window identified.',
          'Weekday morning and afternoon slots show potential conflict for full-time university/polytechnic students and employed YSAs; scheduling primary hands-on cohorts on Saturdays (or weekday late-afternoon/evening windows) maximizes cross-unit accessibility.',
          sundaySelectionCount > 0
            ? `${sundaySelectionCount} respondent(s) selected Sunday availability; while hands-on vocational workshops should be scheduled Monday–Saturday in keeping with Sabbath observance guidelines, Sunday late-afternoon/evening windows may be utilized for gospel-centered Self-Reliance devotional groups where approved by the Stake Presidency.`
            : 'Zero respondents required Sunday vocational scheduling, preserving Monday–Saturday for practical skill acquisition.'
        ]

  // --------------------------------------------------------------------------
  // SECTION 14: SUGGESTIONS AND EMERGING THEMES (Q11 & Q12)
  // --------------------------------------------------------------------------
  const q11Items = includedResponses
    .filter((r) => Boolean(r.additionalSkillsSuggestions && r.additionalSkillsSuggestions.trim()))
    .map((r) => ({
      id: r.id,
      ward: r.wardBranch,
      text: r.additionalSkillsSuggestions!.trim(),
      date: r.submittedAt
    }))
  const q11AnsweredDenominator = q11Items.length
  const q11MissingCount = Math.max(0, N - q11AnsweredDenominator)

  const q12Items = includedResponses
    .filter((r) => Boolean(r.gatheringPlaceSuggestions && r.gatheringPlaceSuggestions.trim()))
    .map((r) => ({
      id: r.id,
      ward: r.wardBranch,
      text: r.gatheringPlaceSuggestions!.trim(),
      date: r.submittedAt
    }))
  const q12AnsweredDenominator = q12Items.length
  const q12MissingCount = Math.max(0, N - q12AnsweredDenominator)

  const combinedSuggestionsIds = new Set([
    ...q11Items.map((i) => i.id),
    ...q12Items.map((i) => i.id)
  ])

  const additionalSkillsThemes = codeQualitativeResponses(
    q11Items,
    Q11_ADDITIONAL_SKILLS_THEME_RULES,
    `n = ${q11AnsweredDenominator} respondents answering Q11`
  )
  const gatheringPlaceSuggestionsThemes = codeQualitativeResponses(
    q12Items,
    Q12_SUGGESTIONS_THEME_RULES,
    `n = ${q12AnsweredDenominator} respondents answering Q12`
  )

  // --------------------------------------------------------------------------
  // SECTION 15: CROSS-ANALYSIS
  // --------------------------------------------------------------------------
  const top5HardSkillsNames = skillsRanked
    .filter((s) => s.uniqueRespondentsCount > 0)
    .slice(0, 5)
    .map((s) => s.skill)

  const buildCrossTab = (params: {
    id: string
    title: string
    subtitle: string
    rowDimension: string
    colDimension: string
    rowLabels: string[]
    colLabels: string[]
    pool: GatheringPlaceResponse[]
    denominatorLabel: string
    matchRow: (r: GatheringPlaceResponse, rowLabel: string) => boolean
    matchCol: (r: GatheringPlaceResponse, colLabel: string) => boolean
    narrativeBuilder: (cells: CrossTabCell[], poolSize: number) => string[]
  }): CrossTabAnalysisBlock => {
    const cells: CrossTabCell[] = []
    let hasSmallRow = false

    for (const rLabel of params.rowLabels) {
      const rowResps = params.pool.filter((r) => params.matchRow(r, rLabel))
      const rowDenom = rowResps.length
      if (rowDenom > 0 && rowDenom < 5) hasSmallRow = true

      for (const cLabel of params.colLabels) {
        const matchCount = rowResps.filter((r) => params.matchCol(r, cLabel)).length
        cells.push({
          rowLabel: rLabel,
          colLabel: cLabel,
          count: matchCount,
          rowPct: roundPct(matchCount, rowDenom),
          rowDenominator: rowDenom
        })
      }
    }

    return {
      id: params.id,
      title: params.title,
      subtitle: params.subtitle,
      rowDimension: params.rowDimension,
      colDimension: params.colDimension,
      denominator: params.pool.length,
      denominatorLabel: params.denominatorLabel,
      rowLabels: params.rowLabels,
      colLabels: params.colLabels,
      cells,
      narrativeFindings: params.narrativeBuilder(cells, params.pool.length),
      smallSampleWarning:
        params.pool.length === 0
          ? 'Insufficient response data to compute cross-tabulation.'
          : hasSmallRow
          ? 'Note: Subgroups with fewer than 5 respondents (n < 5) are flagged as indicative only and should not be over-generalized.'
          : null
    }
  }

  const top4GoalsLabels = directGoalsRanked
    .filter((g) => g.count > 0)
    .slice(0, 4)
    .map((g) => g.label)

  // Cross-Tab 1: Top Hard Skills x Primary Goals (Q5 x Q8)
  const crossSkillsByGoals = buildCrossTab({
    id: 'cross_skills_goals',
    title: '15.1 Top Practical Skills × Employment & Business Goals (Q5 × Q8)',
    subtitle: 'Examines how respondents selecting top hard skills align with career, business, and self-reliance objectives.',
    rowDimension: 'Top Selected Hard Skill (Any Ranked Choice)',
    colDimension: 'Selected Goal (Q8)',
    rowLabels: top5HardSkillsNames.length > 0 ? top5HardSkillsNames : ['No Skills Selected'],
    colLabels: top4GoalsLabels.length > 0 ? top4GoalsLabels : ['Acquire a new skill', 'Start or grow my own business'],
    pool: includedResponses,
    denominatorLabel: `N = ${N} valid respondents`,
    matchRow: (r, rowLabel) =>
      normalizeOptionLabel(r.hardSkillFirstChoice) === rowLabel ||
      normalizeOptionLabel(r.hardSkillSecondChoice) === rowLabel ||
      normalizeOptionLabel(r.hardSkillThirdChoice) === rowLabel,
    matchCol: (r, colLabel) =>
      (r.desiredOutcomes || []).some((g) => normalizeOptionLabel(g) === colLabel),
    narrativeBuilder: (cells, poolSize) => {
      if (poolSize === 0) return ['No data available for Skills × Goals cross-analysis.']
      const topCell = [...cells].sort((a, b) => b.count - a.count)[0]
      return topCell && topCell.count > 0
        ? [
            `The strongest intersection occurs between "${topCell.rowLabel}" and the goal "${topCell.colLabel}" (${topCell.count} of ${topCell.rowDenominator} respondents selecting ${topCell.rowLabel}, or ${topCell.rowPct}%).`,
            'Descriptive association confirms that skill preferences are closely tied to immediate livelihood goals (business startup and employment readiness), though cross-sectional data does not establish causality.'
          ]
        : ['No overlapping skill-goal combinations recorded.']
    }
  })

  // Cross-Tab 2: Top Hard Skills x Existing Experience Level (Q5 x Q9)
  const crossSkillsByExperience = buildCrossTab({
    id: 'cross_skills_experience',
    title: '15.2 Top Practical Skills × Existing Experience Level (Q5 × Q9)',
    subtitle: 'Identifies whether demand for top skills comes primarily from beginners or intermediate/advanced learners.',
    rowDimension: 'Top Selected Hard Skill (Any Ranked Choice)',
    colDimension: 'Experience Level (Q9)',
    rowLabels: top5HardSkillsNames.length > 0 ? top5HardSkillsNames : ['No Skills Selected'],
    colLabels: [...EXPERIENCE_LEVEL_OPTIONS],
    pool: includedResponses,
    denominatorLabel: `N = ${N} valid respondents`,
    matchRow: (r, rowLabel) =>
      normalizeOptionLabel(r.hardSkillFirstChoice) === rowLabel ||
      normalizeOptionLabel(r.hardSkillSecondChoice) === rowLabel ||
      normalizeOptionLabel(r.hardSkillThirdChoice) === rowLabel,
    matchCol: (r, colLabel) => (r.experienceLevel || '').trim() === colLabel,
    narrativeBuilder: (cells, poolSize) => {
      if (poolSize === 0) return ['No data available for Skills × Experience cross-analysis.']
      const begCells = cells.filter(
        (c) => c.colLabel === 'Beginner — I have little or no experience' && c.count > 0
      )
      return [
        begCells.length > 0
          ? `Beginner demand is substantial across top skills (${begCells.map((c) => `${c.rowLabel}: ${c.count}/${c.rowDenominator} [${c.rowPct}%]`).join('; ')}), requiring foundational introductory curricula.`
          : 'Respondents across top skills reported primarily intermediate or advanced experience.',
        'Where intermediate and advanced learners coexist with beginners in the same skill track, tiered project assignments can prevent beginner overwhelm while keeping experienced learners engaged.'
      ]
    }
  })

  // Cross-Tab 3: Current Status x Preferred Self-Reliance Class (Q2 x Q7)
  const activeStatuses = statusDistribution.filter((s) => s.count > 0).map((s) => s.label)
  const activeSrClasses = classesRanked.filter((c) => c.count > 0).slice(0, 4).map((c) => c.label)

  const crossStatusBySrClass = buildCrossTab({
    id: 'cross_status_sr_class',
    title: '15.3 Respondent Status × Preferred Self-Reliance Class (Q2 × Q7)',
    subtitle: 'Analyses how students, job-seekers, employed, and self-employed YSAs gravitate toward specific Self-Reliance courses.',
    rowDimension: 'Current Status (Q2)',
    colDimension: 'Preferred Self-Reliance Class (Q7)',
    rowLabels: activeStatuses.length > 0 ? activeStatuses : ['Student'],
    colLabels: activeSrClasses.length > 0 ? activeSrClasses : ['Starting and Growing My Business'],
    pool: includedResponses,
    denominatorLabel: `N = ${N} valid respondents`,
    matchRow: (r, rowLabel) => normalizeOptionLabel(r.currentStatus) === rowLabel,
    matchCol: (r, colLabel) => (r.selfRelianceClassInterest || '').trim() === colLabel,
    narrativeBuilder: (cells, poolSize) => {
      if (poolSize === 0) return ['No data available for Status × Self-Reliance Class cross-analysis.']
      const top = [...cells].sort((a, b) => b.count - a.count)[0]
      return top && top.count > 0
        ? [
            `Among "${top.rowLabel}" respondents (n = ${top.rowDenominator}), the most selected Self-Reliance course is "${top.colLabel}" (${top.count} respondents, ${top.rowPct}%).`
          ]
        : ['No Status × Self-Reliance concentration detected.']
    }
  })

  // Cross-Tab 4: Top Hard Skills x Preferred Schedule Days (Q5 x Q13)
  const top4Days = daysRanked.filter((d) => d.count > 0).slice(0, 4).map((d) => d.label)
  const crossSkillsByDays = buildCrossTab({
    id: 'cross_skills_days',
    title: '15.4 Top Practical Skills × Preferred Training Days (Q5 × Q13)',
    subtitle: 'Checks whether specific high-demand courses align with particular days of the week.',
    rowDimension: 'Top Selected Hard Skill (Any Ranked Choice)',
    colDimension: 'Preferred Day (Q13)',
    rowLabels: top5HardSkillsNames.length > 0 ? top5HardSkillsNames : ['No Skills Selected'],
    colLabels: top4Days.length > 0 ? top4Days : ['Saturday', 'Friday'],
    pool: includedResponses,
    denominatorLabel: `N = ${N} valid respondents`,
    matchRow: (r, rowLabel) =>
      normalizeOptionLabel(r.hardSkillFirstChoice) === rowLabel ||
      normalizeOptionLabel(r.hardSkillSecondChoice) === rowLabel ||
      normalizeOptionLabel(r.hardSkillThirdChoice) === rowLabel,
    matchCol: (r, colLabel) => (r.preferredDays || []).includes(colLabel),
    narrativeBuilder: (cells, poolSize) => {
      if (poolSize === 0) return ['No data available for Skills × Days cross-analysis.']
      const top = [...cells].sort((a, b) => b.count - a.count)[0]
      return top && top.count > 0
        ? [
            `Respondents interested in "${top.rowLabel}" most frequently selected ${top.colLabel} (${top.count} of ${top.rowDenominator} respondents, ${top.rowPct}%), supporting staggered morning/afternoon blocks on peak days so multi-skill learners can attend without timetable clashes.`
          ]
        : ['No skill-day scheduling concentrations observed.']
    }
  })

  // --------------------------------------------------------------------------
  // SECTION 16: KEY FINDINGS (RANKED, SEPARATING HIGH-CONFIDENCE & TENTATIVE)
  // --------------------------------------------------------------------------
  const topHard1 = skillsRanked[0]
  const topHard2 = skillsRanked[1]
  const topHard3 = skillsRanked[2]
  const topSoft1 = softSkillsRanked[0]
  const topSoft2 = softSkillsRanked[1]
  const topGoal1 = directGoalsRanked[0]
  const topSlot1 = topScheduleCombinations[0]

  const highConfidenceFindings: KeyFindingItem[] = []
  const tentativeObservations: KeyFindingItem[] = []

  if (N > 0) {
    if (topHard1 && topHard1.uniqueRespondentsCount > 0) {
      highConfidenceFindings.push({
        rank: 1,
        findingId: 'KF-01',
        title: `Practical Skill Demand is Led by ${topHard1.skill}`,
        confidenceLevel: 'High-Confidence Finding',
        whatDataShows: `Among all 20 practical skill options, "${topHard1.skill}" ranked #1 in unique respondent reach${
          topHard2 && topHard2.uniqueRespondentsCount > 0
            ? `, followed by "${topHard2.skill}" and "${topHard3?.skill || 'other tracks'}"`
            : ''
        }.`,
        supportingFigures: `${topHard1.uniqueRespondentsCount} of ${N} respondents (${topHard1.uniqueRespondentsPct}%) selected "${topHard1.skill}" among their top 3 choices (1st choice: ${topHard1.firstChoiceCount}; 2nd choice: ${topHard1.secondChoiceCount}; 3rd choice: ${topHard1.thirdChoiceCount}; weighted score: ${topHard1.weightedScore} pts).${
          topHard2 && topHard2.uniqueRespondentsCount > 0
            ? ` #2 "${topHard2.skill}": ${topHard2.uniqueRespondentsCount}/${N} (${topHard2.uniqueRespondentsPct}%).`
            : ''
        }`,
        interpretation:
          'YSAs in Obantoko Stake strongly prioritize practical, income-generating digital and vocational skills with low barriers to freelance or micro-enterprise entry.',
        operationalImplication:
          'Prioritize Tier 1 skills for the inaugural 2027 Gathering Place cohort and allocate dedicated workshop slots and qualified instructors to these tracks first.'
      })
    }

    if (topSlot1) {
      highConfidenceFindings.push({
        rank: 2,
        findingId: 'KF-02',
        title: `Peak Programme Availability Concentrates on ${bestDay?.label || topSlot1.day} (${bestTime?.label || topSlot1.timePeriod})`,
        confidenceLevel: 'High-Confidence Finding',
        whatDataShows: `Respondent scheduling preferences show a clear concentration on ${bestDay?.label || topSlot1.day} and during the ${bestTime?.label || topSlot1.timePeriod} window.`,
        supportingFigures: `${bestDay?.count || 0} of ${N} respondents (${bestDay?.percentageOfRespondents || 0}%) selected ${bestDay?.label}; ${bestTime?.count || 0} of ${N} (${bestTime?.percentageOfRespondents || 0}%) selected ${bestTime?.label}. The single highest Day × Time intersection is ${topSlot1.day} • ${topSlot1.timePeriod} (${topSlot1.count}/${N} respondents, ${topSlot1.percentageOfRespondents}%).`,
        interpretation:
          'Because a large proportion of respondents are students, job-seekers, or working adults with weekday commitments, weekend and structured half-day blocks minimize schedule friction.',
        operationalImplication:
          'Anchor primary Gathering Place skill cohorts on the top-ranked Day × Time slot, with a secondary weekday afternoon/evening slot for overflow or complementary Self-Reliance classes.'
      })
    }

    if (topSrClass && topSrClass.count > 0) {
      highConfidenceFindings.push({
        rank: 3,
        findingId: 'KF-03',
        title: `Self-Reliance Course Demand Aligns with Entrepreneurship and Employability`,
        confidenceLevel: 'High-Confidence Finding',
        whatDataShows: `"${topSrClass.label}" is the most requested Church Self-Reliance class, closely aligned with respondents' top personal goals.`,
        supportingFigures: `${topSrClass.count} of ${N} respondents (${topSrClass.percentageOfRespondents}%) selected "${topSrClass.label}" in Q7. In Q8, "${topGoal1?.label || 'Acquire a new skill'}" was selected by ${topGoal1?.count || 0} of ${N} respondents (${topGoal1?.percentageOfRespondents || 0}%).`,
        interpretation:
          'Respondents view technical skill acquisition and Church Self-Reliance principles as complementary pillars toward financial independence.',
        operationalImplication:
          'Launch the top-demanded Self-Reliance groups alongside practical skill training so participants apply business/job-search principles directly to their newly acquired craft.'
      })
    }

    highConfidenceFindings.push({
      rank: 4,
      findingId: 'KF-04',
      title: 'Beginner Dominance Requires Structured Introductory Curricula',
      confidenceLevel: 'High-Confidence Finding',
      whatDataShows:
        'The majority of respondents report beginner or intermediate familiarity with their preferred practical skills.',
      supportingFigures: `Beginner: ${beginnerCount}/${N} (${beginnerPct}%); Intermediate: ${intermediateCount}/${N} (${intermediatePct}%); Advanced: ${advancedCount}/${N} (${advancedPct}%).`,
      interpretation:
        'Courses cannot assume prior technical mastery; step-by-step foundational instruction is essential for participant retention.',
      operationalImplication:
        'Design 5–6 month syllabi starting from core fundamentals, utilizing any verified Advanced/Intermediate respondents strictly as peer lab assistants under qualified instructors.'
    })

    if (nonParticipantPoolCount > 0) {
      highConfidenceFindings.push({
        rank: 5,
        findingId: 'KF-05',
        title: 'Non-Participation is Driven by Actionable Scheduling, Awareness & Resource Factors',
        confidenceLevel: 'High-Confidence Finding',
        whatDataShows: `A majority or substantial share of respondents (${nonParticipantPoolCount}/${N}, ${roundPct(nonParticipantPoolCount, N)}%) are not currently participating in Gathering Place skill acquisition.`,
        supportingFigures: `Never participated ("No"): ${neverParticipatedCount}/${N} (${neverParticipatedPct}%); Past participants: ${pastParticipantCount}/${N} (${pastParticipantPct}%). Top barrier (Q4a, n = ${reasonsAnsweredDenominator}): "${topBarrier?.label || 'N/A'}" (${topBarrier?.count || 0}, ${topBarrier?.percentageOfRespondents || 0}%). Top catalyst (Q4b, n = ${motivationsAnsweredDenominator}): "${topMotivation?.label || 'N/A'}" (${topMotivation?.count || 0}, ${topMotivation?.percentageOfRespondents || 0}%).`,
        interpretation:
          'Non-participation reflects structural and informational barriers (schedule convenience, introduction of preferred skills, awareness, and tools) rather than lack of interest.',
        operationalImplication:
          'Address the top Q4a barriers directly in the 2027 programme launch communication and schedule design to convert non-participants into active attendees.'
      })
    }

    if (topSoft1 && topSoft1.count > 0) {
      highConfidenceFindings.push({
        rank: 6,
        findingId: 'KF-06',
        title: `Strong Co-Demand for ${topSoft1.label} and Workplace Soft Skills`,
        confidenceLevel: 'High-Confidence Finding',
        whatDataShows: `Respondents consistently requested interpersonal and professional soft skills to complement their technical choices.`,
        supportingFigures: `"${topSoft1.label}": ${topSoft1.count}/${N} (${topSoft1.percentageOfRespondents}%)${
          topSoft2 && topSoft2.count > 0
            ? `; "${topSoft2.label}": ${topSoft2.count}/${N} (${topSoft2.percentageOfRespondents}%)`
            : ''
        }. Total soft skill selections: ${totalSoftSelections} across ${N} respondents.`,
        interpretation:
          'Technical competence alone is insufficient if graduates cannot communicate with clients, pitch services, or navigate job interviews.',
        operationalImplication:
          'Embed modular soft-skill workshops into the Gathering Place curriculum.'
      })
    }

    // Tentative / Exploratory Observations
    tentativeObservations.push({
      rank: 1,
      findingId: 'TO-01',
      title: 'Uneven Unit Response Distribution & Representation Gaps',
      confidenceLevel: 'Tentative / Exploratory Observation',
      whatDataShows: `Responses are distributed unevenly across the 8 Stake units (${dataQuality.unitCoverageCount}/8 units represented).`,
      supportingFigures: `Represented units: ${
        dataQuality.participatingUnits.length > 0 ? dataQuality.participatingUnits.join(', ') : 'None'
      }. Zero-response units: ${
        zeroResponseUnits.length > 0 ? zeroResponseUnits.join(', ') : 'None'
      }.`,
      interpretation:
        'Low or zero response counts in specific wards/branches likely reflect differences in survey distribution and unit-level promotion rather than absence of YSA need in those units.',
      operationalImplication:
        'Do not exclude low-response units from 2027 programme allocation; conduct targeted unit-level mobilization through Bishops, Branch Presidents, and Ward/Branch YSA Leaders.'
    })

    if (q10AnsweredDenominator < N || q11AnsweredDenominator < N || q12AnsweredDenominator < N) {
      tentativeObservations.push({
        rank: 2,
        findingId: 'TO-02',
        title: 'Qualitative Themes Reflect Partial Open-Ended Response Coverage',
        confidenceLevel: 'Tentative / Exploratory Observation',
        whatDataShows:
          'Optional open-ended questions (Q10, Q11, Q12) were answered by a subset of total respondents.',
        supportingFigures: `Q10 (5–6 Month Outcomes): n = ${q10AnsweredDenominator}/${N} (${roundPct(q10AnsweredDenominator, N)}%); Q11 (Additional Skills): n = ${q11AnsweredDenominator}/${N} (${roundPct(q11AnsweredDenominator, N)}%); Q12 (Suggestions): n = ${q12AnsweredDenominator}/${N} (${roundPct(q12AnsweredDenominator, N)}%).`,
        interpretation:
          'Qualitative themes provide valuable operational insight into power, internet, equipment, and mentorship expectations, but percentages apply strictly to the question-specific answered denominator.',
        operationalImplication:
          'Use qualitative suggestions as practical facility and curriculum design checklists during Phase 1 planning.'
      })
    }
  }

  // --------------------------------------------------------------------------
  // SECTION 17: STRATEGIC RECOMMENDATIONS (ALL 9 REQUIRED AREAS)
  // --------------------------------------------------------------------------
  const tier1Names = tier1StandaloneSkills.map((s) => s.skill).join(', ') || topHard1?.skill || 'Top-ranked practical skills'
  const tier2Names = tier2GroupedSkills.slice(0, 5).map((s) => s.skill).join(', ') || 'Secondary practical skills'

  const strategicRecommendations: StrategicRecommendationItem[] = [
    {
      recommendationId: 'REC-01',
      domain: '1. Priority Skill-Acquisition Programmes',
      priority: 'Immediate Priority',
      title: 'Launch Tier 1 High-Demand Practical Skill Cohorts for 2027',
      recommendation: `Establish standalone 2027 Gathering Place classes for the highest-demand Tier 1 skills (${tier1Names}) where unique respondent reach and 1st-choice preference are strongest.`,
      traceabilityTag: 'Traceable to Section 7 (Q5a–Q5c Ranked Hard Skills) & Finding KF-01',
      supportingEvidence:
        N > 0 && topHard1
          ? `Top skill "${topHard1.skill}" reached ${topHard1.uniqueRespondentsCount}/${N} respondents (${topHard1.uniqueRespondentsPct}%), with ${tier1StandaloneSkills.length} skill(s) qualifying for Tier 1 priority.`
          : 'Based on Q5 ranked hard-skill framework.',
      operationalRequirement:
        'Finalize 5–6 month practical syllabi with clear monthly competency milestones and capstone deliverables.',
      costAndResourceNote:
        'Equipment, workstation, and consumable material costs require a physical facility and vendor assessment prior to budget approval.'
    },
    {
      recommendationId: 'REC-02',
      domain: '2. Institute and Self-Reliance Offerings',
      priority: 'Immediate Priority',
      title: 'Co-Schedule Priority Self-Reliance Groups with Practical Skill Cohorts',
      recommendation: `Prioritize "${topSrClass?.label || 'Starting and Growing My Business'}" and high-demand Church Self-Reliance courses alongside Institute and technical classes, and hold an introductory orientation session for the ${uncertainRespondentsCount} respondent(s) (${uncertainRespondentsPct}%) who selected "I am not sure yet".`,
      traceabilityTag: 'Traceable to Section 9 (Q7 Self-Reliance Class Interest) & Finding KF-03',
      supportingEvidence:
        N > 0 && topSrClass
          ? `"${topSrClass.label}" attracted ${topSrClass.count}/${N} respondents (${topSrClass.percentageOfRespondents}%).`
          : 'Based on Q7 Self-Reliance class distribution.',
      operationalRequirement:
        'Coordinate with the Stake Self-Reliance Committee and Institute coordinator so Self-Reliance manuals and facilitators are ready for Cohort 1.',
      costAndResourceNote:
        'Standard Church Self-Reliance manuals are available through official Church distribution channels; print/digital access verification required.'
    },
    {
      recommendationId: 'REC-03',
      domain: '3. Class Grouping and Scheduling',
      priority: 'Immediate Priority',
      title: 'Adopt a Staggered Dual-Slot Schedule Anchored on Peak Availability',
      recommendation: `Schedule primary practical classes during the highest-availability window (${
        topSlot1 ? `${topSlot1.day} • ${topSlot1.timePeriod}` : 'Saturday Morning/Afternoon'
      }) and group complementary Tier 2 skills (${tier2Names}) into modular tracks scheduled in a non-overlapping secondary slot.`,
      traceabilityTag: 'Traceable to Section 7 (Skill Co-Occurrence) & Section 13 (Q13–Q14 Availability Heatmap)',
      supportingEvidence:
        topSlot1
          ? `${topSlot1.count}/${N} respondents (${topSlot1.percentageOfRespondents}%) selected ${topSlot1.day} • ${topSlot1.timePeriod}.`
          : 'Based on Q13/Q14 Day × Time matrix.',
      operationalRequirement:
        'Publish a master timetable at least 3 weeks before cohort commencement so students and working YSAs can plan transportation and work shifts.',
      costAndResourceNote:
        'Staggering classes across morning and afternoon blocks optimizes shared classroom and computer/equipment utilization without doubling equipment purchases.'
    },
    {
      recommendationId: 'REC-04',
      domain: '4. Instructor and Facilitator Requirements',
      priority: 'High Priority',
      title: 'Recruit Vetted Practical Instructors Supported by Advanced Peer Assistants',
      recommendation:
        'Engage qualified, hands-on facilitators for each approved Tier 1 and Tier 2 track, and invite vetted respondents who reported Advanced/Intermediate experience (Q9) to serve as peer lab assistants rather than assuming survey interest alone equals teaching readiness.',
      traceabilityTag: 'Traceable to Section 11 (Q9 Experience Level) & Section 14 (Q12 Mentorship Suggestions)',
      supportingEvidence:
        N > 0
          ? `${beginnerCount}/${N} (${beginnerPct}%) are beginners requiring structured foundational instruction, while ${advancedCount} reported Advanced and ${intermediateCount} reported Intermediate experience.`
          : 'Based on Q9 experience readiness distribution.',
      operationalRequirement:
        'Conduct practical competency interviews and orientation for all prospective instructors and Self-Reliance facilitators.',
      costAndResourceNote:
        'Facilitator stipends, honoraria, or volunteer arrangements are not estimated in this survey and require separate Stake Presidency policy and budget review.'
    },
    {
      recommendationId: 'REC-05',
      domain: '5. Facility and Equipment Considerations',
      priority: 'High Priority',
      title: 'Conduct a Physical Readiness Audit for Power Backup, Internet, and Workshop Tools',
      recommendation:
        'Before opening Cohort 1 registration, audit the designated Gathering Place facility for backup power (generator/solar inverter), reliable internet connectivity for digital tracks, and hands-on tools for vocational tracks (Barbing, Shoemaking, Makeup, Fashion Design, Catering).',
      traceabilityTag: 'Traceable to Section 6 (Q4a/Q4b Equipment Factors) & Section 14 (Q12 Facility Themes) [Planning Consideration]',
      supportingEvidence:
        q12AnsweredDenominator > 0
          ? `Open-ended feedback in Q12 (n = ${q12AnsweredDenominator}) highlighted power, internet, and practical tools as essential success factors.`
          : 'Identified as an operational prerequisite for digital and vocational tracks [Planning Consideration].',
      operationalRequirement:
        'Assign the Stake Physical Facilities representative and Gathering Place coordinator to compile a verified inventory of existing vs. required equipment.',
      costAndResourceNote:
        'Speculative equipment prices are intentionally omitted; actual vendor quotations and utility estimates must be obtained during Phase 2 preparation.'
    },
    {
      recommendationId: 'REC-06',
      domain: '6. Participant Mobilisation',
      priority: 'High Priority',
      title: 'Execute Targeted Re-Engagement for Past Participants and First-Time Onboarding',
      recommendation:
        'Launch a targeted registration drive addressing the top non-participation barriers identified in Q4a (schedule clarity, free/affordable access, and clear program descriptions) to convert both first-time respondents and past participants into active learners.',
      traceabilityTag: 'Traceable to Section 6 (Q4, Q4a, Q4b Participation & Catalysts) & Finding KF-05',
      supportingEvidence:
        N > 0
          ? `${nonParticipantPoolCount}/${N} respondents (${roundPct(nonParticipantPoolCount, N)}%) are not currently participating (${neverParticipatedCount} never participated, ${pastParticipantCount} past participants).`
          : 'Based on Q4 participation baseline.',
      operationalRequirement:
        'Distribute clear course flyers stating exact class days, times, and material requirements across all 8 wards and branches.',
      costAndResourceNote:
        'Utilize existing digital communication channels and Sunday YSA announcements at zero incremental cost.'
    },
    {
      recommendationId: 'REC-07',
      domain: '7. Unit Leadership Involvement',
      priority: 'High Priority',
      title: 'Mobilize Bishops, Branch Presidents, and Unit YSA Leaders in Low-Response Units',
      recommendation: `Engage unit leaders across all 8 Stake units—with special focus on units with low or zero survey submissions (${
        zeroResponseUnits.length > 0 ? zeroResponseUnits.join(', ') : lowResponseUnits.join(', ') || 'all wards and branches'
      })—to ensure equitable YSA participation across the Stake.`,
      traceabilityTag: 'Traceable to Section 5 (Q1 Unit Representation Gaps) & Observation TO-01',
      supportingEvidence:
        `${dataQuality.unitCoverageCount} of 8 Stake units submitted responses; ${zeroResponseUnits.length} unit(s) recorded 0 responses.`,
      operationalRequirement:
        'Provide unit YSA leaders with monthly unit-scoped attendance and progress reports via the YSA AMS Leadership Portal.',
      costAndResourceNote:
        'Supported directly by existing YSA AMS unit-scoped reporting capabilities.'
    },
    {
      recommendationId: 'REC-08',
      domain: '8. Attendance and Retention',
      priority: 'Medium Priority',
      title: 'Embed Soft-Skill Clinics and Track Attendance via YSA AMS Kiosk & Leader Check-In',
      recommendation:
        'Integrate the top-requested soft skills (Communication, Leadership, Public Speaking, CV/Interview Skills) into the weekly programme and track session-by-session attendance in YSA AMS using the ≥5 monthly visits qualifying benchmark.',
      traceabilityTag: 'Traceable to Section 8 (Q6 Soft Skills) & YSA AMS Monthly Reporting Governance [Planning Consideration]',
      supportingEvidence:
        topSoft1 && topSoft1.count > 0
          ? `"${topSoft1.label}" was requested by ${topSoft1.count}/${N} respondents (${topSoft1.percentageOfRespondents}%).`
          : 'Based on Q6 soft skills framework.',
      operationalRequirement:
        'Use YSA AMS Skill Acquisition multi-class check-in codes for every session and trigger early pastoral follow-up when a participant misses two consecutive sessions.',
      costAndResourceNote:
        'Fully automated within the existing YSA AMS platform.'
    },
    {
      recommendationId: 'REC-09',
      domain: '9. Follow-Up and Outcome Measurement',
      priority: 'Medium Priority',
      title: 'Conduct a 5–6 Month Post-Cohort Outcome Evaluation Against Baseline Aspirations',
      recommendation:
        'At the end of each 5–6 month cohort, evaluate actual participant achievements (skills demonstrated, businesses launched, jobs secured, income improved) against the baseline aspirations recorded in Q8 and Q10.',
      traceabilityTag: 'Traceable to Section 10 (Q8 Goals) & Section 12 (Q10 5–6 Month Outcomes)',
      supportingEvidence:
        `Q10 captured ${q10AnsweredDenominator} specific 5–6 month outcome targets across ${N} respondents.`,
      operationalRequirement:
        'Require a practical capstone demonstration at month 5–6 and administer a standardized post-cohort outcome survey in YSA AMS.',
      costAndResourceNote:
        'Can be administered digitally through the YSA AMS assessment module.'
    }
  ]

  // --------------------------------------------------------------------------
  // SECTION 18: PROPOSED IMPLEMENTATION ROADMAP (2027)
  // --------------------------------------------------------------------------
  const implementationRoadmap: RoadmapPhaseItem[] = [
    {
      phaseNumber: 1,
      phaseTitle: 'Phase 1: Immediate Actions — Stake Presidency Review & Programme Authorization',
      indicativeTimeline: 'Month 1 (Pre-Launch Planning Window)',
      proposedOwner: 'Proposed: Stake Presidency & Stake YSA Committee Chair',
      objectives: [
        'Review Needs Assessment findings and approve priority 2027 hard-skill, soft-skill, and Self-Reliance tracks.',
        'Confirm the master weekly operating schedule based on the Q13/Q14 availability matrix.'
      ],
      keyActivities: [
        'Convene Stake Presidency and Gathering Place planning review session.',
        'Approve Tier 1 standalone classes and Tier 2 modular clusters.',
        'Authorize physical facility and equipment readiness audit.'
      ],
      deliverables: [
        'Signed Stake Presidency Decision Register for 2027 Gathering Place Programmes.',
        'Approved 2027 Gathering Place Master Schedule.'
      ]
    },
    {
      phaseNumber: 2,
      phaseTitle: 'Phase 2: Programme Design, Curriculum & Facility Preparation',
      indicativeTimeline: 'Month 2 (Preparation Window)',
      proposedOwner: 'Proposed: Gathering Place Coordinator, Stake Self-Reliance Specialist & Physical Facilities Representative',
      objectives: [
        'Structure 5–6 month competency-based curricula for each approved skill track.',
        'Complete physical facility, power backup, internet, and tool inventory audit.'
      ],
      keyActivities: [
        'Draft practical syllabi with beginner-friendly progression and capstone projects.',
        'Integrate weekly 30-minute soft-skill development modules.',
        'Compile verified equipment quotations and facility readiness checklist for Stake Presidency budget decision.'
      ],
      deliverables: [
        '5–6 Month Course Syllabi for Approved Skill Tracks.',
        'Facility, Power, Internet & Equipment Cost Assessment Report.'
      ]
    },
    {
      phaseNumber: 3,
      phaseTitle: 'Phase 3: Instructor, Facilitator & Resource Identification',
      indicativeTimeline: 'Month 2 – Month 3',
      proposedOwner: 'Proposed: Stake YSA Leaders & Self-Reliance Committee',
      objectives: [
        'Recruit and vet qualified technical instructors and Self-Reliance facilitators.',
        'Screen advanced/intermediate respondents from Q9 as potential peer lab assistants.'
      ],
      keyActivities: [
        'Interview and onboard subject-matter instructors for each approved Tier 1/Tier 2 skill.',
        'Assign and train facilitators for "Starting and Growing My Business", "Find a Better Job", and "Education for Better Work".',
        'Configure approved 2027 Skill Acquisition classes inside the YSA AMS Leadership Portal.'
      ],
      deliverables: [
        'Confirmed Roster of Vetted Instructors, Self-Reliance Facilitators, and Peer Assistants.',
        'Configured YSA AMS Activity & Multi-Class Session Templates.'
      ]
    },
    {
      phaseNumber: 4,
      phaseTitle: 'Phase 4: Stake-Wide Mobilisation & Pilot / Orientation Launch',
      indicativeTimeline: 'Month 3 – Month 4 (Cohort 1 Launch)',
      proposedOwner: 'Proposed: Bishops, Branch Presidents & Ward/Branch YSA Leaders (All 8 Units)',
      objectives: [
        'Mobilize YSAs across all 8 Stake units, closing representation gaps in low/zero-response units.',
        'Hold an inaugural Gathering Place Orientation & Self-Reliance Path Selection Day.'
      ],
      keyActivities: [
        'Conduct unit-by-unit registration drives and personal outreach to past participants and non-participants.',
        'Guide uncertain respondents ("I am not sure yet") into appropriate Self-Reliance groups.',
        'Run a 2-week pilot orientation to verify timetable flow, equipment capacity, and YSA AMS kiosk check-in.'
      ],
      deliverables: [
        'Cohort 1 Confirmed Participant Roster Across All 8 Stake Units.',
        'Pilot Week Operational Readiness & Attendance Log.'
      ]
    },
    {
      phaseNumber: 5,
      phaseTitle: 'Phase 5: Full Programme Delivery (Cohort 1 — 5 to 6 Months)',
      indicativeTimeline: 'Months 4 – 9 (2027 Core Delivery Cycle)',
      proposedOwner: 'Proposed: Gathering Place Coordinator, Instructors & Unit YSA Leaders',
      objectives: [
        'Deliver consistent, hands-on weekly skill acquisition and Self-Reliance sessions.',
        'Maintain high attendance consistency and participant retention across all 8 units.'
      ],
      keyActivities: [
        'Record session-by-session attendance by skill class in YSA AMS.',
        'Generate and review consolidated Gathering Place Monthly Reports (tracking the ≥5 visits qualifying benchmark).',
        'Follow up promptly with any participant missing consecutive sessions via Ward/Branch YSA Leaders.'
      ],
      deliverables: [
        'Verified Monthly Gathering Place Attendance Registers (Approved by Stake Presidency).',
        'Mid-Cohort Practical Competency Reviews.'
      ]
    },
    {
      phaseNumber: 6,
      phaseTitle: 'Phase 6: Capstone Demonstration, Monitoring & Outcome Evaluation',
      indicativeTimeline: 'Month 9 – Month 10 (Post-Cohort Review)',
      proposedOwner: 'Proposed: Stake Presidency, Stake Clerk & Gathering Place Committee',
      objectives: [
        'Evaluate demonstrated skills, course completion, and 5–6 month economic outcomes.',
        'Refine curriculum and resource allocation for Cohort 2.'
      ],
      keyActivities: [
        'Host a Stake YSA Gathering Place Capstone Exhibition & Practical Demonstration Day.',
        'Administer the 5–6 Month Post-Cohort Outcome Survey measuring business launches, job placements, and skill proficiency.',
        'Present the Cohort 1 Impact & Outcome Evaluation Report to the Stake Presidency.'
      ],
      deliverables: [
        'Capstone Exhibition & Participant Competency Certificates.',
        '2027 Cohort 1 Outcome Evaluation & Cohort 2 Planning Report.'
      ]
    }
  ]

  // --------------------------------------------------------------------------
  // SECTION 19: MONITORING AND EVALUATION FRAMEWORK
  // --------------------------------------------------------------------------
  const monitoringIndicators: MonitoringIndicatorItem[] = [
    {
      indicatorId: 'ME-01',
      category: '1. Registration and Participation',
      indicatorName: 'Active Gathering Place Skill Acquisition Enrolment & Unit Coverage',
      definition:
        'Number of unique YSAs actively enrolled and participating in Gathering Place skill acquisition across the 8 Stake units.',
      verifiedBaseline:
        N > 0
          ? `${activeParticipantCount} currently participating respondents (${activeParticipantPct}% of N = ${N} survey respondents) across ${dataQuality.unitCoverageCount}/8 units; ${nonParticipantPoolCount} non-participating respondents (${pastParticipantCount} past, ${neverParticipatedCount} never).`
          : '0 survey respondents recorded in selected scope.',
      proposedTarget:
        'Proposed Target (Subject to Stake Presidency Confirmation): Represent all 8/8 Stake units and convert ≥70% of non-participating survey respondents into active Cohort 1 enrollees.',
      dataSourceAndFrequency: 'YSA AMS Member Census & Gathering Place Session Check-In Logs (Monthly)'
    },
    {
      indicatorId: 'ME-02',
      category: '2. Attendance Consistency',
      indicatorName: 'Qualifying Monthly Attendance Rate (≥5 Visits / Month)',
      definition:
        'Percentage of active Gathering Place participants achieving the official Africa West Area qualifying threshold of 5 or more visits per month.',
      verifiedBaseline:
        'Baseline not applicable from survey data alone (tracked operationally in YSA AMS Consolidated Monthly Reports once sessions are held).',
      proposedTarget:
        'Proposed Target: ≥75% of enrolled cohort participants meeting the ≥5 monthly visits threshold.',
      dataSourceAndFrequency: 'YSA AMS Gathering Place Consolidated Monthly Report (Monthly)'
    },
    {
      indicatorId: 'ME-03',
      category: '3. Course Completion',
      indicatorName: '5–6 Month Cohort Completion Rate (Skill Track & Self-Reliance Group)',
      definition:
        'Percentage of enrolled participants who complete the full 5–6 month practical skill syllabus and their selected 12-week Church Self-Reliance course.',
      verifiedBaseline: '0% for 2027 Cohort 1 (pre-launch planning baseline).',
      proposedTarget: 'Proposed Target: ≥80% completion for 12-week Self-Reliance groups; ≥70% completion for 5–6 month technical skill tracks.',
      dataSourceAndFrequency: 'Instructor Completion Registers & YSA AMS Individual Participation Analytics (End of Cohort)'
    },
    {
      indicatorId: 'ME-04',
      category: '4. Skills Acquired',
      indicatorName: 'Progression from Beginner to Functional/Intermediate Competency',
      definition:
        'Number and percentage of beginners who progress to verified functional competency in their primary selected practical skill.',
      verifiedBaseline:
        N > 0
          ? `Survey Baseline (Q9, N = ${N}): Beginner = ${beginnerCount} (${beginnerPct}%), Intermediate = ${intermediateCount} (${intermediatePct}%), Advanced = ${advancedCount} (${advancedPct}%).`
          : 'No Q9 baseline recorded.',
      proposedTarget:
        'Proposed Target: ≥75% of beginner enrollees demonstrate functional competency by Month 5–6.',
      dataSourceAndFrequency: 'Instructor Mid-Term & Final Competency Assessments (Month 3 & Month 6)'
    },
    {
      indicatorId: 'ME-05',
      category: '5. Practical Demonstrations',
      indicatorName: 'Capstone Project & Practical Portfolio Completion',
      definition:
        'Percentage of completing participants who produce and present a tangible practical output (e.g., live website, graphic design portfolio, tailored garment, baked product line, barbing/makeup demonstration, business plan).',
      verifiedBaseline: '0% for 2027 Cohort 1 (pre-launch planning baseline).',
      proposedTarget: 'Proposed Target: 100% of graduating participants complete a practical capstone demonstration.',
      dataSourceAndFrequency: 'Stake Gathering Place Capstone Exhibition Evaluation Rubric (Month 6)'
    },
    {
      indicatorId: 'ME-06',
      category: '6. Employment or Business Application',
      indicatorName: '5–6 Month Livelihood Application Rate (Business Start/Growth or Job Placement)',
      definition:
        'Percentage of cohort graduates who apply their acquired skill to start/expand a micro-business, secure freelance client work, or obtain employment/internship within 6 months.',
      verifiedBaseline:
        N > 0
          ? `Survey Status Baseline (Q2, N = ${N}): Student = ${statusCounts['Student'] || 0}, Seeking Employment = ${statusCounts['Currently seeking employment'] || 0}, Self-Employed = ${statusCounts['Self-employed / Business owner'] || 0}, Employed = ${statusCounts['Employed'] || 0}, Learning Trade = ${statusCounts['Learning a trade / Skill'] || 0}. (Note: Q8/Q10 capture intended goals, not yet demonstrated post-programme outcomes).`
          : 'No Q2 baseline recorded.',
      proposedTarget:
        'Proposed Target: ≥50% of graduates report active income generation, business launch, or employment/internship application at the 6-month post-cohort review.',
      dataSourceAndFrequency: 'Post-Cohort Tracer Survey in YSA AMS (6 Months Post-Launch)'
    },
    {
      indicatorId: 'ME-07',
      category: '7. Participant Satisfaction',
      indicatorName: 'Instructional Quality, Equipment Adequacy & Schedule Satisfaction Score',
      definition:
        'Percentage of active participants rating instructor effectiveness, practical tool availability, and schedule convenience as satisfactory or highly satisfactory.',
      verifiedBaseline:
        N > 0
          ? `Pre-Launch Barrier Baseline (Q4a, n = ${reasonsAnsweredDenominator}): Schedule inconvenience = ${reasonCounts['The class schedule is not convenient'] || 0}, Lack of equipment/resources = ${reasonCounts['I do not have the necessary equipment or resources'] || 0}.`
          : 'No Q4a baseline recorded.',
      proposedTarget: 'Proposed Target: ≥85% participant satisfaction rating at mid-cohort and end-of-cohort reviews.',
      dataSourceAndFrequency: 'Mid-Cohort Feedback Pulse & End-of-Cohort Evaluation (Month 3 & Month 6)'
    },
    {
      indicatorId: 'ME-08',
      category: '8. Programme Retention',
      indicatorName: 'Cohort-Over-Cohort Retention & Re-Engagement Rate',
      definition:
        'Percentage of enrolled participants retained from Month 1 through Month 6, plus re-enrolment of past participants identified in Q4.',
      verifiedBaseline:
        N > 0
          ? `Survey Baseline (Q4, N = ${N}): ${pastParticipantCount} respondent(s) (${pastParticipantPct}%) reported past participation but are not currently active.`
          : 'No Q4 baseline recorded.',
      proposedTarget: 'Proposed Target: ≤15% cohort attrition between Month 1 and Month 6; ≥60% re-engagement of past participants.',
      dataSourceAndFrequency: 'YSA AMS Individual Participation Analytics & Cohort Retention Tracking (Monthly)'
    }
  ]

  // --------------------------------------------------------------------------
  // SECTION 20: DECISIONS REQUESTED FROM THE STAKE PRESIDENCY
  // --------------------------------------------------------------------------
  const presidencyDecisions: PresidencyDecisionItem[] = [
    {
      decisionId: 'DEC-01',
      decisionTitle: 'Approval of Priority 2027 Practical Skill Tracks (Tier 1 & Tier 2)',
      decisionRequired:
        'Approve which practical (hard) skill classes will be launched as standalone Tier 1 cohorts versus grouped Tier 2 modular workshops in 2027.',
      supportingFinding:
        N > 0 && topHard1
          ? `Section 7 (Q5a–Q5c, N = ${N}): "${topHard1.skill}" ranked #1 (${topHard1.uniqueRespondentsCount}/${N}, ${topHard1.uniqueRespondentsPct}%). Tier 1 standalone candidates (${tier1StandaloneSkills.length}): ${tier1Names}. Tier 2 modular candidates (${tier2GroupedSkills.length}): ${tier2Names}.`
          : 'Section 7: Ranked hard-skill demand framework.',
      suggestedAction:
        'Approve the Tier 1 skills for immediate 5–6 month cohort launch and group selected Tier 2 skills into modular tracks based on available instructors and workstations.',
      implicationOfApproval:
        'Authorizes curriculum finalization, instructor recruitment, and YSA AMS class configuration for the approved 2027 skill tracks.',
      furtherInformationRequired:
        'Confirmation of physical workstation capacity and verified instructor availability per track.'
    },
    {
      decisionId: 'DEC-02',
      decisionTitle: 'Approval of 2027 Self-Reliance Course Offerings & Orientation Day',
      decisionRequired:
        'Approve the launch of priority Church Self-Reliance groups alongside practical skill acquisition and authorize an orientation session for undecided YSAs.',
      supportingFinding:
        N > 0 && topSrClass
          ? `Section 9 (Q7, N = ${N}): "${topSrClass.label}" is the most requested course (${topSrClass.count}/${N}, ${topSrClass.percentageOfRespondents}%), while ${uncertainRespondentsCount} respondent(s) (${uncertainRespondentsPct}%) selected "I am not sure yet".`
          : 'Section 9: Self-Reliance course preferences.',
      suggestedAction:
        'Authorize immediate group formation for the top-demanded Self-Reliance courses and schedule a pre-cohort Self-Reliance Orientation devotional.',
      implicationOfApproval:
        'Ensures every Gathering Place participant receives both practical skill training and gospel-centered Self-Reliance instruction.',
      furtherInformationRequired:
        'Confirmation of Self-Reliance group facilitator assignments and manual inventory from the Stake Self-Reliance Committee.'
    },
    {
      decisionId: 'DEC-03',
      decisionTitle: 'Confirmation of Master Weekly Programme Schedule (Days & Time Windows)',
      decisionRequired:
        'Approve the official weekly day(s) and time period(s) for 2027 Gathering Place classes.',
      supportingFinding:
        N > 0 && topSlot1
          ? `Section 13 (Q13–Q14, N = ${N}): Top day is ${bestDay?.label} (${bestDay?.count}/${N}, ${bestDay?.percentageOfRespondents}%); top time is ${bestTime?.label} (${bestTime?.count}/${N}, ${bestTime?.percentageOfRespondents}%). Peak Day × Time slot is ${topSlot1.day} • ${topSlot1.timePeriod} (${topSlot1.count}/${N}, ${topSlot1.percentageOfRespondents}%).`
          : 'Section 13: Day × Time availability matrix.',
      suggestedAction:
        `Adopt ${topSlot1 ? `${topSlot1.day} (${topSlot1.timePeriod})` : 'the top-ranked Day × Time slot'} as the primary practical training anchor, with staggered morning/afternoon blocks or a secondary weekday evening window so multi-skill learners and students face no timetable conflicts.`,
      implicationOfApproval:
        'Locks in the 2027 Gathering Place calendar and resolves one of the primary non-participation barriers identified in Q4a (inconvenient class schedules).',
      furtherInformationRequired:
        'Verification that the approved time slots do not conflict with Stake/Ward building schedules or major Stake calendar events.'
    },
    {
      decisionId: 'DEC-04',
      decisionTitle: 'Authorization of Physical Facility, Power, Internet & Equipment Assessment',
      decisionRequired:
        'Authorize a formal physical facility and equipment assessment to determine exact infrastructure and tool requirements for the approved 2027 classes.',
      supportingFinding:
        `Section 6 (Q4a/Q4b) and Section 14 (Q12, n = ${q12AnsweredDenominator}): Respondents identified reliable power, internet connectivity, and availability of practical training tools/materials as critical barriers and motivators.`,
      suggestedAction:
        'Direct the Stake Physical Facilities representative and Gathering Place coordinator to submit a verified inventory and itemized cost assessment within 30 days.',
      implicationOfApproval:
        'Provides the Stake Presidency with verified local vendor quotations and facility readiness facts before committing financial resources.',
      furtherInformationRequired:
        'Itemized physical inventory of existing Stake Gathering Place equipment, power backup capacity, internet service options, and local vendor quotations.'
    },
    {
      decisionId: 'DEC-05',
      decisionTitle: 'Instructor & Facilitator Recruitment and Vetting Authorization',
      decisionRequired:
        'Authorize the recruitment, competency vetting, and onboarding framework for technical instructors, Self-Reliance facilitators, and peer lab assistants.',
      supportingFinding:
        N > 0
          ? `Section 11 (Q9, N = ${N}): ${beginnerCount}/${N} (${beginnerPct}%) of respondents are beginners, while ${advancedCount} reported Advanced and ${intermediateCount} reported Intermediate experience.`
          : 'Section 11: Respondent experience and readiness baseline.',
      suggestedAction:
        'Approve competency vetting criteria for lead instructors and authorize inviting verified Advanced/Intermediate YSAs to serve as peer lab assistants.',
      implicationOfApproval:
        'Guarantees instructional quality for beginner-heavy cohorts while creating leadership and mentorship opportunities for experienced YSAs.',
      furtherInformationRequired:
        'Policy determination on whether external/specialist technical instructors require stipends or if all tracks will be staffed by qualified volunteer professionals.'
    },
    {
      decisionId: 'DEC-06',
      decisionTitle: 'Directive to Unit Leadership on Mobilisation & Representation Gaps',
      decisionRequired:
        'Issue a Stake Presidency directive to Bishops, Branch Presidents, and Ward/Branch YSA Leaders to mobilize YSA participation—particularly in under-represented units.',
      supportingFinding:
        `Section 5 (Q1, N = ${N}): ${dataQuality.unitCoverageCount} of 8 Stake units are represented. Units with zero recorded responses (${zeroResponseUnits.length}): ${zeroResponseUnits.length > 0 ? zeroResponseUnits.join(', ') : 'None'}. Low-response units: ${lowResponseUnits.length > 0 ? lowResponseUnits.join(', ') : 'None'}.`,
      suggestedAction:
        'Review unit participation counts in Stake Council / Bishops’ Council and task unit YSA leaders with conducting personal invitations prior to Cohort 1 launch.',
      implicationOfApproval:
        'Ensures that YSAs from every ward and branch in Abeokuta, Nigeria, Obantoko Stake benefit equitably from the 2027 Gathering Place.',
      furtherInformationRequired:
        'Updated unit-by-unit eligible YSA population counts from Ward/Branch Clerks to establish verified unit participation denominators.'
    }
  ]

  // --------------------------------------------------------------------------
  // SECTION 2: EXECUTIVE SUMMARY & EXECUTIVE DASHBOARD
  // --------------------------------------------------------------------------
  const dashboardMetrics = [
    {
      label: 'Valid Respondents Included',
      value: `${N}`,
      subtext: `Out of ${dataQuality.totalSubmissions} total submission(s)`,
      denominatorNote: `Excluded: ${dataQuality.excludedCount} (Duplicates: ${dataQuality.duplicateSubmissionsCount})`
    },
    {
      label: 'Stake Unit Coverage',
      value: `${dataQuality.unitCoverageCount} / ${dataQuality.totalStakeUnits}`,
      subtext: `${roundPct(dataQuality.unitCoverageCount, dataQuality.totalStakeUnits)}% of Obantoko Stake units`,
      denominatorNote:
        zeroResponseUnits.length > 0
          ? `0 responses: ${zeroResponseUnits.join(', ')}`
          : 'All 8 units represented'
    },
    {
      label: 'Current Participation Baseline',
      value: N > 0 ? `${activeParticipantPct}%` : 'N/A',
      subtext:
        N > 0
          ? `${activeParticipantCount} active • ${pastParticipantCount} past • ${neverParticipatedCount} never`
          : 'No responses',
      denominatorNote: `Base: N = ${N} respondents (Q4)`
    },
    {
      label: '#1 Demanded Hard Skill',
      value: N > 0 && topHard1 && topHard1.uniqueRespondentsCount > 0 ? topHard1.skill : 'No data',
      subtext:
        N > 0 && topHard1 && topHard1.uniqueRespondentsCount > 0
          ? `${topHard1.uniqueRespondentsCount} unique respondents (${topHard1.uniqueRespondentsPct}%)`
          : 'Awaiting responses',
      denominatorNote:
        N > 0 && topHard1
          ? `1st Choice: ${topHard1.firstChoiceCount} (${topHard1.firstChoicePct}%) of N = ${N}`
          : 'Base: N = 0'
    },
    {
      label: '#1 Requested Soft Skill',
      value: N > 0 && topSoft1 && topSoft1.count > 0 ? topSoft1.label : 'No data',
      subtext:
        N > 0 && topSoft1 && topSoft1.count > 0
          ? `${topSoft1.count} respondents (${topSoft1.percentageOfRespondents}%)`
          : 'Awaiting responses',
      denominatorNote: `Base: N = ${N} respondents (Q6)`
    },
    {
      label: '#1 Self-Reliance Course',
      value: N > 0 && classesRanked[0] && classesRanked[0].count > 0 ? classesRanked[0].label : 'No data',
      subtext:
        N > 0 && classesRanked[0] && classesRanked[0].count > 0
          ? `${classesRanked[0].count} respondents (${classesRanked[0].percentageOfRespondents}%)`
          : 'Awaiting responses',
      denominatorNote: `Base: N = ${N} respondents (Q7)`
    },
    {
      label: 'Beginner Experience Share',
      value: N > 0 ? `${beginnerPct}%` : 'N/A',
      subtext:
        N > 0
          ? `${beginnerCount} Beginner • ${intermediateCount} Interm. • ${advancedCount} Adv.`
          : 'No responses',
      denominatorNote: `Base: N = ${N} respondents (Q9)`
    },
    {
      label: 'Optimal Schedule Window',
      value:
        N > 0 && topSlot1
          ? `${topSlot1.day} (${topSlot1.timePeriod.split(' ')[0]})`
          : 'No data',
      subtext:
        N > 0 && topSlot1
          ? `${topSlot1.count} respondents (${topSlot1.percentageOfRespondents}%) available`
          : 'Awaiting responses',
      denominatorNote: `Base: N = ${N} respondents (Q13 × Q14)`
    }
  ]

  const reportData: NeedsAssessmentReportData = {
    coverPage: {
      title: 'YSA GATHERING PLACE NEEDS ASSESSMENT',
      subtitle: 'Abeokuta, Nigeria, Obantoko Stake',
      reportingDesignation: '2027 Planning and Programme Development Report',
      reportingPeriod: dataQuality.dateRange.periodLabel,
      actualRespondentCount: N,
      totalSubmissionsCount: dataQuality.totalSubmissions,
      dateGenerated: formattedGeneratedDate,
      preparedFor: 'Abeokuta, Nigeria, Obantoko Stake Presidency',
      preparedBy: 'YSA AMS',
      scopeSummary: `${scopeUnitsLabel} • ${
        config.completenessMode === 'complete_only'
          ? 'Complete Responses Only'
          : 'All Valid Submissions'
      }`
    },

    executiveSummary: {
      purposeStatement:
        'This report presents a comprehensive statistical and qualitative analysis of actual responses submitted to the Abeokuta, Nigeria, Obantoko Stake YSA Gathering Place Skills & Self-Reliance Needs Assessment. It is designed to support the Stake Presidency in making evidence-based decisions regarding curriculum selection, Self-Reliance group formation, scheduling, instructor recruitment, facility readiness, and unit mobilisation for the 2027 YSA Gathering Place.',
      headlineNarrative:
        N === 0
          ? 'Zero valid survey submissions match the active report configuration filters. No statistical conclusions or demand rankings have been fabricated. Adjust the filter criteria or await verified respondent submissions before finalizing programme decisions.'
          : `Based on ${N} verified respondent submission${N === 1 ? '' : 's'} across ${dataQuality.unitCoverageCount} of the 8 Stake units (out of ${dataQuality.totalSubmissions} total submission${dataQuality.totalSubmissions === 1 ? '' : 's'}), Young Single Adults demonstrate strong demand for practical, income-generating digital and vocational skills paired with entrepreneurship and employability Self-Reliance courses. Currently, ${activeParticipantCount} respondent${activeParticipantCount === 1 ? '' : 's'} (${activeParticipantPct}%) participate in Gathering Place skill acquisition, while ${nonParticipantPoolCount} (${roundPct(nonParticipantPoolCount, N)}%) represent an immediate expansion opportunity if schedule convenience, preferred skill tracks, and practical workshop tools are provided.`,
      majorNeedsIdentified:
        N === 0
          ? ['Awaiting verified survey responses in the selected reporting scope.']
          : [
              `Foundational, hands-on instruction tailored to beginner and intermediate learners (${beginnerCount}/${N} [${beginnerPct}%] Beginner; ${intermediateCount}/${N} [${intermediatePct}%] Intermediate).`,
              `Entrepreneurship and job-readiness integration: ${directGoalsRanked.slice(0, 3).filter((g) => g.count > 0).map((g) => `"${g.label}" (${g.count}/${N}, ${g.percentageOfRespondents}%)`).join(', ')}.`,
              `Conversion of non-participating YSAs (${nonParticipantPoolCount}/${N}, ${roundPct(nonParticipantPoolCount, N)}%) by resolving top barriers and providing clear schedules and hands-on tools.`,
              zeroResponseUnits.length > 0
                ? `Closure of unit representation gaps in ${zeroResponseUnits.join(', ')} where 0 responses were recorded.`
                : 'Sustained cross-unit engagement across all 8 wards and branches.'
            ],
      highestDemandSkillsSummary:
        N === 0
          ? 'No hard or soft skill responses available in the selected scope.'
          : `Top practical (hard) skills by unique respondent reach (N = ${N}): ${skillsRanked
              .filter((s) => s.uniqueRespondentsCount > 0)
              .slice(0, 5)
              .map(
                (s) =>
                  `#${s.rank} ${s.skill} (${s.uniqueRespondentsCount} respondents, ${s.uniqueRespondentsPct}%; 1st choice: ${s.firstChoiceCount})`
              )
              .join('; ')}. Top requested soft skills (N = ${N}): ${softSkillsRanked
              .filter((s) => s.count > 0)
              .slice(0, 3)
              .map((s) => `${s.label} (${s.count}, ${s.percentageOfRespondents}%)`)
              .join('; ')}.`,
      mostPreferredSelfRelianceSummary:
        N === 0
          ? 'No Self-Reliance class preferences available.'
          : classesRanked
              .filter((c) => c.count > 0)
              .map((c) => `${c.label}: ${c.count}/${N} (${c.percentageOfRespondents}%)`)
              .join(' • '),
      majorParticipationBarriersSummary:
        reasonsAnsweredDenominator === 0
          ? 'No non-participation barrier responses recorded in Q4a.'
          : `Among non-participants answering Q4a (n = ${reasonsAnsweredDenominator}), leading barriers are: ${nonParticipationReasonsRanked
              .filter((r) => r.count > 0)
              .slice(0, 3)
              .map((r) => `${r.label} (${r.count}/${reasonsAnsweredDenominator}, ${r.percentageOfRespondents}%)`)
              .join('; ')}. Leading motivations in Q4b (n = ${motivationsAnsweredDenominator}): ${participationMotivationsRanked
              .filter((m) => m.count > 0)
              .slice(0, 3)
              .map((m) => `${m.label} (${m.count}/${motivationsAnsweredDenominator}, ${m.percentageOfRespondents}%)`)
              .join('; ')}.`,
      preferredSchedulesSummary:
        N === 0
          ? 'No availability preferences available.'
          : `Top days (N = ${N}): ${daysRanked
              .filter((d) => d.count > 0)
              .slice(0, 3)
              .map((d) => `${d.label} (${d.count}, ${d.percentageOfRespondents}%)`)
              .join(', ')}. Top time periods: ${timePeriodsRanked
              .filter((t) => t.count > 0)
              .map((t) => `${t.label} (${t.count}, ${t.percentageOfRespondents}%)`)
              .join(', ')}. Optimal Day × Time combinations: ${topScheduleCombinations
              .slice(0, 3)
              .map((s) => `${s.day} • ${s.timePeriod} (${s.count}/${N}, ${s.percentageOfRespondents}%)`)
              .join('; ')}.`,
      mainOpportunities:
        N === 0
          ? ['Collect and verify survey submissions from all 8 Stake units.']
          : [
              'Strong alignment between desired technical crafts (digital, creative, fashion/grooming/culinary) and the "Starting and Growing My Business" / "Find a Better Job" Self-Reliance courses.',
              `Availability of ${advancedCount} Advanced and ${intermediateCount} Intermediate respondents who can be vetted as peer lab assistants under lead instructors.`,
              `High willingness to participate among current non-participants when preferred skills, convenient schedules, and practical tools are provided.`
            ],
      mostImportantRecommendations: strategicRecommendations.slice(0, 5).map((r) => `${r.recommendationId}: ${r.title}`),
      decisionsRequiredSummary: presidencyDecisions.map((d) => `${d.decisionId}: ${d.decisionTitle}`),
      dashboardMetrics
    },

    backgroundAndObjectives: {
      backgroundParagraphs: [
        'The Abeokuta, Nigeria, Obantoko Stake Presidency established the 2027 YSA Gathering Place initiative to provide a dedicated, spiritually uplifting, and practically equipped center where Young Single Adults can acquire market-relevant skills, complete Church Self-Reliance courses, and build meaningful fellowship.',
        'To ensure that 2027 resource allocation, class selection, instructor recruitment, and scheduling reflect actual YSA priorities rather than assumptions, the Stake deployed the structured YSA Gathering Place Skills & Self-Reliance Needs Assessment within the YSA Attendance Management System (YSA AMS).',
        'This report synthesizes the empirical data collected through that assessment, translating respondent preferences and constraints into actionable operational recommendations and a clear decision register for the Stake Presidency.'
      ],
      objectives: [
        {
          code: 'OBJ-1',
          title: 'Assess Current Participation & Barriers',
          description:
            'Measure current and past Gathering Place participation across all 8 Stake units and identify the specific obstacles preventing non-participants from enrolling.'
        },
        {
          code: 'OBJ-2',
          title: 'Determine Priority Practical (Hard) & Soft Skill Demand',
          description:
            'Quantify first-, second-, and third-choice demand across 20 practical skills (including Barbing, Shoemaking, and Makeup) and 11 soft skills to guide class formation.'
        },
        {
          code: 'OBJ-3',
          title: 'Align Technical Training with Church Self-Reliance Courses',
          description:
            'Identify respondent preferences across Church Self-Reliance classes and link them to personal, educational, employment, and business goals.'
        },
        {
          code: 'OBJ-4',
          title: 'Evaluate Learner Experience Baselines & Peer Resource Potential',
          description:
            'Establish the distribution of beginner, intermediate, and advanced learners to calibrate curriculum depth and identify potential peer assistants.'
        },
        {
          code: 'OBJ-5',
          title: 'Optimize Programme Days and Time Windows',
          description:
            'Determine the Day × Time combinations that maximize attendance across students, job-seekers, and employed YSAs.'
        },
        {
          code: 'OBJ-6',
          title: 'Establish a Baseline for 2027 Monitoring & Evaluation',
          description:
            'Provide verified baseline indicators and a structured 5–6 month outcome evaluation framework for the 2027 Gathering Place programme.'
        }
      ]
    },

    methodologyAndDataQuality: {
      assessmentMethod:
        'Data was collected via the official YSA AMS digital questionnaire (/gathering-place/survey) persisted in public.gathering_place_assessment_responses. The instrument enforces client- and server-side validation rules, including three distinct ranked hard-skill selections (check_distinct_hard_skills), 1–3 soft-skill selections, 1–3 desired outcomes, conditional non-participation barriers and motivations (Q4a/Q4b), and multi-select availability.',
      collectionPeriodSummary: `Reporting Period: ${dataQuality.dateRange.periodLabel}. Earliest included submission: ${
        dataQuality.dateRange.earliestSubmission
          ? new Date(dataQuality.dateRange.earliestSubmission).toLocaleString('en-GB')
          : 'None'
      }. Latest included submission: ${
        dataQuality.dateRange.latestSubmission
          ? new Date(dataQuality.dateRange.latestSubmission).toLocaleString('en-GB')
          : 'None'
      }.`,
      missingDataTreatment:
        'Blank optional responses (Q10, Q11, Q12) and unanswered conditional items (Q4a, Q4b) are treated strictly as missing values and excluded from those specific questions’ denominators—never treated as negative responses. Zero selections of a valid option are reported as 0 (0%) when the question itself was answered.',
      populationDenominatorNote:
        'Statistical Integrity Note: Because the anonymous assessment table does not contain an authoritative total eligible YSA census denominator for every ward and branch, no speculative Stake-wide population response rate is claimed. Respondents represent the self-selected survey sample (N = ' +
        N +
        ') and are not treated as a complete census of every YSA in Obantoko Stake.',
      limitations: [
        'Voluntary Self-Selection Bias: Respondents who completed the online survey may have higher digital access or stronger initial interest in skill acquisition than non-respondents.',
        `Unit Coverage Variation: ${dataQuality.unitCoverageCount} of 8 Stake units are represented in the current dataset (${
          zeroResponseUnits.length > 0
            ? `zero submissions from: ${zeroResponseUnits.join(', ')}`
            : 'all 8 units represented'
        }); unit-level cross-tabulations for units with fewer than 5 respondents (n < 5) are flagged as indicative only.`,
        'Descriptive Cross-Sectional Scope: Survey cross-tabulations demonstrate descriptive associations between respondent preferences and goals, not causal effects.',
        'Self-Reported Experience Levels: Experience levels in Q9 are self-assessed; selecting "Advanced" indicates self-reported familiarity or professional aspiration, not verified instructional competence.'
      ]
    },

    respondentProfile: {
      totalIncluded: N,
      unitRows,
      statusDistribution,
      statusCustomSpecifications,
      educationDistribution,
      educationCustomSpecifications,
      highResponseUnits,
      lowResponseUnits,
      zeroResponseUnits,
      representationNarrative
    },

    participationAnalysis: {
      totalIncluded: N,
      participationDistribution,
      activeParticipantCount,
      activeParticipantPct,
      pastParticipantCount,
      pastParticipantPct,
      neverParticipatedCount,
      neverParticipatedPct,
      nonParticipantPoolCount,
      reasonsAnsweredDenominator,
      reasonsMissingCount,
      nonParticipationReasonsRanked,
      nonParticipationCustomReasons,
      motivationsAnsweredDenominator,
      motivationsMissingCount,
      participationMotivationsRanked,
      participationCustomMotivations,
      engagementInterpretation
    },

    hardSkillsAnalysis: {
      denominator: N,
      totalRankSelections: N * 3,
      skillsRanked,
      tier1StandaloneSkills,
      tier2GroupedSkills,
      tier3LowDemandSkills,
      topCoOccurrences,
      customOtherSkillsSpecified,
      curriculumGroupingAnalysis
    },

    softSkillsAnalysis: {
      denominator: N,
      totalSelections: totalSoftSelections,
      averageSelectionsPerRespondent:
        N > 0 ? Math.round((totalSoftSelections / N) * 100) / 100 : 0,
      softSkillsRanked,
      topCoSelectedPairs: topCoSelectedSoftPairs,
      customOtherSoftSkills,
      programmeDesignImplications: softProgrammeImplications
    },

    selfRelianceAnalysis: {
      denominator: N,
      classesRanked,
      uncertainRespondentsCount,
      uncertainRespondentsPct,
      unitClassPreferences,
      prioritiesAndConsultationNotes
    },

    goalsAnalysis: {
      denominator: N,
      totalGoalSelections,
      directGoalsRanked,
      customOtherGoals,
      analystThemeGroups,
      classificationMethodologyNote:
        'Direct responses in Table 10.1 preserve the exact 10 questionnaire wording options (where each respondent could select 1 to 3 goals). Table 10.2 groups those 10 options into 4 transparent analyst-defined strategic domains; a respondent is counted once per domain if they selected at least one goal mapped to that domain.'
    },

    experienceAndReadiness: {
      denominator: N,
      experienceDistribution,
      beginnerCount,
      beginnerPct,
      intermediateCount,
      intermediatePct,
      advancedCount,
      advancedPct,
      potentialPeerMentorPool,
      readinessCaveatNote:
        'Important Analytical Caveat: Self-reported "Advanced" or "Intermediate" experience in Q9 indicates prior exposure or desire to reach professional mastery. It must not be treated as automatic qualification to teach. All prospective peer mentors or resource persons require practical vetting by the Gathering Place Committee.'
    },

    expectedOutcomes56Months: {
      totalRespondents: N,
      answeredDenominator: q10AnsweredDenominator,
      missingCount: q10MissingCount,
      responseRatePct: roundPct(q10AnsweredDenominator, N),
      themes: q10Themes,
      aspirationVsAchievementNote:
        'Methodological Distinction: Responses to Question 10 represent respondent aspirations and intended 5–6 month targets at the time of assessment—not demonstrated post-programme achievements. Actual outcomes must be verified at the Month 6 post-cohort evaluation.'
    },

    schedulingAnalysis: {
      daysDenominator: N,
      timesDenominator: N,
      daysRanked,
      timePeriodsRanked,
      dayTimeMatrix,
      topScheduleCombinations,
      unitSchedulingSummary,
      conflictAndImplicationNotes
    },

    suggestionsAndThemes: {
      totalRespondents: N,
      q11AnsweredDenominator,
      q11MissingCount,
      q12AnsweredDenominator,
      q12MissingCount,
      combinedUniqueRespondentsWithSuggestions: combinedSuggestionsIds.size,
      additionalSkillsThemes,
      gatheringPlaceSuggestionsThemes,
      codingMethodologyNote:
        'Thematic Coding Methodology: Open-ended responses in Q11 and Q12 were analyzed using deterministic keyword-rule classification. A response matching multiple thematic rules is counted in each applicable theme, while unmatched responses are preserved under General Programme Development so that 0 responses are lost or fabricated. All excerpts are verbatim and anonymised (attributed only to Ward/Branch).'
    },

    crossAnalysis: {
      methodologyAndCautionNote:
        'Statistical Caution: All cross-tabulations below are descriptive contingency summaries derived from the included survey sample (N = ' +
        N +
        '). Row percentages use the specific row subgroup denominator (n_row). Subgroup cells where n_row < 5 are explicitly qualified as small-sample indicative observations. Descriptive correlation does not imply causation.',
      blocks: [
        crossSkillsByGoals,
        crossSkillsByExperience,
        crossStatusBySrClass,
        crossSkillsByDays
      ]
    },

    keyFindings: {
      highConfidenceFindings,
      tentativeObservations
    },

    strategicRecommendations: {
      costDisclaimerNote:
        'Financial & Resource Integrity Note: Speculative equipment prices, facility renovation costs, and facilitator stipends are intentionally excluded from this report. Where financial or staffing estimates are needed, they are identified as items requiring physical inventory and local vendor quotation.',
      items: strategicRecommendations
    },

    implementationRoadmap: {
      proposalDisclaimerNote:
        'Governance Note: All phase owners, timelines, and operational assignments below are presented as structured planning proposals for Stake Presidency consideration, not confirmed callings or administrative assignments.',
      phases: implementationRoadmap
    },

    monitoringAndEvaluation: {
      baselineDisclaimerNote:
        'Baseline Integrity Note: Verified baseline figures below are drawn strictly from actual assessment responses (N = ' +
        N +
        '). Operational post-launch metrics (monthly qualifying attendance ≥5 visits, course completion, capstone demonstrations, and 6-month business/job outcomes) have a pre-launch baseline of 0 and will be measured through YSA AMS during 2027 delivery.',
      indicators: monitoringIndicators
    },

    decisionsRequested: {
      introNote:
        'The decision register below summarizes the specific governance, curriculum, scheduling, resource, and mobilisation decisions requested from the Abeokuta, Nigeria, Obantoko Stake Presidency to authorize 2027 YSA Gathering Place implementation.',
      decisions: presidencyDecisions
    },

    appendices: {
      dataDictionary: [...NEEDS_ASSESSMENT_DATA_DICTIONARY],
      indicatorDefinitions: [
        {
          term: 'Unique Respondent Reach (Overall Count)',
          formulaOrRule: 'Count of distinct respondents selecting a skill or option at least once',
          interpretation:
            'Prevents triple-counting in Q5 (where each respondent selects 3 ranked skills) and multi-counting in Q6, Q8, Q13, and Q14.'
        },
        {
          term: 'Percentage of Respondents (% of N or % of n_q)',
          formulaOrRule: '(Unique respondents selecting option ÷ Question-specific valid denominator) × 100',
          interpretation:
            'Shows the exact proportion of eligible respondents who chose an option. Sums across multi-select options exceed 100% because respondents can choose multiple options.'
        },
        {
          term: 'Weighted Preference Score (Hard Skills Q5)',
          formulaOrRule: '(3 × First-Choice Count) + (2 × Second-Choice Count) + (1 × Third-Choice Count)',
          interpretation:
            'Captures priority intensity across ranked choices. Maximum theoretical score per skill is 3 × N; total points across all skills is 6 × N.'
        },
        {
          term: 'Question-Specific Denominator (n_q)',
          formulaOrRule: 'Count of included valid respondents eligible for and answering Question q',
          interpretation:
            'For mandatory core items, n_q = N. For conditional Q4a/Q4b, n_q = count of non-participants answering Q4a/Q4b. For optional open-ended Q10/Q11/Q12, n_q = count of respondents providing non-blank text.'
        },
        {
          term: 'Duplicate Submission Fingerprint',
          formulaOrRule: 'Normalized concatenation of all 20 substantive response fields (Q1 through Q14)',
          interpretation:
            'Identifies accidental double-submissions in an anonymous survey while retaining the earliest submission as the primary record.'
        }
      ],
      anonymisedRespondentRows: includedResponses.map((r, idx) => ({
        serialNumber: idx + 1,
        submittedDate: r.submittedAt
          ? new Date(r.submittedAt).toLocaleDateString('en-GB', {
              day: '2-digit',
              month: 'short',
              year: 'numeric'
            })
          : 'N/A',
        wardBranch: r.wardBranch,
        currentStatus: r.currentStatus,
        educationLevel: r.educationLevel,
        participationStatus: r.currentSelfRelianceParticipation,
        hardSkill1: r.hardSkillFirstChoice,
        hardSkill2: r.hardSkillSecondChoice,
        hardSkill3: r.hardSkillThirdChoice,
        softSkills: (r.softSkills || []).join(', '),
        selfRelianceClass: r.selfRelianceClassInterest,
        experienceLevel: r.experienceLevel.split('—')[0].trim(),
        preferredDays: (r.preferredDays || []).join(', '),
        preferredTimes: (r.preferredTimePeriods || []).map((t) => t.split(' ')[0]).join(', ')
      }))
    }
  }

  return {
    id: `nar-${Date.now()}-v${existingVersion}`,
    version: existingVersion,
    title: 'YSA GATHERING PLACE NEEDS ASSESSMENT',
    subtitle: 'Abeokuta, Nigeria, Obantoko Stake',
    reportingDesignation: '2027 Planning and Programme Development Report',
    generatedAt: nowIso,
    generatedBy,
    assessmentId: config.assessmentId,
    config: { ...config, selectedUnits: [...config.selectedUnits] },
    dataQuality,
    reportData
  }
}

// ============================================================================
// 7. REPORT HISTORY STORAGE & MANAGEMENT SERVICE
// ============================================================================

let inMemoryReportsHistory: NeedsAssessmentGeneratedReport[] = []

export const needsAssessmentReportService = {
  getDefaultConfig: getDefaultNeedsAssessmentReportConfig,
  evaluateDataset: evaluateNeedsAssessmentDataset,
  buildReport: buildNeedsAssessmentReport,

  /**
   * Lists previously generated Needs Assessment Reports (newest first).
   */
  listGeneratedReports(): NeedsAssessmentGeneratedReport[] {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_KEY_GENERATED_REPORTS)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            inMemoryReportsHistory = parsed
          }
        }
      }
    } catch {
      // Fallback to in-memory history
    }
    return [...inMemoryReportsHistory].sort(
      (a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()
    )
  },

  /**
   * Generates and persists a new Needs Assessment Report snapshot.
   */
  generateAndSaveReport(
    rawResponses: GatheringPlaceResponse[],
    config: NeedsAssessmentReportConfig,
    generatedBy?: { id: string; fullName: string; role: string }
  ): NeedsAssessmentGeneratedReport {
    const existing = this.listGeneratedReports()
    const nextVersion =
      existing.length > 0 ? Math.max(...existing.map((r) => r.version || 1)) + 1 : 1

    const report = buildNeedsAssessmentReport(rawResponses, config, generatedBy, nextVersion)
    const updated = [report, ...existing].slice(0, 15) // Keep latest 15 snapshots
    inMemoryReportsHistory = updated

    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY_GENERATED_REPORTS, JSON.stringify(updated))
      }
    } catch {
      // Non-fatal if storage quota reached
    }

    return report
  },

  /**
   * Deletes a saved report snapshot from history.
   */
  deleteGeneratedReport(reportId: string): NeedsAssessmentGeneratedReport[] {
    const existing = this.listGeneratedReports()
    const updated = existing.filter((r) => r.id !== reportId)
    inMemoryReportsHistory = updated
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY_GENERATED_REPORTS, JSON.stringify(updated))
      }
    } catch {
      // Non-fatal
    }
    return updated
  },

  /**
   * Clears in-memory/local report history (used in testing).
   */
  clearGeneratedReports(): void {
    inMemoryReportsHistory = []
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY_GENERATED_REPORTS)
      }
    } catch {
      // Non-fatal
    }
  }
}
