import { supabase } from '../lib/supabase'
import { StakeUnit, UserProfile, AppRole, UserUnitAssignment, UnitAssignedRole } from '../types/database'

export interface ProvisionUserParams {
  userId: string
  fullName: string
  email: string
  roles: AppRole[]
  unitAssignments?: { unitId: string; role: UnitAssignedRole }[]
}

export interface ProvisionUserRequest {
  fullName: string
  email: string
  role: AppRole
  unitId?: string | 'all'
}

export interface ProvisioningValidationResult {
  valid: boolean
  error?: string
  validatedUnitId?: string
  allUnits?: boolean
}

export function validateProvisioningInput(
  request: ProvisionUserRequest,
  availableUnits: StakeUnit[] = []
): ProvisioningValidationResult {
  const cleanName = request.fullName ? request.fullName.trim() : ''
  if (!cleanName || cleanName.length < 2) {
    return { valid: false, error: 'Full name must be at least 2 characters long.' }
  }

  const cleanEmail = request.email ? request.email.trim().toLowerCase() : ''
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  if (!cleanEmail || !emailRegex.test(cleanEmail)) {
    return { valid: false, error: 'A valid email address is required.' }
  }

  const role = request.role
  const validRoles: AppRole[] = [
    'system_admin',
    'ysa_leader',
    'stake_presidency',
    'bishop',
    'branch_president',
    'stake_clerk',
    'ward_clerk',
    'branch_clerk'
  ]
  if (!validRoles.includes(role)) {
    return { valid: false, error: `Invalid role "${role}".` }
  }

  // Unit-required roles
  if (role === 'bishop' || role === 'ward_clerk') {
    if (!request.unitId || request.unitId === 'all') {
      return {
        valid: false,
        error: `Selecting an active Ward is required for ${role === 'bishop' ? 'Bishops' : 'Ward Clerks'}.`
      }
    }
    const unit = availableUnits.find(u => u.id === request.unitId)
    if (!unit) {
      return { valid: false, error: 'Selected ward unit could not be found.' }
    }
    if (unit.unitType !== 'ward') {
      return {
        valid: false,
        error: `${role === 'bishop' ? 'Bishop' : 'Ward Clerk'} role must be assigned to a Ward, not a Branch.`
      }
    }
    if (!unit.isActive) {
      return { valid: false, error: 'Cannot assign leadership roles to an inactive unit.' }
    }
    return { valid: true, validatedUnitId: unit.id }
  }

  if (role === 'branch_president' || role === 'branch_clerk') {
    if (!request.unitId || request.unitId === 'all') {
      return {
        valid: false,
        error: `Selecting an active Branch is required for ${role === 'branch_president' ? 'Branch Presidents' : 'Branch Clerks'}.`
      }
    }
    const unit = availableUnits.find(u => u.id === request.unitId)
    if (!unit) {
      return { valid: false, error: 'Selected branch unit could not be found.' }
    }
    if (unit.unitType !== 'branch') {
      return {
        valid: false,
        error: `${role === 'branch_president' ? 'Branch President' : 'Branch Clerk'} role must be assigned to a Branch, not a Ward.`
      }
    }
    if (!unit.isActive) {
      return { valid: false, error: 'Cannot assign leadership roles to an inactive unit.' }
    }
    return { valid: true, validatedUnitId: unit.id }
  }

  if (role === 'ysa_leader') {
    if (request.unitId === 'all') {
      return { valid: true, allUnits: true }
    }
    if (request.unitId) {
      const unit = availableUnits.find(u => u.id === request.unitId)
      if (!unit) {
        return { valid: false, error: 'Selected unit could not be found.' }
      }
      if (!unit.isActive) {
        return { valid: false, error: 'Cannot assign YSA leader to an inactive unit.' }
      }
      return { valid: true, validatedUnitId: unit.id }
    }
    return { valid: true }
  }

  // Stake-wide roles
  return { valid: true }
}

