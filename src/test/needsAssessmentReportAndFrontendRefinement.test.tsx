/**
 * ============================================================================
 * YSA AMS — Comprehensive Needs Assessment Reporting, PDF Generation,
 * Login Password Visibility Toggle & Frontend Terminology Refinement Test Suite
 * Stake: Abeokuta, Nigeria, Obantoko Stake | 2027
 * ============================================================================
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { render, screen, fireEvent } from '@testing-library/react'
import {
  NEEDS_ASSESSMENT_DATA_DICTIONARY,
  evaluateNeedsAssessmentDataset,
  buildNeedsAssessmentReport,
  getDefaultNeedsAssessmentReportConfig,
  needsAssessmentReportService
} from '../services/needsAssessmentReportService'
import {
  GatheringPlaceResponse,
  HARD_SKILLS_OPTIONS
} from '../types/gatheringPlace'
import { NeedsAssessmentReportDocument } from '../components/gatheringPlace/NeedsAssessmentReportDocument'
import { NeedsAssessmentReportWorkspace } from '../components/gatheringPlace/NeedsAssessmentReportWorkspace'
import { buildNeedsAssessmentPdfHtml } from '../lib/exportUtils'
import { categorizeAndHumanizeError, humanizeErrorMessage, sanitizeTechnicalTerms } from '../lib/errorUtils'
import { LeadershipPortalView } from '../components/leadership/LeadershipPortalView'
import * as AuthContextModule from '../context/AuthContext'

// Helper to create a valid GatheringPlaceResponse fixture
function makeResponse(overrides: Partial<GatheringPlaceResponse> & { id: string }): GatheringPlaceResponse {
  return {
    assessmentId: 'e7a00000-0000-0000-0000-000000000001',
    wardBranch: 'Obantoko Ward',
    currentStatus: 'Student',
    educationLevel: "HND / Bachelor's degree",
    currentSelfRelianceParticipation: 'No',
    participationNonParticipationReason: 'The class schedule is not convenient',
    participationNonParticipationReasonOther: null,
    participationStartMotivation: 'A convenient class schedule',
    participationStartMotivationOther: null,
    hardSkillFirstChoice: 'Graphic Design (Canva, Photoshop, etc.)',
    hardSkillSecondChoice: 'Web Design & Development',
    hardSkillThirdChoice: 'Data Analytics (Excel, Power BI, etc.)',
    softSkills: ['Communication Skills', 'Leadership & Teamwork'],
    selfRelianceClassInterest: 'Starting and Growing My Business',
    desiredOutcomes: ['Acquire a new skill', 'Start or grow my own business'],
    experienceLevel: 'Beginner — I have little or no experience',
    desired56MonthOutcome: 'Launch a freelance graphic design studio and earn steady income',
    additionalSkillsSuggestions: 'UI/UX Design and Mobile App Development',
    gatheringPlaceSuggestions: 'Please provide reliable solar power backup and high-speed internet',
    preferredDays: ['Saturday', 'Friday'],
    preferredTimePeriods: ['Morning (8 AM – 12 PM)'],
    submittedAt: '2026-11-15T10:00:00.000Z',
    ...overrides
  }
}

describe('PART A — Comprehensive YSA Gathering Place Needs Assessment Report Engine & PDF', () => {
  beforeEach(() => {
    needsAssessmentReportService.clearGeneratedReports()
  })

  const sampleResponses: GatheringPlaceResponse[] = [
    makeResponse({
      id: 'r-1',
      wardBranch: 'Obantoko Ward',
      currentStatus: 'Student',
      educationLevel: "HND / Bachelor's degree",
      currentSelfRelianceParticipation: 'No',
      participationNonParticipationReason: 'The class schedule is not convenient',
      participationStartMotivation: 'A convenient class schedule',
      hardSkillFirstChoice: 'Graphic Design (Canva, Photoshop, etc.)',
      hardSkillSecondChoice: 'Web Design & Development',
      hardSkillThirdChoice: 'Barbing',
      softSkills: ['Communication Skills', 'Leadership & Teamwork'],
      selfRelianceClassInterest: 'Starting and Growing My Business',
      desiredOutcomes: ['Acquire a new skill', 'Start or grow my own business'],
      experienceLevel: 'Beginner — I have little or no experience',
      desired56MonthOutcome: 'Start a graphic design freelance business',
      additionalSkillsSuggestions: 'UI/UX Design and Mobile App coding',
      gatheringPlaceSuggestions: 'Provide solar power backup and fast Wi-Fi internet',
      preferredDays: ['Saturday', 'Friday'],
      preferredTimePeriods: ['Morning (8 AM – 12 PM)'],
      submittedAt: '2026-11-15T09:00:00.000Z'
    }),
    makeResponse({
      id: 'r-2',
      wardBranch: 'Camp Ward',
      currentStatus: 'Currently seeking employment',
      educationLevel: 'OND / NCE',
      currentSelfRelianceParticipation: 'I have participated in the past',
      participationNonParticipationReason: 'I do not have the necessary equipment or resources',
      participationStartMotivation: 'Availability of necessary tools and equipment',
      hardSkillFirstChoice: 'Barbing',
      hardSkillSecondChoice: 'Shoemaking',
      hardSkillThirdChoice: 'Graphic Design (Canva, Photoshop, etc.)',
      softSkills: ['Communication Skills', 'Time Management & Productivity'],
      selfRelianceClassInterest: 'Starting and Growing My Business',
      desiredOutcomes: ['Start or grow my own business', 'Improve my income and financial independence'],
      experienceLevel: 'Intermediate — I have some experience',
      desired56MonthOutcome: 'Open a professional barbing and shoemaking shop',
      additionalSkillsSuggestions: 'Leather bag craft',
      gatheringPlaceSuggestions: 'Provide practical clippers and training equipment',
      preferredDays: ['Saturday'],
      preferredTimePeriods: ['Morning (8 AM – 12 PM)', 'Afternoon (12 PM – 4 PM)'],
      submittedAt: '2026-11-16T11:30:00.000Z'
    }),
    makeResponse({
      id: 'r-3',
      wardBranch: 'Abiola-Way Ward',
      currentStatus: 'Employed',
      educationLevel: 'Postgraduate degree',
      currentSelfRelianceParticipation: 'Yes',
      participationNonParticipationReason: null,
      participationStartMotivation: null,
      hardSkillFirstChoice: 'Data Analytics (Excel, Power BI, etc.)',
      hardSkillSecondChoice: 'Artificial Intelligence (AI) & Digital Tools',
      hardSkillThirdChoice: 'Web Design & Development',
      softSkills: ['Public Speaking', 'Leadership & Teamwork'],
      selfRelianceClassInterest: 'Find a Better Job',
      desiredOutcomes: ['Get a job or improve my employment opportunities', 'Develop my leadership and personal abilities'],
      experienceLevel: 'Advanced — I want to improve or become a professional',
      desired56MonthOutcome: 'Secure a remote data analyst role',
      additionalSkillsSuggestions: '',
      gatheringPlaceSuggestions: 'Engage experienced industry mentors and instructors',
      preferredDays: ['Saturday', 'Wednesday'],
      preferredTimePeriods: ['Evening (4 PM – 7 PM)', 'Morning (8 AM – 12 PM)'],
      submittedAt: '2026-11-17T14:00:00.000Z'
    }),
    makeResponse({
      id: 'r-4',
      wardBranch: 'Kugba Ward',
      currentStatus: 'Self-employed / Business owner',
      educationLevel: 'Secondary school',
      currentSelfRelianceParticipation: 'No',
      // Simulating a legacy pre-Migration-15 valid response missing conditional Q4a/Q4b and optional Q10/Q11/Q12
      participationNonParticipationReason: null,
      participationStartMotivation: null,
      hardSkillFirstChoice: 'Makeup',
      hardSkillSecondChoice: 'Fashion Design & Tailoring',
      hardSkillThirdChoice: 'Catering, Baking & Food Processing',
      softSkills: ['Personal Development & Confidence'],
      selfRelianceClassInterest: 'I am not sure yet',
      desiredOutcomes: ['Become more self-reliant'],
      experienceLevel: 'Beginner — I have little or no experience',
      desired56MonthOutcome: '',
      additionalSkillsSuggestions: '',
      gatheringPlaceSuggestions: '',
      preferredDays: ['Friday', 'Saturday'],
      preferredTimePeriods: ['Afternoon (12 PM – 4 PM)'],
      submittedAt: '2026-11-18T16:00:00.000Z'
    })
  ]

  it('1. establishes a verified data dictionary mapping all 18 questionnaire fields (Q1–Q14 including Q4a, Q4b, Q5a–c) and preserves Barbing, Shoemaking, and Makeup', () => {
    expect(NEEDS_ASSESSMENT_DATA_DICTIONARY).toHaveLength(18)
    const qNumbers = NEEDS_ASSESSMENT_DATA_DICTIONARY.map((d) => d.questionNumber)
    expect(qNumbers).toEqual([
      'Q1', 'Q2', 'Q3', 'Q4', 'Q4a', 'Q4b',
      'Q5a', 'Q5b', 'Q5c', 'Q6', 'Q7', 'Q8', 'Q9',
      'Q10', 'Q11', 'Q12', 'Q13', 'Q14'
    ])

    const q5a = NEEDS_ASSESSMENT_DATA_DICTIONARY.find((d) => d.questionNumber === 'Q5a')!
    expect(q5a.approvedOptions).toContain('Barbing')
    expect(q5a.approvedOptions).toContain('Shoemaking')
    expect(q5a.approvedOptions).toContain('Makeup')
    expect(q5a.approvedOptions).toHaveLength(HARD_SKILLS_OPTIONS.length)
  })

  it('2. computes accurate response counts, valid vs complete vs incomplete, duplicate detection, and exact denominators', () => {
    // Add an exact duplicate of r-1 and an invalid malformed record
    const duplicateOfR1 = makeResponse({
      ...sampleResponses[0],
      id: 'r-1-dup',
      submittedAt: '2026-11-15T09:05:00.000Z'
    })
    const invalidCoreRecord = makeResponse({
      id: 'r-invalid',
      // Non-distinct hard skills (invalid core constraint)
      hardSkillFirstChoice: 'Barbing',
      hardSkillSecondChoice: 'Barbing',
      hardSkillThirdChoice: 'Makeup'
    })

    const dataset = [...sampleResponses, duplicateOfR1, invalidCoreRecord]
    const defaultCfg = getDefaultNeedsAssessmentReportConfig()

    // Mode 1: All Valid Submissions with Duplicate Exclusion
    const evalAllValid = evaluateNeedsAssessmentDataset(dataset, defaultCfg)
    expect(evalAllValid.dataQuality.totalSubmissions).toBe(6)
    expect(evalAllValid.dataQuality.validResponses).toBe(5) // r-1, r-2, r-3, r-4, r-1-dup
    expect(evalAllValid.dataQuality.invalidCoreResponses).toBe(1) // r-invalid
    expect(evalAllValid.dataQuality.completeResponses).toBe(4) // r-1, r-2, r-3, r-1-dup (r-4 is missing Q4a/Q4b)
    expect(evalAllValid.dataQuality.incompleteResponses).toBe(2) // r-4 (missing Q4a/Q4b) + r-invalid
    expect(evalAllValid.dataQuality.duplicateSubmissionsCount).toBe(1) // r-1-dup
    expect(evalAllValid.dataQuality.duplicateGroups).toHaveLength(1)
    expect(evalAllValid.dataQuality.includedResponsesCount).toBe(4) // r-1, r-2, r-3, r-4
    expect(evalAllValid.dataQuality.excludedCount).toBe(2) // 1 invalid + 1 duplicate
    expect(
      evalAllValid.dataQuality.includedResponsesCount + evalAllValid.dataQuality.excludedCount
    ).toBe(evalAllValid.dataQuality.totalSubmissions)

    // Mode 2: Complete Responses Only
    const evalCompleteOnly = evaluateNeedsAssessmentDataset(dataset, {
      ...defaultCfg,
      completenessMode: 'complete_only'
    })
    expect(evalCompleteOnly.dataQuality.includedResponsesCount).toBe(3) // r-1, r-2, r-3 (r-4 excluded for missing Q4a/Q4b)
    expect(evalCompleteOnly.dataQuality.exclusionBreakdown.byCompleteness).toBe(1)

    // Verify Question-Specific Denominators on evalAllValid (N = 4 included)
    const q4aMeta = evalAllValid.dataQuality.questionCompleteness.find(
      (q) => q.questionNumber === 'Q4a'
    )!
    // Out of N=4, r-3 answered Q4='Yes', so 3 are non-participants (r-1, r-2, r-4). Of those 3, r-1 and r-2 answered Q4a, r-4 is missing.
    expect(q4aMeta.eligibleDenominator).toBe(3)
    expect(q4aMeta.validAnsweredCount).toBe(2)
    expect(q4aMeta.missingCount).toBe(1)

    const q10Meta = evalAllValid.dataQuality.questionCompleteness.find(
      (q) => q.questionNumber === 'Q10'
    )!
    expect(q10Meta.eligibleDenominator).toBe(4)
    expect(q10Meta.validAnsweredCount).toBe(3) // r-1, r-2, r-3 answered Q10; r-4 left blank
    expect(q10Meta.missingCount).toBe(1)
  })

  it('3. computes ranked hard skills without triple-counting unique respondents and preserves 1st/2nd/3rd choices & weighted scores', () => {
    const cfg = getDefaultNeedsAssessmentReportConfig()
    const report = buildNeedsAssessmentReport(sampleResponses, cfg)
    const hs = report.reportData.hardSkillsAnalysis

    expect(hs.denominator).toBe(4)
    expect(hs.totalRankSelections).toBe(12) // 4 respondents * 3 ranked choices

    // Sum of all 1st choice counts across all 20 skills must equal N (4)
    const sum1st = hs.skillsRanked.reduce((acc, s) => acc + s.firstChoiceCount, 0)
    const sum2nd = hs.skillsRanked.reduce((acc, s) => acc + s.secondChoiceCount, 0)
    const sum3rd = hs.skillsRanked.reduce((acc, s) => acc + s.thirdChoiceCount, 0)
    expect(sum1st).toBe(4)
    expect(sum2nd).toBe(4)
    expect(sum3rd).toBe(4)

    // Check Barbing: 1st choice for r-2 (3 pts), 3rd choice for r-1 (1 pt) => 2 unique respondents (50%), weighted score = 4
    const barbing = hs.skillsRanked.find((s) => s.skill === 'Barbing')!
    expect(barbing.firstChoiceCount).toBe(1)
    expect(barbing.secondChoiceCount).toBe(0)
    expect(barbing.thirdChoiceCount).toBe(1)
    expect(barbing.uniqueRespondentsCount).toBe(2)
    expect(barbing.uniqueRespondentsPct).toBe(50)
    expect(barbing.weightedScore).toBe(4)

    // Check Shoemaking & Makeup are present and accurately counted
    const shoemaking = hs.skillsRanked.find((s) => s.skill === 'Shoemaking')!
    expect(shoemaking.secondChoiceCount).toBe(1)
    expect(shoemaking.uniqueRespondentsCount).toBe(1)

    const makeup = hs.skillsRanked.find((s) => s.skill === 'Makeup')!
    expect(makeup.firstChoiceCount).toBe(1)
    expect(makeup.uniqueRespondentsCount).toBe(1)
  })

  it('4. counts unique respondents for multi-select questions (Soft Skills, Goals, Days, Times) and computes co-selections', () => {
    const cfg = getDefaultNeedsAssessmentReportConfig()
    const report = buildNeedsAssessmentReport(sampleResponses, cfg)

    // Soft skills: Communication Skills selected by r-1 and r-2 => 2/4 (50%)
    const comm = report.reportData.softSkillsAnalysis.softSkillsRanked.find(
      (s) => s.label === 'Communication Skills'
    )!
    expect(comm.count).toBe(2)
    expect(comm.percentageOfRespondents).toBe(50)
    expect(comm.denominator).toBe(4)

    // Preferred days: Saturday selected by all 4 respondents => 4/4 (100%)
    const sat = report.reportData.schedulingAnalysis.daysRanked.find(
      (d) => d.label === 'Saturday'
    )!
    expect(sat.count).toBe(4)
    expect(sat.percentageOfRespondents).toBe(100)
  })

  it('5. applies unit filters and period filters accurately', () => {
    const cfgUnit = {
      ...getDefaultNeedsAssessmentReportConfig(),
      selectedUnits: ['Obantoko Ward', 'Camp Ward']
    }
    const reportUnit = buildNeedsAssessmentReport(sampleResponses, cfgUnit)
    expect(reportUnit.dataQuality.includedResponsesCount).toBe(2)
    expect(reportUnit.dataQuality.exclusionBreakdown.byUnit).toBe(2)

    const cfgPeriod = {
      ...getDefaultNeedsAssessmentReportConfig(),
      periodMode: 'custom_period' as const,
      startDate: '2026-11-16',
      endDate: '2026-11-17'
    }
    const reportPeriod = buildNeedsAssessmentReport(sampleResponses, cfgPeriod)
    expect(reportPeriod.dataQuality.includedResponsesCount).toBe(2) // r-2 and r-3
    expect(reportPeriod.dataQuality.exclusionBreakdown.byPeriod).toBe(2) // r-1 and r-4
  })

  it('6. codes open-ended qualitative themes (Q10, Q11, Q12) using question-specific denominators without fabricating quotes', () => {
    const cfg = getDefaultNeedsAssessmentReportConfig()
    const report = buildNeedsAssessmentReport(sampleResponses, cfg)

    // Q10 answered by 3 of 4 respondents
    expect(report.reportData.expectedOutcomes56Months.answeredDenominator).toBe(3)
    expect(report.reportData.expectedOutcomes56Months.missingCount).toBe(1)
    expect(report.reportData.expectedOutcomes56Months.themes.length).toBeGreaterThan(0)

    // Q12 answered by 3 of 4 respondents (r-1, r-2, r-3)
    expect(report.reportData.suggestionsAndThemes.q12AnsweredDenominator).toBe(3)
    expect(report.reportData.suggestionsAndThemes.q12MissingCount).toBe(1)
    const powerTheme = report.reportData.suggestionsAndThemes.gatheringPlaceSuggestionsThemes.find(
      (t) => t.themeId === 'sug_infrastructure_power_internet'
    )
    expect(powerTheme).toBeDefined()
    expect(powerTheme!.responseCount).toBe(1)
    expect(powerTheme!.excerpts[0].excerptText).toBe(
      'Please provide solar power backup and fast Wi-Fi internet'.replace('Please p', 'P')
    )
  })

  it('7. never fabricates fallback data when zero responses exist', () => {
    const cfg = getDefaultNeedsAssessmentReportConfig()
    const emptyReport = buildNeedsAssessmentReport([], cfg)

    expect(emptyReport.dataQuality.totalSubmissions).toBe(0)
    expect(emptyReport.dataQuality.includedResponsesCount).toBe(0)
    expect(emptyReport.reportData.coverPage.actualRespondentCount).toBe(0)
    expect(emptyReport.reportData.keyFindings.highConfidenceFindings).toHaveLength(0)
    expect(emptyReport.reportData.expectedOutcomes56Months.themes).toHaveLength(0)
    expect(emptyReport.reportData.executiveSummary.headlineNarrative).toContain(
      'Zero valid survey submissions match the active report configuration filters'
    )
  })

  it('8. renders all 20 required sections, Table of Contents, and Appendices in NeedsAssessmentReportDocument and produces clean isolated PDF HTML', () => {
    const cfg = getDefaultNeedsAssessmentReportConfig()
    const report = buildNeedsAssessmentReport(sampleResponses, cfg)

    const view = render(
      <div>
        <nav className="no-print">Portal Navigation Chrome</nav>
        <NeedsAssessmentReportDocument report={report} />
      </div>
    )

    // Verify all 20 sections + TOC + Appendices exist in the document
    for (let s = 1; s <= 20; s++) {
      expect(screen.getByTestId(`nar-section-${s}`)).toBeInTheDocument()
    }
    expect(screen.getByTestId('nar-toc')).toBeInTheDocument()
    expect(screen.getByTestId('nar-appendices')).toBeInTheDocument()

    // Check Cover Page mandatory fields
    expect(screen.getByTestId('nar-section-1')).toHaveTextContent(
      'YSA GATHERING PLACE NEEDS ASSESSMENT'
    )
    expect(screen.getByTestId('nar-section-1')).toHaveTextContent(
      'Abeokuta, Nigeria, Obantoko Stake'
    )
    expect(screen.getByTestId('nar-section-1')).toHaveTextContent(
      '2027 Planning and Programme Development Report'
    )

    // Check isolated PDF HTML generation
    const docEl = view.container.querySelector('#needs-assessment-report-document') as HTMLElement
    const pdfHtml = buildNeedsAssessmentPdfHtml(
      docEl,
      'YSA Gathering Place Needs Assessment',
      report.reportData.coverPage.reportingPeriod
    )

    expect(pdfHtml).toContain('size: A4 portrait;')
    expect(pdfHtml).toContain('counter(page)')
    expect(pdfHtml).toContain('counter(pages)')
    expect(pdfHtml).toContain('YSA GATHERING PLACE NEEDS ASSESSMENT')
    expect(pdfHtml).toContain('page-break-after: avoid')
    expect(pdfHtml).not.toContain('Portal Navigation Chrome')
  })

  it('9. enforces strict access control in NeedsAssessmentReportWorkspace (allows System Admin / Stake Presidency, blocks Bishop / Ward Clerk)', () => {
    const useAuthSpy = vi.spyOn(AuthContextModule, 'useAuth')

    // 1. Unauthorized role: Bishop (view-only unit leader, not authorized for Gathering Place assessment)
    useAuthSpy.mockReturnValue({
      user: {
        id: 'u-bishop',
        fullName: 'Bishop Test',
        email: 'bishop@example.com',
        roles: ['bishop'],
        accountStatus: 'active',
        createdAt: ''
      },
      roles: ['bishop'],
      isAuthenticated: true,
      isLoading: false,
      isSystemAdmin: false,
      isStakeLeader: false,
      canAccessGatheringPlace: false
    } as any)

    const { unmount } = render(<NeedsAssessmentReportWorkspace responses={sampleResponses} />)
    expect(screen.getByTestId('needs-assessment-report-unauthorized')).toBeInTheDocument()
    expect(screen.queryByTestId('needs-assessment-report-document')).not.toBeInTheDocument()
    unmount()

    // 2. Authorized role: System Administrator
    useAuthSpy.mockReturnValue({
      user: {
        id: 'u-admin',
        fullName: 'Adebayo Oyewusi',
        email: 'admin@example.com',
        roles: ['system_admin'],
        accountStatus: 'active',
        createdAt: ''
      },
      roles: ['system_admin'],
      isAuthenticated: true,
      isLoading: false,
      isSystemAdmin: true,
      isStakeLeader: true,
      canAccessGatheringPlace: true
    } as any)

    render(<NeedsAssessmentReportWorkspace responses={sampleResponses} />)
    expect(screen.getByTestId('needs-assessment-report-workspace')).toBeInTheDocument()
    expect(screen.getByTestId('nar-count-total')).toHaveTextContent('4')
    expect(screen.getByTestId('nar-count-included')).toHaveTextContent('4')
    expect(screen.getByTestId('nar-reconciliation-panel')).toBeInTheDocument()

    // Generate snapshot and verify history updates
    const genBtn = screen.getByRole('button', { name: /Generate Report Snapshot/i })
    fireEvent.click(genBtn)
    expect(screen.getByTestId('nar-generated-history')).toHaveTextContent('v1')

    useAuthSpy.mockRestore()
  })
})

describe('PART B — Leadership Login Page Password Visibility Toggle', () => {
  it('toggles password input between password and text with accessible labels without submitting the form', () => {
    const useAuthSpy = vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      isAuthenticated: false,
      user: null,
      roles: [],
      isLoading: false,
      isSystemAdmin: false,
      isStakeLeader: false,
      hasStakeWideReadAccess: false,
      canManageActivities: false,
      canManageMembers: false,
      canRecordManualAttendance: false,
      canAccessGatheringPlace: false,
      canIdentifyDuplicateParticipants: false,
      manageableUnitIds: [],
      reportUnitFilter: null,
      isPasswordRecovery: false,
      recoveryEmail: null,
      authCallbackError: null,
      authCallbackNotice: null,
      completePasswordRecovery: vi.fn(),
      cancelPasswordRecovery: vi.fn(),
      clearAuthCallbackFeedback: vi.fn()
    } as any)

    render(
      <LeadershipPortalView
        currentSubpath="dashboard"
        onNavigateSubpath={vi.fn()}
      />
    )

    const passwordInput = document.getElementById('leader-password') as HTMLInputElement
    expect(passwordInput).toBeTruthy()
    expect(passwordInput.type).toBe('password')

    fireEvent.change(passwordInput, { target: { value: 'SecretLeaderPass!' } })
    expect(passwordInput.value).toBe('SecretLeaderPass!')

    // Click "Show password" eye toggle button
    const showBtn = screen.getByRole('button', { name: 'Show password' })
    expect(showBtn).toHaveAttribute('type', 'button')
    fireEvent.click(showBtn)

    expect(passwordInput.type).toBe('text')
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument()

    // Click "Hide password" again
    const hideBtn = screen.getByRole('button', { name: 'Hide password' })
    fireEvent.click(hideBtn)

    expect(passwordInput.type).toBe('password')
    expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument()

    // Verify password is never written to localStorage or sessionStorage
    expect(JSON.stringify(window.localStorage)).not.toContain('SecretLeaderPass!')
    expect(JSON.stringify(window.sessionStorage)).not.toContain('SecretLeaderPass!')

    useAuthSpy.mockRestore()
  })
})

describe('PART C — Removal of Backend Technology References from User-Facing Frontend', () => {
  it('maps technical provider errors to clean, professional user-facing statements', () => {
    expect(humanizeErrorMessage('Supabase authentication error')).toBe(
      'Unable to sign in. Please verify your details and try again.'
    )
    expect(humanizeErrorMessage('Supabase database error')).toBe(
      'We could not retrieve the requested information. Please try again.'
    )
    expect(humanizeErrorMessage('PostgREST error: PGRST204')).toBe(
      'The request could not be completed.'
    )
    expect(humanizeErrorMessage('Storage upload error: bucket not found')).toBe(
      'The file could not be uploaded. Please try again.'
    )
    expect(humanizeErrorMessage('Backend connection failed')).toBe(
      'The service is temporarily unavailable.'
    )

    const sanitized = sanitizeTechnicalTerms(
      'Supabase Auth failed on public.gathering_place_assessment_responses via PostgREST PGRST301'
    )
    expect(sanitized.toLowerCase()).not.toContain('supabase')
    expect(sanitized.toLowerCase()).not.toContain('postgrest')
    expect(sanitized.toLowerCase()).not.toContain('pgrst301')
    expect(sanitized.toLowerCase()).not.toContain('gathering_place_assessment_responses')

    const cat = categorizeAndHumanizeError('Invalid login credentials')
    expect(cat.userMessage).toBe('Unable to sign in. Please verify your details and try again.')
  })

  it('removes the account-restriction statements from the sign-in page', () => {
    const portalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/leadership/LeadershipPortalView.tsx'),
      'utf8'
    )

    expect(portalSource).not.toContain('Authorized stake presidency, bishops, branch presidents, clerks & YSA leaders only.')
    expect(portalSource).not.toContain('Self-signup is disabled. Privileged accounts must be provisioned by a Stake System Administrator.')
  })

  it('uses persisted lifecycle verification and fails closed instead of hardcoded active fallback', () => {
    const serviceSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/gatheringPlaceService.ts'),
      'utf8'
    )
    const migrationSource = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261201000023_survey_lifecycle_and_duplicate_approval_workflow.sql'),
      'utf8'
    )

    expect(serviceSource).toContain("'get_gathering_place_assessment_status'")
    expect(serviceSource).not.toContain('status: \'active\'')
    expect(serviceSource).toContain('Unable to verify the survey status')
    expect(migrationSource).toContain('get_gathering_place_assessment_status')
    expect(migrationSource).toContain("'verified', FALSE")
  })

  it('uses human-readable report terminology instead of internal table names', () => {
    const reportSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/gatheringPlace/NeedsAssessmentReportDocument.tsx'),
      'utf8'
    )
    const serviceSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/needsAssessmentReportService.ts'),
      'utf8'
    )

    expect(reportSource).toContain('Submitted assessment responses')
    expect(reportSource).not.toContain('public.gathering_place_assessment_responses')
    expect(reportSource).not.toContain('Database Column')
    expect(serviceSource).not.toContain('persisted in public.gathering_place_assessment_responses')
  })
})
