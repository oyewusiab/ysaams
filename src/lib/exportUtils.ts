/**
 * Export utilities for YSA Attendance Management System.
 * Abeokuta Nigeria Obantoko Stake
 * Supports CSV (with formula injection defense), XLSX (real Excel workbook), and Print/PDF.
 */

import writeXlsxFile, { SheetData, Row } from 'write-excel-file/browser'

export interface ReportExportMetadata {
  title: string
  subtitle?: string
  generatedAt: string
  periodLabel: string
  scopeLabel: string
  totalRecords: number
  uniqueAttendees: number
  heldSessions?: number
  avgPerSession?: number | null
}

export interface ExportColumn {
  key: string
  label: string
}

/**
 * Sanitizes input to prevent spreadsheet formula injection.
 * If a value begins with =, +, -, @, tab, or carriage return, prepend a single quote.
 */
export function sanitizeForSpreadsheet(val: any): string {
  if (val === null || val === undefined) return ''
  const str = String(val)
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`
  }
  return str
}

/**
 * Exports data to CSV with defensive formula injection escaping and a metadata header.
 */
export function exportToCsvAdvanced(
  filename: string,
  metadata: ReportExportMetadata,
  columns: ExportColumn[],
  records: Record<string, any>[]
) {
  const metaRows: string[] = [
    `"YSA Attendance Management System - Abeokuta Nigeria Obantoko Stake"`,
    `"Report Title:","${sanitizeForSpreadsheet(metadata.title).replace(/"/g, '""')}"`,
    `"Generation Date:","${sanitizeForSpreadsheet(metadata.generatedAt).replace(/"/g, '""')}"`,
    `"Reporting Period:","${sanitizeForSpreadsheet(metadata.periodLabel).replace(/"/g, '""')}"`,
    `"Authorized Scope:","${sanitizeForSpreadsheet(metadata.scopeLabel).replace(/"/g, '""')}"`,
    `"Total Attendance Records:",${metadata.totalRecords}`,
    `"Unique Attendees:",${metadata.uniqueAttendees}`,
    metadata.heldSessions !== undefined ? `"Sessions Held:",${metadata.heldSessions}` : '',
    metadata.avgPerSession !== undefined && metadata.avgPerSession !== null
      ? `"Avg Attendance / Session:",${metadata.avgPerSession}`
      : '',
    `""` // Empty spacer line
  ].filter(line => line.length > 0)

  const headerRow = columns.map(c => `"${c.label.replace(/"/g, '""')}"`).join(',')

  const dataRows = records.map(record =>
    columns
      .map(col => {
        const raw = record[col.key]
        const clean = sanitizeForSpreadsheet(raw)
        return `"${clean.replace(/"/g, '""')}"`
      })
      .join(',')
  )

  const csvContent = '\uFEFF' + [...metaRows, headerRow, ...dataRows].join('\r\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.setAttribute('href', url)
  link.setAttribute('download', `${filename.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  if (typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url)
  }
}

/**
 * Generates and downloads a real .xlsx workbook with a Summary metadata section and Records table.
 */
export async function exportToXlsxAdvanced(
  filename: string,
  metadata: ReportExportMetadata,
  columns: ExportColumn[],
  records: Record<string, any>[]
): Promise<void> {
  const rows: SheetData = []

  // Title
  rows.push([
    {
      value: 'YSA AMS — Attendance Report',
      fontWeight: 'bold',
      fontSize: 14,
      textColor: '#064e3b'
    }
  ])
  rows.push([
    {
      value: 'Abeokuta Nigeria Obantoko Stake',
      fontSize: 10,
      textColor: '#475569'
    }
  ])
  rows.push([]) // empty row

  // Metadata block
  const addMetaRow = (label: string, val: string | number) => {
    rows.push([
      { value: label, fontWeight: 'bold', textColor: '#1e293b' },
      { value: typeof val === 'number' ? val : sanitizeForSpreadsheet(val) }
    ])
  }

  addMetaRow('Report Title:', metadata.title)
  addMetaRow('Generated Date:', metadata.generatedAt)
  addMetaRow('Reporting Period:', metadata.periodLabel)
  addMetaRow('Authorized Scope:', metadata.scopeLabel)
  addMetaRow('Total Attendance Records:', metadata.totalRecords)
  addMetaRow('Unique Attendees:', metadata.uniqueAttendees)
  if (metadata.heldSessions !== undefined) {
    addMetaRow('Sessions Held:', metadata.heldSessions)
  }
  if (metadata.avgPerSession !== undefined && metadata.avgPerSession !== null) {
    addMetaRow('Avg Attendance / Session:', metadata.avgPerSession)
  }

  rows.push([]) // spacer
  rows.push([]) // spacer

  // Table header
  const headerRow: Row = columns.map(c => ({
    value: c.label,
    fontWeight: 'bold',
    backgroundColor: '#0f766e',
    textColor: '#ffffff'
  }))
  rows.push(headerRow)

  // Table data rows
  for (const record of records) {
    const row: Row = columns.map(col => {
      const raw = record[col.key]
      if (typeof raw === 'number') {
        return { value: raw }
      }
      return { value: sanitizeForSpreadsheet(raw) }
    })
    rows.push(row)
  }

  const result = writeXlsxFile(rows)
  await result.toFile(`${filename.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`)
}

function escapePrintHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Self-contained print CSS embedded directly inside the isolated iframe so every
 * authorized user receives identical landscape A4 PDF/print output regardless of
 * dark/light portal mode, screen dimensions, or asynchronous stylesheet timing.
 */
const ISOLATED_PRINT_CSS = `
  @page {
    size: A4 landscape;
    margin: 10mm 10mm 14mm 10mm;
    @bottom-left {
      content: "Attendance Management System — Obantoko Stake";
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 8pt;
      color: #475569;
    }
    @bottom-right {
      content: "Page " counter(page) " of " counter(pages);
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 8pt;
      color: #475569;
    }
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    height: auto !important;
    background-color: #ffffff !important;
    color: #0f172a !important;
    font-family: 'Segoe UI', Arial, Helvetica, sans-serif !important;
    font-size: 10pt;
    line-height: 1.35;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  .no-print, button, script, input, select, textarea, [role="dialog"] {
    display: none !important;
  }

  .overflow-x-auto, .gp-doc-table-wrap {
    overflow: visible !important;
    width: 100% !important;
  }

  /* ---- Gathering Place Monthly Report Document ---- */
  .gp-doc-paper,
  .gathering-place-report-paper {
    width: 100% !important;
    max-width: 100% !important;
    margin: 0 auto !important;
    padding: 0 !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: #ffffff !important;
    color: #0f172a !important;
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  .gp-doc-header {
    text-align: center;
    margin-bottom: 10px;
  }

  .gp-doc-title {
    margin: 0;
    font-size: 15pt;
    font-weight: 900;
    letter-spacing: 0.04em;
    color: #020617 !important;
    text-transform: uppercase;
    line-height: 1.25;
  }

  .gp-doc-subtitle {
    margin: 2px 0 0 0;
    font-size: 12pt;
    font-weight: 800;
    letter-spacing: 0.03em;
    color: #1e3a8a !important;
    text-transform: uppercase;
  }

  .gp-doc-meta {
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    justify-content: space-between !important;
    align-items: flex-end !important;
    gap: 12px;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 6px;
    margin-bottom: 8px;
    font-size: 10pt;
    font-weight: 600;
    color: #020617 !important;
  }

  .gp-doc-meta-date {
    white-space: nowrap;
    font-weight: 700;
  }

  .gp-doc-table {
    width: 100% !important;
    border-collapse: collapse !important;
    table-layout: fixed !important;
    font-size: 9.5pt;
    text-align: left;
    border: 1px solid #78350f !important;
  }

  .gp-doc-table thead {
    display: table-header-group !important;
  }

  .gp-doc-table th,
  .gp-doc-table td {
    border: 1px solid #78350f !important;
    padding: 5px 6px !important;
    vertical-align: middle;
    word-wrap: break-word;
    overflow-wrap: break-word;
    word-break: normal;
    color: #0f172a !important;
  }

  .gp-doc-banner {
    background-color: #fef3c7 !important;
    color: #020617 !important;
    font-weight: 800 !important;
    text-align: center !important;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    font-size: 10.5pt !important;
    padding: 6px 10px !important;
  }

  .gp-doc-thead-row th {
    background-color: #f1f5f9 !important;
    color: #0f172a !important;
    font-weight: 700 !important;
    text-transform: uppercase;
    font-size: 8.5pt !important;
  }

  .gp-col-sn { width: 6.25% !important; text-align: center !important; font-weight: 600; }
  .gp-col-member { width: 31.25% !important; font-weight: 700; word-wrap: break-word; overflow-wrap: break-word; }
  .gp-col-unit { width: 18.75% !important; text-align: center !important; word-wrap: break-word; overflow-wrap: break-word; }
  .gp-col-class { width: 31.25% !important; word-wrap: break-word; overflow-wrap: break-word; }
  .gp-col-visits { width: 12.5% !important; text-align: center !important; font-weight: 800; }

  .gp-doc-unit-section-row {
    break-after: avoid !important;
    page-break-after: avoid !important;
  }

  .gp-doc-unit-header {
    background-color: #fffbeb !important;
    color: #020617 !important;
    font-weight: 800 !important;
    text-transform: uppercase;
    text-align: left !important;
    font-size: 9pt !important;
    letter-spacing: 0.03em;
  }

  .gp-doc-row {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }

  .gp-doc-expected {
    margin-top: 12px;
    padding-top: 6px;
    font-size: 10pt;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: #020617 !important;
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }

  .gp-doc-signoff {
    margin-top: 18px;
    padding-top: 12px;
    border-top: 1px solid #cbd5e1;
    display: grid !important;
    grid-template-columns: 1.1fr 1fr 0.9fr !important;
    gap: 16px !important;
    align-items: center !important;
    font-size: 9.5pt;
    color: #0f172a !important;
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }

  .gp-doc-signoff-sig {
    display: flex !important;
    align-items: center !important;
    gap: 8px;
  }

  .gp-doc-signature-box {
    display: inline-flex !important;
    min-width: 120px;
    max-width: 180px;
    height: 40px;
    border-bottom: 1px solid #94a3b8;
    align-items: center;
    justify-content: center;
  }

  .gp-doc-signature-img {
    max-height: 36px;
    max-width: 170px;
    width: auto;
    height: auto;
    object-fit: contain;
    display: block;
  }

  .gp-doc-signoff-contact {
    text-align: right !important;
  }

  .gp-doc-footer {
    margin-top: 16px;
    padding-top: 6px;
    border-top: 1px solid #e2e8f0;
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    font-size: 8.5pt;
    color: #475569 !important;
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }

  /* ---- Standard Attendance Register & Individual Participation Analytics ---- */
  .printable-report-doc {
    width: 100% !important;
    max-width: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    color: #0f172a !important;
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  .printable-report-doc .hidden.print\\:block,
  .printable-report-doc .print-only-header {
    display: block !important;
  }

  .printable-report-doc [class*="bg-slate-9"],
  .printable-report-doc [class*="bg-slate-8"],
  .printable-report-doc [class*="bg-indigo-9"],
  .printable-report-doc [class*="bg-emerald-9"],
  .printable-report-doc [class*="bg-teal-9"],
  .printable-report-doc [class*="bg-amber-9"] {
    background-color: #ffffff !important;
    background-image: none !important;
    border-color: #cbd5e1 !important;
    box-shadow: none !important;
    color: #0f172a !important;
  }

  .printable-report-doc [class*="text-white"],
  .printable-report-doc [class*="text-slate-"],
  .printable-report-doc [class*="text-emerald-"],
  .printable-report-doc [class*="text-indigo-"],
  .printable-report-doc [class*="text-teal-"],
  .printable-report-doc [class*="text-amber-"],
  .printable-report-doc [class*="text-sky-"] {
    color: #0f172a !important;
  }

  .printable-report-doc table {
    width: 100% !important;
    border-collapse: collapse !important;
    font-size: 9pt;
    margin-bottom: 10px;
  }

  .printable-report-doc thead {
    display: table-header-group !important;
  }

  .printable-report-doc tr {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }

  .printable-report-doc th {
    background-color: #f1f5f9 !important;
    color: #0f172a !important;
    border: 1px solid #94a3b8 !important;
    padding: 5px 6px !important;
    font-weight: 700 !important;
    text-align: left;
  }

  .printable-report-doc td {
    border: 1px solid #cbd5e1 !important;
    padding: 4px 6px !important;
    color: #0f172a !important;
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }

  .printable-report-doc .grid {
    display: grid !important;
    gap: 8px !important;
  }
`

/**
 * Clones the target report element and builds a complete self-contained landscape A4
 * HTML document suitable for isolated printing and headless PDF rendering.
 */
export function buildIsolatedPrintHtml(
  targetEl: HTMLElement,
  title: string,
  baseHref: string = typeof window !== 'undefined' ? window.location.href : ''
): string {
  const clone = targetEl.cloneNode(true) as HTMLElement

  // Remove interactive / non-printable chrome from the cloned DOM
  clone
    .querySelectorAll('.no-print, button, script, input, select, textarea, [role="dialog"]')
    .forEach((node) => node.remove())

  clone.classList.remove('hidden')

  const baseTag = baseHref ? `<base href="${escapePrintHtml(baseHref)}" />` : ''

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=1122, initial-scale=1.0" />
    ${baseTag}
    <title>${escapePrintHtml(title)} — YSA AMS</title>
    <style>${ISOLATED_PRINT_CSS}</style>
  </head>
  <body>
    ${clone.outerHTML}
  </body>
</html>`
}

/**
 * Waits for web fonts, embedded signature/report images, and animation frames inside the
 * isolated print document (bounded by timeoutMs) before invoking print().
 */
export async function waitForIframeAssets(
  doc: Document,
  timeoutMs: number = 2500
): Promise<void> {
  const timeoutPromise = new Promise<void>((resolve) => {
    setTimeout(resolve, timeoutMs)
  })

  const waitForFonts = async () => {
    try {
      const fontSet = (doc as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts
      if (fontSet?.ready) {
        await fontSet.ready
      }
    } catch {
      // Non-fatal if FontFaceSet unavailable
    }
  }

  const waitForImages = async () => {
    const imgs = Array.from(doc.querySelectorAll('img'))
    if (imgs.length === 0) return
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              resolve()
              return
            }
            const finish = () => {
              img.removeEventListener('load', finish)
              img.removeEventListener('error', finish)
              resolve()
            }
            img.addEventListener('load', finish)
            img.addEventListener('error', finish)
          })
      )
    )
  }

  await Promise.race([Promise.all([waitForFonts(), waitForImages()]), timeoutPromise])

  // Yield two layout frames so landscape grid/table geometry commits before printing
  await new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    } else {
      setTimeout(resolve, 16)
    }
  })
}

