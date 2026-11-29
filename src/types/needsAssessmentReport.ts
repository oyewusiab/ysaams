/**
 * ============================================================================
 * YSA Attendance Management System (YSA AMS)
 * Module: Comprehensive YSA Gathering Place Needs Assessment Report Types
 * Stake: Abeokuta, Nigeria, Obantoko Stake | 2027 Planning & Programme Report
 * ============================================================================
 */

import { GatheringPlaceResponse } from './gatheringPlace'

export type NeedsAssessmentPeriodMode = 'all' | 'custom_period'
export type NeedsAssessmentCompletenessMode = 'all_valid' | 'complete_only'

export interface NeedsAssessmentReportConfig {
  assessmentId: string
  periodMode: NeedsAssessmentPeriodMode
  startDate?: string
  endDate?: string
  selectedUnits: string[] // Subset of WARD_BRANCH_OPTIONS or all 8 units
  completenessMode: NeedsAssessmentCompletenessMode
  excludeDuplicates: boolean
  includeRespondentAppendix: boolean
}

export interface NeedsAssessmentQuestionDictionaryEntry {
  questionId: string
  questionNumber: string
  sectionTitle: string
  questionText: string
  dbTable: 'public.gathering_place_assessment_responses'
  dbColumns: string[]
  tsField: keyof GatheringPlaceResponse | string
  responseType: 'single_select' | 'ranked_3_distinct' | 'multi_select_max_3' | 'multi_select_min_1' | 'conditional_single_select' | 'optional_open_text'
  isRequired: boolean
  conditionDescription: string
  approvedOptions: readonly string[]
  validationRule: string
}

export interface NeedsAssessmentQuestionCompleteness {
  questionId: string
  questionNumber: string
  questionLabel: string
  dbColumn: string
  isRequired: boolean
  isConditional: boolean
  eligibleDenominator: number
  eligiblePopulationLabel: string
  validAnsweredCount: number
  missingCount: number
  completenessPercentage: number
}

export interface NeedsAssessmentDuplicateGroup {
  fingerprint: string
  count: number
  wardBranch: string
  primaryResponseId: string
   primarySubmittedAt: string
  duplicateResponseIds: string[]
  duplicateSubmittedAts: string[]
  summaryLabel: string
}

export interface NeedsAssessmentDataQuality {
  totalSubmissions: number
  validResponses: number
  completeResponses: number
  incompleteResponses: number
  invalidCoreResponses: number
  duplicateSubmissionsCount: number
  duplicateGroups: NeedsAssessmentDuplicateGroup[]
  excludedCount: number
  exclusionBreakdown: {
    byInvalidCore: number
    byPeriod: number
    byUnit: number
    byCompleteness: number
    byDuplicate: number
  }
  includedResponsesCount: number
  dateRange: {
    earliestSubmission: string | null
    latestSubmission: string | null
    periodLabel: string
  }
  unitCoverageCount: number
  totalStakeUnits: number
  participatingUnits: string[]
  zeroResponseUnits: string[]
  questionCompleteness: NeedsAssessmentQuestionCompleteness[]
}

export interface HardSkillDemandRow {
  rank: number
  skill: string
  firstChoiceCount: number
  firstChoicePct: number
  secondChoiceCount: number
  secondChoicePct: number
  thirdChoiceCount: number
  thirdChoicePct: number
  uniqueRespondentsCount: number
  uniqueRespondentsPct: number
  weightedScore: number
  weightedSharePct: number
  demandTier: 'Tier 1 — Standalone Priority Class' | 'Tier 2 — Modular / Grouped Track' | 'Tier 3 — Low / Deferred Demand'
  recommendedTrackGroup: string
  denominator: number
}

export interface SkillCoOccurrenceItem {
  skillA: string
  skillB: string
  coSelectionCount: number
  percentageOfRespondents: number
  denominator: number
  implication: string
}

export interface RankedOptionRow {
  rank: number
  label: string
  count: number
  percentageOfRespondents: number
  percentageOfSelections?: number
  denominator: number
  denominatorLabel: string
}

