import { mailingListRepository } from '@my/app/provider/dynamodb/repositories/mailing-list-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { ecclesiaIdOf, slugifyEcclesia } from '@my/app/provider/dynamodb/people-index/keys'
import { getDefaultRegion } from '@my/app/config/regions'
import { isSameEcclesia } from '@my/app/utils/ecclesia-name'
import { listEcclesiasCached } from '@/utils/dynamodb/locations'
import { buildListPreferences, isSelfServe } from './preferences'
import { ownerNamesFor, ownerNameOf } from './owners'
import { accessCovers, type ListAccess } from './list-access'
import type { MailingListRecord } from '@my/app/provider/dynamodb/types'

/**
 * The lists to show for one address, for someone with `access` to it:
 *  - `listGroups`: what the person is offered (their ecclesia, region, …) plus
 *    anything they already have a choice on; for a list owner, all of that
 *    ecclesia's lists;
 *  - `findGroups`: every other list `access` may add them to, searched by
 *    ecclesia name ("Find email lists to subscribe to");
 *  - `allowed`: every list id a save may change (never trusted from the client).
 */
export async function loadListChoices(email: string, access: ListAccess) {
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
  const offeredIds = new Set(
    (await mailingListRepository.getOfferedListsForPerson({ ecclesiaId }, region)).map((l) => l.listId)
  )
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
  const covered = candidates.filter((l) =>
    accessCovers(access, l, { offered: offeredIds.has(l.listId), hasRow: registryStatus.has(l.listId) })
  )
  const isShown = (l: MailingListRecord) =>
    access.kind === 'list-owner' || offeredIds.has(l.listId) || registryStatus.has(l.listId)
  const names = await ownerNamesFor(covered)
  const build = (lists: MailingListRecord[]) =>
    buildListPreferences({
      allLists: lists,
      // Every list passed in is shown; defaultOptIn applies only where it is offered.
      offeredIds: new Set(lists.map((l) => l.listId)),
      registryStatus: new Map(
        lists.map((l) => [
          l.listId,
          registryStatus.get(l.listId) ?? (l.defaultOptIn && offeredIds.has(l.listId) ? 'opt_in' : 'opt_out'),
        ])
      ),
      ownerName: (l) => ownerNameOf(names, l),
    })
  return {
    listGroups: build(covered.filter(isShown)),
    findGroups: build(covered.filter((l) => !isShown(l))),
    allowed: new Map(covered.map((l) => [l.listId, l])),
  }
}
