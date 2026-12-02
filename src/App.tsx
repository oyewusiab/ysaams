import React, { useState, useEffect } from 'react'
import { AlertCircle } from 'lucide-react'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ThemeProvider } from './context/ThemeContext'
import { Navbar } from './components/layout/Navbar'
import { LeadershipSidebar } from './components/layout/LeadershipSidebar'
import { IdleSessionWatcher } from './components/layout/IdleTimeoutModal'
import { PublicAttendanceView } from './components/public/PublicAttendanceView'
import { TerminalView } from './components/public/TerminalView'
import { LeadershipPortalView } from './components/leadership/LeadershipPortalView'
import { PublicSurveyView } from './components/gatheringPlace/PublicSurveyView'
import { ParticipantConsentView } from './components/public/ParticipantConsentView'
import {
  AdjustmentsSubtabId,
  LeadershipRoute,
  ReconciliationTabId,
  ReportSectionId,
  ReportsLaunchRequest,
  SettingsTabId
} from './types/database'
export type { AdjustmentsSubtabId, ReconciliationTabId, ReportSectionId, ReportsLaunchRequest, SettingsTabId }
import { attendanceService } from './services/attendanceService'
import { parseAuthCallbackUrl } from './services/authService'

/**
 * Pure route resolution helper functions.
 * Exported for comprehensive unit testing.
 */
export function isLegacyReconciliationPath(path: string): boolean {
  const normalized = path.trim().toLowerCase().replace(/\/+$/, '')
  return (
    normalized === '/la/reconciliation' ||
    normalized === '/la/duplicates' ||
    normalized === '/admin/reconciliation' ||
    normalized === '/admin/duplicates'
  )
}

export function isLegacyApprovalsPath(path: string): boolean {
  const normalized = path.trim().toLowerCase().replace(/\/+$/, '')
  return (
    normalized === '/la/approvals' ||
    normalized === '/la/pending-approvals' ||
    normalized === '/admin/approvals'
  )
}

export function resolveSettingsLaunchTab(path: string, search = ''): SettingsTabId | null {
  const normalized = path.trim().toLowerCase().replace(/\/+$/, '')
  if (normalized === '/la/users' || normalized === '/la/admin') return 'users'
  if (normalized === '/la/units') return 'units'
  if (normalized === '/la/settings') {
    const cleanSearch = search.startsWith('?') ? search.slice(1) : search
    const params = new URLSearchParams(cleanSearch)
    const rawTab = params.get('tab')?.trim().toLowerCase()
    if (rawTab === 'general' || rawTab === 'users' || rawTab === 'units') {
      return rawTab
    }
    return 'general'
  }
  return null
}

export function resolveReportsLaunchOptions(
  path: string,
  search = '',
  nonce = 1
): ReportsLaunchRequest | null {
  const normalized = path.trim().toLowerCase().replace(/\/+$/, '')
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search
  const params = new URLSearchParams(cleanSearch)
  const rawQuery = params.get('q')?.trim() || undefined
  const rawRequestId = params.get('requestId')?.trim() || undefined

  if (isLegacyApprovalsPath(normalized)) {
    return {
      section: 'adjustments',
      adjustmentsSubtab: 'reconciliation',
      reconciliationTab: 'pending',
      ...(rawRequestId ? { focusRequestId: rawRequestId } : {}),
      nonce
    }
  }

  if (isLegacyReconciliationPath(normalized)) {
    return {
      section: 'adjustments',
      adjustmentsSubtab: 'reconciliation',
      ...(rawQuery ? { searchQuery: rawQuery } : {}),
      nonce
    }
  }

  if (normalized === '/la/reports' || normalized === '/admin/reports') {
    const rawSection = params.get('section')?.trim().toLowerCase()
    const rawSubtab = params.get('subtab')?.trim().toLowerCase()
    const rawTab = params.get('tab')?.trim().toLowerCase()

    const validSections: ReportSectionId[] = [
      'standard',
      'gathering_place',
      'individual_analytics',
      'adjustments'
    ]
    const validSubtabs: AdjustmentsSubtabId[] = [
      'adjustments',
      'corrections',
      'reconciliation'
    ]
    const validReconTabs: ReconciliationTabId[] = [
      'suggestions',
      'manual',
      'cases',
      'pending',
      'history'
    ]

    const section = validSections.includes(rawSection as ReportSectionId)
      ? (rawSection as ReportSectionId)
      : undefined
    const adjustmentsSubtab = validSubtabs.includes(rawSubtab as AdjustmentsSubtabId)
      ? (rawSubtab as AdjustmentsSubtabId)
      : undefined
    const reconciliationTab = validReconTabs.includes(rawTab as ReconciliationTabId)
      ? (rawTab as ReconciliationTabId)
      : undefined

    if (section || adjustmentsSubtab || reconciliationTab || rawRequestId || rawQuery) {
      return {
        section: adjustmentsSubtab || reconciliationTab || rawRequestId ? 'adjustments' : section,
        ...(adjustmentsSubtab
          ? { adjustmentsSubtab }
          : reconciliationTab || rawRequestId
          ? { adjustmentsSubtab: 'reconciliation' }
          : {}),
        ...(reconciliationTab
          ? { reconciliationTab }
          : rawRequestId
          ? { reconciliationTab: 'pending' }
          : {}),
        ...(rawRequestId ? { focusRequestId: rawRequestId } : {}),
        ...(rawQuery ? { searchQuery: rawQuery } : {}),
        nonce
      }
    }
  }

  return null
}