export interface UnitRepresentationRow {
  unitName: string
  unitType: 'Ward' | 'Branch'
  responseCount: number
  percentageOfTotal: number
  denominator: number
  activeParticipantsCount: number
  pastParticipantsCount: number
  neverParticipatedCount: number
  topHardSkill: string
  topSoftSkill: string
  topSelfRelianceClass: string
  topPreferredDay: string
  topPreferredTimePeriod: string
  representationStatus: 'High Representation' | 'Moderate Representation' | 'Low Representation' | 'No Submissions Recorded'
  sampleQualificationNote: string
}

export interface GoalThemeGroup {
  themeId: string
  themeTitle: string
  themeDescription: string
  mappedOptions: string[]
  uniqueRespondentsCount: number
  percentageOfRespondents: number
  totalSelectionsInTheme: number
  denominator: number
}

export interface QualitativeThemeItem {
  themeId: string
  themeTitle: string
  themeDescription: string
  classificationRule: string
  responseCount: number
  percentageOfAnswered: number
  denominator: number
  denominatorLabel: string
  excerpts: Array<{
    responseId: string
    wardBranch: string
    excerptText: string
    submittedAt: string
  }>
  practicalImplication: string
}

export interface CrossTabCell {
  rowLabel: string
  colLabel: string
  count: number
  rowPct: number
  rowDenominator: number
}

export interface CrossTabAnalysisBlock {
  id: string
  title: string
  subtitle: string
  rowDimension: string
  colDimension: string
  denominator: number
  denominatorLabel: string
  rowLabels: string[]
  colLabels: string[]
  cells: CrossTabCell[]
  narrativeFindings: string[]
  smallSampleWarning: string | null
}

export interface KeyFindingItem {
  rank: number
  findingId: string
  title: string
  confidenceLevel: 'High-Confidence Finding' | 'Tentative / Exploratory Observation'
  whatDataShows: string
  supportingFigures: string
  interpretation: string
  operationalImplication: string
}

export interface StrategicRecommendationItem {
  recommendationId: string
  domain: string
  priority: 'Immediate Priority' | 'High Priority' | 'Medium Priority' | 'Planning Consideration'
  title: string
  recommendation: string
  traceabilityTag: string
  supportingEvidence: string
  operationalRequirement: string
  costAndResourceNote: string
}

export interface RoadmapPhaseItem {
  phaseNumber: number
  phaseTitle: string
  indicativeTimeline: string
  proposedOwner: string
  objectives: string[]
  keyActivities: string[]
  deliverables: string[]
}

export interface MonitoringIndicatorItem {
  indicatorId: string
  category: string
  indicatorName: string
  definition: string
  verifiedBaseline: string
  proposedTarget: string
  dataSourceAndFrequency: string
}

export interface PresidencyDecisionItem {
  decisionId: string
  decisionTitle: string
  decisionRequired: string
  supportingFinding: string
  suggestedAction: string
  implicationOfApproval: string
  furtherInformationRequired: string
}

export interface NeedsAssessmentReportData {
  // Section 1: Cover Page
  coverPage: {
    title: 'YSA GATHERING PLACE NEEDS ASSESSMENT'
    subtitle: 'Abeokuta, Nigeria, Obantoko Stake'
    reportingDesignation: '2027 Planning and Programme Development Report'
    reportingPeriod: string
    actualRespondentCount: number
    totalSubmissionsCount: number
    dateGenerated: string
    preparedFor: 'Abeokuta, Nigeria, Obantoko Stake Presidency'
    preparedBy: 'YSA AMS'
    scopeSummary: string
  }

  // Section 2: Executive Summary
  executiveSummary: {
    purposeStatement: string
    headlineNarrative: string
    majorNeedsIdentified: string[]
    highestDemandSkillsSummary: string
    mostPreferredSelfRelianceSummary: string
    majorParticipationBarriersSummary: string
    preferredSchedulesSummary: string
    mainOpportunities: string[]
    mostImportantRecommendations: string[]
    decisionsRequiredSummary: string[]
    dashboardMetrics: Array<{
      label: string
      value: string
      subtext: string
      denominatorNote: string
    }>
  }

