import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { normalizeName, resolveScheduleName, isPlaceholderName } from '@my/app/utils/name-resolver'
import { toDirectoryPerson } from '@my/app/utils/name-resolver-directory'

export type NameResolution =
  | { status: 'matched'; personId: string; displayName: string }
  | { status: 'ambiguous'; candidates: Array<{ personId: string; displayName: string; ecclesia?: string }> }
  | { status: 'typo'; suggestions: Array<{ personId: string; displayName: string; ecclesia?: string }> }
  | { status: 'none' }

const shown = (p: { personId: string; firstName: string; lastName: string; ecclesia?: string; displayName?: string }) => ({
  personId: p.personId,
  displayName: (p.displayName || `${p.firstName} ${p.lastName}`).trim(),
  ...(p.ecclesia ? { ecclesia: p.ecclesia } : {}),
})

/**
 * Match a typed or pasted name to the directory with the existing resolver
 * (`resolveScheduleName`): by last name index, never a scan. A unique exact
 * match is a person; anything else comes back for the editor to resolve.
 */
export async function resolvePersonName(raw: string): Promise<NameResolution> {
  const n = normalizeName(raw)
  if (!n.full || isPlaceholderName(raw)) return { status: 'none' }
  const { items } = await personRepository.searchByName(n.last, n.first ? n.first.slice(0, 1) : undefined)
  const pool = items.map(toDirectoryPerson)
  const m = resolveScheduleName(raw, pool)
  switch (m.status) {
    case 'matched':
      return { status: 'matched', personId: m.person.personId, displayName: shown(m.person).displayName }
    case 'ambiguous':
      return { status: 'ambiguous', candidates: m.candidates.map(shown) }
    case 'typo':
      return { status: 'typo', suggestions: m.suggestions.map((s) => shown(s.person)) }
    default:
      return { status: 'none' }
  }
}