export function isLeadershipPath(path: string): boolean {
  return (
    path === '/la' ||
    path.startsWith('/la/') ||
    path === '/admin/gathering-place' ||
    path.startsWith('/admin/gathering-place/')
  )
}

export function isGatheringPlaceSurveyPath(path: string): boolean {
  return (
    path === '/gathering-place' ||
    path === '/gathering-place/' ||
    path === '/gathering-place/survey' ||
    path.startsWith('/gathering-place/survey/')
  )
}

export function resolveInitialRoutePath(
  pathname: string,
  hash = '',
  search = ''
): string {
  if (isLeadershipPath(pathname)) {
    return pathname
  }
  const callback = parseAuthCallbackUrl(hash, search)
  if (callback.hasAuthCallback) {
    return '/la'
  }
  return pathname
}

export function resolveLeadershipSubpath(path: string): LeadershipRoute {
  if (path === '/la' || path === '/la/') {
    return 'dashboard'
  }
  const clean = path
    .replace(/^\/la\/?/, '')
    .replace(/^\/admin\/?/, '')
    .replace(/\/$/, '')

  // Supported Route Aliases & Legacy Redirects
  if (clean === 'sessions') return 'activities'
  if (clean === 'audit') return 'audit-logs'
  if (clean === 'admin') return 'users'
  if (
    clean === 'duplicates' ||
    clean === 'reconciliation' ||
    clean === 'approvals' ||
    clean === 'pending-approvals'
  ) {
    return 'reports'
  }
  if (
    clean === 'gathering-place' ||
    clean === 'gathering-place/assessment' ||
    clean === 'gathering-place/responses' ||
    clean === 'gathering-place/report'
  ) {
    return 'gathering-place'
  }

  const validSubpaths: LeadershipRoute[] = [
    'dashboard',
    'activities',
    'attendance',
    'members',
    'reports',
    'units',
    'users',
    'settings',
    'audit-logs',
    'gathering-place'
  ]
  if (validSubpaths.includes(clean as LeadershipRoute)) {
    return clean as LeadershipRoute
  }
  return 'not-found'
}

export function isConsentPath(path: string): boolean {
  return /^\/consent\/[^/]+\/?$/.test(path)
}

export function extractConsentToken(path: string): string | null {
  const match = path.match(/^\/consent\/([^/]+)\/?$/)
  return match ? decodeURIComponent(match[1]) : null
}

export function extractSessionCode(path: string): string | null {
  // Never match leadership, gathering place survey, consent, or terminal paths as session codes
  if (
    isLeadershipPath(path) ||
    isGatheringPlaceSurveyPath(path) ||
    isConsentPath(path) ||
    path === '/terminal' ||
    path === '/terminal/'
  ) {
    return null
  }
  // Matches exact 6-char alphanumeric code (e.g., /5BV21F)
  const regex = /^\/([2-9A-HJ-NP-Za-z0-9]{6})\/?$/
  const match = path.match(regex)
  return match ? match[1].toUpperCase() : null
}

