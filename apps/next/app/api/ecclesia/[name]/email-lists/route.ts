import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { getEcclesiaByName } from '@/utils/dynamodb/locations'
import { checkEcclesiaEditPermission } from '@/utils/ecclesia-permissions'
import { ecclesiaIdForName } from '@/utils/mailing-lists/list-access'
import { isSelfServe } from '@/utils/mailing-lists/preferences'
import { defaultSubscriptionDeps, setListSubscription } from '@/utils/mailing-lists/subscriptions'
import { maskEmail } from '@/utils/mask-email'
import { mailingListRepository } from '@my/app/provider/dynamodb/repositories/mailing-list-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'

/**
 * An ecclesia's email lists and who is on each (EMAIL-LISTS), on its directory
 * page for those who look after it: owner/admin, or its Recording Brother /
 * Rep / recorder. Subscribers may be members of any ecclesia.
 *
 *   GET    → each self-serve list the ecclesia owns, with its subscribers
 *   DELETE { listId, key } → take that subscription off the list
 *
 * Adding someone is done from their profile (Manage under Subscriptions), the
 * same page they use themselves. Addresses are shown masked: the list's
 * keepers manage who is on it, not the addresses.
 *
 * Signed out / guest → 404; other members → "Permission denied".
 */

type Params = { params: Promise<{ name: string }> }
const noStore = { 'Cache-Control': 'no-store' }
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore })
const denied = () => NextResponse.json({ error: 'Permission denied' }, { status: 403, headers: noStore })

async function gate(params: Params['params']) {
  const session = await auth()
  const email = session?.user?.email
  const role = (((session?.user as any)?.role as string) || ROLES.GUEST).toLowerCase()
  if (!email || role === ROLES.GUEST || role === ROLES.DECEASED) return { ok: false as const, res: notFound() }
  const record = await getEcclesiaByName(decodeURIComponent((await params).name))
  if (!record) return { ok: false as const, res: notFound() }
  if (!(await checkEcclesiaEditPermission(email, role, record.name))) return { ok: false as const, res: denied() }
  const ecclesiaId = await ecclesiaIdForName(record.name)
  if (!ecclesiaId) return { ok: false as const, res: notFound() }
  return { ok: true as const, ecclesiaId }
}

async function ownLists(ecclesiaId: string) {
  return (await mailingListRepository.listAllLists()).filter(
    (l) => isSelfServe(l) && l.ownerType === 'ecclesia' && l.ownerId === ecclesiaId
  )
}

export async function GET(_request: NextRequest, { params }: Params) {
  const g = await gate(params)
  if (!g.ok) return g.res
  try {
    const lists = await ownLists(g.ecclesiaId)
    const rows = await Promise.all(lists.map((l) => mailingListRepository.listSubscribers(l.listId)))
    const ids = [...new Set(rows.flat().map((r) => r.pkey.replace('PERSON#', '')))]
    const people = new Map(
      (await Promise.all(ids.map((id) => personRepository.getById(id)))).filter(Boolean).map((p) => [p!.personId, p!])
    )
    return NextResponse.json(
      {
        lists: lists
          .map((l, i) => ({
            listId: l.listId,
            name: l.name,
            offeredTo: l.scope,
            subscribers: rows[i]
              .map((r) => {
                const p = people.get(r.pkey.replace('PERSON#', ''))
                return {
                  personId: p?.personId ?? null,
                  name: p?.displayName || [p?.firstName, p?.lastName].filter(Boolean).join(' ') || '(no name)',
                  ecclesia: p?.ecclesia ?? null,
                  emailMasked: maskEmail(r.email),
                  // Remove names the subscription, never the address.
                  key: r.emailId,
                }
              })
              .sort((a, b) => a.name.localeCompare(b.name)),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      },
      { headers: noStore }
    )
  } catch (error) {
    console.error('[ecclesia email-lists] GET failed:', error)
    return NextResponse.json({ error: 'Could not load the lists' }, { status: 500 })
  }
}

/** DELETE { listId, key: emailId } → that address is taken off the list (an explicit opt-out). */
export async function DELETE(request: NextRequest, { params }: Params) {
  const g = await gate(params)
  if (!g.ok) return g.res
  const body = await request.json().catch(() => null)
  const list = (await ownLists(g.ecclesiaId)).find((l) => l.listId === body?.listId)
  if (!list) return NextResponse.json({ error: 'That list was not found.' }, { status: 404 })
  try {
    const row = (await mailingListRepository.listSubscribers(list.listId)).find((r) => r.emailId === body?.key)
    if (!row) return NextResponse.json({ error: 'They are not on this list.' }, { status: 404 })
    const email = row.email.toLowerCase()
    const result = await setListSubscription(
      { listId: list.listId, email, subscribed: false, defaultOptIn: list.defaultOptIn === true, source: 'rb-assist' },
      await defaultSubscriptionDeps()
    )
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    console.error('[ecclesia email-lists] DELETE failed:', error)
    return NextResponse.json({ error: 'Could not remove them' }, { status: 500 })
  }
}
