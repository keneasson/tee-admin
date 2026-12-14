import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'

/** Roles that read the member version of an email (full names, online links). */
const MEMBER_TIER = new Set(['owner', 'admin', 'recorder', 'rep', 'member'])

/**
 * Which of these addresses belong to someone who reads the MEMBER version of
 * an email (#398). Looked up on the PersonRecord (the one source of truth for
 * people). An address with no person, a guest, or any lookup error is NOT a
 * member: the safe default is the public version.
 *
 * Returns lowercased addresses.
 */
export async function memberRecipients(
  emails: string[],
  lookup: (email: string) => Promise<{ role?: string } | null> = (e) => personRepository.getByEmail(e)
): Promise<Set<string>> {
  const members = new Set<string>()
  const unique = [...new Set(emails.map((e) => e.toLowerCase()))]
  const BATCH = 20
  for (let i = 0; i < unique.length; i += BATCH) {
    await Promise.all(
      unique.slice(i, i + BATCH).map(async (email) => {
        try {
          const person = await lookup(email)
          if (person?.role && MEMBER_TIER.has(person.role)) members.add(email)
        } catch (error) {
          console.error('memberRecipients: lookup failed; sending the public version', error)
        }
      })
    )
  }
  return members
}
