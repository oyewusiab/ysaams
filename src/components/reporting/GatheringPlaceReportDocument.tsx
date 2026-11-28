import React from 'react'
import {
  GatheringPlaceMonthlyReport,
  GatheringPlaceReportItem
} from '../../types/database'
import { normalizeReportItemsByUnit } from '../../services/gatheringPlaceReportService'

interface GatheringPlaceReportDocumentProps {
  report: GatheringPlaceMonthlyReport
  items?: GatheringPlaceReportItem[]
  unitFilter?: string | null // If specified, filters to this unit only (e.g. for unit leader or unit view)
  isPrintOnly?: boolean
}

export const GATHERING_PLACE_TABLE_COLUMN_WIDTHS = {
  sn: '6.25%',
  memberName: '31.25%',
  wardBranch: '18.75%',
  classGroup: '31.25%',
  totalVisits: '12.5%'
} as const

export const GatheringPlaceReportDocument: React.FC<GatheringPlaceReportDocumentProps> = ({
  report,
  items: overrideItems,
  unitFilter = null,
  isPrintOnly = false
}) => {
  const allItems = overrideItems || report.items || []

  // Filter items if a specific unit is selected for viewing
  const filteredItems = unitFilter
    ? allItems.filter(
        (i) =>
          i.unitId === unitFilter ||
          i.unitName.toLowerCase().trim() === unitFilter.toLowerCase().trim()
      )
    : allItems

  // Deterministically normalize per-unit ordering and restart serial numbers at 1 for every unit
  const displayItems = React.useMemo(
    () => normalizeReportItemsByUnit(filteredItems),
    [filteredItems]
  )

  const unitGroups = React.useMemo(() => {
    const groups: Array<{
      unitKey: string
      unitName: string
      items: GatheringPlaceReportItem[]
    }> = []
    const groupIdxMap = new Map<string, number>()

    for (const item of displayItems) {
      const cleanUnitName = (item.unitName || 'Unassigned Unit').trim()
      const unitKey = item.unitId || cleanUnitName.toLowerCase()
      const existingIdx = groupIdxMap.get(unitKey)
      if (existingIdx === undefined) {
        groupIdxMap.set(unitKey, groups.length)
        groups.push({ unitKey, unitName: cleanUnitName, items: [item] })
      } else {
        groups[existingIdx].items.push(item)
      }
    }

    return groups
  }, [displayItems])

  const showUnitSectionHeaders = !unitFilter && unitGroups.length > 1

  // Determine display unit header name
  const unitHeading = unitFilter
    ? (displayItems[0]?.unitName || unitFilter).toUpperCase()
    : report.unitIds.length === 1 && displayItems[0]?.unitName
    ? displayItems[0].unitName.toUpperCase()
    : 'ALL STAKE UNITS'

  return (
    <div
      id="gathering-place-report-document"
      className={`gathering-place-report-paper gp-doc-paper bg-white text-slate-950 font-sans mx-auto w-full max-w-[1100px] ${
        isPrintOnly ? 'hidden print:block' : 'p-6 md:p-8 rounded-xl shadow-2xl border border-amber-900/30 my-4'
      }`}
      style={{
        pageBreakAfter: 'avoid',
        breakAfter: 'avoid',
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact'
      }}
    >
      {/* 1. Official Area & Stake Header */}
      <div className="gp-doc-header text-center mb-3">
        <h1 className="gp-doc-title text-lg font-black tracking-wider text-slate-950 uppercase leading-snug">
          AFRICA WEST AREA GATHERING PLACE DAILY ATTENDANCE REGISTER
        </h1>
        <h2 className="gp-doc-subtitle text-base font-extrabold tracking-wide text-blue-900 uppercase mt-0.5">
          CONSOLIDATED MONTHLY REPORT
        </h2>
      </div>

      {/* 2. Unit and Date Subheader */}
      <div className="gp-doc-meta flex flex-row flex-wrap justify-between items-end gap-2 border-b-2 border-slate-900 pb-1.5 mb-2 text-sm font-semibold">
        <div className="gp-doc-meta-unit text-slate-950">
          <span className="font-bold">Unit: </span>
          <span className="font-extrabold underline tracking-wide">
            {unitHeading} (Abeokuta, Nigeria, Obantoko Stake)
          </span>
          {report.minimumVisitThreshold > 0 && (
            <span className="ml-2 text-[11px] font-normal text-slate-700">
              (Minimum qualifying attendance: {report.minimumVisitThreshold} visits and above)
            </span>
          )}
        </div>
        <div className="gp-doc-meta-date text-slate-950 font-bold whitespace-nowrap">
          <span>Date: </span>
          <span className="font-extrabold text-slate-950">
            {report.monthName} {report.reportingYear}
          </span>
        </div>
      </div>

      {/* 3. High-Fidelity Data Table */}
      <div className="gp-doc-table-wrap overflow-x-auto w-full">
        <table
          className="gp-doc-table w-full table-fixed border-collapse border border-amber-900/60 text-xs text-left"
          style={{ tableLayout: 'fixed', width: '100%' }}
        >
          <colgroup>
            <col
              className="gp-col-sn"
              style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.sn }}
            />
            <col
              className="gp-col-member"
              style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.memberName }}
            />
            <col
              className="gp-col-unit"
              style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.wardBranch }}
            />
            <col
              className="gp-col-class"
              style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.classGroup }}
            />
            <col
              className="gp-col-visits"
              style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.totalVisits }}
            />
          </colgroup>
          {/* Table Banner Title */}
          <thead>
            <tr>
              <th
                colSpan={5}
                className="gp-doc-banner bg-[#fef3c7] text-slate-950 font-extrabold text-center py-1.5 px-3 uppercase tracking-wider border border-amber-900/60 text-sm"
                style={{ backgroundColor: '#fef3c7' }}
              >
                PARTICIPANTS LIST
              </th>
            </tr>
            <tr className="gp-doc-thead-row bg-slate-100 text-slate-900 font-bold text-xs uppercase border-b border-amber-900/60">
              <th
                scope="col"
                className="gp-col-sn border border-amber-900/60 p-1.5 text-center whitespace-nowrap"
                style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.sn }}
              >
                S/N
              </th>
              <th
                scope="col"
                className="gp-col-member border border-amber-900/60 p-1.5 break-words"
                style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.memberName }}
              >
                Member Name
              </th>
              <th
                scope="col"
                className="gp-col-unit border border-amber-900/60 p-1.5 text-center break-words"
                style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.wardBranch }}
              >
                Ward/Branch
              </th>
              <th
                scope="col"
                className="gp-col-class border border-amber-900/60 p-1.5 break-words"
                style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.classGroup }}
              >
                Class/Group
              </th>
              <th
                scope="col"
                className="gp-col-visits border border-amber-900/60 p-1.5 text-center whitespace-nowrap"
                style={{ width: GATHERING_PLACE_TABLE_COLUMN_WIDTHS.totalVisits }}
              >
                Total Visits
              </th>
            </tr>
          </thead>
          <tbody>
            {displayItems.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="border border-amber-900/60 p-6 text-center text-slate-500 italic"
                >
                  <div>No participants met the selected reporting and attendance criteria for this unit.</div>
                  {report.minimumVisitThreshold > 1 && (
                    <div className="text-xs text-slate-400 mt-1 not-italic">
                      (Minimum visit threshold: &ge; {report.minimumVisitThreshold} visits. If attendees participated in fewer sessions, regenerate the report with threshold &ge; 1.)
                    </div>
                  )}
                </td>
              </tr>
            ) : (
              unitGroups.map((group) => (
                <React.Fragment key={group.unitKey}>
                  {showUnitSectionHeaders && (
                    <tr className="gp-doc-unit-section-row">
                      <th
                        colSpan={5}
                        className="gp-doc-unit-header border border-amber-900/60 bg-amber-50/90 text-slate-950 font-extrabold uppercase tracking-wide px-2 py-1 text-left text-xs"
                        style={{ backgroundColor: '#fffbeb' }}
                      >
                        {group.unitName} ({group.items.length}{' '}
                        {group.items.length === 1 ? 'Participant' : 'Participants'})
                      </th>
                    </tr>
                  )}
                  {group.items.map((item, idx) => (
                    <tr
                      key={item.id || `${group.unitKey}-${item.attendeeName}-${idx}`}
                      className="gp-doc-row hover:bg-amber-50/40 text-slate-900 border-b border-amber-900/40"
                      style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
                    >
                      <td className="gp-col-sn border border-amber-900/60 p-1.5 text-center font-medium whitespace-nowrap">
                        {item.serialNumber || idx + 1}
                      </td>
                      <td className="gp-col-member border border-amber-900/60 p-1.5 font-bold text-slate-950 break-words">
                        {item.attendeeName}
                      </td>
                      <td className="gp-col-unit border border-amber-900/60 p-1.5 text-center break-words">
                        {item.unitName}
                      </td>
                      <td className="gp-col-class border border-amber-900/60 p-1.5 leading-snug text-slate-900 font-medium break-words">
                        {item.classGroupDisplay}
                      </td>
                      <td className="gp-col-visits border border-amber-900/60 p-1.5 text-center font-black text-slate-950 text-sm whitespace-nowrap">
                        {item.totalVisits}
                      </td>
                    </tr>
                  ))}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* 4. Expected Visits Statement */}
      <div className="gp-doc-expected mt-4 pt-2 text-sm font-black uppercase tracking-wide text-slate-950">
        <span>EXPECTED VISIT FOR THE MONTH FOR EACH YA IS </span>
        <span className="underline decoration-2 font-black text-base">
          {report.expectedVisitsPerYa}
        </span>
      </div>

      {/* 5. Stake YSA Leader Sign-Off & Verification Footer */}
      <div className="gp-doc-signoff mt-6 pt-4 border-t border-slate-300 grid grid-cols-1 md:grid-cols-3 gap-4 items-center text-sm">
        {/* Leader Name & Role */}
        <div className="gp-doc-signoff-leader">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Stake YSA Sign-Off</div>
          <div className="font-black text-slate-950 uppercase text-sm">
            {report.leaderSnapshot?.fullName || 'Stake YSA Leadership'}
          </div>
          {report.leaderSnapshot?.role && (
            <div className="text-[11px] font-bold text-indigo-700 tracking-wide mt-0.5">
              {report.leaderSnapshot.role === 'stake_presidency' ? 'Stake Presidency' : 'Stake YSA Leader'}
            </div>
          )}
        </div>

        {/* E-Signature */}
        <div className="gp-doc-signoff-sig flex items-center space-x-2">
          <span className="font-semibold text-slate-700">E-Signature: </span>
          <div className="gp-doc-signature-box inline-flex min-w-[120px] max-w-[180px] h-10 border-b border-slate-400 items-center justify-center">
            {report.leaderSnapshot?.signatureDataUrl ? (
              <img
                src={report.leaderSnapshot.signatureDataUrl}
                alt="Stake Leader E-Signature"
                className="gp-doc-signature-img max-h-9 max-w-full object-contain"
              />
            ) : (
              <span className="text-[11px] font-mono text-slate-400 italic">
                Signature on File
              </span>
            )}
          </div>
        </div>

        {/* Contact Phone & Date */}
        <div className="gp-doc-signoff-contact md:text-right">
          <div>
            <span className="font-semibold text-slate-700">Contact: </span>
            <span className="font-mono font-bold text-slate-950 text-sm ml-1">
              {report.leaderSnapshot?.phoneNumber || 'N/A'}
            </span>
          </div>
          {(report.signedAt || report.leaderSnapshot?.signedAt || report.approvedAt || report.generatedAt) && (
            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
              Signed: {new Date(report.signedAt || report.leaderSnapshot?.signedAt || report.approvedAt || report.generatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
            </div>
          )}
        </div>
      </div>

      {/* 6. Document Footer and Version Identifier */}
      <div className="gp-doc-footer mt-6 pt-2 border-t border-slate-200 flex justify-between items-center text-xs text-slate-500 font-mono">
        <div>Attendance Management System</div>
        <div className="font-sans">
          Version v{report.version || 1} &bull; Official Gathering Place Monthly Report
        </div>
      </div>
    </div>
  )
}