/**
 * Prints a specific report element in an isolated off-screen A4-landscape iframe.
 * Guarantees consistent layout across all accounts, dark/light themes, and viewport widths,
 * while ensuring all interactive portal navigation is completely omitted.
 */
export function printIsolatedReport(
  elementId: string = 'gathering-place-report-document',
  title: string = 'Gathering Place Report'
) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return
  }

  const targetEl = document.getElementById(elementId)
  if (!targetEl) {
    // Fallback to standard window.print if target element not found
    const originalTitle = document.title
    document.title = `${title} — YSA AMS`
    window.print()
    document.title = originalTitle
    return
  }

  // Size iframe to A4 landscape aspect off-screen so layout geometry never collapses to 0px
  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.left = '-10000px'
  iframe.style.top = '0'
  iframe.style.width = '1122px'
  iframe.style.height = '794px'
  iframe.style.border = '0'
  iframe.style.opacity = '0'
  iframe.style.pointerEvents = 'none'
  iframe.setAttribute('aria-hidden', 'true')
  document.body.appendChild(iframe)

  const iframeWindow = iframe.contentWindow
  const iframeDoc = iframeWindow?.document
  if (!iframeWindow || !iframeDoc) {
    const originalTitle = document.title
    document.title = `${title} — YSA AMS`
    window.print()
    document.title = originalTitle
    if (document.body.contains(iframe)) {
      document.body.removeChild(iframe)
    }
    return
  }

  const html = buildIsolatedPrintHtml(targetEl, title, window.location.href)
  iframeDoc.open()
  iframeDoc.write(html)
  iframeDoc.close()

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (document.body.contains(iframe)) {
      document.body.removeChild(iframe)
    }
  }

  const safetyTimer = setTimeout(cleanup, 60000)
  const finishAndCleanup = () => {
    clearTimeout(safetyTimer)
    cleanup()
  }

  iframeWindow.onafterprint = finishAndCleanup

  if (typeof iframeWindow.matchMedia === 'function') {
    const mql = iframeWindow.matchMedia('print')
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches) {
        finishAndCleanup()
      }
    }
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange)
    }
  }

  void waitForIframeAssets(iframeDoc, 2500).then(() => {
    if (cleaned) return
    try {
      iframeWindow.focus()
      iframeWindow.print()
    } catch {
      finishAndCleanup()
    }
  })
}

