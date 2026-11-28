import fs from 'node:fs'
import path from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  GATHERING_PLACE_TABLE_COLUMN_WIDTHS,
  GatheringPlaceReportDocument
} from '../components/reporting/GatheringPlaceReportDocument'
import { buildIsolatedPrintHtml } from '../lib/exportUtils'
import { GatheringPlaceMonthlyReport } from '../types/database'

function buildSampleReport(): GatheringPlaceMonthlyReport {
  return {
    id: 'rep-prop-1',
    reportTitle: 'November 2026 Gathering Place Monthly Report',
    reportingYear: 2026,
    reportingMonth: 11,
    monthName: 'November',
    status: 'approved',
    version: 1,
    expectedVisitsPerYa: 9,
    totalEligibleOccurrences: 9,
    minimumVisitThreshold: 5,
    filterCriteria: {
      year: 2026,
      month: 11,
      monthName: 'November',
      selectedUnitIds: ['u-1'],
      isAllUnits: false,
      selectedActivityIds: ['act-1'],
      selectedClassesByActivity: {},
      memberClassification: 'all',
      minimumVisitThreshold: 5,
      selectedLeaderId: 'leader-1'
    },
    leaderSnapshot: {
      userId: 'leader-1',
      fullName: 'Elder Adebayo',
      phoneNumber: '+2348011112222',
      signatureDataUrl: 'data:image/png;base64,iVBORw0KGgo='
    },
    summaryMetrics: {
      totalParticipants: 2,
      totalVisits: 13,
      unitsCount: 1
    },
    unitIds: ['u-1'],
    generatedBy: 'leader-1',
    generatedAt: '2026-11-30T10:00:00Z',
    approvedBy: 'pres-1',
    approvedAt: '2026-11-30T12:00:00Z',
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-11-30T12:00:00Z',
    items: [
      {
        serialNumber: 1,
        memberId: 'm-1',
        attendeeName: 'Oluwadamilareoluwa Ademola-Ogunleye-Williams',
        unitId: 'u-1',
        unitName: 'Obantoko Ward',
        classGroupDisplay: 'Barbing, Shoe Making & Tailoring Cohort',
        totalVisits: 7,
        attendedSessionIds: ['s1', 's2', 's3', 's4', 's5', 's6', 's7']
      },
      {
        serialNumber: 2,
        memberId: 'm-2',
        attendeeName: 'Chidinma Nwosu',
        unitId: 'u-1',
        unitName: 'Camp Ward',
        classGroupDisplay: 'Graphic Design & UI/UX Studio',
        totalVisits: 6,
        attendedSessionIds: ['s1', 's2', 's3', 's4', 's5', 's6']
      }
    ]
  }
}

describe('Feature Three — Gathering Place Report Table Proportions (1:5:3:5:2)', () => {
  it('enforces exact 1:5:3:5:2 ratio percentages summing to 100%', () => {
    expect(GATHERING_PLACE_TABLE_COLUMN_WIDTHS).toEqual({
      sn: '6.25%',
      memberName: '31.25%',
      wardBranch: '18.75%',
      classGroup: '31.25%',
      totalVisits: '12.5%'
    })

    const pcts = Object.values(GATHERING_PLACE_TABLE_COLUMN_WIDTHS).map((w) =>
      Number.parseFloat(w)
    )
    const sum = pcts.reduce((acc, v) => acc + v, 0)
    expect(sum).toBe(100)
    expect(pcts[1] / pcts[0]).toBe(5)
    expect(pcts[2] / pcts[0]).toBe(3)
    expect(pcts[3] / pcts[0]).toBe(5)
    expect(pcts[4] / pcts[0]).toBe(2)
  })

  it('renders <colgroup> with fixed layout, accessible header scopes, and long-text wrapping', () => {
    const report = buildSampleReport()
    const { container } = render(<GatheringPlaceReportDocument report={report} />)

    const table = container.querySelector('table.gp-doc-table') as HTMLTableElement
    expect(table).toBeTruthy()
    expect(table.style.tableLayout).toBe('fixed')

    const cols = Array.from(table.querySelectorAll('colgroup > col')) as HTMLTableColElement[]
    expect(cols).toHaveLength(5)
    expect(cols.map((c) => c.style.width)).toEqual([
      '6.25%',
      '31.25%',
      '18.75%',
      '31.25%',
      '12.5%'
    ])

    const ths = Array.from(table.querySelectorAll('thead th[scope="col"]'))
    expect(ths).toHaveLength(5)
    expect(ths.map((th) => th.getAttribute('scope'))).toEqual([
      'col',
      'col',
      'col',
      'col',
      'col'
    ])

    expect(
      screen.getByText('Oluwadamilareoluwa Ademola-Ogunleye-Williams')
    ).toBeInTheDocument()
    expect(
      screen.getByText('Barbing, Shoe Making & Tailoring Cohort')
    ).toBeInTheDocument()
  })

  it('keeps isolated iframe print CSS and src/index.css @media print strictly aligned to 1:5:3:5:2 without altering non-GP tables', () => {
    const report = buildSampleReport()
    const { container } = render(<GatheringPlaceReportDocument report={report} />)
    const printHtml = buildIsolatedPrintHtml(container, 'November 2026 GP Report')

    expect(printHtml).toContain('.gp-col-sn { width: 6.25% !important;')
    expect(printHtml).toContain('.gp-col-member { width: 31.25% !important;')
    expect(printHtml).toContain('.gp-col-unit { width: 18.75% !important;')
    expect(printHtml).toContain('.gp-col-class { width: 31.25% !important;')
    expect(printHtml).toContain('.gp-col-visits { width: 12.5% !important;')
    expect(printHtml).toContain('table-layout: fixed !important;')

    const cssPath = path.resolve(process.cwd(), 'src/index.css')
    const cssSource = fs.readFileSync(cssPath, 'utf-8')
    expect(cssSource).toContain('.gp-doc-table')
    expect(cssSource).toContain('.gp-col-sn')
    expect(cssSource).toContain('width: 6.25% !important')
    expect(cssSource).toContain('width: 31.25% !important')
    expect(cssSource).toContain('width: 18.75% !important')
    expect(cssSource).toContain('width: 12.5% !important')
    expect(cssSource).toContain('table:not(.gp-doc-table)')
  })
})
