import React from 'react'
import { NeedsAssessmentGeneratedReport } from '../../types/needsAssessmentReport'

interface NeedsAssessmentReportDocumentProps {
  report: NeedsAssessmentGeneratedReport
  isPrintOnly?: boolean
}

const TOC_ITEMS = [
  { num: 'SECTION 1', title: 'Cover Page & Institutional Metadata', ref: 'Part I' },
  { num: 'SECTION 2', title: 'Executive Summary & Verified Metrics Dashboard', ref: 'Part I' },
  { num: 'SECTION 3', title: 'Background and Objectives', ref: 'Part I' },
  { num: 'SECTION 4', title: 'Methodology, Data Quality & Question Denominators', ref: 'Part II' },
  { num: 'SECTION 5', title: 'Respondent Profile and Stake Unit Representation', ref: 'Part II' },
  { num: 'SECTION 6', title: 'Gathering Place Participation, Barriers & Motivations', ref: 'Part II' },
  { num: 'SECTION 7', title: 'Hard Skills Demand Analysis (Ranked & Unique Reach)', ref: 'Part III' },
  { num: 'SECTION 8', title: 'Soft Skills Development Needs & Co-Selections', ref: 'Part III' },
  { num: 'SECTION 9', title: 'Self-Reliance Class Preferences & Unit Distribution', ref: 'Part III' },
  { num: 'SECTION 10', title: 'Personal, Educational, Employment and Business Goals', ref: 'Part IV' },
  { num: 'SECTION 11', title: 'Existing Experience, Readiness & Peer Resource Analysis', ref: 'Part IV' },
  { num: 'SECTION 12', title: 'Expected Five-to-Six-Month Outcomes (Qualitative Coding)', ref: 'Part IV' },
  { num: 'SECTION 13', title: 'Preferred Programme Days, Time Periods & Schedule Matrix', ref: 'Part V' },
  { num: 'SECTION 14', title: 'Respondent Suggestions and Emerging Themes', ref: 'Part V' },
  { num: 'SECTION 15', title: 'Multi-Dimensional Cross-Analysis & Subgroup Contingencies', ref: 'Part V' },
  { num: 'SECTION 16', title: 'Key Findings (High-Confidence vs. Tentative Observations)', ref: 'Part VI' },
  { num: 'SECTION 17', title: 'Strategic Recommendations for the Stake Presidency', ref: 'Part VI' },
  { num: 'SECTION 18', title: 'Proposed 2027 Phased Implementation Roadmap', ref: 'Part VI' },
  { num: 'SECTION 19', title: 'Monitoring and Evaluation (M&E) Framework & Baselines', ref: 'Part VI' },
  { num: 'SECTION 20', title: 'Decisions Requested from the Stake Presidency', ref: 'Part VII' },
  { num: 'APPENDICES', title: 'Data Dictionary, Frequency Tables, Methodology & Audit Notes', ref: 'Appendices A–E' }
] as const

