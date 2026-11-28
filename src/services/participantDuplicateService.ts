/**
 * ============================================================================
 * YSA Attendance Management System (YSA AMS)
 * Module: Participant Duplicate Identification, Comparison & Reconciliation
 * Stake: Abeokuta Nigeria Obantoko Stake
 * ============================================================================
 */

import { supabase } from '../lib/supabase'
import {
  ActivitySession,
  AttendanceRecord,
  DuplicateCaseRecord,
  DuplicateConfidenceLevel,
  DuplicateMatchReason,
  DuplicateSuggestion,
  GatheringPlaceMonthlyReport,
  MemberRecord,
  MergeFieldSelection,
  MergeReconciliationPreview,
  MergeExecutionResult,
  MergeReversalResult,
  ParticipantIdentitySummary,
  ParticipantMergeEventRecord,
  ParticipantRef,
  SessionReconciliationPreviewRow,
  SessionVisitor,
  StakeUnit,
  UserProfile
} from '../types/database'

const MISSING_MIGRATION_HINT =
  'Participant reconciliation database tables or RPCs are not yet deployed in this environment.'

function isMissingMigrationError(message: string): boolean {
  const lower = (message || '').toLowerCase()
  return (
    lower.includes('could not find the function') ||
    lower.includes('does not exist') ||
    lower.includes('pgrst202') ||
    lower.includes('pgrst205')
  )
}

export function normalizeParticipantName(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokenizeName(name: string): string[] {
  const norm = normalizeParticipantName(name)
  if (!norm) return []
  return norm.split(' ').filter((t) => t.length > 0)
}

export function phoneticNormalizeToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/ck/g, 'k')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/y/g, 'i')
    .replace(/z/g, 's')
}

export function computeLevenshteinDistance(a: string, b: string): number {
  const lenA = a.length
  const lenB = b.length
  if (lenA === 0) return lenB
  if (lenB === 0) return lenA

  const prev: number[] = Array.from({ length: lenB + 1 }, (_, i) => i)
  const curr: number[] = Array.from({ length: lenB + 1 }, () => 0)

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= lenB; j++) {
      prev[j] = curr[j]
    }
  }
  return prev[lenB]
}

export function computeLevenshteinSimilarity(a: string, b: string): number {
  const normA = normalizeParticipantName(a)
  const normB = normalizeParticipantName(b)
  if (!normA && !normB) return 1
  if (!normA || !normB) return 0
  if (normA === normB) return 1
  const maxLen = Math.max(normA.length, normB.length)
  return Math.max(0, 1 - computeLevenshteinDistance(normA, normB) / maxLen)
}

export function computeTokenSimilarity(nameA: string, nameB: string): {
  exactSubsetMatch: boolean
  matchedTokens: number
  totalUniqueTokens: number
  tokenOverlapRatio: number
  fuzzyTokenRatio: number
  phoneticOverlapRatio: number
} {
  const tokensA = Array.from(new Set(tokenizeName(nameA)))
  const tokensB = Array.from(new Set(tokenizeName(nameB)))

  if (tokensA.length === 0 || tokensB.length === 0) {
    return {
      exactSubsetMatch: false,
      matchedTokens: 0,
      totalUniqueTokens: 0,
      tokenOverlapRatio: 0,
      fuzzyTokenRatio: 0,
      phoneticOverlapRatio: 0
    }
  }

  const shorter = tokensA.length <= tokensB.length ? tokensA : tokensB
  const longer = tokensA.length <= tokensB.length ? tokensB : tokensA

  let exactMatched = 0
  let fuzzyScoreSum = 0
  let phoneticMatched = 0

  const longerPhonetic = longer.map(phoneticNormalizeToken)

  for (const tok of shorter) {
    if (longer.includes(tok)) {
      exactMatched++
      fuzzyScoreSum += 1
      phoneticMatched++
      continue
    }

    const pTok = phoneticNormalizeToken(tok)
    if (longerPhonetic.includes(pTok)) {
      phoneticMatched++
    }

    let bestTokSim = 0
    for (const candidate of longer) {
      const sim = computeLevenshteinSimilarity(tok, candidate)
      if (sim > bestTokSim) bestTokSim = sim
    }
    if (bestTokSim >= 0.72) {
      fuzzyScoreSum += bestTokSim
    }
  }

  const unionSet = new Set([...tokensA, ...tokensB])
  const exactSubsetMatch = shorter.length >= 2 && exactMatched === shorter.length

  return {
    exactSubsetMatch,
    matchedTokens: exactMatched,
    totalUniqueTokens: unionSet.size,
    tokenOverlapRatio: exactMatched / shorter.length,
    fuzzyTokenRatio: fuzzyScoreSum / shorter.length,
    phoneticOverlapRatio: phoneticMatched / shorter.length
  }
}

export function normalizeContactPhone(phone?: string | null): string {
  const raw = (phone || '').trim()
  if (!raw) return ''
  const digits = raw.replace(/[^0-9]/g, '')
  if (digits.length === 11 && digits.startsWith('0')) {
    return `234${digits.slice(1)}`
  }
  return digits
}

export function maskPhone(phone?: string | null): string | null {
  const clean = (phone || '').trim()
  if (!clean) return null
  if (clean.length <= 4) return '••••'
  return `${clean.slice(0, 3)}${'•'.repeat(Math.max(3, clean.length - 5))}${clean.slice(-2)}`
}

export function maskEmail(email?: string | null): string | null {
  const clean = (email || '').trim().toLowerCase()
  if (!clean || !clean.includes('@')) return null
  const [local, domain] = clean.split('@')
  if (local.length <= 2) return `${local[0] || '*'}••@${domain}`
  return `${local.slice(0, 2)}•••@${domain}`
}

