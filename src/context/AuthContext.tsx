import React, { createContext, useContext, useState, useEffect, useRef } from 'react'
import { UserProfile, AppRole, UserUnitAssignment } from '../types/database'
import {
  authService,
  normalizeAppRoles,
  validateAuthorizedProfile,
  parseAuthCallbackUrl
} from '../services/authService'
import { supabase } from '../lib/supabase'

export interface DerivedLeadershipAccess {
  isSystemAdmin: boolean
  isStakeLeader: boolean
  isStakeClerk: boolean
  isStakePresident: boolean
  isStakeWideAuthorizedYsaLeader: boolean
  hasStakeWideReadAccess: boolean
  isClerkRoleOnly: boolean
  isViewOnlyRoleOnly: boolean
  isUnitLeader: boolean
  canManageActivities: boolean
  canManageMembers: boolean
  canAccessStakeUnits: boolean
  canRecordManualAttendance: boolean
  canAccessGatheringPlace: boolean
  canGenerateGatheringPlaceReport: boolean
  canManageGatheringPlaceReports: boolean
  canApproveGatheringPlaceReport: boolean
  canSignGatheringPlaceReport: boolean
  canInitiateAttendanceAdjustment: boolean
  canApproveAttendanceAdjustment: boolean
  canInitiateAttendanceCorrection: boolean
  canOverrideAttendanceCorrection: boolean
  canAccessIndividualAnalytics: boolean
  canIdentifyDuplicateParticipants: boolean
  canMergeDuplicateParticipants: boolean
  canApproveDuplicateRequests: boolean
  canCreateDuplicateApprovalRequests: boolean
  canReverseParticipantMerge: boolean
  assignedUnitIds: string[]
  manageableUnitIds: string[]
  reportUnitFilter: string[] | null
  analyticsUnitFilter: string[] | null
  duplicateReconciliationUnitFilter: string[] | null
}

/**
 * Pure helper to derive least-privilege permissions and unit scoping for any authenticated profile.
 * Exported for unit testing across all leadership and clerk roles.
 */