  // Section 3: Background and Objectives
  backgroundAndObjectives: {
    backgroundParagraphs: string[]
    objectives: Array<{
      code: string
      title: string
      description: string
    }>
  }

  // Section 4: Methodology and Data Quality
  methodologyAndDataQuality: {
    assessmentMethod: string
    collectionPeriodSummary: string
    missingDataTreatment: string
    populationDenominatorNote: string
    limitations: string[]
  }

  // Section 5: Respondent Profile and Unit Representation
  respondentProfile: {
    totalIncluded: number
    unitRows: UnitRepresentationRow[]
    statusDistribution: RankedOptionRow[]
    statusCustomSpecifications: Array<{ wardBranch: string; text: string }>
    educationDistribution: RankedOptionRow[]
    educationCustomSpecifications: Array<{ wardBranch: string; text: string }>
    highResponseUnits: string[]
    lowResponseUnits: string[]
    zeroResponseUnits: string[]
    representationNarrative: string
  }

  // Section 6: Gathering Place Participation and Engagement
  participationAnalysis: {
    totalIncluded: number
    participationDistribution: RankedOptionRow[]
    activeParticipantCount: number
    activeParticipantPct: number
    pastParticipantCount: number
    pastParticipantPct: number
    neverParticipatedCount: number
    neverParticipatedPct: number
    nonParticipantPoolCount: number
    reasonsAnsweredDenominator: number
    reasonsMissingCount: number
    nonParticipationReasonsRanked: RankedOptionRow[]
    nonParticipationCustomReasons: Array<{ wardBranch: string; text: string; date: string }>
    motivationsAnsweredDenominator: number
    motivationsMissingCount: number
    participationMotivationsRanked: RankedOptionRow[]
    participationCustomMotivations: Array<{ wardBranch: string; text: string; date: string }>
    engagementInterpretation: string[]
  }

  // Section 7: Hard Skills Demand Analysis
  hardSkillsAnalysis: {
    denominator: number
    totalRankSelections: number
    skillsRanked: HardSkillDemandRow[]
    tier1StandaloneSkills: HardSkillDemandRow[]
    tier2GroupedSkills: HardSkillDemandRow[]
    tier3LowDemandSkills: HardSkillDemandRow[]
    topCoOccurrences: SkillCoOccurrenceItem[]
    customOtherSkillsSpecified: Array<{ choiceRank: '1st Choice' | '2nd Choice' | '3rd Choice'; wardBranch: string; text: string }>
    curriculumGroupingAnalysis: Array<{
      clusterTitle: string
      skillsIncluded: string[]
      uniqueRespondentsInCluster: number
      clusterPct: number
      rationale: string
    }>
  }

  // Section 8: Soft Skills Development Needs
  softSkillsAnalysis: {
    denominator: number
    totalSelections: number
    averageSelectionsPerRespondent: number
    softSkillsRanked: RankedOptionRow[]
    topCoSelectedPairs: SkillCoOccurrenceItem[]
    customOtherSoftSkills: Array<{ wardBranch: string; text: string }>
    programmeDesignImplications: string[]
  }

  // Section 9: Self-Reliance Class Preferences
  selfRelianceAnalysis: {
    denominator: number
    classesRanked: RankedOptionRow[]
    uncertainRespondentsCount: number
    uncertainRespondentsPct: number
    unitClassPreferences: Array<{
      unitName: string
      unitRespondents: number
      topClass: string
      topClassCount: number
      topClassPct: number
    }>
    prioritiesAndConsultationNotes: string[]
  }

  // Section 10: Personal, Educational, Employment and Business Goals
  goalsAnalysis: {
    denominator: number
    totalGoalSelections: number
    directGoalsRanked: RankedOptionRow[]
    customOtherGoals: Array<{ wardBranch: string; text: string }>
    analystThemeGroups: GoalThemeGroup[]
    classificationMethodologyNote: string
  }