export const AppContent: React.FC = () => {
  const {
    isAuthenticated,
    isPasswordRecovery,
    authCallbackError,
    isStakeLeader,
    canAccessStakeUnits
  } = useAuth()
  const [currentPath, setCurrentPath] = useState(() =>
    typeof window !== 'undefined'
      ? resolveInitialRoutePath(
          window.location.pathname,
          window.location.hash,
          window.location.search
        )
      : '/'
  )
  const [initialReportsLaunch, setInitialReportsLaunch] =
    useState<ReportsLaunchRequest | null>(() =>
      typeof window !== 'undefined'
        ? resolveReportsLaunchOptions(
            window.location.pathname,
            window.location.search,
            1
          )
        : null
    )
  const [initialSettingsTab, setInitialSettingsTab] = useState<SettingsTabId | null>(() =>
    typeof window !== 'undefined'
      ? resolveSettingsLaunchTab(window.location.pathname, window.location.search)
      : null
  )
  const [activeTerminalCode, setActiveTerminalCode] = useState<string | null>(() => {
    const meta = attendanceService.getStoredSessionMetadata()
    return meta.token ? 'Active Kiosk' : null
  })
  const [terminalSessionTitle, setTerminalSessionTitle] = useState<string>(() => {
    const meta = attendanceService.getStoredSessionMetadata()
    return meta.sessionTitle || 'Active YSA Session'
  })
  const [terminalSessionDate, setTerminalSessionDate] = useState<string>(() => {
    const meta = attendanceService.getStoredSessionMetadata()
    return meta.sessionDate || 'Today'
  })

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname)
      setInitialReportsLaunch(
        resolveReportsLaunchOptions(
          window.location.pathname,
          window.location.search,
          Date.now()
        )
      )
      setInitialSettingsTab(
        resolveSettingsLaunchTab(window.location.pathname, window.location.search)
      )
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  useEffect(() => {
    if ((isPasswordRecovery || authCallbackError) && !isLeadershipPath(currentPath)) {
      if (typeof window !== 'undefined' && !isLeadershipPath(window.location.pathname)) {
        window.history.replaceState({}, '', '/la')
      }
      setCurrentPath('/la')
    }
  }, [isPasswordRecovery, authCallbackError, currentPath])

  // Normalize authenticated legacy /la/reconciliation, /la/duplicates, /la/approvals, and authorized /la/units & /la/users URLs
  useEffect(() => {
    if (!isAuthenticated) return
    const search = typeof window !== 'undefined' ? window.location.search : ''

    if (isLegacyReconciliationPath(currentPath)) {
      const launch = resolveReportsLaunchOptions(currentPath, search, Date.now())
      const querySuffix = launch?.searchQuery
        ? `&q=${encodeURIComponent(launch.searchQuery)}`
        : ''
      const targetUrl = `/la/reports?section=adjustments&subtab=reconciliation${querySuffix}`
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', targetUrl)
      }
      setInitialReportsLaunch(launch)
      setCurrentPath('/la/reports')
      return
    }

    if (isLegacyApprovalsPath(currentPath)) {
      const launch = resolveReportsLaunchOptions(currentPath, search, Date.now())
      const requestSuffix = launch?.focusRequestId
        ? `&requestId=${encodeURIComponent(launch.focusRequestId)}`
        : ''
      const targetUrl = `/la/reports?section=adjustments&subtab=reconciliation&tab=pending${requestSuffix}`
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', targetUrl)
      }
      setInitialReportsLaunch(launch)
      setCurrentPath('/la/reports')
      return
    }

    const normalized = currentPath.trim().toLowerCase().replace(/\/+$/, '')
    if ((normalized === '/la/users' || normalized === '/la/admin') && isStakeLeader) {
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/la/settings?tab=users')
      }
      setInitialSettingsTab('users')
      setCurrentPath('/la/settings')
      return
    }

    if (normalized === '/la/units' && canAccessStakeUnits) {
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/la/settings?tab=units')
      }
      setInitialSettingsTab('units')
      setCurrentPath('/la/settings')
    }
  }, [isAuthenticated, currentPath, isStakeLeader, canAccessStakeUnits])

  const navigateTo = (path: string) => {
    const [pathname, searchPart] = path.split('?')
    const nextSearch = searchPart ? `?${searchPart}` : ''
    if (typeof window !== 'undefined') {
      const currentFull = `${window.location.pathname}${window.location.search}`
      if (currentFull !== path) {
        window.history.pushState({}, '', path)
      }
    }
    setInitialReportsLaunch(resolveReportsLaunchOptions(pathname, nextSearch, Date.now()))
    setInitialSettingsTab(resolveSettingsLaunchTab(pathname, nextSearch))
    setCurrentPath(pathname)
  }

  // 1. Leadership Portal Route Resolution
  if (isLeadershipPath(currentPath)) {
    const subpath = resolveLeadershipSubpath(currentPath)

    if (isAuthenticated) {
      return (
        <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 dark:bg-slate-950 leadership-theme-scope">
          <IdleSessionWatcher onIdleExpired={() => navigateTo('/la')} />
          <LeadershipSidebar
            currentSubpath={subpath}
            onNavigateSubpath={(newSubpath) => navigateTo(`/la/${newSubpath}`)}
            onNavigateHome={() => navigateTo('/')}
          />
          <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
            <main className="flex-1">
              <LeadershipPortalView
                currentSubpath={subpath}
                onNavigateSubpath={(newSubpath) => navigateTo(`/la/${newSubpath}`)}
                initialReportsLaunch={initialReportsLaunch}
                initialSettingsTab={initialSettingsTab}
                onSettingsTabChange={(tab) => {
                  setInitialSettingsTab(tab)
                  if (typeof window !== 'undefined') {
                    const target = tab === 'general' ? '/la/settings' : `/la/settings?tab=${tab}`
                    if (`${window.location.pathname}${window.location.search}` !== target) {
                      window.history.replaceState({}, '', target)
                    }
                  }
                }}
              />
            </main>
          </div>
        </div>
      )
    }

    // Unauthenticated Leadership Access (Sign-in form, recovery, invite activation)
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 leadership-theme-scope">
        <Navbar currentPath={currentPath} onNavigate={navigateTo} />
        <main className="flex-1">
          <LeadershipPortalView
            currentSubpath={subpath}
            onNavigateSubpath={(newSubpath) => navigateTo(`/la/${newSubpath}`)}
            initialReportsLaunch={initialReportsLaunch}
            initialSettingsTab={initialSettingsTab}
          />
        </main>
      </div>
    )
  }

  // 2. Gathering Place Public Survey Route
  if (isGatheringPlaceSurveyPath(currentPath)) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <Navbar currentPath={currentPath} onNavigate={navigateTo} />
        <main className="flex-1">
          <PublicSurveyView onNavigateHome={() => navigateTo('/')} />
        </main>
      </div>
    )
  }

  // 3. Terminal Redeemed Route
  if (currentPath === '/terminal' || activeTerminalCode !== null) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <Navbar currentPath={currentPath} onNavigate={navigateTo} />
        <main className="flex-1">
          <TerminalView
            sessionTitle={terminalSessionTitle}
            sessionDate={terminalSessionDate}
            onReleaseTerminal={() => {
              setActiveTerminalCode(null)
              navigateTo('/')
            }}
          />
        </main>
      </div>
    )
  }

  // 2C. Public Accountless Participant Consent Review (/consent/:token)
  const consentToken = extractConsentToken(currentPath)
  if (consentToken) {
    return <ParticipantConsentView token={consentToken} />
  }

  // 3. Public Direct Link /:sessionCode or Root /
  const initialCode = extractSessionCode(currentPath)
  const isPublicRoot = currentPath === '/' || currentPath === ''

  if (isPublicRoot || initialCode !== null) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <Navbar currentPath={currentPath} onNavigate={navigateTo} />
        <main className="flex-1">
          <PublicAttendanceView
            initialCode={initialCode || undefined}
            onCodeRedeemed={(code, title, date) => {
              setActiveTerminalCode(code)
              if (title) setTerminalSessionTitle(title)
              if (date) setTerminalSessionDate(date)
              // Atomically scrub code from URL to clean /terminal path
              navigateTo('/terminal')
            }}
          />
        </main>
      </div>
    )
  }

  // 4. Unknown Top-Level Route (404 Not Found)
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar currentPath={currentPath} onNavigate={navigateTo} />
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-3xl p-8 text-center shadow-xl shadow-slate-200/50">
          <div className="w-14 h-14 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-center mx-auto mb-4 text-red-600">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-slate-900 mb-2">Page Not Found</h2>
          <p className="text-sm text-slate-600 mb-6">
            The requested page <code className="text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 font-mono text-xs">{currentPath}</code> does not exist.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              onClick={() => navigateTo('/')}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded-xl text-xs font-semibold transition cursor-pointer"
            >
              Public Check-in
            </button>
            <button
              onClick={() => navigateTo('/la')}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold transition cursor-pointer"
            >
              Leadership Portal
            </button>
          </div>
        </div>
      </main>
    </div>
  )
}

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ThemeProvider>
  )
}

export default App
