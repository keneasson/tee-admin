import { NextRequest, NextResponse } from 'next/server'
import { getContact, setUnsubscribeAll } from '@/utils/email/contact'
import { verifyEcclesiaToken } from '@/utils/email/ecclesia-token'
import { auth } from '@/utils/auth'
import { personForSessionEmail } from '@/utils/session-person'
import { maskEmail } from '@/utils/mask-email'
import { getTenantFromHeaders, resolveTenantFromEnv, siteUrl } from '@my/app/config/tenants'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { addressFirstName } from '@my/app/utils/preferred-name'
import { mailingListRepository } from '@my/app/provider/dynamodb/repositories/mailing-list-repository'
import { planListSave } from '@/utils/mailing-lists/preferences'
import { loadListChoices } from '@/utils/mailing-lists/load-preferences'
import { listAccessFor, type ListAccess } from '@/utils/mailing-lists/list-access'
import { resolvePersonParam } from '@my/app/utils/resolve-person-param'
import { isPlaceholderEmail } from '@my/app/utils/placeholder-email'
import type { PersonRecord } from '@my/app/provider/dynamodb/types'
import { defaultSubscriptionDeps, resolveSubscriber, setListSubscription } from '@/utils/mailing-lists/subscriptions'

/** Serving-tenant brand, so the page reads as a clear entrypoint into tee-admin.com OR echadhub.org. */
function tenantBrand(request: NextRequest) {
  const t = getTenantFromHeaders(request.headers) ?? resolveTenantFromEnv()
  return { id: t.id, publicName: t.publicName, senderDomain: t.senderDomain, siteUrl: siteUrl(t) }
}

async function firstNameForEmail(email: string): Promise<string | null> {
  try {
    const person = await personRepository.getByEmailForAuth(email)
    // The name they go by (#334).
    return addressFirstName(person) || null
  } catch {
    return null
  }
}

/**
 * Self-serve subscription management (Issue #75, R5).
 *
 * Writes ONLY the mailing-list registry (SUB# rows), plus the SES contact's
 * UnsubscribeAll ("stop all email"), which stays in SES. No SES topic is read
 * or written: topics are safety nets now, not lists.
 *
 * SECURITY: only self-serve lists (reminders / newsletters) are shown or
 * changed. Office / membership lists (inter-ecclesial correspondence, members,
 * the test list) are conferred by role, never self-serve.
 */
async function emailForToken(token: string | null): Promise<string | null> {
  if (!token) return null
  const res = await verifyEcclesiaToken(token)
  return res.valid && res.email ? res.email.toLowerCase() : null
}

/**
 * Resolve which address this request is about, and whether the caller has
 * proven it's theirs.
 *
 *  - An email link (`?token=`) is about the address that email was SENT to.
 *    The caller is authenticated for it only when they're signed in as a
 *    person who holds that address (compared by person, not by email);
 *    otherwise it's recognized (masked, read-only), as for a forward.
 *  - With no valid token, a signed-in caller manages their own sign-in
 *    address (e.g. arriving from the profile page).
 */
async function resolveIdentity(
  token: string | null
): Promise<{ email: string; authenticated: boolean; session: any } | null> {
  const session = await auth()
  const sessionEmail = session?.user?.email?.toLowerCase() || null
  const fromToken = await emailForToken(token)
  if (fromToken) {
    const authenticated = !!sessionEmail && (await signedInPersonHolds(sessionEmail, fromToken))
    return { email: fromToken, authenticated, session: authenticated ? session : null }
  }
  if (sessionEmail) return { email: sessionEmail, authenticated: true, session }
  return null
}

/** Is `address` one of the signed-in person's addresses? (A household address can have several holders.) */
async function signedInPersonHolds(sessionEmail: string, address: string): Promise<boolean> {
  if (address === sessionEmail) return true
  const me = await personForSessionEmail(sessionEmail)
  if (!me) return false
  const holders = await personRepository.getAllPersonsByEmail(address)
  return holders.some((p) => p.personId === me.personId)
}

/**
 * PRIVACY: only expose the FULL address to a confirmed (authenticated) caller.
 * A recognized (token-only) caller might be a forward recipient, so we return
 * just the masked form — enough to know "which identity" without revealing it.
 */
function identityFields(id: { email: string; authenticated: boolean }) {
  return {
    email: id.authenticated ? id.email : null,
    emailMasked: maskEmail(id.email),
    authenticated: id.authenticated,
  }
}

/**
 * "Manage" from someone else's profile (`?person=` / `{ person }`): who they
 * are, and what the signed-in viewer may do for them (see list-access.ts).
 * Signed out or a guest → 404; anyone else without access → 403.
 */
type Managed =
  | { ok: true; target: PersonRecord; access: ListAccess; email: string | null }
  | { ok: false; response: NextResponse }