/**
 * Triggers native print preview styled for printable reports / PDF save.
 * If elementId exists, routes through printIsolatedReport.
 */
export function triggerPrintReport(
  title: string,
  elementId: string = 'gathering-place-report-document'
) {
  if (typeof document !== 'undefined' && document.getElementById(elementId)) {
    printIsolatedReport(elementId, title)
  } else {
    const originalTitle = document.title
    document.title = `${title} — YSA AMS`
    window.print()
    document.title = originalTitle
  }
}

/**
 * Self-contained institutional CSS for the multi-page YSA Gathering Place
 * Needs Assessment Report (2027 Planning & Programme Development Report).
 * Ensures publication-grade typography, headers/footers, page numbers,
 * clean page breaks, proper chart legends, and zero portal chrome or trailing blank pages.
 */
const NEEDS_ASSESSMENT_PDF_CSS = `
  @page {
    size: A4 portrait;
    margin: 15mm 14mm 16mm 14mm;
    @top-left {
      content: "YSA GATHERING PLACE NEEDS ASSESSMENT — OBANTOKO STAKE";
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: #475569;
      letter-spacing: 0.04em;
    }
    @top-right {
      content: "2027 Planning & Programme Development Report";
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      color: #64748b;
    }
    @bottom-left {
      content: "Prepared for: Abeokuta, Nigeria, Obantoko Stake Presidency • YSA AMS";
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      color: #475569;
    }
    @bottom-right {
      content: "Page " counter(page) " of " counter(pages);
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: #334155;
    }
  }

  @page :first {
    @top-left { content: ""; }
    @top-right { content: ""; }
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    height: auto !important;
    background-color: #ffffff !important;
    color: #0f172a !important;
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Arial, Helvetica, sans-serif !important;
    font-size: 9.5pt;
    line-height: 1.45;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  .no-print, button, script, input, select, textarea, nav, aside, [role="dialog"] {
    display: none !important;
  }

  .nar-document {
    width: 100% !important;
    max-width: 100% !important;
    margin: 0 auto !important;
    padding: 0 !important;
    background: #ffffff !important;
    color: #0f172a !important;
    border: none !important;
    box-shadow: none !important;
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  .nar-page-break {
    page-break-before: always !important;
    break-before: page !important;
  }

  .nar-final-section {
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  .nar-avoid-break,
  .nar-card,
  .nar-kpi-card,
  .nar-decision-card,
  .nar-chart-row {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  .nar-document table {
    width: 100% !important;
    border-collapse: collapse !important;
    font-size: 8.5pt !important;
    margin-top: 6px !important;
    margin-bottom: 10px !important;
    table-layout: auto;
  }

  .nar-document thead {
    display: table-header-group !important;
  }

  .nar-document tr {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  .nar-document th {
    background-color: #0f172a !important;
    color: #ffffff !important;
    font-weight: 700 !important;
    text-align: left;
    padding: 5px 7px !important;
    border: 1px solid #334155 !important;
    font-size: 8pt !important;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .nar-document td {
    padding: 4.5px 7px !important;
    border: 1px solid #cbd5e1 !important;
    color: #0f172a !important;
    vertical-align: top;
    word-wrap: break-word;
    overflow-wrap: break-word;
  }

  .nar-document tbody tr:nth-child(even) td {
    background-color: #f8fafc !important;
  }

  .nar-section-header {
    border-bottom: 2px solid #065f46 !important;
    padding-bottom: 5px !important;
    margin-bottom: 10px !important;
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  .nar-running-header {
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    border-bottom: 1px solid #cbd5e1 !important;
    padding-bottom: 4px !important;
    margin-bottom: 10px !important;
    font-size: 7.5pt !important;
    color: #475569 !important;
  }

  .nar-running-footer {
    display: flex !important;
    justify-content: space-between !important;
    align-items: center !important;
    border-top: 1px solid #cbd5e1 !important;
    padding-top: 6px !important;
    margin-top: 14px !important;
    font-size: 7.5pt !important;
    color: #475569 !important;
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }
`