export const NeedsAssessmentReportDocument: React.FC<NeedsAssessmentReportDocumentProps> = ({
  report
}) => {
  const { reportData: d, dataQuality: dq, config } = report
  const N = d.coverPage.actualRespondentCount

  return (
    <div
      id="needs-assessment-report-document"
      data-testid="needs-assessment-report-document"
      className="nar-document bg-white text-slate-900 font-sans mx-auto w-full max-w-[1000px] p-6 sm:p-10 rounded-2xl shadow-2xl border border-slate-300 space-y-10"
      style={{
        pageBreakAfter: 'avoid',
        breakAfter: 'avoid',
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact'
      }}
    >
      {/* =====================================================================
          SECTION 1 — COVER PAGE
         ===================================================================== */}
      <section
        id="nar-section-1"
        data-testid="nar-section-1"
        className="nar-cover-page border-2 border-emerald-900 rounded-xl p-6 sm:p-10 bg-gradient-to-b from-slate-50 via-white to-emerald-50/30"
      >
        <div className="flex flex-col justify-between min-h-[420px] space-y-8">
          {/* Top Institutional Banner */}
          <div className="border-b-2 border-emerald-800 pb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
                The Church of Jesus Christ of Latter-day Saints • Africa West Area
              </div>
              <div className="text-sm font-extrabold text-slate-900 uppercase tracking-wide mt-0.5">
                {d.coverPage.subtitle}
              </div>
            </div>
            <div className="text-xs font-mono font-semibold text-slate-600 bg-emerald-50 border border-emerald-300 px-3 py-1.5 rounded-lg self-start sm:self-auto">
              Document Version: v{report.version}
            </div>
          </div>

          {/* Center Title Block */}
          <div className="py-6 space-y-3">
            <div className="inline-block px-3 py-1 rounded bg-emerald-900 text-white text-xs font-bold uppercase tracking-widest">
              SECTION 1 — OFFICIAL STAKE PRESIDENCY REPORT
            </div>
            <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-slate-950 uppercase leading-tight">
              {d.coverPage.title}
            </h1>
            <h2 className="text-lg sm:text-2xl font-extrabold text-emerald-800 tracking-wide">
              {d.coverPage.subtitle}
            </h2>
            <div className="pt-2">
              <span className="inline-block text-sm sm:text-base font-bold text-slate-800 border-l-4 border-emerald-700 pl-3 py-1 bg-slate-100 pr-4 rounded-r">
                {d.coverPage.reportingDesignation}
              </span>
            </div>
          </div>

          {/* Cover Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white border border-slate-300 rounded-xl p-5 text-xs">
            <div className="space-y-2">
              <div>
                <span className="text-slate-500 font-semibold uppercase block text-[10px]">
                  Prepared For
                </span>
                <span className="font-extrabold text-slate-950 text-sm">
                  {d.coverPage.preparedFor}
                </span>
              </div>
              <div>
                <span className="text-slate-500 font-semibold uppercase block text-[10px]">
                  Prepared By
                </span>
                <span className="font-bold text-slate-900">
                  {d.coverPage.preparedBy} ({report.generatedBy.fullName})
                </span>
              </div>
              <div>
                <span className="text-slate-500 font-semibold uppercase block text-[10px]">
                  Reporting Scope & Completeness Mode
                </span>
                <span className="font-semibold text-slate-800">{d.coverPage.scopeSummary}</span>
              </div>
            </div>

            <div className="space-y-2 sm:border-l sm:border-slate-200 sm:pl-4">
              <div>
                <span className="text-slate-500 font-semibold uppercase block text-[10px]">
                  Reporting Period
                </span>
                <span className="font-bold text-slate-900">{d.coverPage.reportingPeriod}</span>
              </div>
              <div>
                <span className="text-slate-500 font-semibold uppercase block text-[10px]">
                  Actual Number of Respondents
                </span>
                <span className="font-extrabold text-emerald-800 text-sm">
                  {d.coverPage.actualRespondentCount} Valid Respondent
                  {d.coverPage.actualRespondentCount === 1 ? '' : 's'}{' '}
                  <span className="text-xs font-normal text-slate-600">
                    (from {d.coverPage.totalSubmissionsCount} total submission
                    {d.coverPage.totalSubmissionsCount === 1 ? '' : 's'})
                  </span>
                </span>
              </div>
              <div>
                <span className="text-slate-500 font-semibold uppercase block text-[10px]">
                  Date Generated
                </span>
                <span className="font-bold text-slate-900">{d.coverPage.dateGenerated}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          TABLE OF CONTENTS
         ===================================================================== */}
      <section
        id="nar-toc"
        data-testid="nar-toc"
        className="nar-page-break nar-avoid-break border border-slate-200 rounded-xl p-6 bg-slate-50/60"
      >
        <div className="nar-section-header flex items-center justify-between border-b-2 border-slate-800 pb-2 mb-4">
          <h2 className="text-base font-black uppercase tracking-wider text-slate-950">
            Table of Contents
          </h2>
          <span className="text-xs font-mono text-slate-600">
            {d.coverPage.title} • {d.coverPage.subtitle}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1.5 text-xs">
          {TOC_ITEMS.map((item) => (
            <div
              key={item.num}
              className="flex items-baseline justify-between py-1 border-b border-dotted border-slate-300"
            >
              <div className="pr-2">
                <span className="font-mono font-bold text-emerald-800 mr-2">{item.num}:</span>
                <span className="font-semibold text-slate-800">{item.title}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 shrink-0">{item.ref}</span>
            </div>
          ))}
        </div>
      </section>

      {/* =====================================================================
          SECTION 2 — EXECUTIVE SUMMARY
         ===================================================================== */}
      <section id="nar-section-2" data-testid="nar-section-2" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 2
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Executive Summary &amp; Verified Metrics Dashboard
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
          {d.executiveSummary.purposeStatement}
        </p>

        <div className="p-4 bg-emerald-50/70 border-l-4 border-emerald-700 rounded-r-xl text-xs sm:text-sm text-slate-900 font-medium leading-relaxed">
          {d.executiveSummary.headlineNarrative}
        </div>

        {/* Executive Dashboard Grid */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            2.1 Executive Dashboard — Verified Assessment Metrics
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {d.executiveSummary.dashboardMetrics.map((m) => (
              <div
                key={m.label}
                className="nar-kpi-card p-3.5 bg-slate-50 border border-slate-300 rounded-xl flex flex-col justify-between"
              >
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  {m.label}
                </span>
                <div className="text-sm sm:text-base font-black text-slate-950 my-1 break-words">
                  {m.value}
                </div>
                <div className="text-[11px] text-emerald-800 font-semibold">{m.subtext}</div>
                <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                  {m.denominatorNote}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Substantive Summary Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="nar-card p-4 border border-slate-200 rounded-xl bg-white space-y-2">
            <h4 className="font-bold text-slate-950 uppercase text-[11px] border-b border-slate-200 pb-1">
              Major Needs Identified
            </h4>
            <ul className="list-disc list-inside space-y-1 text-slate-700">
              {d.executiveSummary.majorNeedsIdentified.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>

          <div className="nar-card p-4 border border-slate-200 rounded-xl bg-white space-y-2">
            <h4 className="font-bold text-slate-950 uppercase text-[11px] border-b border-slate-200 pb-1">
              Main Strategic Opportunities
            </h4>
            <ul className="list-disc list-inside space-y-1 text-slate-700">
              {d.executiveSummary.mainOpportunities.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        </div>

        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th style={{ width: '28%' }}>Executive Dimension</th>
              <th>Verified Assessment Finding &amp; Implication</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="font-bold">Highest-Demand Skills (Q5 &amp; Q6)</td>
              <td>{d.executiveSummary.highestDemandSkillsSummary}</td>
            </tr>
            <tr>
              <td className="font-bold">Preferred Self-Reliance Classes (Q7)</td>
              <td>{d.executiveSummary.mostPreferredSelfRelianceSummary}</td>
            </tr>
            <tr>
              <td className="font-bold">Major Participation Barriers &amp; Catalysts (Q4a/Q4b)</td>
              <td>{d.executiveSummary.majorParticipationBarriersSummary}</td>
            </tr>
            <tr>
              <td className="font-bold">Preferred Programme Schedules (Q13/Q14)</td>
              <td>{d.executiveSummary.preferredSchedulesSummary}</td>
            </tr>
            <tr>
              <td className="font-bold">Most Important Recommendations</td>
              <td>{d.executiveSummary.mostImportantRecommendations.join(' • ')}</td>
            </tr>
            <tr>
              <td className="font-bold">Decisions Required from Stake Presidency</td>
              <td>{d.executiveSummary.decisionsRequiredSummary.join(' • ')}</td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* =====================================================================
          SECTION 3 — BACKGROUND AND OBJECTIVES
         ===================================================================== */}
      <section id="nar-section-3" data-testid="nar-section-3" className="space-y-4">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 3
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Background and Objectives
          </h2>
        </div>

        <div className="space-y-2.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
          {d.backgroundAndObjectives.backgroundParagraphs.map((p, idx) => (
            <p key={idx}>{p}</p>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
          {d.backgroundAndObjectives.objectives.map((obj) => (
            <div
              key={obj.code}
              className="nar-card p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1"
            >
              <div className="font-mono font-bold text-emerald-800">
                {obj.code} — {obj.title}
              </div>
              <p className="text-slate-700 leading-relaxed">{obj.description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* =====================================================================
          SECTION 4 — METHODOLOGY AND DATA QUALITY
         ===================================================================== */}
      <section id="nar-section-4" data-testid="nar-section-4" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 4
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Methodology and Data Quality
          </h2>
        </div>

        <div className="space-y-2.5 text-xs text-slate-800 leading-relaxed">
          <p>
            <strong>4.1 Assessment Method:</strong> {d.methodologyAndDataQuality.assessmentMethod}
          </p>
          <p>
            <strong>4.2 Data Collection Period:</strong>{' '}
            {d.methodologyAndDataQuality.collectionPeriodSummary}
          </p>
          <p>
            <strong>4.3 Missing-Data Treatment:</strong>{' '}
            {d.methodologyAndDataQuality.missingDataTreatment}
          </p>
          <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-amber-950 font-medium">
            {d.methodologyAndDataQuality.populationDenominatorNote}
          </div>
        </div>

        {/* Data Quality Reconciliation Summary Table */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            4.4 Submission Reconciliation &amp; Data Quality Accounting
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th>Submission Metric</th>
                <th className="text-center">Count</th>
                <th>Validation &amp; Filtering Accounting Rule</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="font-bold">Total Submissions Retrieved</td>
                <td className="text-center font-mono font-bold">{dq.totalSubmissions}</td>
                <td>Raw rows in public.gathering_place_assessment_responses for this assessment</td>
              </tr>
              <tr>
                <td className="font-bold">Valid Submissions (Core Constraints Met)</td>
                <td className="text-center font-mono font-bold text-emerald-800">
                  {dq.validResponses}
                </td>
                <td>Pass all mandatory core questions (Q1–Q4, 3 distinct hard skills, Q6–Q9, Q13–Q14)</td>
              </tr>
              <tr>
                <td className="font-bold">Conditionally Complete Submissions</td>
                <td className="text-center font-mono font-bold">{dq.completeResponses}</td>
                <td>Valid submissions that also have all applicable conditional answers (Q4a &amp; Q4b)</td>
              </tr>
              <tr>
                <td className="font-bold">Incomplete Submissions Identified</td>
                <td className="text-center font-mono font-bold text-amber-800">
                  {dq.incompleteResponses}
                </td>
                <td>
                  Core invalid ({dq.invalidCoreResponses}) or missing conditional Q4a/Q4b ({dq.validResponses - dq.completeResponses})
                </td>
              </tr>
              <tr>
                <td className="font-bold">Duplicate Submissions Identified</td>
                <td className="text-center font-mono font-bold text-amber-800">
                  {dq.duplicateSubmissionsCount}
                </td>
                <td>
                  Redundant identical content fingerprints ({dq.duplicateGroups.length} duplicate group(s) detected)
                </td>
              </tr>
              <tr>
                <td className="font-bold">Total Excluded by Active Filters</td>
                <td className="text-center font-mono font-bold text-rose-800">
                  {dq.excludedCount}
                </td>
                <td>
                  Invalid Core: {dq.exclusionBreakdown.byInvalidCore} • Period: {dq.exclusionBreakdown.byPeriod} • Unit: {dq.exclusionBreakdown.byUnit} • Completeness: {dq.exclusionBreakdown.byCompleteness} • Duplicate: {dq.exclusionBreakdown.byDuplicate}
                </td>
              </tr>
              <tr className="bg-emerald-50">
                <td className="font-black text-emerald-950">Final Included Respondents (N)</td>
                <td className="text-center font-mono font-black text-emerald-950">
                  {dq.includedResponsesCount}
                </td>
                <td className="font-semibold text-emerald-950">
                  Authoritative base population (N = {dq.includedResponsesCount}) analyzed across this report
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Question-Specific Denominators Table */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            4.5 Question-Specific Denominators &amp; Missing-Answer Accounting
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th style={{ width: '7%' }}>Q#</th>
                <th style={{ width: '33%' }}>Questionnaire Item</th>
                <th style={{ width: '28%' }}>Eligible Base Population</th>
                <th className="text-center" style={{ width: '10%' }}>Eligible</th>
                <th className="text-center" style={{ width: '11%' }}>Answered (n)</th>
                <th className="text-center" style={{ width: '11%' }}>Missing</th>
              </tr>
            </thead>
            <tbody>
              {dq.questionCompleteness.map((q) => (
                <tr key={q.questionId}>
                  <td className="font-mono font-bold">{q.questionNumber}</td>
                  <td className="font-medium">{q.questionLabel}</td>
                  <td className="text-slate-600">{q.eligiblePopulationLabel}</td>
                  <td className="text-center font-mono">{q.eligibleDenominator}</td>
                  <td className="text-center font-mono font-bold text-emerald-800">
                    {q.validAnsweredCount} ({q.completenessPercentage}%)
                  </td>
                  <td className="text-center font-mono text-slate-600">{q.missingCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Methodological Limitations */}
        <div className="nar-card p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5">
          <h4 className="font-bold text-slate-900 uppercase text-[11px]">
            4.6 Methodological Limitations
          </h4>
          <ul className="list-disc list-inside space-y-1 text-slate-700">
            {d.methodologyAndDataQuality.limitations.map((lim, i) => (
              <li key={i}>{lim}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* =====================================================================
          SECTION 5 — RESPONDENT PROFILE AND UNIT REPRESENTATION
         ===================================================================== */}
      <section id="nar-section-5" data-testid="nar-section-5" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 5
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Respondent Profile and Unit Representation
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
          {d.respondentProfile.representationNarrative}
        </p>

        {/* Visual Bar Chart of Unit Representation */}
        <div className="nar-card p-4 border border-slate-200 rounded-xl bg-slate-50/50 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
              Figure 5.1 — Respondent Distribution Across All 8 Stake Units (Base: N = {N})
            </h3>
            <div className="flex items-center space-x-3 text-[11px]">
              <span className="inline-flex items-center">
                <span className="w-3 h-3 rounded-xs bg-emerald-700 inline-block mr-1.5" />
                Ward
              </span>
              <span className="inline-flex items-center">
                <span className="w-3 h-3 rounded-xs bg-teal-600 inline-block mr-1.5" />
                Branch
              </span>
            </div>
          </div>

          <div className="space-y-2">
            {d.respondentProfile.unitRows.map((u) => {
              const maxUnit = Math.max(
                1,
                ...d.respondentProfile.unitRows.map((r) => r.responseCount)
              )
              const widthPct = u.responseCount > 0 ? Math.max(4, Math.round((u.responseCount / maxUnit) * 100)) : 0
              return (
                <div key={u.unitName} className="nar-chart-row text-xs space-y-0.5">
                  <div className="flex justify-between">
                    <span className="font-semibold text-slate-800">
                      {u.unitName}{' '}
                      <span className="text-[10px] font-normal text-slate-500">({u.unitType})</span>
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {u.responseCount} / {N} ({u.percentageOfTotal}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        u.unitType === 'Ward' ? 'bg-emerald-700' : 'bg-teal-600'
                      }`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Unit Representation Table */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            Table 5.1 — Stake Unit Representation &amp; Unit Preference Summary (Base: N = {N})
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th>Ward / Branch</th>
                <th className="text-center">Responses (n)</th>
                <th className="text-center">% of Total (N={N})</th>
                <th>Representation Status</th>
                <th>Top Practical Skill</th>
                <th>Top Self-Reliance Class</th>
                <th>Sample Note</th>
              </tr>
            </thead>
            <tbody>
              {d.respondentProfile.unitRows.map((u) => (
                <tr key={u.unitName}>
                  <td className="font-bold">{u.unitName}</td>
                  <td className="text-center font-mono font-bold">{u.responseCount}</td>
                  <td className="text-center font-mono">{u.percentageOfTotal}%</td>
                  <td>{u.representationStatus}</td>
                  <td>{u.topHardSkill}</td>
                  <td>{u.topSelfRelianceClass}</td>
                  <td className="text-[11px] text-slate-600">{u.sampleQualificationNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Demographic Characteristics: Current Status (Q2) & Education Level (Q3) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 5.2 — Current Status Distribution (Q2, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Current Status (Q2)</th>
                  <th className="text-center">Count (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.respondentProfile.statusDistribution.map((s) => (
                  <tr key={s.label}>
                    <td className="font-medium">{s.label}</td>
                    <td className="text-center font-mono font-bold">{s.count}</td>
                    <td className="text-center font-mono">{s.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.respondentProfile.statusCustomSpecifications.length > 0 && (
              <p className="text-[11px] text-slate-600 mt-1">
                <strong>Specified &ldquo;Other&rdquo; Statuses:</strong>{' '}
                {d.respondentProfile.statusCustomSpecifications
                  .map((o) => `"${o.text}" (${o.wardBranch})`)
                  .join('; ')}
              </p>
            )}
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 5.3 — Highest Level of Education (Q3, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Highest Education Level (Q3)</th>
                  <th className="text-center">Count (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.respondentProfile.educationDistribution.map((e) => (
                  <tr key={e.label}>
                    <td className="font-medium">{e.label}</td>
                    <td className="text-center font-mono font-bold">{e.count}</td>
                    <td className="text-center font-mono">{e.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.respondentProfile.educationCustomSpecifications.length > 0 && (
              <p className="text-[11px] text-slate-600 mt-1">
                <strong>Specified &ldquo;Other&rdquo; Education:</strong>{' '}
                {d.respondentProfile.educationCustomSpecifications
                  .map((o) => `"${o.text}" (${o.wardBranch})`)
                  .join('; ')}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 6 — GATHERING PLACE PARTICIPATION AND ENGAGEMENT
         ===================================================================== */}
      <section id="nar-section-6" data-testid="nar-section-6" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 6
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Gathering Place Participation and Engagement
          </h2>
        </div>

        <div className="space-y-2 text-xs sm:text-sm text-slate-800">
          {d.participationAnalysis.engagementInterpretation.map((line, idx) => (
            <p key={idx}>{line}</p>
          ))}
        </div>

        {/* Table 6.1: Current & Past Participation */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            Table 6.1 — Current Gathering Place Skill Acquisition Participation (Q4, Base: N = {N})
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th>Participation Status (Q4 Wording)</th>
                <th className="text-center">Respondents (n)</th>
                <th className="text-center">% of Total (N={N})</th>
                <th>Analytical Classification</th>
              </tr>
            </thead>
            <tbody>
              {d.participationAnalysis.participationDistribution.map((row) => (
                <tr key={row.label}>
                  <td className="font-bold">{row.label}</td>
                  <td className="text-center font-mono font-bold">{row.count}</td>
                  <td className="text-center font-mono">{row.percentageOfRespondents}%</td>
                  <td>
                    {row.label === 'Yes'
                      ? 'Currently Active Participant'
                      : row.label === 'I have participated in the past'
                      ? 'Past Participant (Re-Engagement Pool — routed to Q4a & Q4b)'
                      : 'Never Participated (First-Time Mobilisation Pool — routed to Q4a & Q4b)'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Q4a Barriers and Q4b Motivations */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-1">
              Table 6.2 — Main Reasons for Non-Participation (Q4a)
            </h3>
            <p className="text-[11px] text-slate-600 mb-2">
              Base Denominator: <strong>n = {d.participationAnalysis.reasonsAnsweredDenominator}</strong>{' '}
              non-participants answering Q4a (out of {d.participationAnalysis.nonParticipantPoolCount}{' '}
              non-participants; {d.participationAnalysis.reasonsMissingCount} missing).
            </p>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Reason for Non-Participation (Q4a)</th>
                  <th className="text-center">n</th>
                  <th className="text-center">% of n={d.participationAnalysis.reasonsAnsweredDenominator}</th>
                </tr>
              </thead>
              <tbody>
                {d.participationAnalysis.nonParticipationReasonsRanked.map((r) => (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    <td className="text-center font-mono font-bold">{r.count}</td>
                    <td className="text-center font-mono">{r.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.participationAnalysis.nonParticipationCustomReasons.length > 0 && (
              <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px]">
                <strong>Custom Reasons Specified (Q4a Other):</strong>
                <ul className="list-disc list-inside mt-1 space-y-0.5">
                  {d.participationAnalysis.nonParticipationCustomReasons.map((item, idx) => (
                    <li key={idx}>
                      &ldquo;{item.text}&rdquo; <span className="text-slate-500">({item.wardBranch})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-1">
              Table 6.3 — Motivations to Register &amp; Participate (Q4b)
            </h3>
            <p className="text-[11px] text-slate-600 mb-2">
              Base Denominator: <strong>n = {d.participationAnalysis.motivationsAnsweredDenominator}</strong>{' '}
              non-participants answering Q4b (out of {d.participationAnalysis.nonParticipantPoolCount}{' '}
              non-participants; {d.participationAnalysis.motivationsMissingCount} missing).
            </p>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Motivation Catalyst (Q4b)</th>
                  <th className="text-center">n</th>
                  <th className="text-center">% of n={d.participationAnalysis.motivationsAnsweredDenominator}</th>
                </tr>
              </thead>
              <tbody>
                {d.participationAnalysis.participationMotivationsRanked.map((m) => (
                  <tr key={m.label}>
                    <td>{m.label}</td>
                    <td className="text-center font-mono font-bold">{m.count}</td>
                    <td className="text-center font-mono">{m.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.participationAnalysis.participationCustomMotivations.length > 0 && (
              <div className="mt-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px]">
                <strong>Custom Motivations Specified (Q4b Other):</strong>
                <ul className="list-disc list-inside mt-1 space-y-0.5">
                  {d.participationAnalysis.participationCustomMotivations.map((item, idx) => (
                    <li key={idx}>
                      &ldquo;{item.text}&rdquo; <span className="text-slate-500">({item.wardBranch})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 7 — HARD SKILLS DEMAND ANALYSIS
         ===================================================================== */}
      <section id="nar-section-7" data-testid="nar-section-7" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 7
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Hard Skills Demand Analysis
          </h2>
        </div>

        <p className="text-xs text-slate-800 leading-relaxed">
          Each respondent selected <strong>three distinct practical skills</strong> in priority order
          (1st Choice, 2nd Choice, and 3rd Choice), generating{' '}
          <strong>{d.hardSkillsAnalysis.totalRankSelections}</strong> total ranked selections across{' '}
          <strong>N = {d.hardSkillsAnalysis.denominator}</strong> unique respondents. In accordance
          with statistical integrity rules, the table and chart below distinguish{' '}
          <strong>Unique Respondents Selecting Skill</strong> (denominator: N ={' '}
          {d.hardSkillsAnalysis.denominator}) from individual choice rankings and Weighted Preference
          Points (3&times;1st + 2&times;2nd + 1&times;3rd). All 20 approved options—including{' '}
          <strong>Barbing</strong>, <strong>Shoemaking</strong>, and <strong>Makeup</strong>—are
          preserved verbatim.
        </p>

        {/* Visual Stacked Bar Chart for Top Hard Skills */}
        <div className="nar-card p-4 border border-slate-200 rounded-xl bg-slate-50/50 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
              Figure 7.1 — Hard Skills Demand by Unique Respondent Reach &amp; Choice Rank (Base: N = {N})
            </h3>
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <span className="inline-flex items-center">
                <span className="w-3 h-3 rounded-xs bg-emerald-700 inline-block mr-1" />
                1st Choice (3 pts)
              </span>
              <span className="inline-flex items-center">
                <span className="w-3 h-3 rounded-xs bg-teal-500 inline-block mr-1" />
                2nd Choice (2 pts)
              </span>
              <span className="inline-flex items-center">
                <span className="w-3 h-3 rounded-xs bg-indigo-500 inline-block mr-1" />
                3rd Choice (1 pt)
              </span>
            </div>
          </div>

          <div className="space-y-2">
            {d.hardSkillsAnalysis.skillsRanked
              .filter((s) => s.uniqueRespondentsCount > 0)
              .map((s) => {
                const maxUnique = Math.max(
                  1,
                  d.hardSkillsAnalysis.skillsRanked[0]?.uniqueRespondentsCount || 1
                )
                return (
                  <div key={s.skill} className="nar-chart-row text-xs space-y-0.5">
                    <div className="flex justify-between items-baseline">
                      <span className="font-semibold text-slate-900">
                        <span className="font-mono text-slate-500 mr-1.5">#{s.rank}</span>
                        {s.skill}
                      </span>
                      <span className="font-mono text-[11px] text-slate-800">
                        <strong>
                          {s.uniqueRespondentsCount}/{N} ({s.uniqueRespondentsPct}%)
                        </strong>{' '}
                        • [1st: {s.firstChoiceCount} | 2nd: {s.secondChoiceCount} | 3rd:{' '}
                        {s.thirdChoiceCount}] • Score: {s.weightedScore}
                      </span>
                    </div>
                    <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden flex">
                      <div
                        className="bg-emerald-700 h-full"
                        style={{ width: `${(s.firstChoiceCount / maxUnique) * 100}%` }}
                      />
                      <div
                        className="bg-teal-500 h-full"
                        style={{ width: `${(s.secondChoiceCount / maxUnique) * 100}%` }}
                      />
                      <div
                        className="bg-indigo-500 h-full"
                        style={{ width: `${(s.thirdChoiceCount / maxUnique) * 100}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            {N === 0 && (
              <p className="text-xs text-slate-500 italic py-2">
                No hard skill responses available in the selected reporting scope.
              </p>
            )}
          </div>
        </div>

        {/* Complete Ranked Table of All 20 Hard Skills */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            Table 7.1 — Complete Ranked Demand Analysis Across All 20 Hard-Skill Options (Base: N = {N})
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th style={{ width: '5%' }}>Rank</th>
                <th style={{ width: '27%' }}>Practical (Hard) Skill Option</th>
                <th className="text-center" style={{ width: '10%' }}>1st Choice</th>
                <th className="text-center" style={{ width: '10%' }}>2nd Choice</th>
                <th className="text-center" style={{ width: '10%' }}>3rd Choice</th>
                <th className="text-center" style={{ width: '13%' }}>Unique Respondents (N={N})</th>
                <th className="text-center" style={{ width: '10%' }}>Weighted Score</th>
                <th style={{ width: '15%' }}>Recommended Class Tier</th>
              </tr>
            </thead>
            <tbody>
              {d.hardSkillsAnalysis.skillsRanked.map((row) => (
                <tr key={row.skill}>
                  <td className="font-mono font-bold text-center">#{row.rank}</td>
                  <td className="font-bold">{row.skill}</td>
                  <td className="text-center font-mono">
                    {row.firstChoiceCount} ({row.firstChoicePct}%)
                  </td>
                  <td className="text-center font-mono">
                    {row.secondChoiceCount} ({row.secondChoicePct}%)
                  </td>
                  <td className="text-center font-mono">
                    {row.thirdChoiceCount} ({row.thirdChoicePct}%)
                  </td>
                  <td className="text-center font-mono font-extrabold text-emerald-900">
                    {row.uniqueRespondentsCount} ({row.uniqueRespondentsPct}%)
                  </td>
                  <td className="text-center font-mono font-semibold">
                    {row.weightedScore} ({row.weightedSharePct}%)
                  </td>
                  <td className="text-[11px]">{row.demandTier}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Curriculum Grouping & Overlapping Demand */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 7.2 — Overlapping Skill Co-Selection Pairs (Within Same Respondent)
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Co-Selected Skill Pair</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.hardSkillsAnalysis.topCoOccurrences.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="text-center text-slate-500 italic">
                      No co-selection pairs recorded.
                    </td>
                  </tr>
                ) : (
                  d.hardSkillsAnalysis.topCoOccurrences.map((co, i) => (
                    <tr key={i}>
                      <td>
                        <strong>{co.skillA}</strong> + <strong>{co.skillB}</strong>
                      </td>
                      <td className="text-center font-mono font-bold">{co.coSelectionCount}</td>
                      <td className="text-center font-mono">{co.percentageOfRespondents}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 7.3 — Functional Track Grouping Analysis (Unique Reach per Cluster)
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Functional Curriculum Cluster</th>
                  <th className="text-center">Unique Respondents</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.hardSkillsAnalysis.curriculumGroupingAnalysis.map((c) => (
                  <tr key={c.clusterTitle}>
                    <td>
                      <div className="font-bold">{c.clusterTitle}</div>
                      <div className="text-[10px] text-slate-500">
                        {c.skillsIncluded.join(' • ')}
                      </div>
                    </td>
                    <td className="text-center font-mono font-bold">
                      {c.uniqueRespondentsInCluster}
                    </td>
                    <td className="text-center font-mono">{c.clusterPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 8 — SOFT SKILLS DEVELOPMENT NEEDS
         ===================================================================== */}
      <section id="nar-section-8" data-testid="nar-section-8" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 8
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Soft Skills Development Needs
          </h2>
        </div>

        <div className="space-y-1.5 text-xs text-slate-800">
          {d.softSkillsAnalysis.programmeDesignImplications.map((imp, idx) => (
            <p key={idx}>{imp}</p>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 8.1 — Soft Skills Demand Distribution (Q6, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Soft Skill Option (Q6)</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of Respondents (N={N})</th>
                  <th className="text-center">% of Selections ({d.softSkillsAnalysis.totalSelections})</th>
                </tr>
              </thead>
              <tbody>
                {d.softSkillsAnalysis.softSkillsRanked.map((s) => (
                  <tr key={s.label}>
                    <td className="text-center font-mono font-bold">#{s.rank}</td>
                    <td className="font-semibold">{s.label}</td>
                    <td className="text-center font-mono font-bold">{s.count}</td>
                    <td className="text-center font-mono font-bold text-teal-800">
                      {s.percentageOfRespondents}%
                    </td>
                    <td className="text-center font-mono">{s.percentageOfSelections ?? 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 8.2 — Most Common Co-Selected Soft-Skill Combinations
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Soft-Skill Combination</th>
                  <th className="text-center">Co-Selections</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.softSkillsAnalysis.topCoSelectedPairs.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="text-center text-slate-500 italic">
                      No co-selected soft-skill pairs recorded.
                    </td>
                  </tr>
                ) : (
                  d.softSkillsAnalysis.topCoSelectedPairs.map((p, idx) => (
                    <tr key={idx}>
                      <td>
                        <strong>{p.skillA}</strong> + <strong>{p.skillB}</strong>
                      </td>
                      <td className="text-center font-mono font-bold">{p.coSelectionCount}</td>
                      <td className="text-center font-mono">{p.percentageOfRespondents}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 9 — SELF-RELIANCE CLASS PREFERENCES
         ===================================================================== */}
      <section id="nar-section-9" data-testid="nar-section-9" className="space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 9
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Self-Reliance Class Preferences
          </h2>
        </div>

        <div className="space-y-1.5 text-xs text-slate-800">
          {d.selfRelianceAnalysis.prioritiesAndConsultationNotes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 9.1 — Preferred Self-Reliance Course Distribution (Q7, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Self-Reliance Class Option</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.selfRelianceAnalysis.classesRanked.map((c) => (
                  <tr key={c.label}>
                    <td className="text-center font-mono font-bold">#{c.rank}</td>
                    <td className="font-bold">{c.label}</td>
                    <td className="text-center font-mono font-bold">{c.count}</td>
                    <td className="text-center font-mono font-bold text-indigo-900">
                      {c.percentageOfRespondents}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 9.2 — Cross-Unit Leading Self-Reliance Preference
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Stake Unit</th>
                  <th className="text-center">Unit n</th>
                  <th>Leading Course Preference</th>
                </tr>
              </thead>
              <tbody>
                {d.selfRelianceAnalysis.unitClassPreferences.map((u) => (
                  <tr key={u.unitName}>
                    <td className="font-semibold">{u.unitName}</td>
                    <td className="text-center font-mono">{u.unitRespondents}</td>
                    <td>
                      {u.unitRespondents > 0
                        ? `${u.topClass} (${u.topClassCount}/${u.unitRespondents}, ${u.topClassPct}%)`
                        : 'No responses'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 10 — PERSONAL, EDUCATIONAL, EMPLOYMENT AND BUSINESS GOALS
         ===================================================================== */}
      <section id="nar-section-10" data-testid="nar-section-10" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 10
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Personal, Educational, Employment and Business Goals
          </h2>
        </div>

        <p className="text-xs text-slate-700 leading-relaxed">
          {d.goalsAnalysis.classificationMethodologyNote}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 10.1 — Direct Questionnaire Goal Selections (Q8, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Direct Goal Option (Q8 Wording)</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.goalsAnalysis.directGoalsRanked.map((g) => (
                  <tr key={g.label}>
                    <td className="text-center font-mono font-bold">#{g.rank}</td>
                    <td className="font-medium">{g.label}</td>
                    <td className="text-center font-mono font-bold">{g.count}</td>
                    <td className="text-center font-mono">{g.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 10.2 — Analyst-Defined Strategic Goal Domains (Unique Respondent Reach)
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Strategic Goal Domain &amp; Mapped Options</th>
                  <th className="text-center">Unique Respondents</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.goalsAnalysis.analystThemeGroups.map((tg) => (
                  <tr key={tg.themeId}>
                    <td>
                      <div className="font-bold text-slate-900">{tg.themeTitle}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">{tg.themeDescription}</div>
                      <div className="text-[10px] font-mono text-emerald-800 mt-0.5">
                        Mapped Q8 Options: {tg.mappedOptions.join(' | ')}
                      </div>
                    </td>
                    <td className="text-center font-mono font-bold">
                      {tg.uniqueRespondentsCount}
                    </td>
                    <td className="text-center font-mono font-bold">
                      {tg.percentageOfRespondents}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 11 — EXISTING EXPERIENCE AND READINESS
         ===================================================================== */}
      <section id="nar-section-11" data-testid="nar-section-11" className="space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 11
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Existing Experience and Readiness
          </h2>
        </div>

        <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 font-medium">
          {d.experienceAndReadiness.readinessCaveatNote}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 11.1 — Respondent Experience Level in Preferred Skills (Q9, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Experience Level (Q9 Wording)</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.experienceAndReadiness.experienceDistribution.map((e) => (
                  <tr key={e.label}>
                    <td className="font-bold">{e.label}</td>
                    <td className="text-center font-mono font-bold">{e.count}</td>
                    <td className="text-center font-mono">{e.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 11.2 — Experience Breakdown &amp; Peer Assistant Pool Across Top Skills
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Practical Skill</th>
                  <th className="text-center">Beg.</th>
                  <th className="text-center">Int.</th>
                  <th className="text-center">Adv.</th>
                  <th>Readiness &amp; Peer Mentor Assessment</th>
                </tr>
              </thead>
              <tbody>
                {d.experienceAndReadiness.potentialPeerMentorPool.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center text-slate-500 italic">
                      No skill experience records available.
                    </td>
                  </tr>
                ) : (
                  d.experienceAndReadiness.potentialPeerMentorPool.map((p) => (
                    <tr key={p.skill}>
                      <td className="font-semibold">{p.skill}</td>
                      <td className="text-center font-mono">{p.beginnerCount}</td>
                      <td className="text-center font-mono">{p.intermediateCount}</td>
                      <td className="text-center font-mono font-bold text-emerald-800">
                        {p.advancedCount}
                      </td>
                      <td className="text-[11px]">{p.mentorReadinessNote}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 12 — EXPECTED FIVE-TO-SIX-MONTH OUTCOMES
         ===================================================================== */}
      <section id="nar-section-12" data-testid="nar-section-12" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 12
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Expected Five-to-Six-Month Outcomes
          </h2>
        </div>

        <p className="text-xs text-slate-800 leading-relaxed">
          Question 10 (<em>&ldquo;What specific outcome would you like to achieve within 5–6 months of participating?&rdquo;</em>)
          was answered by <strong>n = {d.expectedOutcomes56Months.answeredDenominator}</strong> of{' '}
          <strong>N = {d.expectedOutcomes56Months.totalRespondents}</strong> included respondents (
          {d.expectedOutcomes56Months.responseRatePct}% item response rate;{' '}
          {d.expectedOutcomes56Months.missingCount} left blank).{' '}
          {d.expectedOutcomes56Months.aspirationVsAchievementNote}
        </p>

        {d.expectedOutcomes56Months.themes.length === 0 ? (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 italic">
            No open-ended 5–6 month outcome responses were submitted in the selected scope.
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th style={{ width: '24%' }}>5–6 Month Outcome Theme</th>
                <th className="text-center" style={{ width: '12%' }}>
                  Responses (n/{d.expectedOutcomes56Months.answeredDenominator})
                </th>
                <th style={{ width: '36%' }}>Representative Anonymised Verbatim Excerpts</th>
                <th style={{ width: '28%' }}>Practical Curriculum Implication</th>
              </tr>
            </thead>
            <tbody>
              {d.expectedOutcomes56Months.themes.map((th) => (
                <tr key={th.themeId}>
                  <td>
                    <div className="font-bold text-slate-950">{th.themeTitle}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{th.themeDescription}</div>
                  </td>
                  <td className="text-center font-mono font-bold">
                    {th.responseCount} ({th.percentageOfAnswered}%)
                  </td>
                  <td>
                    <ul className="space-y-1 text-[11px] italic text-slate-800">
                      {th.excerpts.slice(0, 3).map((ex) => (
                        <li key={ex.responseId}>
                          &ldquo;{ex.excerptText}&rdquo;{' '}
                          <span className="not-italic font-semibold text-emerald-800">
                            [{ex.wardBranch}]
                          </span>
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="text-[11px]">{th.practicalImplication}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* =====================================================================
          SECTION 13 — PREFERRED DAYS AND TIMES
         ===================================================================== */}
      <section id="nar-section-13" data-testid="nar-section-13" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 13
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Preferred Programme Days and Times
          </h2>
        </div>

        <div className="space-y-1.5 text-xs text-slate-800">
          {d.schedulingAnalysis.conflictAndImplicationNotes.map((note, idx) => (
            <p key={idx}>{note}</p>
          ))}
        </div>

        {/* Days (Q13) & Time Periods (Q14) Tables */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 13.1 — Preferred Days of the Week (Q13, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Day of the Week</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.schedulingAnalysis.daysRanked.map((day) => (
                  <tr key={day.label}>
                    <td className="text-center font-mono font-bold">#{day.rank}</td>
                    <td className="font-bold">{day.label}</td>
                    <td className="text-center font-mono font-bold">{day.count}</td>
                    <td className="text-center font-mono">{day.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Table 13.2 — Preferred Time Periods (Q14, Base: N = {N})
            </h3>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Daily Time Window</th>
                  <th className="text-center">Respondents (n)</th>
                  <th className="text-center">% of N={N}</th>
                </tr>
              </thead>
              <tbody>
                {d.schedulingAnalysis.timePeriodsRanked.map((tp) => (
                  <tr key={tp.label}>
                    <td className="text-center font-mono font-bold">#{tp.rank}</td>
                    <td className="font-bold">{tp.label}</td>
                    <td className="text-center font-mono font-bold">{tp.count}</td>
                    <td className="text-center font-mono">{tp.percentageOfRespondents}%</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {d.schedulingAnalysis.topScheduleCombinations.length > 0 && (
              <div className="mt-4 p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-xs space-y-1">
                <div className="font-bold text-emerald-950 uppercase text-[11px]">
                  Proposed Optimal Master Schedule Slots (Q13 &times; Q14)
                </div>
                {d.schedulingAnalysis.topScheduleCombinations.slice(0, 3).map((slot) => (
                  <div key={`${slot.day}-${slot.timePeriod}`} className="text-[11px] text-slate-800">
                    <strong>Priority #{slot.rank}:</strong> {slot.day} • {slot.timePeriod} —{' '}
                    <span className="font-mono font-bold text-emerald-900">
                      {slot.count}/{N} ({slot.percentageOfRespondents}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Full 7x3 Day x Time Heatmap Matrix */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            Table 13.3 — Complete Day &times; Time Availability Matrix (Count and % of N = {N})
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th>Time Period</th>
                {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
                  (day) => (
                    <th key={day} className="text-center">
                      {day.slice(0, 3)}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {['Morning (8 AM – 12 PM)', 'Afternoon (12 PM – 4 PM)', 'Evening (4 PM – 7 PM)'].map(
                (tp) => (
                  <tr key={tp}>
                    <td className="font-bold">{tp}</td>
                    {[
                      'Monday',
                      'Tuesday',
                      'Wednesday',
                      'Thursday',
                      'Friday',
                      'Saturday',
                      'Sunday'
                    ].map((day) => {
                      const cell = d.schedulingAnalysis.dayTimeMatrix.find(
                        (c) => c.day === day && c.timePeriod === tp
                      )
                      const cnt = cell?.count || 0
                      const pct = cell?.percentageOfRespondents || 0
                      return (
                        <td
                          key={day}
                          className={`text-center font-mono ${
                            pct >= 40
                              ? 'bg-emerald-100 font-black text-emerald-950'
                              : cnt > 0
                              ? 'font-semibold text-slate-900'
                              : 'text-slate-400'
                          }`}
                        >
                          {cnt} ({pct}%)
                        </td>
                      )
                    })}
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* =====================================================================
          SECTION 14 — SUGGESTIONS AND EMERGING THEMES
         ===================================================================== */}
      <section id="nar-section-14" data-testid="nar-section-14" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 14
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Respondent Suggestions and Emerging Themes
          </h2>
        </div>

        <p className="text-xs text-slate-700 leading-relaxed">
          {d.suggestionsAndThemes.codingMethodologyNote}
        </p>

        {/* 14.1 Additional Skills Requested (Q11) */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-1">
            Table 14.1 — Additional Skills, Classes, or Activities Requested (Q11)
          </h3>
          <p className="text-[11px] text-slate-600 mb-2">
            Question-Specific Denominator: <strong>n = {d.suggestionsAndThemes.q11AnsweredDenominator}</strong>{' '}
            respondents providing text (out of N = {N}; {d.suggestionsAndThemes.q11MissingCount} blank).
          </p>
          {d.suggestionsAndThemes.additionalSkillsThemes.length === 0 ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500 italic">
              No responses submitted for Question 11 in the selected scope.
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th style={{ width: '25%' }}>Emerging Theme (Q11)</th>
                  <th className="text-center" style={{ width: '12%' }}>
                    n / {d.suggestionsAndThemes.q11AnsweredDenominator}
                  </th>
                  <th style={{ width: '35%' }}>Representative Anonymised Excerpts</th>
                  <th style={{ width: '28%' }}>Practical Implication</th>
                </tr>
              </thead>
              <tbody>
                {d.suggestionsAndThemes.additionalSkillsThemes.map((th) => (
                  <tr key={th.themeId}>
                    <td>
                      <div className="font-bold">{th.themeTitle}</div>
                      <div className="text-[10px] text-slate-500">{th.themeDescription}</div>
                    </td>
                    <td className="text-center font-mono font-bold">
                      {th.responseCount} ({th.percentageOfAnswered}%)
                    </td>
                    <td>
                      <ul className="space-y-1 text-[11px] italic">
                        {th.excerpts.slice(0, 3).map((ex) => (
                          <li key={ex.responseId}>
                            &ldquo;{ex.excerptText}&rdquo;{' '}
                            <span className="not-italic font-semibold text-emerald-800">
                              [{ex.wardBranch}]
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="text-[11px]">{th.practicalImplication}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* 14.2 Suggestions to Make the Stake Gathering Place Successful (Q12) */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-1">
            Table 14.2 — Suggestions to Make the Stake Gathering Place Successful (Q12)
          </h3>
          <p className="text-[11px] text-slate-600 mb-2">
            Question-Specific Denominator: <strong>n = {d.suggestionsAndThemes.q12AnsweredDenominator}</strong>{' '}
            respondents providing text (out of N = {N}; {d.suggestionsAndThemes.q12MissingCount} blank).
          </p>
          {d.suggestionsAndThemes.gatheringPlaceSuggestionsThemes.length === 0 ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500 italic">
              No responses submitted for Question 12 in the selected scope.
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th style={{ width: '25%' }}>Operational Theme (Q12)</th>
                  <th className="text-center" style={{ width: '12%' }}>
                    n / {d.suggestionsAndThemes.q12AnsweredDenominator}
                  </th>
                  <th style={{ width: '35%' }}>Representative Anonymised Excerpts</th>
                  <th style={{ width: '28%' }}>Practical Implication</th>
                </tr>
              </thead>
              <tbody>
                {d.suggestionsAndThemes.gatheringPlaceSuggestionsThemes.map((th) => (
                  <tr key={th.themeId}>
                    <td>
                      <div className="font-bold">{th.themeTitle}</div>
                      <div className="text-[10px] text-slate-500">{th.themeDescription}</div>
                    </td>
                    <td className="text-center font-mono font-bold">
                      {th.responseCount} ({th.percentageOfAnswered}%)
                    </td>
                    <td>
                      <ul className="space-y-1 text-[11px] italic">
                        {th.excerpts.slice(0, 3).map((ex) => (
                          <li key={ex.responseId}>
                            &ldquo;{ex.excerptText}&rdquo;{' '}
                            <span className="not-italic font-semibold text-emerald-800">
                              [{ex.wardBranch}]
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="text-[11px]">{th.practicalImplication}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* =====================================================================
          SECTION 15 — CROSS-ANALYSIS
         ===================================================================== */}
      <section id="nar-section-15" data-testid="nar-section-15" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 15
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Multi-Dimensional Cross-Analysis
          </h2>
        </div>

        <div className="p-3.5 bg-slate-100 border border-slate-300 rounded-xl text-xs text-slate-800">
          {d.crossAnalysis.methodologyAndCautionNote}
        </div>

        <div className="space-y-6">
          {d.crossAnalysis.blocks.map((block) => (
            <div key={block.id} className="nar-avoid-break space-y-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                  {block.title}
                </h3>
                <p className="text-[11px] text-slate-600">{block.subtitle}</p>
              </div>

              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr>
                    <th>{block.rowDimension}</th>
                    <th className="text-center">Subgroup n</th>
                    {block.colLabels.map((col) => (
                      <th key={col} className="text-center">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rowLabels.map((rowLabel) => {
                    const rowCells = block.cells.filter((c) => c.rowLabel === rowLabel)
                    const rowDenom = rowCells[0]?.rowDenominator || 0
                    return (
                      <tr key={rowLabel}>
                        <td className="font-bold">
                          {rowLabel}
                          {rowDenom > 0 && rowDenom < 5 && (
                            <span className="ml-1.5 text-[10px] font-mono text-amber-800">
                              [n&lt;5 indicative]
                            </span>
                          )}
                        </td>
                        <td className="text-center font-mono font-bold">{rowDenom}</td>
                        {block.colLabels.map((colLabel) => {
                          const cell = rowCells.find((c) => c.colLabel === colLabel)
                          return (
                            <td key={colLabel} className="text-center font-mono">
                              {cell ? `${cell.count} (${cell.rowPct}%)` : '0 (0%)'}
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>

              <div className="text-[11px] text-slate-700 space-y-0.5">
                {block.narrativeFindings.map((nf, i) => (
                  <p key={i}>• {nf}</p>
                ))}
                {block.smallSampleWarning && (
                  <p className="text-amber-800 font-medium">• {block.smallSampleWarning}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* =====================================================================
          SECTION 16 — KEY FINDINGS
         ===================================================================== */}
      <section id="nar-section-16" data-testid="nar-section-16" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 16
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Key Findings (Ranked)
          </h2>
        </div>

        {d.keyFindings.highConfidenceFindings.length === 0 ? (
          <p className="text-xs text-slate-500 italic">
            No key findings generated because 0 valid responses are present in the selected scope.
          </p>
        ) : (
          <div className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-900">
              16.1 High-Confidence Empirical Findings
            </h3>
            {d.keyFindings.highConfidenceFindings.map((kf) => (
              <div
                key={kf.findingId}
                className="nar-card p-4 border border-slate-300 rounded-xl bg-white space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
                  <span className="font-black text-slate-950 text-sm">
                    Finding #{kf.rank} ({kf.findingId}): {kf.title}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-[10px] uppercase">
                    {kf.confidenceLevel}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <strong className="text-slate-900 block">1. What the Data Shows:</strong>
                    <span className="text-slate-700">{kf.whatDataShows}</span>
                  </div>
                  <div>
                    <strong className="text-slate-900 block">2. Supporting Verified Figures:</strong>
                    <span className="font-mono text-emerald-900">{kf.supportingFigures}</span>
                  </div>
                  <div>
                    <strong className="text-slate-900 block">3. Analytical Interpretation:</strong>
                    <span className="text-slate-700">{kf.interpretation}</span>
                  </div>
                  <div>
                    <strong className="text-slate-900 block">4. Operational Implication:</strong>
                    <span className="text-slate-800 font-medium">{kf.operationalImplication}</span>
                  </div>
                </div>
              </div>
            ))}

            {d.keyFindings.tentativeObservations.length > 0 && (
              <>
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900 pt-2">
                  16.2 Tentative &amp; Exploratory Observations
                </h3>
                {d.keyFindings.tentativeObservations.map((to) => (
                  <div
                    key={to.findingId}
                    className="nar-card p-4 border border-amber-300 rounded-xl bg-amber-50/40 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-1.5">
                      <span className="font-bold text-slate-950">
                        Observation #{to.rank} ({to.findingId}): {to.title}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[10px] uppercase">
                        {to.confidenceLevel}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      <div>
                        <strong>1. What the Data Shows:</strong> {to.whatDataShows}
                      </div>
                      <div>
                        <strong>2. Supporting Figures:</strong>{' '}
                        <span className="font-mono">{to.supportingFigures}</span>
                      </div>
                      <div>
                        <strong>3. Interpretation:</strong> {to.interpretation}
                      </div>
                      <div>
                        <strong>4. Operational Implication:</strong> {to.operationalImplication}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </section>

      {/* =====================================================================
          SECTION 17 — STRATEGIC RECOMMENDATIONS
         ===================================================================== */}
      <section id="nar-section-17" data-testid="nar-section-17" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 17
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Strategic Recommendations
          </h2>
        </div>

        <div className="p-3.5 bg-slate-100 border border-slate-300 rounded-xl text-xs text-slate-800 font-medium">
          {d.strategicRecommendations.costDisclaimerNote}
        </div>

        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th style={{ width: '18%' }}>Strategic Domain</th>
              <th style={{ width: '32%' }}>Actionable Recommendation</th>
              <th style={{ width: '25%' }}>Evidence Traceability &amp; Figures</th>
              <th style={{ width: '25%' }}>Operational &amp; Cost Assessment Note</th>
            </tr>
          </thead>
          <tbody>
            {d.strategicRecommendations.items.map((rec) => (
              <tr key={rec.recommendationId}>
                <td>
                  <div className="font-mono font-bold text-emerald-800">{rec.recommendationId}</div>
                  <div className="font-bold text-slate-950">{rec.domain}</div>
                  <span className="inline-block mt-1 px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold text-[10px]">
                    {rec.priority}
                  </span>
                </td>
                <td>
                  <div className="font-bold text-slate-900 mb-0.5">{rec.title}</div>
                  <div className="text-slate-700 leading-relaxed">{rec.recommendation}</div>
                </td>
                <td>
                  <div className="font-semibold text-emerald-900 text-[11px]">
                    {rec.traceabilityTag}
                  </div>
                  <div className="text-slate-600 text-[11px] mt-1">{rec.supportingEvidence}</div>
                </td>
                <td>
                  <div className="text-slate-800 text-[11px]">{rec.operationalRequirement}</div>
                  <div className="text-slate-500 italic text-[10px] mt-1">
                    {rec.costAndResourceNote}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* =====================================================================
          SECTION 18 — PROPOSED IMPLEMENTATION ROADMAP
         ===================================================================== */}
      <section id="nar-section-18" data-testid="nar-section-18" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 18
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Proposed 2027 Phased Implementation Roadmap
          </h2>
        </div>

        <p className="text-xs text-slate-700 italic">
          {d.implementationRoadmap.proposalDisclaimerNote}
        </p>

        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th style={{ width: '22%' }}>Phase &amp; Indicative Window</th>
              <th style={{ width: '22%' }}>Proposed Owner (Unconfirmed)</th>
              <th style={{ width: '32%' }}>Core Activities &amp; Milestones</th>
              <th style={{ width: '24%' }}>Expected Deliverables</th>
            </tr>
          </thead>
          <tbody>
            {d.implementationRoadmap.phases.map((ph) => (
              <tr key={ph.phaseNumber}>
                <td>
                  <div className="font-bold text-slate-950">{ph.phaseTitle}</div>
                  <div className="font-mono text-[11px] text-emerald-800 mt-0.5">
                    {ph.indicativeTimeline}
                  </div>
                </td>
                <td className="font-medium text-slate-800">{ph.proposedOwner}</td>
                <td>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                    {ph.keyActivities.map((act, i) => (
                      <li key={i}>{act}</li>
                    ))}
                  </ul>
                </td>
                <td>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px] font-medium text-slate-900">
                    {ph.deliverables.map((del, i) => (
                      <li key={i}>{del}</li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* =====================================================================
          SECTION 19 — MONITORING AND EVALUATION FRAMEWORK
         ===================================================================== */}
      <section id="nar-section-19" data-testid="nar-section-19" className="space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 19
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Monitoring and Evaluation (M&amp;E) Framework
          </h2>
        </div>

        <p className="text-xs text-slate-700 leading-relaxed">
          {d.monitoringAndEvaluation.baselineDisclaimerNote}
        </p>

        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th style={{ width: '18%' }}>M&amp;E Dimension</th>
              <th style={{ width: '24%' }}>Indicator &amp; Definition</th>
              <th style={{ width: '24%' }}>Verified Assessment Baseline</th>
              <th style={{ width: '20%' }}>Proposed 2027 Target</th>
              <th style={{ width: '14%' }}>Verification Source</th>
            </tr>
          </thead>
          <tbody>
            {d.monitoringAndEvaluation.indicators.map((ind) => (
              <tr key={ind.indicatorId}>
                <td>
                  <div className="font-mono font-bold text-emerald-800">{ind.indicatorId}</div>
                  <div className="font-bold">{ind.category}</div>
                </td>
                <td>
                  <div className="font-bold text-slate-900">{ind.indicatorName}</div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{ind.definition}</div>
                </td>
                <td className="font-mono text-[11px] bg-slate-50">{ind.verifiedBaseline}</td>
                <td className="text-[11px] font-semibold text-emerald-950">{ind.proposedTarget}</td>
                <td className="text-[11px] text-slate-600">{ind.dataSourceAndFrequency}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* =====================================================================
          SECTION 20 — DECISIONS REQUESTED FROM THE STAKE PRESIDENCY
         ===================================================================== */}
      <section id="nar-section-20" data-testid="nar-section-20" className="nar-page-break space-y-5">
        <div className="nar-section-header border-b-2 border-emerald-800 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-emerald-800">
            SECTION 20
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Decisions Requested from the Stake Presidency
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
          {d.decisionsRequested.introNote}
        </p>

        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th style={{ width: '16%' }}>Decision ID &amp; Title</th>
              <th style={{ width: '22%' }}>Decision Required</th>
              <th style={{ width: '22%' }}>Supporting Assessment Finding</th>
              <th style={{ width: '20%' }}>Suggested Action &amp; Approval Implication</th>
              <th style={{ width: '20%' }}>Further Information Required</th>
            </tr>
          </thead>
          <tbody>
            {d.decisionsRequested.decisions.map((dec) => (
              <tr key={dec.decisionId}>
                <td>
                  <div className="font-mono font-black text-emerald-900">{dec.decisionId}</div>
                  <div className="font-bold text-slate-950">{dec.decisionTitle}</div>
                </td>
                <td className="font-semibold text-slate-900">{dec.decisionRequired}</td>
                <td className="font-mono text-[11px] text-slate-700">{dec.supportingFinding}</td>
                <td>
                  <div className="font-medium text-slate-900">{dec.suggestedAction}</div>
                  <div className="text-[11px] text-emerald-900 mt-1">
                    <strong>Implication:</strong> {dec.implicationOfApproval}
                  </div>
                </td>
                <td className="text-[11px] text-slate-700">{dec.furtherInformationRequired}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* =====================================================================
          APPENDICES (A, B, C, D, E)
         ===================================================================== */}
      <section
        id="nar-appendices"
        data-testid="nar-appendices"
        className="nar-page-break nar-final-section space-y-6"
      >
        <div className="nar-section-header border-b-2 border-slate-900 pb-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-slate-600">
            APPENDICES
          </span>
          <h2 className="text-lg font-black text-slate-950 uppercase">
            Technical Appendices, Verified Data Dictionary &amp; Statistical Definitions
          </h2>
        </div>

        {/* Appendix A: Verified Data Dictionary */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Appendix A — Verified Questionnaire-to-Database Schema Data Dictionary
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th style={{ width: '6%' }}>Q#</th>
                <th style={{ width: '32%' }}>Actual Questionnaire Wording</th>
                <th style={{ width: '24%' }}>Authoritative Database Column(s)</th>
                <th style={{ width: '16%' }}>Response Type</th>
                <th style={{ width: '22%' }}>Server Validation Constraint</th>
              </tr>
            </thead>
            <tbody>
              {d.appendices.dataDictionary.map((entry) => (
                <tr key={entry.questionId}>
                  <td className="font-mono font-bold">{entry.questionNumber}</td>
                  <td className="font-medium">{entry.questionText}</td>
                  <td className="font-mono text-[11px] text-emerald-900">
                    {entry.dbColumns.join(', ')}
                  </td>
                  <td className="font-mono text-[11px]">{entry.responseType}</td>
                  <td className="text-[11px] text-slate-700">{entry.validationRule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Appendix B: Definitions of Indicators & Ranking Methodology */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Appendix B — Definitions of Statistical Indicators &amp; Ranking Methodology
          </h3>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th style={{ width: '25%' }}>Indicator / Metric</th>
                <th style={{ width: '35%' }}>Mathematical Formula / Counting Rule</th>
                <th style={{ width: '40%' }}>Statistical Interpretation</th>
              </tr>
            </thead>
            <tbody>
              {d.appendices.indicatorDefinitions.map((ind) => (
                <tr key={ind.term}>
                  <td className="font-bold">{ind.term}</td>
                  <td className="font-mono text-[11px]">{ind.formulaOrRule}</td>
                  <td className="text-[11px]">{ind.interpretation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Appendix C: Duplicate Submissions Audit Log */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Appendix C — Duplicate Submission Audit Log
          </h3>
          {dq.duplicateGroups.length === 0 ? (
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 p-3 rounded-lg">
              Zero duplicate submissions were detected across the {dq.totalSubmissions} total
              submission(s).
            </p>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th>Ward / Branch</th>
                  <th className="text-center">Identical Copies</th>
                  <th>Primary Retained Submission</th>
                  <th>Duplicate Submission Timestamp(s)</th>
                  <th>Profile Summary</th>
                </tr>
              </thead>
              <tbody>
                {dq.duplicateGroups.map((dg, idx) => (
                  <tr key={idx}>
                    <td className="font-bold">{dg.wardBranch}</td>
                    <td className="text-center font-mono font-bold">{dg.count}</td>
                    <td className="font-mono text-[11px]">
                      {new Date(dg.primarySubmittedAt).toLocaleString('en-GB')}
                    </td>
                    <td className="font-mono text-[11px]">
                      {dg.duplicateSubmittedAts
                        .map((dt) => new Date(dt).toLocaleString('en-GB'))
                        .join('; ')}
                    </td>
                    <td className="text-[11px]">{dg.summaryLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Appendix D: Optional Anonymised Respondent-Level Appendix (Only when explicitly enabled by Administrator) */}
        {config.includeRespondentAppendix && (
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
              Appendix D — Anonymised Respondent-Level Response Register (N = {N})
            </h3>
            <p className="text-[11px] text-slate-600">
              Contains zero personal contact details or names. Included strictly for authorized
              administrative verification.
            </p>
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr>
                  <th>S/N</th>
                  <th>Date</th>
                  <th>Ward / Branch</th>
                  <th>Status / Education</th>
                  <th>Part. (Q4)</th>
                  <th>Ranked Hard Skills (1st / 2nd / 3rd)</th>
                  <th>Self-Reliance (Q7)</th>
                  <th>Schedule</th>
                </tr>
              </thead>
              <tbody>
                {d.appendices.anonymisedRespondentRows.map((row) => (
                  <tr key={row.serialNumber}>
                    <td className="text-center font-mono">{row.serialNumber}</td>
                    <td className="font-mono whitespace-nowrap">{row.submittedDate}</td>
                    <td className="font-semibold">{row.wardBranch}</td>
                    <td>
                      {row.currentStatus} • {row.educationLevel}
                    </td>
                    <td>{row.participationStatus}</td>
                    <td>
                      1. {row.hardSkill1}; 2. {row.hardSkill2}; 3. {row.hardSkill3}
                    </td>
                    <td>{row.selfRelianceClass}</td>
                    <td>
                      {row.preferredDays} ({row.preferredTimes})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Institutional Footer */}
        <div className="nar-running-footer pt-4 border-t-2 border-slate-300 flex flex-col sm:flex-row justify-between items-center text-[11px] text-slate-600 gap-2">
          <div>
            <strong>YSA Attendance Management System (YSA AMS)</strong> • Abeokuta, Nigeria,
            Obantoko Stake
          </div>
          <div className="font-mono">
            Generated: {d.coverPage.dateGenerated} • Version v{report.version} • Valid N = {N}
          </div>
        </div>
      </section>
    </div>
  )
}
