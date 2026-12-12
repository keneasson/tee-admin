import { NextRequest, NextResponse } from 'next/server'
import { requireAssurance } from '@/utils/auth-trust'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { mailingListRepository } from '@my/app/provider/dynamodb/repositories/mailing-list-repository'
import { getContinentOptions, getRegionOptions } from '@my/app/config/regions'
import { listOwners, ownerNamesFor, ownerNameOf, listDisplayName } from '@/utils/mailing-lists/owners'
import { validateNewList, validateScope, listKeyOf } from '@/utils/mailing-lists/create-list'

/**
 * GET  /api/admin/mailing-lists → every list (display name derived from its
 *      owner), subscriber counts, and the owner/region/continent choices.
 * POST /api/admin/mailing-lists → create a list for an ecclesia or organization.
 * PATCH /api/admin/mailing-lists { listId, scope, scopeValue } → change who a
 *      list is offered to (its own members, a region, a continent, everyone).
 *
 * Owner/admin only, fresh sign-in. Creating a list sends nothing and touches no SES topic.
 */
async function gate() {
  const g = await requireAssurance('authenticated')
  if (!g.ok) return { response: g.response }
  const role = (g.ctx.session?.user as any)?.role
  if (role !== ROLES.OWNER && role !== ROLES.ADMIN) {
    return { response: NextResponse.json({ error: 'Admin access required' }, { status: 403 }) }
  }
  return { response: null }
}

export async function GET() {
  const { response } = await gate()
  if (response) return response
  try {
    const [lists, owners] = await Promise.all([mailingListRepository.listAllLists(), listOwners()])
    const names = await ownerNamesFor(lists, owners)
    const counts = await Promise.all(lists.map((l) => mailingListRepository.listSubscribers(l.listId)))
    return NextResponse.json({
      lists: lists
        .map((l, i) => ({
          listId: l.listId,
          displayName: listDisplayName(ownerNameOf(names, l), l.name),
          ownerType: l.ownerType,
          ownerId: l.ownerId,
          ownerName: ownerNameOf(names, l),
          name: l.name,
          description: l.description,
          category: l.category,
          scope: l.scope,
          scopeValue: l.scopeValue,
          defaultOptIn: l.defaultOptIn,
          status: l.status,
          sesTopic: l.sesTopic ?? null,
          sendFromRegistry: l.sendFromRegistry === true,
          subscribers: counts[i].length,
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
      // The new-list owner picker: closed ecclesias are not offered.
      owners: owners.filter((o) => !o.closed),
      regions: getRegionOptions(),
      continents: getContinentOptions(),
    })
  } catch (error) {
    console.error('admin mailing-lists GET failed:', error)
    return NextResponse.json({ error: 'Could not load lists' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const { response } = await gate()
  if (response) return response
  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  try {
    const [owners, existing] = await Promise.all([listOwners(), mailingListRepository.listAllLists()])
    const v = validateNewList(body, owners, existing)
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
    const created = await mailingListRepository.createList({ ...v.value, key: listKeyOf(v.value.name) })
    return NextResponse.json({ listId: created.listId }, { status: 201 })
  } catch (error) {
    console.error('admin mailing-lists POST failed:', error)
    return NextResponse.json({ error: 'Could not create the list' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  const { response } = await gate()
  if (response) return response
  const body = await request.json().catch(() => null)
  const listId = typeof body?.listId === 'string' ? body.listId : ''
  try {
    const list = listId ? await mailingListRepository.getList(listId) : null
    if (!list) return NextResponse.json({ error: 'That list was not found.' }, { status: 404 })
    const v = validateScope(body, list.ownerType, list.ownerId)
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
    await mailingListRepository.updateScope(listId, v.value.scope, v.value.scopeValue)
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('admin mailing-lists PATCH failed:', error)
    return NextResponse.json({ error: 'Could not change the list' }, { status: 500 })
  }
}