export const adminService = {
  // --- Stake Units ---
  async listUnits(): Promise<StakeUnit[]> {
    const { data, error } = await supabase
      .from('stake_units')
      .select('*')
      .order('unit_name', { ascending: true })

    if (error) throw new Error(error.message)
    return (data || []).map((u: any) => ({
      id: u.id,
      unitName: u.unit_name,
      unitType: u.unit_type,
      isActive: u.is_active,
      createdAt: u.created_at,
      updatedAt: u.updated_at
    }))
  },

  async createUnit(unitName: string, unitType: 'ward' | 'branch'): Promise<StakeUnit> {
    const { data, error } = await supabase
      .from('stake_units')
      .insert({
        unit_name: unitName.trim(),
        unit_type: unitType,
        is_active: true
      })
      .select()
      .single()

    if (error) throw new Error(error.message)
    return {
      id: data.id,
      unitName: data.unit_name,
      unitType: data.unit_type,
      isActive: data.is_active,
      createdAt: data.created_at
    }
  },

  async toggleUnitActive(unitId: string, isActive: boolean): Promise<void> {
    const { error } = await supabase
      .from('stake_units')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('id', unitId)

    if (error) throw new Error(error.message)
  },

  // --- User Profiles & Governance ---
  async listUsers(): Promise<UserProfile[]> {
    // Fetch profiles, roles, and unit assignments in parallel to avoid ambiguous
    // PostgREST embedding errors caused by multiple foreign keys (user_id and assigned_by).
    let rolesRes: { data: any[] | null; error: any } = await supabase
      .from('user_roles')
      .select('user_id, role_name, is_stake_president, is_stake_wide_authorized, can_merge_duplicate_participants')

    if (
      rolesRes.error &&
      (rolesRes.error.message?.toLowerCase().includes('is_stake_wide_authorized') ||
        rolesRes.error.message?.toLowerCase().includes('can_merge_duplicate_participants'))
    ) {
      rolesRes = await supabase
        .from('user_roles')
        .select('user_id, role_name, is_stake_president')
    }

    const [profilesRes, assignmentsRes] = await Promise.all([
      supabase
        .from('user_profiles')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('user_unit_assignments')
        .select('id, user_id, unit_id, assigned_role, created_at, stake_units(unit_name)')
    ])

    if (profilesRes.error) throw new Error(profilesRes.error.message)
    if (rolesRes.error) throw new Error(rolesRes.error.message)
    if (assignmentsRes.error) throw new Error(assignmentsRes.error.message)

    const rolesByUser: Record<string, AppRole[]> = {}
    const isPresidentByUser: Record<string, boolean> = {}
    const isStakeWideAuthByUser: Record<string, boolean> = {}
    const canMergeDuplicatesByUser: Record<string, boolean> = {}
    for (const r of rolesRes.data || []) {
      if (!rolesByUser[r.user_id]) {
        rolesByUser[r.user_id] = []
      }
      rolesByUser[r.user_id].push(r.role_name as AppRole)
      if (r.role_name === 'stake_presidency' && (r as any).is_stake_president) {
        isPresidentByUser[r.user_id] = true
      }
      if (r.role_name === 'ysa_leader' && (r as any).is_stake_wide_authorized) {
        isStakeWideAuthByUser[r.user_id] = true
      }
      if (
        (r.role_name === 'ysa_leader' || r.role_name === 'stake_clerk') &&
        (r as any).can_merge_duplicate_participants
      ) {
        canMergeDuplicatesByUser[r.user_id] = true
      }
    }

    const assignmentsByUser: Record<string, UserUnitAssignment[]> = {}
    for (const ua of assignmentsRes.data || []) {
      if (!assignmentsByUser[ua.user_id]) {
        assignmentsByUser[ua.user_id] = []
      }
      assignmentsByUser[ua.user_id].push({
        id: ua.id,
        userId: ua.user_id,
        unitId: ua.unit_id,
        assignedRole: ua.assigned_role,
        unitName: (ua as any).stake_units?.unit_name,
        createdAt: ua.created_at
      })
    }

    return (profilesRes.data || []).map((u: any) => {
      const roles = rolesByUser[u.id] || []
      const unitAssignments = assignmentsByUser[u.id] || []

      return {
        id: u.id,
        fullName: u.full_name,
        email: u.email,
        phoneNumber: u.phone_number || null,
        isStakePresident: Boolean(isPresidentByUser[u.id]),
        isStakeWideAuthorized: Boolean(isStakeWideAuthByUser[u.id]),
        canMergeDuplicateParticipants: Boolean(canMergeDuplicatesByUser[u.id]),
        roles,
        unitAssignments,
        unitId: unitAssignments[0]?.unitId || null,
        accountStatus: u.account_status,
        createdAt: u.created_at,
        updatedAt: u.updated_at
      }
    })
  },

  async updateUserStatus(userId: string, newStatus: 'active' | 'deactivated' | 'pending'): Promise<void> {
    const { error } = await supabase
      .from('user_profiles')
      .update({ account_status: newStatus, updated_at: new Date().toISOString() })
      .eq('id', userId)

    if (error) throw new Error(error.message)
  },

  async updateUserFullName(userId: string, fullName: string): Promise<void> {
    const cleanName = fullName.trim()
    if (!cleanName) {
      throw new Error('Full name cannot be empty.')
    }
    const { error } = await supabase
      .from('user_profiles')
      .update({ full_name: cleanName, updated_at: new Date().toISOString() })
      .eq('id', userId)

    if (error) throw new Error(error.message)
  },

  async setStakePresident(userId: string, isPresident: boolean): Promise<void> {
    if (isPresident) {
      // First clear any previous stake president assignment
      await supabase
        .from('user_roles')
        .update({ is_stake_president: false })
        .eq('role_name', 'stake_presidency')
    }
    const { error } = await supabase
      .from('user_roles')
      .update({ is_stake_president: isPresident })
      .eq('user_id', userId)
      .eq('role_name', 'stake_presidency')

    if (error) throw new Error(error.message)
  },

  async setYsaLeaderStakeWideAuthorized(userId: string, isAuthorized: boolean): Promise<void> {
    const { error } = await supabase.rpc('rpc_set_ysa_leader_stake_wide_authorization', {
      p_user_id: userId,
      p_authorized: isAuthorized
    })

    if (error) throw new Error(error.message)
  },

  async setParticipantMergeAuthorization(
    userId: string,
    roleName: 'ysa_leader' | 'stake_clerk',
    isAuthorized: boolean
  ): Promise<void> {
    const { error } = await supabase.rpc('rpc_set_participant_merge_authorization', {
      p_user_id: userId,
      p_role_name: roleName,
      p_authorized: isAuthorized
    })

    if (error) throw new Error(error.message)
  },

  async assignUserRole(userId: string, roleName: AppRole): Promise<void> {
    const { error } = await supabase
      .from('user_roles')
      .upsert(
        { user_id: userId, role_name: roleName },
        { onConflict: 'user_id,role_name', ignoreDuplicates: true }
      )

    if (error) throw new Error(error.message)
  },

  async removeUserRole(userId: string, roleName: AppRole): Promise<void> {
    const { error } = await supabase
      .from('user_roles')
      .delete()
      .eq('user_id', userId)
      .eq('role_name', roleName)

    if (error) throw new Error(error.message)
  },

  async assignUserUnit(
    userId: string,
    unitId: string,
    assignedRole: UnitAssignedRole
  ): Promise<void> {
    const { error } = await supabase
      .from('user_unit_assignments')
      .upsert(
        {
          user_id: userId,
          unit_id: unitId,
          assigned_role: assignedRole
        },
        { onConflict: 'user_id,unit_id,assigned_role', ignoreDuplicates: true }
      )

    if (error) throw new Error(error.message)
  },

  async removeUserUnitAssignment(assignmentId: string): Promise<void> {
    const { error } = await supabase
      .from('user_unit_assignments')
      .delete()
      .eq('id', assignmentId)

    if (error) throw new Error(error.message)
  },

  // --- Audit Logs ---
  async listAuditLogs(limit: number = 50): Promise<any[]> {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*, user_profiles(full_name, email)')
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) throw new Error(error.message)
    return (data || []).map((a: any) => ({
      id: a.id,
      actorId: a.actor_id,
      actorName: a.user_profiles?.full_name || 'System / Kiosk',
      action: a.action,
      targetRecordId: a.target_record_id,
      targetTable: a.target_table,
      outcome: a.outcome,
      metadata: a.metadata || {},
      createdAt: a.created_at
    }))
  },

  // --- Approved All-Unit Assignments for YSA Leaders ---
  async assignYsaLeaderAllUnits(userId: string, units: StakeUnit[]): Promise<void> {
    const activeUnits = units.filter(u => u.isActive)
    for (const u of activeUnits) {
      await this.assignUserUnit(userId, u.id, 'ysa_leader')
    }
  },

  // --- Secure Leadership Account Provisioning ---
  async provisionLeadershipUser(
    request: ProvisionUserRequest,
    availableUnits: StakeUnit[]
  ): Promise<{ success: boolean; message: string; userId?: string }> {
    const validation = validateProvisioningInput(request, availableUnits)
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid provisioning request.')
    }

    const cleanEmail = request.email.trim().toLowerCase()
    const cleanName = request.fullName.trim()

    // 1. Locate existing User Profile in public.user_profiles
    const { data: existingProfile, error: profileErr } = await supabase
      .from('user_profiles')
      .select('id, full_name, email, account_status')
      .ilike('email', cleanEmail)
      .maybeSingle()

    if (profileErr) {
      throw new Error(`Profile lookup failed: ${profileErr.message}`)
    }

    if (!existingProfile) {
      // Architectural security invariant:
      // Creating Supabase Auth identities requires server-side service_role credentials
      // that must NEVER be exposed in client code or browser runtime.
      throw new Error(
        `No Auth identity exists for "${cleanEmail}". To protect secrets, please invite this user via Supabase Auth (Authentication > Users > Invite user). Once created, the database sync trigger will provision their profile, and this role assignment will succeed.`
      )
    }

    const targetUserId = existingProfile.id

    // 2. Update full name if different
    if (existingProfile.full_name !== cleanName) {
      await this.updateUserFullName(targetUserId, cleanName)
    }

    // 3. Ensure account status is active
    if (existingProfile.account_status !== 'active') {
      await this.updateUserStatus(targetUserId, 'active')
    }

    // 4. Assign role idempotently
    await this.assignUserRole(targetUserId, request.role)

    // 5. Assign unit(s) if applicable
    const unitRequiredRoles: AppRole[] = ['bishop', 'branch_president', 'ysa_leader', 'ward_clerk', 'branch_clerk']
    if (unitRequiredRoles.includes(request.role)) {
      if (validation.allUnits && request.role === 'ysa_leader') {
        await this.assignYsaLeaderAllUnits(targetUserId, availableUnits)
      } else if (validation.validatedUnitId) {
        await this.assignUserUnit(targetUserId, validation.validatedUnitId, request.role as UnitAssignedRole)
      }
    }

    return {
      success: true,
      userId: targetUserId,
      message: `Successfully provisioned role "${request.role}" for ${cleanName}.`
    }
  }
}