export function toSqlParticipantRef(
  item: ParticipantIdentitySummary | ParticipantRef
): Record<string, any> {
  if (item.kind === 'member') {
    return {
      kind: 'member',
      memberId: item.memberId || null
    }
  }
  const refAsRef = item as ParticipantRef
  const resolvedUnitId =
    'homeUnitId' in item
      ? item.homeUnitId || null
      : refAsRef.unitId ?? refAsRef.invitingUnitId ?? null
  const firstVisitorId =
    'visitorIds' in item && item.visitorIds && item.visitorIds.length > 0
      ? item.visitorIds[0]
      : 'visitorRecordId' in item
      ? refAsRef.visitorRecordId || null
      : null

  return {
    kind: 'visitor',
    fullName: (item.fullName || '').trim(),
    unitId: resolvedUnitId,
    visitorRecordId: firstVisitorId
  }
}

export function buildCandidateFingerprint(
  refs: Array<ParticipantIdentitySummary | ParticipantRef>
): string {
  const keys = refs.map((ref) => {
    if (ref.kind === 'member') {
      return `m:${String(ref.memberId || '').toLowerCase()}`
    }
    const refAsRef = ref as ParticipantRef
    const unitVal =
      'homeUnitId' in ref
        ? ref.homeUnitId
        : refAsRef.unitId ?? refAsRef.invitingUnitId ?? null
    return `v:${(ref.fullName || '').trim().toLowerCase()}:${
      unitVal ? String(unitVal).toLowerCase() : 'none'
    }`
  })
  return [...keys].sort((a, b) => a.localeCompare(b)).join('|')
}

export interface BuildParticipantSummariesParams {
  members: MemberRecord[]
  attendanceRecords: AttendanceRecord[]
  sessionVisitors: SessionVisitor[]
  sessions: ActivitySession[]
  units: StakeUnit[]
  reports?: GatheringPlaceMonthlyReport[]
  canViewVerifiedContact?: boolean
}

