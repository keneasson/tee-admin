import { auth } from '../auth'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'

/**
 * The signed-in PERSON whose notifications to read. Notifications belong to
 * people, not addresses (owner, 2026-12-01), so this is the person the session
 * chose ("Are you A or B?" included), not the address typed at sign-in. A
 * session from before person ids were stamped falls back to the address's
 * person. null = nobody signed in (or no person behind the address).
 */
export async function sessionPersonId(): Promise<string | null> {
  const session = await auth()
  const user = session?.user as { email?: string | null; personId?: string | null } | undefined
  if (!user?.email) return null
  if (user.personId) return user.personId
  const person = await personRepository.getByEmail(user.email)
  return person?.personId ?? null
}
