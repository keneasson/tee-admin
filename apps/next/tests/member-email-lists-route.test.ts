/**
 * CONTACT-LISTS: a member's editors manage their email lists from the profile.
 * Placeholder data only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  viewer: { personId: 'viewer' } as any,
  target: null as any,
  canEdit: vi.fn(async () => true),
  lists: [] as any[],
  rows: new Map<string, any[]>(),
  subscribe: vi.fn(async () => ({})),
  setStatus: vi.fn(async () => ({})),
  unsubscribedAll: false,
}))

vi.mock('@/utils/auth', () => ({ auth: h.auth }))
vi.mock('@/utils/session-person', () => ({ personForSessionEmail: vi.fn(async () => h.viewer) }))
vi.mock('@/utils/ecclesia-permissions', () => ({ checkEcclesiaEditPermission: h.canEdit }))
vi.mock('@/utils/email/contact', () => ({ getContact: vi.fn(async () => ({ UnsubscribeAll: h.unsubscribedAll })) }))
vi.mock('@my/app/utils/resolve-person-param', () => ({ resolvePersonParam: vi.fn(async () => h.target) }))
vi.mock('@/utils/dynamodb/locations', () => ({ listEcclesiasCached: vi.fn(async () => [{ name: 'Example Ecclesia', id: 'example' }]) }))
vi.mock('@/utils/mailing-lists/owners', () => ({
  ownerNamesFor: vi.fn(async () => new Map()),
  ownerNameOf: () => 'Example Ecclesia',
  listDisplayName: (owner: string, name: string) => `${owner} ${name}`,
}))
vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: {
    getByEmail: vi.fn(async (e: string) => (h.target?.primaryEmail === e ? h.target : null)),
    getAllPersonsByEmail: vi.fn(async () => []),
    getEmails: vi.fn(async () => (h.target?.primaryEmail ? [{ emailId: 'e1', email: h.target.primaryEmail, verified: true }] : [])),
  },
}))
vi.mock('@my/app/provider/dynamodb/repositories/mailing-list-repository', () => ({
  mailingListRepository: {
    listAllLists: vi.fn(async () => h.lists),
    getOfferedListsForPerson: vi.fn(async () => h.lists),
    getListSubscriptionsForEmail: vi.fn(async (listId: string) => h.rows.get(listId) ?? []),
    setSubscriptionStatus: h.setStatus,
    subscribe: h.subscribe,
  },
}))

import { GET, PUT } from '../app/api/people/[email]/email-lists/route'

const list = (listId: string, name: string, extra: any = {}) => ({
  listId, name, description: '', category: 'newsletters', status: 'active', ownerType: 'ecclesia', ownerId: 'example', ...extra,
})
const params = { params: Promise.resolve({ email: 'p-target' }) }
const get = () => GET(new Request('http://x') as any, params)
const put = (lists: any) => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify({ lists }) }) as any, params)

beforeEach(() => {
  vi.clearAllMocks()
  h.auth.mockResolvedValue({ user: { email: 'rb@example.org', role: 'member' } })
  h.viewer = { personId: 'viewer' }
  h.canEdit.mockResolvedValue(true)
  h.target = { personId: 'p-target', primaryEmail: 'member1@example.org', ecclesia: 'Example Ecclesia', firstName: 'Ann' }
  h.lists = [
    list('newsletter', 'Newsletter'),
    list('bible-class', 'Bible Class', { category: 'reminders' }),
    list('recap', 'Memorial Recap'),
    list('members', 'Members', { category: 'operational' }),
  ]
  h.rows = new Map()
  h.unsubscribedAll = false
})

describe('CONTACT-LISTS: an editor manages a member’s email lists', () => {
  it('CONTACT-LISTS-01: signed out or guest → 404; a member who can’t edit them → 403 "Permission denied"', async () => {
    h.auth.mockResolvedValue(null)
    expect((await get()).status).toBe(404)
    h.auth.mockResolvedValue({ user: { email: 'guest@example.org', role: 'guest' } })
    expect((await get()).status).toBe(404)
    h.auth.mockResolvedValue({ user: { email: 'member2@example.org', role: 'member' } })
    h.canEdit.mockResolvedValue(false)
    const res = await get()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Permission denied')
    expect((await put({ newsletter: true })).status).toBe(403)
    expect(h.subscribe).not.toHaveBeenCalled()
  })

  it('CONTACT-LISTS-02: the editor sees the self-serve lists for the member’s address (never office lists)', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    const v = await res.json()
    expect(v.email).toBe('member1@example.org')
    expect(v.verified).toBe(true)
    const ids = v.listGroups.flatMap((g: any) => g.lists.map((l: any) => l.listId))
    expect(ids.sort()).toEqual(['bible-class', 'newsletter', 'recap'])
  })

  it('CONTACT-LISTS-03: ticking three lists subscribes the member, recorded as an editor’s choice', async () => {
    const res = await put({ newsletter: true, 'bible-class': true, recap: true, members: true })
    expect(res.status).toBe(200)
    expect(h.subscribe).toHaveBeenCalledTimes(3) // the office list is ignored
    for (const listId of ['newsletter', 'bible-class', 'recap']) {
      expect(h.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ personId: 'p-target', listId, email: 'member1@example.org', source: 'rb-assist' })
      )
    }
  })

  it('CONTACT-LISTS-04: unticking flips an existing row to opt_out; unchanged lists are not written', async () => {
    h.rows.set('newsletter', [{ pkey: 'PERSON#p-target', skey: 'SUB#newsletter#e1', status: 'opt_in' }])
    await put({ newsletter: false, recap: false })
    expect(h.setStatus).toHaveBeenCalledWith(expect.objectContaining({ skey: 'SUB#newsletter#e1' }), 'opt_out')
    expect(h.subscribe).not.toHaveBeenCalled()
  })

  it('CONTACT-LISTS-05: the member on their own profile is recorded as their own choice', async () => {
    h.viewer = { personId: 'p-target' }
    h.canEdit.mockResolvedValue(false)
    await put({ newsletter: true })
    expect(h.subscribe).toHaveBeenCalledWith(expect.objectContaining({ source: 'self' }))
  })

  it('CONTACT-LISTS-06: no real address (none, or a …@family.local stand-in) → nothing to manage, and saving is refused', async () => {
    for (const primaryEmail of ['', 'pending-1-x@family.local']) {
      h.target = { ...h.target, primaryEmail }
      const v = await (await get()).json()
      expect(v.email).toBeNull()
      expect(v.listGroups).toEqual([])
      expect((await put({ newsletter: true })).status).toBe(409)
    }
    expect(h.subscribe).not.toHaveBeenCalled()
  })

  it('CONTACT-LISTS-07: "Stop all email" is reported, and never changed here', async () => {
    h.unsubscribedAll = true
    expect((await (await get()).json()).unsubscribedAll).toBe(true)
  })
})