export function buildParticipantIdentitySummaries(
  params: BuildParticipantSummariesParams
): ParticipantIdentitySummary[] {
  const {
    members,
    attendanceRecords,
    sessionVisitors,
    sessions,
    units,
    reports = [],
    canViewVerifiedContact = false
  } = params

  const unitMap = new Map(units.map((u) => [u.id, u.unitName]))
  const sessionMap = new Map(sessions.map((s) => [s.id, s]))

  const reportAppearancesByMember = new Map<string, number>()
  const reportAppearancesByName = new Map<string, number>()
  reports
    .filter((r) => r.status !== 'withdrawn')
    .forEach((r) => {
      ;(r.items || []).forEach((item) => {
        if (item.memberId) {
          reportAppearancesByMember.set(
            item.memberId,
            (reportAppearancesByMember.get(item.memberId) || 0) + 1
          )
        } else {
          const nk = normalizeParticipantName(item.attendeeName)
          reportAppearancesByName.set(nk, (reportAppearancesByName.get(nk) || 0) + 1)
        }
      })
    })

  interface Accumulator {
    summary: ParticipantIdentitySummary
    distinctSessionIds: Set<string>
    activitiesSet: Set<string>
    classesSet: Set<string>
    monthCounts: Map<string, number>
  }

  const accMap = new Map<string, Accumulator>()

  // 1. Registered active non-merged member records
  members
    .filter((m) => !m.isMerged)
    .forEach((m) => {
      const key = `member:${m.id}`
      accMap.set(key, {
        summary: {
          key,
          kind: 'member',
          memberId: m.id,
          fullName: m.fullName,
          preferredName: m.preferredName || null,
          homeUnitId: m.homeUnitId,
          homeUnitName: m.homeUnitName || unitMap.get(m.homeUnitId) || 'Unassigned Unit',
          membershipClassification: m.membershipClassification || 'member',
          gender: m.gender || null,
          memberNumber: m.memberNumber || null,
          verifiedPhone: canViewVerifiedContact ? m.phoneNumber || null : null,
          verifiedEmail: canViewVerifiedContact ? m.email || null : null,
          verifiedPhoneMasked: maskPhone(m.phoneNumber),
          verifiedEmailMasked: maskEmail(m.email),
          isActive: m.isActive,
          isMerged: Boolean(m.isMerged),
          mergedIntoMemberId: m.mergedIntoMemberId || null,
          mergedAt: m.mergedAt || null,
          totalAttendanceRecords: 0,
          distinctSessionsAttended: 0,
          voidedAttendanceRecords: 0,
          activitiesAttended: [],
          classesAttended: [],
          attendanceByMonth: [],
          firstAttendedAt: null,
          lastAttendedAt: null,
          recentSessions: [],
          reportAppearancesCount: reportAppearancesByMember.get(m.id) || 0,
          createdAt: m.createdAt
        },
        distinctSessionIds: new Set<string>(),
        activitiesSet: new Set<string>(),
        classesSet: new Set<string>(),
        monthCounts: new Map<string, number>()
      })
    })

  // 2. Member attendance records
  attendanceRecords.forEach((ar) => {
    if (!ar.memberId) return
    const key = `member:${ar.memberId}`
    const acc = accMap.get(key)
    if (!acc) return

    const session = sessionMap.get(ar.sessionId)
    if (ar.isVoided) {
      acc.summary.voidedAttendanceRecords += 1
    } else {
      acc.summary.totalAttendanceRecords += 1
      acc.distinctSessionIds.add(ar.sessionId)
    }

    const sessionDate = session?.sessionDate || ar.checkInTime?.slice(0, 10) || ''
    const activityTitle = session?.activityTitle || session?.sessionTitle || 'Gathering Place'

    if (!ar.isVoided) {
      acc.activitiesSet.add(activityTitle)
      ;[ar.selectedClass, ...(ar.additionalClasses || [])]
        .filter((c): c is string => Boolean(c && c.trim()))
        .forEach((c) => acc.classesSet.add(c.trim()))

      if (sessionDate && sessionDate.length >= 7) {
        const mKey = sessionDate.slice(0, 7)
        acc.monthCounts.set(mKey, (acc.monthCounts.get(mKey) || 0) + 1)
      }
      if (sessionDate) {
        if (!acc.summary.firstAttendedAt || sessionDate < acc.summary.firstAttendedAt) {
          acc.summary.firstAttendedAt = sessionDate
        }
        if (!acc.summary.lastAttendedAt || sessionDate > acc.summary.lastAttendedAt) {
          acc.summary.lastAttendedAt = sessionDate
        }
      }
    }

    acc.summary.recentSessions.push({
      sessionId: ar.sessionId,
      sessionTitle: session?.sessionTitle || 'Session',
      sessionDate,
      activityId: session?.activityId || null,
      activityTitle,
      selectedClass: ar.selectedClass || null,
      additionalClasses: ar.additionalClasses || null,
      unitId: ar.unitId || acc.summary.homeUnitId,
      unitName: ar.unitName || (ar.unitId ? unitMap.get(ar.unitId) : acc.summary.homeUnitName) || null,
      isVoided: Boolean(ar.isVoided),
      sourceType: 'member'
    })
  })

  // 3. Unmerged Session Visitors (grouped by normalized name + inviting unit)
  sessionVisitors
    .filter((sv) => !sv.mergedIntoMemberId)
    .forEach((sv) => {
      const normName = sv.fullName.trim().toLowerCase()
      const unitKey = sv.invitingUnitId || 'none'
      const key = `visitor:${normName}::${unitKey}`
      let acc = accMap.get(key)
      if (!acc) {
        acc = {
          summary: {
            key,
            kind: 'visitor',
            memberId: null,
            visitorIds: [],
            fullName: sv.fullName.trim(),
            preferredName: null,
            homeUnitId: sv.invitingUnitId || null,
            homeUnitName: sv.invitingUnitId
              ? sv.invitingUnitName || unitMap.get(sv.invitingUnitId) || 'Unit Visitor'
              : 'Stake Visitor',
            membershipClassification: sv.isChurchMember ? 'member' : 'visitor',
            gender: null,
            memberNumber: null,
            verifiedPhone: canViewVerifiedContact ? sv.contactPhone || null : null,
            verifiedEmail: null,
            verifiedPhoneMasked: maskPhone(sv.contactPhone),
            verifiedEmailMasked: null,
            isActive: true,
            isMerged: false,
            mergedIntoMemberId: null,
            mergedAt: null,
            totalAttendanceRecords: 0,
            distinctSessionsAttended: 0,
            voidedAttendanceRecords: 0,
            activitiesAttended: [],
            classesAttended: [],
            attendanceByMonth: [],
            firstAttendedAt: null,
            lastAttendedAt: null,
            recentSessions: [],
            reportAppearancesCount:
              reportAppearancesByName.get(normalizeParticipantName(sv.fullName)) || 0,
            createdAt: sv.createdAt
          },
          distinctSessionIds: new Set<string>(),
          activitiesSet: new Set<string>(),
          classesSet: new Set<string>(),
          monthCounts: new Map<string, number>()
        }
        accMap.set(key, acc)
      }

      if (!acc.summary.visitorIds!.includes(sv.id)) {
        acc.summary.visitorIds!.push(sv.id)
      }

      if (!acc.summary.verifiedPhoneMasked && sv.contactPhone) {
        acc.summary.verifiedPhoneMasked = maskPhone(sv.contactPhone)
        if (canViewVerifiedContact) {
          acc.summary.verifiedPhone = sv.contactPhone
        }
      }

      const session = sessionMap.get(sv.sessionId)
      const sessionDate = session?.sessionDate || sv.createdAt?.slice(0, 10) || ''
      const activityTitle = session?.activityTitle || session?.sessionTitle || 'Gathering Place'

      if (sv.isVoided) {
        acc.summary.voidedAttendanceRecords += 1
      } else {
        acc.summary.totalAttendanceRecords += 1
        acc.distinctSessionIds.add(sv.sessionId)
        acc.activitiesSet.add(activityTitle)
        if (sv.selectedClass && sv.selectedClass.trim()) {
          acc.classesSet.add(sv.selectedClass.trim())
        }
        if (sessionDate && sessionDate.length >= 7) {
          const mKey = sessionDate.slice(0, 7)
          acc.monthCounts.set(mKey, (acc.monthCounts.get(mKey) || 0) + 1)
        }
        if (sessionDate) {
          if (!acc.summary.firstAttendedAt || sessionDate < acc.summary.firstAttendedAt) {
            acc.summary.firstAttendedAt = sessionDate
          }
          if (!acc.summary.lastAttendedAt || sessionDate > acc.summary.lastAttendedAt) {
            acc.summary.lastAttendedAt = sessionDate
          }
        }
      }

      acc.summary.recentSessions.push({
        sessionId: sv.sessionId,
        sessionTitle: session?.sessionTitle || 'Session',
        sessionDate,
        activityId: session?.activityId || null,
        activityTitle,
        selectedClass: sv.selectedClass || null,
        additionalClasses: null,
        unitId: sv.invitingUnitId || null,
        unitName:
          (sv.invitingUnitId ? sv.invitingUnitName || unitMap.get(sv.invitingUnitId) : null) ||
          'Visitor',
        isVoided: Boolean(sv.isVoided),
        sourceType: 'visitor'
      })
    })

  // Finalize arrays
  return Array.from(accMap.values())
    .map((acc) => {
      acc.summary.distinctSessionsAttended = acc.distinctSessionIds.size
      acc.summary.activitiesAttended = Array.from(acc.activitiesSet).sort()
      acc.summary.classesAttended = Array.from(acc.classesSet).sort()
      acc.summary.attendanceByMonth = Array.from(acc.monthCounts.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([monthKey, count]) => ({
          monthKey,
          label: monthKey,
          count
        }))
      acc.summary.recentSessions.sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))
      return acc.summary
    })
    .filter((s) => !(s.kind === 'visitor' && s.totalAttendanceRecords === 0 && s.voidedAttendanceRecords > 0))
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
}

