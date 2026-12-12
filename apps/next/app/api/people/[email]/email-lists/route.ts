import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { personForSessionEmail } from '@/utils/session-person'
import { checkEcclesiaEditPermission } from '@/utils/ecclesia-permissions'
import { getContact } from '@/utils/email/contact'
import { loadListPreferences } from '@/utils/mailing-lists/load-preferences'
import { planListSave } from '@/utils/mailing-lists/preferences'
import { defaultSubscriptionDeps, setListSubscription } from '@/utils/mailing-lists/subscriptions'
import { mailingListRepository } from '@my/app/provider/dynamodb/repositories/mailing-list-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { resolvePersonParam } from '@my/app/utils/resolve-person-param'
import { isPlaceholderEmail } from '@my/app/utils/placeholder-email'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import type { PersonRecord } from '@my/app/provider/dynamodb/types'

/**
 * A member's email lists, managed from their profile (CONTACT-LISTS).
 *
 * The person themselves, or an editor of them (owner/admin, or the RB/Rep of
 * their ecclesia), sees every self-serve list offered to the person's sign-in
 * address and can switch each on or off. It writes the same registry rows as
 * /email-preferences; an editor's choice is recorded as `rb-assist`.
 *
 * "Stop all email" is the person's own choice and is never changed here: it is
 * shown, and while it is on nothing is sent whatever the lists say.
 *
 * Denials never name the way in: signed out / guest → 404, member → 403.
 */

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })
const denied = () => NextResponse.json({ error: 'Permission denied' }, { status: 403 })
const noStore = { 'Cache-Control': 'no-store' }

type Gate = { ok: true; target: PersonRecord; source: 'self' | 'rb-assist' } | { ok: false; response: NextResponse }

async function gate(paramValue: string): Promise<Gate> {
  const session = await auth()
  const viewerEmail = session?.user?.email
  const role = ((session?.user as any)?.role as string | undefined)?.toLowerCase() || ROLES.GUEST
  if (!viewerEmail || role === ROLES.GUEST) return { ok: false, response: notFound() }

  const target = await resolvePersonParam(paramValue)
  if (!target) return { ok: false, response: notFound() }

  const viewer = await personForSessionEmail(viewerEmail)
  if (viewer?.personId === target.personId) return { ok: true, target, source: 'self' }
  if (await checkEcclesiaEditPermission(viewerEmail, role, target.ecclesia)) {
    return { ok: true, target, source: 'rb-assist' }
  }
  return { ok: false, response: denied() }
}

/** The address lists go to: the sign-in address, when it is a real mailbox. */
function listAddress(target: PersonRecord): string | null {
  const email = (target.primaryEmail || '').trim().toLowerCase()
  return email && !isPlaceholderEmail(email) ? email : null
}

async function view(target: PersonRecord) {
  const email = listAddress(target)
  if (!email) return { email: null, verified: false, unsubscribedAll: false, listGroups: [] }
  const [listGroups, contact, emails] = await Promise.all([
    loadListPreferences(email),
    getContact(email).catch(() => null),
    personRepository.getEmails(target.personId),
  ])
  const row = emails.find((e) => e.email.toLowerCase() === email)
  return {
    email,
    // Sends skip an address that isn't confirmed, whatever the lists say.
    verified: row?.verified === true,
    unsubscribedAll: !!contact?.UnsubscribeAll,
    listGroups,
  }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ email: string }> }) {
  const g = await gate((await params).email)
  if (!g.ok) return g.response
  try {
    return NextResponse.json(await view(g.target), { headers: noStore })
  } catch (error) {
    console.error('[email-lists] GET failed:', error)
    return NextResponse.json({ error: 'Could not load the email lists' }, { status: 500 })
  }
}

/** PUT { lists: { [listId]: boolean } } → the new view. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ email: string }> }) {
  const g = await gate((await params).email)
  if (!g.ok) return g.response
  const body = await request.json().catch(() => null)
  if (!body?.lists || typeof body.lists !== 'object') {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  const email = listAddress(g.target)
  if (!email) {
    return NextResponse.json({ error: 'There is no email address on file to send to.' }, { status: 409 })
  }
  try {
    const current = new Map(
      (await loadListPreferences(email)).flatMap((grp) => grp.lists.map((l) => [l.listId, l.subscribed] as const))
    )
    // Only offered self-serve lists whose state changed; unknown ids are dropped.
    const { changes } = planListSave(body.lists, await mailingListRepository.listAllLists(), current)
    const deps = await defaultSubscriptionDeps()
    for (const change of changes) {
      const result = await setListSubscription(
        {
          listId: change.list.listId,
          email,
          subscribed: change.subscribed,
          defaultOptIn: change.list.defaultOptIn === true,
          source: g.source,
        },
        deps
      )
      if (result === 'no-person') {
        return NextResponse.json({ error: 'That address is not on this person’s record.' }, { status: 409 })
      }
    }
    return NextResponse.json(await view(g.target), { headers: noStore })
  } catch (error) {
    console.error('[email-lists] PUT failed:', error)
    return NextResponse.json({ error: 'Could not save the email lists' }, { status: 500 })
  }
}