export function deriveLeadershipAccess(
  rawRoles: AppRole[],
  unitAssignments: UserUnitAssignment[] = [],
  isStakePresident = false,
  isStakeWideAuthorized = false,
  canMergeDuplicates = false
): DerivedLeadershipAccess {
  const roles = normalizeAppRoles(rawRoles)
  const isSystemAdmin = roles.includes('system_admin')
  // Strictly system_admin or stake_presidency (governs session reopening, user directory, and audit logs)
  const isStakeLeader = isSystemAdmin || roles.includes('stake_presidency')
  const isStakeClerk = roles.includes('stake_clerk')
  const isPresident = Boolean(isStakePresident && roles.includes('stake_presidency'))

  // Fail-closed YSA Leader stake-wide authorization:
  // Never grant stake-wide access merely because unitAssignments is empty.
  // Requires explicit isStakeWideAuthorized flag (set via admin governance / all-unit authorization).
  const isStakeWideAuthorizedYsaLeader = Boolean(
    roles.includes('ysa_leader') && isStakeWideAuthorized
  )

  // Stake-wide read/reporting access
  const hasStakeWideReadAccess = isStakeLeader || isStakeClerk || isStakeWideAuthorizedYsaLeader

  const canManageActivities = isStakeLeader || roles.includes('ysa_leader')

  // Only count unit assignments where the user also holds the matching canonical role in user_roles
  const validAssignments = unitAssignments
    .map((ua) => {
      const canonicalAssigned = normalizeAppRoles([ua.assignedRole])[0]
      return canonicalAssigned
        ? { ...ua, assignedRole: canonicalAssigned as UserUnitAssignment['assignedRole'] }
        : null
    })
    .filter(
      (ua): ua is UserUnitAssignment =>
        Boolean(ua && ua.unitId && roles.includes(ua.assignedRole))
    )

  const assignedUnitIds = Array.from(new Set(validAssignments.map((ua) => ua.unitId)))

  // Requirement 6: bishop, branch_president, ward_clerk, and branch_clerk are strictly view-only.
  // Only ysa_leader unit assignments confer unit-level operational write authority.
  const manageableUnitIds = Array.from(
    new Set(
      validAssignments
        .filter((ua) => ua.assignedRole === 'ysa_leader')
        .map((ua) => ua.unitId)
    )
  )

  const hasYsaLeaderScope =
    roles.includes('ysa_leader') &&
    (isStakeWideAuthorizedYsaLeader || manageableUnitIds.length > 0)

  const canManageMembers = isStakeLeader || manageableUnitIds.length > 0
  const privilegedStakeUnitRoles: AppRole[] = [
    'system_admin',
    'stake_presidency',
    'stake_clerk',
    'ysa_leader'
  ]
  const hasPrivilegedStakeUnitRole = roles.some((role) => privilegedStakeUnitRoles.includes(role))
  const canAccessStakeUnits = hasPrivilegedStakeUnitRole
  const canRecordManualAttendance = isStakeLeader || manageableUnitIds.length > 0

  const nonClerkRoles: AppRole[] = [
    'system_admin',
    'stake_presidency',
    'ysa_leader',
    'bishop',
    'branch_president'
  ]
  const hasNonClerkRole = roles.some((r) => nonClerkRoles.includes(r))
  const hasClerkRole = roles.some((r) =>
    ['stake_clerk', 'ward_clerk', 'branch_clerk'].includes(r)
  )
  const isClerkRoleOnly = hasClerkRole && !hasNonClerkRole

  // Explicitly tracks the four view-only roles (bishop, branch_president, ward_clerk, branch_clerk)
  // while excluding stake_clerk, ysa_leader, stake_presidency, and system_admin.
  const viewOnlyTargetRoles: AppRole[] = [
    'bishop',
    'branch_president',
    'ward_clerk',
    'branch_clerk'
  ]
  const excludedFromViewOnlyRoles: AppRole[] = [
    'system_admin',
    'stake_presidency',
    'ysa_leader',
    'stake_clerk'
  ]
  const isViewOnlyRoleOnly =
    roles.some((r) => viewOnlyTargetRoles.includes(r)) &&
    !roles.some((r) => excludedFromViewOnlyRoles.includes(r))

  const isUnitLeader = roles.some((r) => viewOnlyTargetRoles.includes(r))

  // Gathering Place Access strictly restricted to the 4 authorized roles:
  // - system_admin
  // - stake_clerk
  // - stake_presidency
  // - ysa_leader
  // Strictly denied to: bishop, branch_president, ward_clerk, branch_clerk, general attendees
  const canAccessGatheringPlace =
    roles.includes('system_admin') ||
    roles.includes('stake_clerk') ||
    roles.includes('stake_presidency') ||
    roles.includes('ysa_leader')

  // Gathering Place Monthly Report Generation:
  // system_admin, stake_presidency, stake_clerk, OR authorized ysa_leader (with explicit stake-wide auth or assigned units; unassigned fails closed)
  const canGenerateGatheringPlaceReport =
    isSystemAdmin ||
    roles.includes('stake_presidency') ||
    roles.includes('stake_clerk') ||
    hasYsaLeaderScope

  // Gathering Place Monthly Report Post-Generation Management (edit/revise, archive, restore, withdraw, version history):
  // Strictly system_admin or stake_presidency (counselors gain management without Stake President approval authority)
  const canManageGatheringPlaceReports =
    isSystemAdmin || roles.includes('stake_presidency')

  // Gathering Place Monthly Report Approval: strictly system_admin or verified Stake President (never ysa_leader or counselors)
  const canApproveGatheringPlaceReport =
    isSystemAdmin || (roles.includes('stake_presidency') && isPresident)

  // Gathering Place Sign-Off: Strictly stake_presidency or ysa_leader.
  // system_admin is NOT granted sign-off authority unless holding one of these roles.
  const canSignGatheringPlaceReport =
    roles.includes('stake_presidency') || roles.includes('ysa_leader')

  // Attendance Adjustment Initiation: system_admin, stake_presidency, stake_clerk
  const canInitiateAttendanceAdjustment =
    isSystemAdmin || roles.includes('stake_presidency') || roles.includes('stake_clerk')

  // Attendance Adjustment Approval: Strictly system_admin or stake_presidency
  const canApproveAttendanceAdjustment =
    isSystemAdmin || roles.includes('stake_presidency')

  // Consent-Based Attendance Correction Initiation:
  // system_admin, stake_presidency, stake_clerk, or authorized ysa_leader (fail closed if unassigned)
  const canInitiateAttendanceCorrection =
    isSystemAdmin ||
    roles.includes('stake_presidency') ||
    roles.includes('stake_clerk') ||
    hasYsaLeaderScope

  // Administrator Override without participant consent: strictly system_admin
  const canOverrideAttendanceCorrection = isSystemAdmin

  // Individual Participation Analytics Workspace:
  // Strictly system_admin, stake_presidency, stake_clerk (read-only), authorized ysa_leader, and ward-assigned bishop.
  // Strictly excludes branch_president, ward_clerk, branch_clerk, and unassigned accounts.
  const bishopUnitIds = validAssignments
    .filter((ua) => ua.assignedRole === 'bishop')
    .map((ua) => ua.unitId)

  const canAccessIndividualAnalytics =
    isSystemAdmin ||
    roles.includes('stake_presidency') ||
    roles.includes('stake_clerk') ||
    hasYsaLeaderScope ||
    (roles.includes('bishop') && bishopUnitIds.length > 0)

  const reportUnitFilter: string[] | null = hasStakeWideReadAccess ? null : assignedUnitIds

  const analyticsUnitFilter: string[] | null =
    isSystemAdmin || roles.includes('stake_presidency') || isStakeClerk || isStakeWideAuthorizedYsaLeader
      ? null
      : hasYsaLeaderScope
      ? manageableUnitIds
      : bishopUnitIds

  // Duplicate Participant Identification & Reconciliation Permissions (Section 3.6 Matrix):
  // - system_admin / stake_presidency: stake-wide identify + compare + merge + reverse
  // - ysa_leader (with explicit stake-wide auth or assigned units): identify + compare; merge ONLY when explicitly authorized
  // - stake_clerk: identify + compare stake-wide; merge ONLY when explicitly authorized
  // - unit leaders (bishop, branch_president, ward_clerk, branch_clerk with assigned units): identify + compare within assigned units ONLY; NEVER merge
  const canIdentifyDuplicateParticipants =
    isSystemAdmin ||
    roles.includes('stake_presidency') ||
    isStakeClerk ||
    hasYsaLeaderScope ||
    (isUnitLeader && assignedUnitIds.length > 0)

  const canMergeDuplicateParticipants =
    isSystemAdmin ||
    roles.includes('stake_presidency') ||
    ((roles.includes('bishop') || roles.includes('branch_president')) && assignedUnitIds.length > 0) ||
    ((hasYsaLeaderScope || isStakeClerk) && Boolean(canMergeDuplicates))

  const canApproveDuplicateRequests =
    isSystemAdmin ||
    roles.includes('stake_presidency') ||
    ((roles.includes('bishop') || roles.includes('branch_president')) && assignedUnitIds.length > 0)

  const canCreateDuplicateApprovalRequests =
    roles.includes('ward_clerk') ||
    roles.includes('branch_clerk') ||
    roles.includes('stake_clerk') ||
    roles.includes('ysa_leader')

  const canReverseParticipantMerge =
    isSystemAdmin || roles.includes('stake_presidency')

  const duplicateReconciliationUnitFilter: string[] | null =
    hasStakeWideReadAccess ? null : assignedUnitIds

  return {
    isSystemAdmin,
    isStakeLeader,
    isStakeClerk,
    isStakePresident: isPresident,
    isStakeWideAuthorizedYsaLeader,
    hasStakeWideReadAccess,
    isClerkRoleOnly,
    isViewOnlyRoleOnly,
    isUnitLeader,
    canManageActivities,
    canManageMembers,
    canAccessStakeUnits,
    canRecordManualAttendance,
    canAccessGatheringPlace,
    canGenerateGatheringPlaceReport,
    canManageGatheringPlaceReports,
    canApproveGatheringPlaceReport,
    canSignGatheringPlaceReport,
    canInitiateAttendanceAdjustment,
    canApproveAttendanceAdjustment,
    canInitiateAttendanceCorrection,
    canOverrideAttendanceCorrection,
    canAccessIndividualAnalytics,
    canIdentifyDuplicateParticipants,
    canMergeDuplicateParticipants,
    canApproveDuplicateRequests,
    canCreateDuplicateApprovalRequests,
    canReverseParticipantMerge,
    assignedUnitIds,
    manageableUnitIds,
    reportUnitFilter,
    analyticsUnitFilter,
    duplicateReconciliationUnitFilter
  }
}