export interface DetectDuplicateParticipantsParams {
  participants: ParticipantIdentitySummary[]
  dismissedFingerprints?: Set<string>
  existingCases?: DuplicateCaseRecord[]
  unitScopeIds?: string[] | null
  minimumConfidenceScore?: number
}

export function detectDuplicateParticipants(
  params: DetectDuplicateParticipantsParams
): DuplicateSuggestion[] {
  const {
    participants,
    dismissedFingerprints = new Set<string>(),
    existingCases = [],
    unitScopeIds = null,
    minimumConfidenceScore = 55
  } = params

  // Fail-closed unit scoping: unassigned unit leader sees zero suggestions
  if (Array.isArray(unitScopeIds) && unitScopeIds.length === 0) {
    return []
  }

  const eligible = participants.filter((p) => {
    if (p.isMerged) return false
    if (Array.isArray(unitScopeIds) && unitScopeIds.length > 0) {
      return Boolean(p.homeUnitId && unitScopeIds.includes(p.homeUnitId))
    }
    return true
  })

  const caseByFingerprint = new Map<string, DuplicateCaseRecord>()
  const dismissedFpSet = new Set<string>(dismissedFingerprints)
  existingCases.forEach((c) => {
    caseByFingerprint.set(c.candidateFingerprint, c)
    if (c.status === 'dismissed') {
      dismissedFpSet.add(c.candidateFingerprint)
    }
  })

  const suggestions: DuplicateSuggestion[] = []

  for (let i = 0; i < eligible.length; i++) {
    const a = eligible[i]
    for (let j = i + 1; j < eligible.length; j++) {
      const b = eligible[j]

      const fingerprint = buildCandidateFingerprint([a, b])
      if (dismissedFpSet.has(fingerprint)) continue

      const existingCase = caseByFingerprint.get(fingerprint) || null
      if (existingCase && existingCase.status === 'merged') continue

      const reasons: DuplicateMatchReason[] = []
      let score = 0
      let identitySignalWeight = 0

      // 1. Name comparison (rearranged tokens, partial middle name match, fuzzy spelling)
      const normA = normalizeParticipantName(a.fullName)
      const normB = normalizeParticipantName(b.fullName)
      const tokenSim = computeTokenSimilarity(a.fullName, b.fullName)
      const levSim = computeLevenshteinSimilarity(a.fullName, b.fullName)

      if (normA && normA === normB) {
        score += 62
        identitySignalWeight += 62
        reasons.push({
          code: 'EXACT_NAME_MATCH',
          label: 'Identical normalized full name',
          weight: 62,
          detail: `"${a.fullName}" and "${b.fullName}" match exactly after normalization.`
        })
      } else if (tokenSim.exactSubsetMatch) {
        score += 58
        identitySignalWeight += 58
        reasons.push({
          code: 'NAME_TOKEN_REARRANGEMENT',
          label: 'Reordered / partial name tokens match',
          weight: 58,
          detail: `All ${tokenSim.matchedTokens} primary name parts in "${a.fullName}" / "${b.fullName}" match in a different order or with an extra name.`
        })
      } else if (tokenSim.fuzzyTokenRatio >= 0.78 || levSim >= 0.74) {
        const w = Math.round(Math.max(tokenSim.fuzzyTokenRatio, levSim) * 52)
        score += w
        identitySignalWeight += w
        reasons.push({
          code: 'NAME_SPELLING_SIMILARITY',
          label: 'Likely name spelling variation or transposition',
          weight: w,
          detail: `High name similarity (${Math.round(Math.max(tokenSim.fuzzyTokenRatio, levSim) * 100)}%).`
        })
      } else if (tokenSim.phoneticOverlapRatio >= 0.75 && tokenSim.matchedTokens >= 1) {
        score += 42
        identitySignalWeight += 42
        reasons.push({
          code: 'NAME_PHONETIC_MATCH',
          label: 'Phonetic / regional spelling similarity',
          weight: 42,
          detail: `Names share phonetic components between "${a.fullName}" and "${b.fullName}".`
        })
      }

      // Preferred name cross-match
      if (a.preferredName && b.fullName) {
        const prefSim = computeLevenshteinSimilarity(a.preferredName, b.fullName)
        if (prefSim >= 0.8) {
          score += 22
          identitySignalWeight += 22
          reasons.push({
            code: 'PREFERRED_NAME_MATCH',
            label: 'Preferred name matches alternate record',
            weight: 22
          })
        }
      }

      // 2. Contact / verified identity match (without exposing PII unless authorized)
      const phoneA = normalizeContactPhone(a.verifiedPhone)
      const phoneB = normalizeContactPhone(b.verifiedPhone)
      if (phoneA && phoneB && phoneA === phoneB) {
        score += 36
        identitySignalWeight += 36
        reasons.push({
          code: 'VERIFIED_PHONE_MATCH',
          label: 'Matching phone contact identifier',
          weight: 36
        })
      }

      const emailA = (a.verifiedEmail || '').trim().toLowerCase()
      const emailB = (b.verifiedEmail || '').trim().toLowerCase()
      if (emailA && emailB && emailA === emailB) {
        score += 36
        identitySignalWeight += 36
        reasons.push({
          code: 'VERIFIED_EMAIL_MATCH',
          label: 'Matching email identifier',
          weight: 36
        })
      }

      // Guardrail: never suggest completely unrelated names solely from class/unit
      if (identitySignalWeight < 35) continue

      // 3. Class & activity participation overlap
      const classesA = new Set(a.classesAttended.map((c) => c.toLowerCase()))
      const sharedClasses = b.classesAttended.filter((c) => classesA.has(c.toLowerCase()))
      if (sharedClasses.length > 0) {
        score += 12
        reasons.push({
          code: 'SHARED_CLASS_OVERLAP',
          label: `Shared class participation (${sharedClasses.join(', ')})`,
          weight: 12
        })
      }

      const actsA = new Set(a.activitiesAttended.map((act) => act.toLowerCase()))
      const sharedActs = b.activitiesAttended.filter((act) => actsA.has(act.toLowerCase()))
      if (sharedActs.length > 0) {
        score += 8
        reasons.push({
          code: 'SHARED_ACTIVITY_OVERLAP',
          label: `Shared activity history (${sharedActs[0]})`,
          weight: 8
        })
      }

      // 4. Unit & classification signals
      if (a.homeUnitId && b.homeUnitId && a.homeUnitId === b.homeUnitId) {
        score += 8
        reasons.push({
          code: 'SAME_UNIT_MATCH',
          label: `Same unit (${a.homeUnitName || 'Ward/Branch'})`,
          weight: 8
        })
      } else if (a.homeUnitId && b.homeUnitId && a.homeUnitId !== b.homeUnitId) {
        score += 6
        reasons.push({
          code: 'DIFFERENT_UNIT_CONTEXT',
          label: `Recorded across different units (${a.homeUnitName} vs ${b.homeUnitName})`,
          weight: 6
        })
      }

      if (
        a.membershipClassification !== b.membershipClassification ||
        a.kind !== b.kind
      ) {
        score += 8
        reasons.push({
          code: 'MEMBER_VISITOR_PAIR',
          label: 'Member vs. Visitor classification pair',
          weight: 8
        })
      }

      // 5. Attendance session pattern (complementary or overlapping)
      const sessA = new Set(
        a.recentSessions.filter((s) => !s.isVoided).map((s) => s.sessionId)
      )
      const activeSessB = b.recentSessions.filter((s) => !s.isVoided).map((s) => s.sessionId)
      const overlappingCount = activeSessB.filter((sid) => sessA.has(sid)).length
      const combinedDistinct = new Set([...Array.from(sessA), ...activeSessB]).size

      if (sessA.size > 0 && activeSessB.length > 0) {
        if (overlappingCount === 0) {
          score += 7
          reasons.push({
            code: 'COMPLEMENTARY_ATTENDANCE_TIMELINE',
            label: 'Complementary attendance across different sessions',
            weight: 7
          })
        } else {
          reasons.push({
            code: 'SAME_SESSION_OVERLAP',
            label: `${overlappingCount} overlapping session check-in(s) require consolidation`,
            weight: 0
          })
        }
      }

      const cappedScore = Math.min(99, Math.round(score))
      if (cappedScore < minimumConfidenceScore) continue

      const confidenceLevel: DuplicateConfidenceLevel =
        cappedScore >= 82 ? 'high' : cappedScore >= 68 ? 'medium' : 'low'

      const unitIds = Array.from(
        new Set([a.homeUnitId, b.homeUnitId].filter((u): u is string => Boolean(u)))
      )
      const unitNames = Array.from(
        new Set([a.homeUnitName, b.homeUnitName].filter((u): u is string => Boolean(u)))
      )

      suggestions.push({
        fingerprint,
        source: existingCase?.source || 'system_suggested',
        isSuggestionOnly: true,
        confidenceScore: cappedScore,
        confidenceLevel,
        reasons: reasons.sort((x, y) => y.weight - x.weight),
        participants: [a, b],
        unitIds,
        unitNames,
        combinedDistinctSessionsEstimate: combinedDistinct,
        overlappingSessionsCount: overlappingCount,
        existingCase
      })
    }
  }

  return suggestions.sort((a, b) => b.confidenceScore - a.confidenceScore)
}