async function resolveManaged(personParam: string): Promise<Managed> {
  const session = await auth()
  const viewerEmail = session?.user?.email?.toLowerCase()
  const role = ((session?.user as any)?.role as string | undefined)?.toLowerCase() || 'guest'
  const notFound = { ok: false as const, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  if (!viewerEmail || role === 'guest') return notFound
  const target = await resolvePersonParam(personParam)
  if (!target) return notFound
  const access = await listAccessFor({ email: viewerEmail, role }, target)
  if (!access) return { ok: false, response: NextResponse.json({ error: 'Permission denied' }, { status: 403 }) }
  const address = (target.primaryEmail || '').trim().toLowerCase()
  return { ok: true, target, access, email: address && !isPlaceholderEmail(address) ? address : null }
}

/** The person whose lists these are, and what the viewer may change. */
function managingFields(m: { target: PersonRecord; access: ListAccess }) {
  return {
    managing: {
      personId: m.target.personId,
      name: m.target.displayName || [m.target.firstName, m.target.lastName].filter(Boolean).join(' '),
      access: m.access.kind,
      // Owner/admin may turn "Stop all email" on for someone (a removal request); never off.
      canStopAll: m.access.kind === 'admin',
    },
  }
}

/**
 * GET /api/subscribe?token=… (or a session) → the lists offered to this address
 * and its state on each, plus `findGroups` (other lists it may join).
 * GET /api/subscribe?person=<id> → the same, for someone the viewer manages.
 */
export async function GET(request: NextRequest) {
  const params = new URL(request.url).searchParams
  const person = params.get('person')
  try {
    if (person) {
      const m = await resolveManaged(person)
      if (!m.ok) return m.response
      const base = { ...managingFields(m), tenant: tenantBrand(request), name: addressFirstName(m.target) || null }
      if (!m.email) {
        return NextResponse.json({ ...base, email: null, emailMasked: null, authenticated: true, listGroups: [], findGroups: [], unsubscribedAll: false })
      }
      const [contact, choices] = await Promise.all([getContact(m.email), loadListChoices(m.email, m.access)])
      return NextResponse.json({
        ...base,
        // A list owner from another ecclesia manages the lists, not the
        // address: they see it masked, as the person's privacy would show it.
        email: m.access.kind === 'list-owner' ? maskEmail(m.email) : m.email,
        emailMasked: maskEmail(m.email),
        authenticated: true,
        listGroups: choices.listGroups,
        findGroups: choices.findGroups,
        unsubscribedAll: !!contact?.UnsubscribeAll,
      })
    }

    const id = await resolveIdentity(params.get('token'))
    if (!id) {
      return NextResponse.json({ error: 'Invalid or expired link' }, { status: 401 })
    }
    // getContact() is null when the address isn't an SES contact: not stopped.
    const [contact, choices] = await Promise.all([getContact(id.email), loadListChoices(id.email, { kind: 'self' })])
    return NextResponse.json({
      ...identityFields(id),
      listGroups: choices.listGroups,
      findGroups: id.authenticated ? choices.findGroups : [],
      name: await firstNameForEmail(id.email),
      unsubscribedAll: !!contact?.UnsubscribeAll,
      tenant: tenantBrand(request),
    })
  } catch (error) {
    console.error('subscribe GET failed:', error)
    return NextResponse.json({ error: 'Could not load your preferences' }, { status: 500 })
  }
}

/**
 * POST /api/subscribe { token?, person?, lists: { [listId]: boolean }, unsubscribeAll?: boolean }
 * Writes the registry for changed lists the caller may change, and
 * UnsubscribeAll in SES (the person themselves; owner/admin may only turn it on).
 */
export async function POST(request: NextRequest) {
  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }

  let email: string
  let access: ListAccess
  if (typeof body?.person === 'string' && body.person) {
    const m = await resolveManaged(body.person)
    if (!m.ok) return m.response
    if (!m.email) {
      return NextResponse.json({ error: 'There is no email address on file to send to.' }, { status: 409 })
    }
    email = m.email
    access = m.access
  } else {
    const id = await resolveIdentity(body?.token ?? null)
    if (!id) {
      return NextResponse.json({ error: 'Invalid or expired link' }, { status: 401 })
    }
    // Saving is a protected action: a recognized (token-only) caller must confirm
    // it's them (sign in) before we mutate anything. See #80.
    if (!id.authenticated) {
      return NextResponse.json(
        { error: "Please confirm it's you to save changes.", stepUpRequired: true },
        { status: 403 }
      )
    }
    email = id.email
    access = { kind: 'self' }
  }

  try {
    // Only lists this caller may change, whose state actually changed, are
    // written, so saving never turns a list's defaultOptIn into a stored row.
    let changes: ReturnType<typeof planListSave>['changes'] = []
    if (body?.lists && typeof body.lists === 'object') {
      const choices = await loadListChoices(email, access)
      const current = new Map(
        [...choices.listGroups, ...choices.findGroups].flatMap((g) => g.lists.map((l) => [l.listId, l.subscribed] as const))
      )
      changes = planListSave(body.lists, [...choices.allowed.values()], current).changes
    }

    if (changes.length > 0) {
      const deps = await defaultSubscriptionDeps()
      // Registry choices need a person; check before any write so a save is
      // never half-applied.
      if (!(await resolveSubscriber(email, deps))) {
        return NextResponse.json(
          { error: 'We could not find your profile to save list choices. Please sign in again.' },
          { status: 409 }
        )
      }
      for (const change of changes) {
        const result = await setListSubscription(
          {
            listId: change.list.listId,
            email,
            subscribed: change.subscribed,
            defaultOptIn: change.list.defaultOptIn === true,
            source: access.kind === 'self' ? 'self' : 'rb-assist',
          },
          deps
        )
        if (result === 'no-person') {
          return NextResponse.json(
            { error: 'We could not find your profile to save list choices. Please sign in again.' },
            { status: 409 }
          )
        }
      }
    }

    // "Stop all email" stays in SES (UnsubscribeAll), the gate every send checks.
    // It is the person's own choice; owner/admin may only turn it ON for them.
    if (typeof body?.unsubscribeAll === 'boolean') {
      if (access.kind === 'self') await setUnsubscribeAll(email, body.unsubscribeAll)
      else if (access.kind === 'admin' && body.unsubscribeAll === true) await setUnsubscribeAll(email, true)
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('subscribe POST failed:', error)
    return NextResponse.json({ error: 'Could not save your preferences' }, { status: 500 })
  }
}
