import { mailingListRepository } from '@my/app/provider/dynamodb/repositories/mailing-list-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { ecclesiaIdOf, slugifyEcclesia } from '@my/app/provider/dynamodb/people-index/keys'
import { getDefaultRegion } from '@my/app/config/regions'
import { isSameEcclesia } from '@my/app/utils/ecclesia-name'
import { listEcclesiasCached } from '@/utils/dynamodb/locations'
import { buildListPreferences, isSelfServe } from './preferences'
import { ownerNamesFor, ownerNameOf } from './owners'

/**
 * Every self-serve list offered to this address (scope ladder from the
 * person's ecclesia), plus any list it already has a registry row on, grouped
 * by owner with its registry state (defaultOptIn applied).
 */
export async function loadListPreferences(email: string) {
  const [allLists, person] = await Promise.all([
    mailingListRepository.listAllLists(),
    personRepository.getByEmail(email),
  ])
  let ecclesiaId: string | null = null
  let region: string | null = null
  if (person?.ecclesia) {
    const eccl = (await listEcclesiasCached()).find((e) => isSameEcclesia(e.name, person.ecclesia))
    ecclesiaId = eccl ? ecclesiaIdOf(eccl) : slugifyEcclesia(person.ecclesia)
    region = eccl ? eccl.region || getDefaultRegion(eccl.country, eccl.province) : null
  }
  const offered = await mailingListRepository.getOfferedListsForPerson({ ecclesiaId }, region)
  const candidates = allLists.filter(isSelfServe)
  const registryStatus = new Map<string, 'opt_in' | 'opt_out'>()
  await Promise.all(
    candidates.map(async (l) => {
      const rows = await mailingListRepository.getListSubscriptionsForEmail(l.listId, email)
      if (rows.length > 0) {
        registryStatus.set(l.listId, rows.some((r) => r.status === 'opt_in') ? 'opt_in' : 'opt_out')
      }
    })
  )
  const names = await ownerNamesFor(candidates)
  return buildListPreferences({
    allLists: candidates,
    offeredIds: new Set(offered.map((l) => l.listId)),
    registryStatus,
    ownerName: (l) => ownerNameOf(names, l),
  })
}