export function computeLocalMergePreview(
  surviving: ParticipantIdentitySummary,
  duplicates: ParticipantIdentitySummary[],
  reports: GatheringPlaceMonthlyReport[] = []
): MergeReconciliationPreview {
  const allParticipants = [surviving, ...duplicates]

  interface SessionBucket {
    sessionId: string
    sessionTitle: string
    sessionDate: string
    activityTitle: string
    hasSurvActive: boolean
    hasDupActive: boolean
    hasVoided: boolean
    classes: Set<string>
  }

  const sessionMap = new Map<string, SessionBucket>()

  const pushAppearance = (
    item: ParticipantIdentitySummary['recentSessions'][number],
    isSurv: boolean
  ) => {
    let entry = sessionMap.get(item.sessionId)
    if (!entry) {
      entry = {
        sessionId: item.sessionId,
        sessionTitle: item.sessionTitle,
        sessionDate: item.sessionDate,
        activityTitle: item.activityTitle,
        hasSurvActive: false,
        hasDupActive: false,
        hasVoided: false,
        classes: new Set<string>()
      }
      sessionMap.set(item.sessionId, entry)
    }

    if (item.isVoided) {
      entry.hasVoided = true
    } else {
      if (isSurv) entry.hasSurvActive = true
      else entry.hasDupActive = true
      if (item.selectedClass && item.selectedClass.trim()) {
        entry.classes.add(item.selectedClass.trim())
      }
      ;(item.additionalClasses || [])
        .filter((c): c is string => Boolean(c && c.trim()))
        .forEach((c) => entry.classes.add(c.trim()))
    }
  }

  surviving.recentSessions.forEach((s) => pushAppearance(s, true))
  duplicates.forEach((dup) => dup.recentSessions.forEach((s) => pushAppearance(s, false)))

  let survivingCurrentVisits = 0
  let duplicateCurrentVisits = 0
  let overlappingSessionsCount = 0
  let sameSessionDeduplicatedCount = 0
  let multiclassConsolidatedCount = 0
  let validTransferredVisitsCount = 0
  let voidedUntouchedCount = 0
  let projectedDistinctVisits = 0
  const projectedClassesSet = new Set<string>()
  const monthlyPeriods = new Set<string>()
  const sessionRows: SessionReconciliationPreviewRow[] = []

  sessionMap.forEach((entry) => {
    let outcome: SessionReconciliationPreviewRow['reconciliationOutcome'] = 'voided_preserved'

    if (entry.hasSurvActive && entry.hasDupActive) {
      survivingCurrentVisits++
      duplicateCurrentVisits++
      overlappingSessionsCount++
      projectedDistinctVisits++
      if (entry.classes.size > 1) {
        multiclassConsolidatedCount++
        outcome = 'merge_multiclass_session'
      } else {
        sameSessionDeduplicatedCount++
        outcome = 'deduplicate_same_session'
      }
    } else if (entry.hasSurvActive) {
      survivingCurrentVisits++
      projectedDistinctVisits++
      outcome = 'retain_survivor'
    } else if (entry.hasDupActive) {
      duplicateCurrentVisits++
      validTransferredVisitsCount++
      projectedDistinctVisits++
      outcome = 'transfer_to_survivor'
    } else {
      voidedUntouchedCount++
      outcome = 'voided_preserved'
    }

    if (entry.hasSurvActive || entry.hasDupActive) {
      if (entry.sessionDate && entry.sessionDate.length >= 7) {
        monthlyPeriods.add(entry.sessionDate.slice(0, 7))
      }
      entry.classes.forEach((c) => projectedClassesSet.add(c))
    }

    sessionRows.push({
      sessionId: entry.sessionId,
      sessionTitle: entry.sessionTitle,
      sessionDate: entry.sessionDate,
      activityTitle: entry.activityTitle,
      hasSurvivingRecord: entry.hasSurvActive,
      hasDuplicateRecord: entry.hasDupActive,
      hasVoidedRecord: entry.hasVoided,
      classesInSession: Array.from(entry.classes),
      reconciliationOutcome: outcome
    })
  })

  sessionRows.sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))

  const allUnitIds = new Set(
    allParticipants.map((p) => p.homeUnitId).filter((id): id is string => Boolean(id))
  )

  const affectedApprovedReports = reports
    .filter((r) => {
      if (r.status !== 'approved') return false
      const periodKey = `${r.reportingYear}-${String(r.reportingMonth).padStart(2, '0')}`
      if (!monthlyPeriods.has(periodKey)) return false
      if (allUnitIds.size === 0) return true
      return (r.unitIds || []).some((uid) => allUnitIds.has(uid))
    })
    .map((r) => ({
      reportId: r.id,
      reportTitle: r.reportTitle,
      reportingYear: r.reportingYear,
      reportingMonth: r.reportingMonth,
      version: r.version
    }))

  return {
    participants: allParticipants.map((p) => ({
      kind: p.kind,
      id: p.memberId || null,
      fullName: p.fullName,
      preferredName: p.preferredName || null,
      homeUnitId: p.homeUnitId || null,
      homeUnitName: p.homeUnitName || null,
      membershipClassification: p.membershipClassification,
      memberNumber: p.memberNumber || null,
      gender: p.gender || null,
      verifiedPhoneMasked: p.verifiedPhoneMasked || null,
      verifiedEmailMasked: p.verifiedEmailMasked || null,
      verifiedPhone: p.verifiedPhone || null,
      verifiedEmail: p.verifiedEmail || null,
      isActive: p.isActive,
      isMerged: Boolean(p.isMerged)
    })),
    sessions: sessionRows,
    affectedApprovedReports,
    summary: {
      survivingCurrentVisits,
      duplicateCurrentVisits,
      overlappingSessionsCount,
      sameSessionDeduplicatedCount,
      multiclassConsolidatedCount,
      validTransferredVisitsCount,
      voidedUntouchedCount,
      projectedDistinctVisits,
      projectedClasses: Array.from(projectedClassesSet).sort()
    }
  }
}