  // Section 11: Existing Experience and Readiness
  experienceAndReadiness: {
    denominator: number
    experienceDistribution: RankedOptionRow[]
    beginnerCount: number
    beginnerPct: number
    intermediateCount: number
    intermediatePct: number
    advancedCount: number
    advancedPct: number
    potentialPeerMentorPool: Array<{
      skill: string
      advancedCount: number
      intermediateCount: number
      beginnerCount: number
      mentorReadinessNote: string
    }>
    readinessCaveatNote: string
  }

  // Section 12: Expected Five-to-Six-Month Outcomes
  expectedOutcomes56Months: {
    totalRespondents: number
    answeredDenominator: number
    missingCount: number
    responseRatePct: number
    themes: QualitativeThemeItem[]
    aspirationVsAchievementNote: string
  }

  // Section 13: Preferred Days and Times
  schedulingAnalysis: {
    daysDenominator: number
    timesDenominator: number
    daysRanked: RankedOptionRow[]
    timePeriodsRanked: RankedOptionRow[]
    dayTimeMatrix: Array<{
      day: string
      timePeriod: string
      count: number
      percentageOfRespondents: number
      denominator: number
    }>
    topScheduleCombinations: Array<{
      rank: number
      day: string
      timePeriod: string
      count: number
      percentageOfRespondents: number
      rationale: string
    }>
    unitSchedulingSummary: Array<{
      unitName: string
      respondentCount: number
      topDay: string
      topTimePeriod: string
      topSlotLabel: string
    }>
    conflictAndImplicationNotes: string[]
  }

  // Section 14: Suggestions and Emerging Themes
  suggestionsAndThemes: {
    totalRespondents: number
    q11AnsweredDenominator: number
    q11MissingCount: number
    q12AnsweredDenominator: number
    q12MissingCount: number
    combinedUniqueRespondentsWithSuggestions: number
    additionalSkillsThemes: QualitativeThemeItem[]
    gatheringPlaceSuggestionsThemes: QualitativeThemeItem[]
    codingMethodologyNote: string
  }

  // Section 15: Cross-Analysis
  crossAnalysis: {
    methodologyAndCautionNote: string
    blocks: CrossTabAnalysisBlock[]
  }

  // Section 16: Key Findings
  keyFindings: {
    highConfidenceFindings: KeyFindingItem[]
    tentativeObservations: KeyFindingItem[]
  }

  // Section 17: Strategic Recommendations
  strategicRecommendations: {
    costDisclaimerNote: string
    items: StrategicRecommendationItem[]
  }

  // Section 18: Proposed Implementation Roadmap
  implementationRoadmap: {
    proposalDisclaimerNote: string
    phases: RoadmapPhaseItem[]
  }

  // Section 19: Monitoring and Evaluation Framework
  monitoringAndEvaluation: {
    baselineDisclaimerNote: string
    indicators: MonitoringIndicatorItem[]
  }

  // Section 20: Decisions Requested from the Stake Presidency
  decisionsRequested: {
    introNote: string
    decisions: PresidencyDecisionItem[]
  }

  // Appendices
  appendices: {
    dataDictionary: NeedsAssessmentQuestionDictionaryEntry[]
    indicatorDefinitions: Array<{
      term: string
      formulaOrRule: string
      interpretation: string
    }>
    anonymisedRespondentRows: Array<{
      serialNumber: number
      submittedDate: string
      wardBranch: string
      currentStatus: string
      educationLevel: string
      participationStatus: string
      hardSkill1: string
      hardSkill2: string
      hardSkill3: string
      softSkills: string
      selfRelianceClass: string
      experienceLevel: string
      preferredDays: string
      preferredTimes: string
    }>
  }
}

export interface NeedsAssessmentGeneratedReport {
  id: string
  version: number
  title: string
  subtitle: string
  reportingDesignation: string
  generatedAt: string
  generatedBy: {
    id: string
    fullName: string
    role: string
  }
  assessmentId: string
  config: NeedsAssessmentReportConfig
  dataQuality: NeedsAssessmentDataQuality
  reportData: NeedsAssessmentReportData
}