interface AuthContextType extends DerivedLeadershipAccess {
  user: UserProfile | null
  roles: AppRole[]
  isAuthenticated: boolean
  isLoading: boolean
  isPasswordRecovery: boolean
  recoveryEmail: string | null
  authCallbackError: string | null
  authCallbackNotice: string | null
  completePasswordRecovery: () => Promise<{ authorized: boolean; message?: string }>
  cancelPasswordRecovery: () => Promise<void>
  clearAuthCallbackFeedback: () => void
  hasRole: (role: AppRole) => boolean
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialCallback =
    typeof window !== 'undefined'
      ? parseAuthCallbackUrl(window.location.hash, window.location.search)
      : parseAuthCallbackUrl('', '')

  const [user, setUser] = useState<UserProfile | null>(null)
  const [roles, setRoles] = useState<AppRole[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(
    initialCallback.isPasswordRecovery
  )
  const [recoveryEmail, setRecoveryEmail] = useState<string | null>(null)
  const [authCallbackError, setAuthCallbackError] = useState<string | null>(
    initialCallback.errorMessage
  )
  const [authCallbackNotice, setAuthCallbackNotice] = useState<string | null>(
    initialCallback.isEmailConfirmation
      ? 'Your email address has been verified. You may now sign in to the Leadership Portal.'
      : null
  )
  const recoveryRef = useRef<boolean>(initialCallback.isPasswordRecovery)

  const setRecoveryMode = (active: boolean) => {
    recoveryRef.current = active
    setIsPasswordRecovery(active)
  }

  useEffect(() => {
    let mounted = true

    const scrubAuthParamsFromUrl = () => {
      if (typeof window === 'undefined') return
      const parsed = parseAuthCallbackUrl(window.location.hash, window.location.search)
      if (!parsed.hasAuthCallback) return
      const targetPath = window.location.pathname.startsWith('/la')
        ? window.location.pathname
        : '/la'
      window.history.replaceState({}, '', targetPath)
    }

    const applyValidatedProfile = async (
      profile: UserProfile | null,
      preserveRecoverySession = false
    ): Promise<{ authorized: boolean; error?: string }> => {
      const validation = validateAuthorizedProfile(profile)
      if (!validation.authorized || !profile) {
        if (!preserveRecoverySession && !recoveryRef.current) {
          await authService.signOut().catch(() => {})
        }
        if (mounted) {
          setUser(null)
          setRoles([])
        }
        return { authorized: false, error: validation.error }
      }
      if (mounted) {
        setUser(profile)
        setRoles(profile.roles)
      }
      return { authorized: true }
    }

    const initAuth = async () => {
      try {
        // Verify PKCE / token_hash OTP if provided in query parameters
        if (
          initialCallback.tokenHash &&
          initialCallback.callbackType &&
          !initialCallback.errorMessage
        ) {
          const otpType = initialCallback.callbackType as
            | 'recovery'
            | 'invite'
            | 'signup'
            | 'email'
            | 'magiclink'
          const { error: otpError } = await supabase.auth.verifyOtp({
            token_hash: initialCallback.tokenHash,
            type: otpType
          })
          if (otpError && mounted) {
            setRecoveryMode(false)
            setAuthCallbackError(
              'This password recovery or invitation link is invalid or has expired. Please request a fresh recovery link below.'
            )
          }
        }

        const { data } = await authService.getSession()
        if (data.session?.user && mounted) {
          setRecoveryEmail(data.session.user.email || null)
          const profile = await authService.fetchUserProfile(data.session.user.id)
          if (mounted) {
            await applyValidatedProfile(profile, recoveryRef.current)
          }
        } else if (recoveryRef.current && mounted) {
          // URL had #type=recovery or #type=invite, but Supabase session failed or expired
          setRecoveryMode(false)
          setAuthCallbackError(
            'This password recovery or invitation link is invalid or has expired. Please request a fresh recovery link below.'
          )
        }
      } catch (err) {
        console.error('[Auth Init Error]', err)
      } finally {
        scrubAuthParamsFromUrl()
        if (mounted) setIsLoading(false)
      }
    }

    initAuth()

    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!mounted) return

      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
        setAuthCallbackError(null)
        setRecoveryEmail(session?.user?.email || null)
        scrubAuthParamsFromUrl()
      }

      if (session?.user) {
        setRecoveryEmail(session.user.email || null)
        const profile = await authService.fetchUserProfile(session.user.id)
        if (mounted) {
          await applyValidatedProfile(
            profile,
            event === 'PASSWORD_RECOVERY' || recoveryRef.current
          )
        }
      } else {
        setUser(null)
        setRoles([])
      }
      if (mounted) {
        setIsLoading(false)
      }
    })

    return () => {
      mounted = false
      authListener.subscription.unsubscribe()
    }
  }, [])

  const completePasswordRecovery = async (): Promise<{
    authorized: boolean
    message?: string
  }> => {
    setRecoveryMode(false)
    setAuthCallbackError(null)
    const { data } = await authService.getSession()
    if (!data.session?.user) {
      setUser(null)
      setRoles([])
      return {
        authorized: false,
        message: 'Your password has been updated. Please sign in with your new password.'
      }
    }
    const profile = await authService.fetchUserProfile(data.session.user.id)
    const validation = validateAuthorizedProfile(profile)
    if (!validation.authorized || !profile) {
      await authService.signOut().catch(() => {})
      setUser(null)
      setRoles([])
      return {
        authorized: false,
        message:
          'Your password has been saved. Complete sign-in once a Stake System Administrator activates your leadership role assignment.'
      }
    }
    setUser(profile)
    setRoles(profile.roles)
    return {
      authorized: true,
      message: 'Your leadership password has been updated.'
    }
  }

  const cancelPasswordRecovery = async () => {
    setRecoveryMode(false)
    await authService.signOut().catch(() => {})
    setUser(null)
    setRoles([])
  }

  const clearAuthCallbackFeedback = () => {
    setAuthCallbackError(null)
    setAuthCallbackNotice(null)
  }

  const hasRole = (role: AppRole): boolean => {
    if (roles.includes('system_admin')) return true
    return roles.includes(role)
  }

  const access = deriveLeadershipAccess(
    roles,
    user?.unitAssignments || [],
    user?.isStakePresident || false,
    user?.isStakeWideAuthorized || false,
    user?.canMergeDuplicateParticipants || false
  )

  const signOut = async () => {
    setRecoveryMode(false)
    await authService.signOut()
    setUser(null)
    setRoles([])
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        roles,
        isAuthenticated:
          !isPasswordRecovery &&
          !!user &&
          user.accountStatus === 'active' &&
          roles.length > 0,
        isLoading,
        isPasswordRecovery,
        recoveryEmail,
        authCallbackError,
        authCallbackNotice,
        completePasswordRecovery,
        cancelPasswordRecovery,
        clearAuthCallbackFeedback,
        ...access,
        hasRole,
        signOut
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}