export const participantDuplicateService = {
  normalizeParticipantName,
  tokenizeName,
  computeLevenshteinSimilarity,
  computeTokenSimilarity,
  buildCandidateFingerprint,
  toSqlParticipantRef,
  maskPhone,
  maskEmail,
  buildParticipantIdentitySummaries,
  detectDuplicateParticipants,
  computeLocalMergePreview,

  /**
   * Fetches scoped members, attendance records (including voided for safe preview),
   * session visitors, and sessions to build participant comparison profiles.
   */
  async fetchReconciliationDataset(params: {
    unitScopeIds: string[] | null
    canViewVerifiedContact?: boolean
    units: StakeUnit[]
  }): Promise<ParticipantIdentitySummary[]> {
    const { unitScopeIds, canViewVerifiedContact = false, units } = params

    if (Array.isArray(unitScopeIds) && unitScopeIds.length === 0) {
      return []
    }

    let membersQuery = supabase
      .from('members')
      .select('*, stake_units(unit_name)')
      .order('full_name', { ascending: true })

    if (Array.isArray(unitScopeIds) && unitScopeIds.length > 0) {
      membersQuery = membersQuery.in('home_unit_id', unitScopeIds)
    }

    let sessionsQuery = supabase
      .from('activity_sessions')
      .select('id, activity_id, session_title, session_date, start_time, scheduled_end_time, status, activities(title, category)')
      .order('session_date', { ascending: false })
      .limit(500)

    let attQuery = supabase
      .from('attendance_records')
      .select('id, session_id, member_id, recorded_unit_id, selected_class, additional_classes, check_in_time, is_voided, void_reason, correction_id, is_manual_adjustment')

    if (Array.isArray(unitScopeIds) && unitScopeIds.length > 0) {
      attQuery = attQuery.in('recorded_unit_id', unitScopeIds)
    }

    let visQuery = supabase
      .from('session_visitors')
      .select('id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, selected_class, is_voided, merged_into_member_id, merged_at, merge_event_id, created_at')

    if (Array.isArray(unitScopeIds) && unitScopeIds.length > 0) {
      visQuery = visQuery.in('inviting_unit_id', unitScopeIds)
    }

    const [membersRes, sessionsRes, rawAttRes, rawVisRes] = await Promise.all([
      membersQuery,
      sessionsQuery,
      attQuery,
      visQuery
    ])

    if (membersRes.error) {
      throw new Error(`Failed to fetch participant members: ${membersRes.error.message}`)
    }

    let attData = rawAttRes.data as any[] | null
    if (
      rawAttRes.error &&
      rawAttRes.error.message.toLowerCase().includes('additional_classes')
    ) {
      let fallbackAtt = supabase
        .from('attendance_records')
        .select('id, session_id, member_id, recorded_unit_id, selected_class, check_in_time, is_voided, void_reason, correction_id, is_manual_adjustment')
      if (Array.isArray(unitScopeIds) && unitScopeIds.length > 0) {
        fallbackAtt = fallbackAtt.in('recorded_unit_id', unitScopeIds)
      }
      const ret = await fallbackAtt
      attData = ret.data as any[] | null
    }

    let visData = rawVisRes.data as any[] | null
    if (
      rawVisRes.error &&
      rawVisRes.error.message.toLowerCase().includes('merged_into_member_id')
    ) {
      let fallbackVis = supabase
        .from('session_visitors')
        .select('id, session_id, full_name, contact_phone, is_church_member, inviting_unit_id, selected_class, is_voided, created_at')
      if (Array.isArray(unitScopeIds) && unitScopeIds.length > 0) {
        fallbackVis = fallbackVis.in('inviting_unit_id', unitScopeIds)
      }
      const ret = await fallbackVis
      visData = ret.data as any[] | null
    }

    const members: MemberRecord[] = (membersRes.data || []).map((m: any) => ({
      id: m.id,
      memberNumber: m.member_number,
      fullName: m.full_name,
      preferredName: m.preferred_name,
      gender: m.gender,
      phoneNumber: canViewVerifiedContact ? m.phone_number : null,
      email: canViewVerifiedContact ? m.email : null,
      homeUnitId: m.home_unit_id,
      homeUnitName: m.stake_units?.unit_name,
      membershipClassification: m.membership_classification || 'member',
      isActive: m.is_active,
      isMerged: Boolean(m.is_merged),
      mergedIntoMemberId: m.merged_into_member_id || null,
      createdAt: m.created_at
    }))

    const sessions: ActivitySession[] = (sessionsRes.data || []).map((s: any) => ({
      id: s.id,
      activityId: s.activity_id,
      activityTitle: s.activities?.title || s.session_title,
      activityCategory: s.activities?.category,
      sessionTitle: s.session_title,
      sessionDate: s.session_date,
      startTime: s.start_time,
      scheduledEndTime: s.scheduled_end_time,
      status: s.status,
      maxTerminals: 1,
      timezone: 'Africa/Lagos',
      visitorRegistrationEnabled: true,
      createdAt: s.session_date
    }))

    const attendanceRecords: AttendanceRecord[] = (attData || []).map((a: any) => ({
      id: a.id,
      sessionId: a.session_id,
      memberId: a.member_id,
      attendeeName: 'Member',
      isNonMember: false,
      unitId: a.recorded_unit_id,
      selectedClass: a.selected_class,
      additionalClasses: Array.isArray(a.additional_classes) ? a.additional_classes : null,
      checkInTime: a.check_in_time,
      isVoided: Boolean(a.is_voided),
      voidReason: a.void_reason,
      correctionId: a.correction_id,
      isManualAdjustment: Boolean(a.is_manual_adjustment)
    }))

    const sessionVisitors: SessionVisitor[] = (visData || []).map((v: any) => ({
      id: v.id,
      sessionId: v.session_id,
      fullName: v.full_name,
      contactPhone: canViewVerifiedContact ? v.contact_phone : null,
      isChurchMember: Boolean(v.is_church_member),
      invitingUnitId: v.inviting_unit_id,
      selectedClass: v.selected_class,
      isVoided: Boolean(v.is_voided),
      mergedIntoMemberId: v.merged_into_member_id || null,
      mergedAt: v.merged_at || null,
      mergeEventId: v.merge_event_id || null,
      createdAt: v.created_at
    }))

    return buildParticipantIdentitySummaries({
      members,
      attendanceRecords,
      sessionVisitors,
      sessions,
      units,
      canViewVerifiedContact
    })
  },

  async listDuplicateCases(): Promise<DuplicateCaseRecord[]> {
    const { data, error } = await supabase
      .from('participant_duplicate_cases')
      .select('*')
      .order('updated_at', { ascending: false })

    if (error) {
      if (isMissingMigrationError(error.message)) return []
      throw new Error(`Failed to load duplicate cases: ${error.message}`)
    }

    return (data || []).map((c: any) => ({
      id: c.id,
      source: c.source,
      status: c.status,
      confidenceScore: c.confidence_score !== null ? Number(c.confidence_score) : null,
      confidenceLevel: c.confidence_level || null,
      matchReasons: c.match_reasons || [],
      candidateFingerprint: c.candidate_fingerprint,
      participantRefs: c.participant_refs || [],
      unitIds: c.unit_ids || [],
      submittedBy: c.submitted_by || null,
      submittedByRole: c.submitted_by_role || null,
      submissionNote: c.submission_note || null,
      dismissedBy: c.dismissed_by || null,
      dismissedAt: c.dismissed_at || null,
      dismissalReason: c.dismissal_reason || null,
      mergeEventId: c.merge_event_id || null,
      createdAt: c.created_at,
      updatedAt: c.updated_at
    }))
  },

  async listMergeEvents(): Promise<ParticipantMergeEventRecord[]> {
    const { data, error } = await supabase
      .from('participant_merge_events')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      if (isMissingMigrationError(error.message)) return []
      throw new Error(`Failed to load merge history: ${error.message}`)
    }

    return (data || []).map((e: any) => ({
      id: e.id,
      duplicateCaseId: e.duplicate_case_id || null,
      source: e.source,
      initiatedBy: e.initiated_by || null,
      executedBy: e.executed_by,
      executedByRole: e.executed_by_role,
      reason: e.reason,
      survivingParticipantType: e.surviving_participant_type,
      survivingMemberId: e.surviving_member_id || null,
      survivingSnapshotBefore: e.surviving_snapshot_before || {},
      survivingSnapshotAfter: e.surviving_snapshot_after || {},
      fieldSelections: e.field_selections || {},
      mergedRecordsSnapshot: e.merged_records_snapshot || [],
      attendanceReconciliationSummary: e.attendance_reconciliation_summary || {},
      affectedUnitIds: e.affected_unit_ids || [],
      affectedReportIds: e.affected_report_ids || [],
      status: e.status,
      reversedBy: e.reversed_by || null,
      reversedAt: e.reversed_at || null,
      reversalReason: e.reversal_reason || null,
      createdAt: e.created_at
    }))
  },

  async flagDuplicateCase(params: {
    source: 'system_suggested' | 'user_submitted'
    participants: Array<ParticipantIdentitySummary | ParticipantRef>
    confidenceScore?: number | null
    confidenceLevel?: DuplicateConfidenceLevel | null
    matchReasons?: DuplicateMatchReason[]
    submissionNote?: string | null
  }): Promise<{ caseId: string; status: string; candidateFingerprint: string }> {
    const sqlRefs = params.participants.map(toSqlParticipantRef)
    const { data, error } = await supabase.rpc('rpc_flag_duplicate_participant_case', {
      p_source: params.source,
      p_participant_refs: sqlRefs,
      p_confidence_score: params.confidenceScore ?? null,
      p_confidence_level: params.confidenceLevel ?? null,
      p_match_reasons: params.matchReasons ?? [],
      p_submission_note: params.submissionNote?.trim() || null
    })

    if (error) {
      if (isMissingMigrationError(error.message)) {
        throw new Error(MISSING_MIGRATION_HINT)
      }
      throw new Error(error.message)
    }

    return data as { caseId: string; status: string; candidateFingerprint: string }
  },

  async dismissDuplicateCase(params: {
    caseId?: string | null
    participants?: Array<ParticipantIdentitySummary | ParticipantRef>
    candidateFingerprint?: string | null
    reason: string
  }): Promise<{ success: boolean; caseId: string; status: string }> {
    const cleanReason = params.reason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory reason (minimum 5 characters) is required when dismissing a duplicate suggestion.')
    }

    const sqlRefs = params.participants ? params.participants.map(toSqlParticipantRef) : null
    const { data, error } = await supabase.rpc('rpc_dismiss_duplicate_participant_case', {
      p_case_id: params.caseId || null,
      p_reason: cleanReason,
      p_participant_refs: sqlRefs,
      p_candidate_fingerprint: params.candidateFingerprint || null
    })

    if (error) {
      if (isMissingMigrationError(error.message)) {
        throw new Error(MISSING_MIGRATION_HINT)
      }
      throw new Error(error.message)
    }

    return data as { success: boolean; caseId: string; status: string }
  },

  async previewParticipantMerge(params: {
    surviving: ParticipantIdentitySummary | ParticipantRef
    duplicates: Array<ParticipantIdentitySummary | ParticipantRef>
  }): Promise<MergeReconciliationPreview> {
    const { data, error } = await supabase.rpc('rpc_preview_participant_merge', {
      p_surviving_ref: toSqlParticipantRef(params.surviving),
      p_duplicate_refs: params.duplicates.map(toSqlParticipantRef)
    })

    if (error) {
      if (isMissingMigrationError(error.message)) {
        throw new Error(MISSING_MIGRATION_HINT)
      }
      throw new Error(error.message)
    }

    return data as MergeReconciliationPreview
  },

  async executeParticipantMerge(params: {
    surviving: ParticipantIdentitySummary | ParticipantRef
    duplicates: Array<ParticipantIdentitySummary | ParticipantRef>
    fieldSelections: MergeFieldSelection
    reason: string
    source: 'system_suggested' | 'user_submitted'
    duplicateCaseId?: string | null
    caller?: UserProfile
  }): Promise<MergeExecutionResult> {
    const cleanReason = params.reason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory reconciliation reason (minimum 5 characters) is required.')
    }

    const { data, error } = await supabase.rpc('rpc_execute_participant_merge', {
      p_surviving_ref: toSqlParticipantRef(params.surviving),
      p_duplicate_refs: params.duplicates.map(toSqlParticipantRef),
      p_field_selections: params.fieldSelections,
      p_reason: cleanReason,
      p_source: params.source,
      p_duplicate_case_id: params.duplicateCaseId || null
    })

    if (error) {
      if (isMissingMigrationError(error.message)) {
        throw new Error(MISSING_MIGRATION_HINT)
      }
      throw new Error(error.message)
    }

    return data as MergeExecutionResult
  },

  async reverseParticipantMerge(params: {
    mergeEventId: string
    reason: string
  }): Promise<MergeReversalResult> {
    const cleanReason = params.reason.trim()
    if (cleanReason.length < 5) {
      throw new Error('A mandatory reason (minimum 5 characters) is required to reverse a merge.')
    }

    const { data, error } = await supabase.rpc('rpc_reverse_participant_merge', {
      p_merge_event_id: params.mergeEventId,
      p_reason: cleanReason
    })

    if (error) {
      if (isMissingMigrationError(error.message)) {
        throw new Error(MISSING_MIGRATION_HINT)
      }
      throw new Error(error.message)
    }

    return data as MergeReversalResult
  }
}