/**
 * Builds a complete, self-contained HTML document for the 20-section
 * YSA Gathering Place Needs Assessment Report suitable for formal PDF export.
 */
export function buildNeedsAssessmentPdfHtml(
  targetEl: HTMLElement,
  title: string = 'YSA Gathering Place Needs Assessment Report — 2027',
  reportingPeriod: string = 'All Submitted Responses',
  baseHref: string = typeof window !== 'undefined' ? window.location.href : ''
): string {
  const clone = targetEl.cloneNode(true) as HTMLElement

  clone
    .querySelectorAll('.no-print, button, script, input, select, textarea, nav, aside, [role="dialog"]')
    .forEach((node) => node.remove())

  clone.classList.remove('hidden')

  const baseTag = baseHref ? `<base href="${escapePrintHtml(baseHref)}" />` : ''
  const customCss = NEEDS_ASSESSMENT_PDF_CSS.replace(
    '2027 Planning & Programme Development Report',
    `Period: ${escapePrintHtml(reportingPeriod)} • 2027 Report`
  )

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=794, initial-scale=1.0" />
    ${baseTag}
    <title>${escapePrintHtml(title)} — Abeokuta, Nigeria, Obantoko Stake</title>
    <style>${customCss}</style>
  </head>
  <body>
    ${clone.outerHTML}
  </body>
</html>`
}

/**
 * Exports / prints the formal YSA Gathering Place Needs Assessment Report as a PDF
 * via an isolated A4 document frame with zero portal chrome.
 */
export function exportNeedsAssessmentReportPdf(
  elementId: string = 'needs-assessment-report-document',
  title: string = 'YSA Gathering Place Needs Assessment Report — 2027',
  reportingPeriod: string = 'All Submitted Responses'
) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return
  }

  const targetEl = document.getElementById(elementId)
  if (!targetEl) {
    const originalTitle = document.title
    document.title = `${title} — YSA AMS`
    window.print()
    document.title = originalTitle
    return
  }

  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.left = '-10000px'
  iframe.style.top = '0'
  iframe.style.width = '794px'
  iframe.style.height = '1122px'
  iframe.style.border = '0'
  iframe.style.opacity = '0'
  iframe.style.pointerEvents = 'none'
  iframe.setAttribute('aria-hidden', 'true')
  document.body.appendChild(iframe)

  const iframeWindow = iframe.contentWindow
  const iframeDoc = iframeWindow?.document
  if (!iframeWindow || !iframeDoc) {
    const originalTitle = document.title
    document.title = `${title} — YSA AMS`
    window.print()
    document.title = originalTitle
    if (document.body.contains(iframe)) {
      document.body.removeChild(iframe)
    }
    return
  }

  const html = buildNeedsAssessmentPdfHtml(targetEl, title, reportingPeriod, window.location.href)
  iframeDoc.open()
  iframeDoc.write(html)
  iframeDoc.close()

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (document.body.contains(iframe)) {
      document.body.removeChild(iframe)
    }
  }

  const safetyTimer = setTimeout(cleanup, 60000)
  const finishAndCleanup = () => {
    clearTimeout(safetyTimer)
    cleanup()
  }

  iframeWindow.onafterprint = finishAndCleanup

  void waitForIframeAssets(iframeDoc, 2500).then(() => {
    if (cleaned) return
    try {
      iframeWindow.focus()
      iframeWindow.print()
    } catch {
      finishAndCleanup()
    }
  })
}

