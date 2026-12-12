import { ROLES } from '@my/app/provider/auth/auth-roles'
import type { MailingListRecord, PersonRecord } from '@my/app/provider/dynamodb/types'
import { ecclesiaIdOf, slugifyEcclesia } from '@my/app/provider/dynamodb/people-index/keys'
import { getDefaultRegion } from '@my/app/config/regions'
import { isSameEcclesia } from '@my/app/utils/ecclesia-name'
import { listEcclesiasCached } from '@/utils/dynamodb/locations'
import { personForSessionEmail } from '@/utils/session-person'
import { withOfficeDesignations } from '@/utils/office-designations'

/**
 * Who may change which email lists a person is on (EMAIL-LISTS spec).
 *
 *  - the person themselves ('self');
 *  - the owner, and admins (only in their regions when they have any), for
 *    every list, and they may turn on "Stop all email" so a removal request can
 *    always be honoured ('admin');
 *  - the Recording Brother / Rep / recorder of the person's ecclesia, for every
 *    list the person could choose ('editor');
 *  - the Recording Brother / Rep / recorder of ANOTHER ecclesia, for that
 *    ecclesia's own lists only: they look after who is on their lists, members
 *    or not ('list-owner').
 *
 * Anyone else: no access (null).
 */
export type ListAccess =
  | { kind: 'self' }
  | { kind: 'admin' }
  | { kind: 'editor' }
  | { kind: 'list-owner'; ecclesiaId: string }

interface Viewer {
  email: string
  role: string
}

async function ecclesiaInfo(name: string | undefined | null) {
  if (!name) return { id: null as string | null, region: null as string | null }
  const eccl = (await listEcclesiasCached()).find((e) => isSameEcclesia(e.name, name))
  return {
    id: eccl ? ecclesiaIdOf(eccl) : slugifyEcclesia(name),
    region: eccl ? eccl.region || getDefaultRegion(eccl.country, eccl.province) : null,
  }
}

export async function listAccessFor(viewer: Viewer, target: PersonRecord): Promise<ListAccess | null> {
  const role = (viewer.role || ROLES.GUEST).toLowerCase()
  if (!viewer.email || role === ROLES.GUEST) return null
  const found = await personForSessionEmail(viewer.email)
  if (found && found.personId === target.personId) return { kind: 'self' }
  // RB / Rep are offices of their own ecclesia (the stored RB mark also counts).
  const me = found ? await withOfficeDesignations(found) : null

  if (role === ROLES.OWNER) return { kind: 'admin' }
  if (role === ROLES.ADMIN) {
    const regions = me?.managedRegions ?? []
    if (regions.length === 0) return { kind: 'admin' }
    const { region } = await ecclesiaInfo(target.ecclesia)
    if (region && regions.includes(region)) return { kind: 'admin' }
  }

  const isOfficer = role === ROLES.REP || role === ROLES.RECORDER || role === ROLES.ADMIN || !!me?.isRecordingBrother || !!me?.holdsRepOffice
  if (!me || !isOfficer || !me.ecclesia) return null
  if (isSameEcclesia(me.ecclesia, target.ecclesia)) return { kind: 'editor' }
  const { id } = await ecclesiaInfo(me.ecclesia)
  return id ? { kind: 'list-owner', ecclesiaId: id } : null
}

/** The officer's own ecclesia id, for the ecclesia-page subscriber lists. */
export async function ecclesiaIdForName(name: string): Promise<string | null> {
  return (await ecclesiaInfo(name)).id
}

/** May this access change `list` for the person? (Self-serve lists only; checked by the caller.) */
export function accessCovers(
  access: ListAccess,
  list: Pick<MailingListRecord, 'ownerType' | 'ownerId' | 'scope'>,
  personSees: { offered: boolean; hasRow: boolean }
): boolean {
  switch (access.kind) {
    case 'admin':
      return true
    case 'list-owner':
      return list.ownerType === 'ecclesia' && list.ownerId === access.ecclesiaId
    case 'self':
    case 'editor':
      // Their own ecclesia's lists, anything they're already on, and any list
      // offered beyond its own ecclesia (found with "Find email lists").
      return personSees.offered || personSees.hasRow || list.scope !== 'ecclesia'
  }
}
