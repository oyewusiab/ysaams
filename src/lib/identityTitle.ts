import { AppRole } from '../types/database'
import { normalizeAppRoles } from '../services/authService'

export function formatIdentityTitle(
  fullName: string | null | undefined,
  roles: AppRole[] | null | undefined
): string {
  const normalizedRoles = normalizeAppRoles(roles)
  const strippedName = (fullName?.trim() || 'Leader')
    .replace(/^(?:(?:Bishop|President|Brother)\s+)+/i, '')
    .trim() || 'Leader'

  if (normalizedRoles.includes('stake_presidency') || normalizedRoles.includes('branch_president')) {
    return `President ${strippedName}`
  }
  if (normalizedRoles.includes('bishop')) return `Bishop ${strippedName}`

  return `Brother ${strippedName}`
}
