import { vi, describe, it, expect, beforeEach } from 'vitest'

/**
 * EMAIL-LISTS: who sees and changes which email lists (docs/behavior/email-lists.md).
 * Placeholder data only. Two ecclesias: Example East (owns lists) and Example North.
 */

const h = vi.hoisted(() => ({
  session: null as any,
  me: null as any,
  target: null as any,
  officeRep: false,
  rows: new Map<string, string>(),
  setListSubscription: vi.fn(async () => 'subscribed'),
  setUnsubscribeAll: vi.fn(async () => {}),
}))

vi.mock('@/utils/auth', () => ({ auth: vi.fn(async () => h.session) }))
vi.mock('@/utils/session-person', () => ({ personForSessionEmail: vi.fn(async () => h.me) }))
vi.mock('@/utils/office-designations', () => ({ withOfficeDesignations: vi.fn(async (p: any) => (h.officeRep ? { ...p, holdsRepOffice: true } : p)) }))
vi.mock('@my/app/utils/resolve-person-param', () => ({ resolvePersonParam: vi.fn(async () => h.target) }))
vi.mock('@/utils/email/contact', () => ({ getContact: vi.fn(async () => null), setUnsubscribeAll: h.setUnsubscribeAll }))
vi.mock('@/utils/email/ecclesia-token', () => ({ verifyEcclesiaToken: vi.fn(async () => ({ valid: false })) }))
vi.mock('@my/app/config/tenants', () => ({
  getTenantFromHeaders: () => null,
  resolveTenantFromEnv: () => ({ id: 'tee', publicName: 'Example', senderDomain: 'example.org' }),
  siteUrl: () => 'https://example.org',
}))
vi.mock('@/utils/dynamodb/locations', () => ({
  listEcclesiasCached: vi.fn(async () => [
    { name: 'Example East', id: 'example-east', country: 'CA', province: 'ON' },
    { name: 'Example North', id: 'example-north', country: 'CA', province: 'ON' },
    { name: 'Example West', id: 'example-west', country: 'CA', province: 'BC' },
  ]),
}))
vi.mock('@my/app/provider/dynamodb/people-index/keys', () => ({
  ecclesiaIdOf: (e: any) => e.id,
  slugifyEcclesia: (n: string) => n.toLowerCase().replace(/\s+/g, '-'),
}))
vi.mock('@/utils/mailing-lists/owners', async (orig) => ({
  ...(await orig<typeof import('../utils/mailing-lists/owners')>()),
  ownerNamesFor: vi.fn(
    async () =>
      new Map([
        ['ecclesia#example-east', 'Example East'],
        ['ecclesia#example-north', 'Example North'],
      ])
  ),
}))
vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: {
    getByEmail: vi.fn(async (e: string) => (h.target?.primaryEmail === e ? h.target : h.me?.primaryEmail === e ? h.me : null)),
    getByEmailForAuth: vi.fn(async () => h.me),
  },
}))
const list = (listId: string, ownerId: string, scope: string, extra: any = {}) => ({
  listId, ownerType: 'ecclesia', ownerId, scope, scopeValue: scope === 'ecclesia' ? ownerId : '',
  name: listId, description: '', category: 'newsletters', status: 'active', defaultOptIn: false, ...extra,
})
const LISTS = [
  list('east-newsletter', 'example-east', 'global'),
  list('east-recap', 'example-east', 'global'),
  list('east-youth', 'example-east', 'ecclesia'),
  list('east-members', 'example-east', 'ecclesia', { category: 'operational' }),
  list('north-news', 'example-north', 'ecclesia'),
]
vi.mock('@my/app/provider/dynamodb/repositories/mailing-list-repository', () => ({
  mailingListRepository: {
    listAllLists: vi.fn(async () => LISTS),
    // The scope ladder: an ecclesia's own lists + every global list.
    getOfferedListsForPerson: vi.fn(async ({ ecclesiaId }: any) =>
      LISTS.filter((l) => l.scope === 'global' || (l.scope === 'ecclesia' && l.scopeValue === ecclesiaId))
    ),
    getListSubscriptionsForEmail: vi.fn(async (listId: string) =>
      h.rows.has(listId) ? [{ status: h.rows.get(listId) }] : []
    ),
  },
}))
vi.mock('@/utils/mailing-lists/subscriptions', () => ({
  defaultSubscriptionDeps: vi.fn(async () => ({})),
  setListSubscription: h.setListSubscription,
  resolveSubscriber: vi.fn(async () => ({ personId: 'p', emailId: 'e', email: 'x' })),
}))

import { GET, POST } from '../app/api/subscribe/route'

const NORTH_MEMBER = { personId: 'p-north', primaryEmail: 'member1@example.org', ecclesia: 'Example North', firstName: 'Ann', displayName: 'Ann Example' }
const EAST_RB = { personId: 'p-rb', primaryEmail: 'rb@example.org', ecclesia: 'Example East', isRecordingBrother: true }
const EAST_MEMBER = { personId: 'p-east', primaryEmail: 'member2@example.org', ecclesia: 'Example East', firstName: 'Bo' }

const get = (q = '') => GET({ url: `https://example.org/api/subscribe${q}`, headers: new Headers() } as any)
const post = (body: any) => POST({ json: async () => body, headers: new Headers() } as any)
const ids = (groups: any[]) => groups.flatMap((g) => g.lists.map((l: any) => l.listId)).sort()
const writes = () => (h.setListSubscription.mock.calls as any[]).map((c) => [c[0].listId, c[0].subscribed, c[0].source])

const signIn = (me: any, role = 'member') => {
  h.me = me
  h.session = { user: { email: me.primaryEmail, role } }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.rows = new Map()
  h.target = null
  h.officeRep = false
})

describe('EMAIL-LISTS: what a member sees for themselves', () => {
  it('EMAIL-LISTS-01: own ecclesia lists and lists offered to everyone are shown; another ecclesia’s own-members list is not findable', async () => {
    signIn(NORTH_MEMBER)
    const v = await (await get()).json()
    expect(ids(v.listGroups)).toEqual(['east-newsletter', 'east-recap', 'north-news'])
    expect(ids(v.findGroups)).toEqual([])
    expect(JSON.stringify(v)).not.toContain('east-youth')
  })

  it('EMAIL-LISTS-02: a save can’t join another ecclesia’s own-members list; an open list is joined as their own choice', async () => {
    signIn(NORTH_MEMBER)
    await post({ lists: { 'east-youth': true, 'east-members': true, 'east-newsletter': true } })
    expect(writes()).toEqual([['east-newsletter', true, 'self']])
  })
})

describe('EMAIL-LISTS: managing someone else (Manage on their profile)', () => {
  it('EMAIL-LISTS-03: signed out or guest → 404; a member without access → 403 "Permission denied"', async () => {
    h.target = NORTH_MEMBER
    h.session = null
    expect((await get('?person=p-north')).status).toBe(404)
    signIn({ ...EAST_MEMBER }, 'guest')
    expect((await get('?person=p-north')).status).toBe(404)
    signIn(EAST_MEMBER, 'member')
    const res = await get('?person=p-north')
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Permission denied')
    expect((await post({ person: 'p-north', lists: { 'east-newsletter': true } })).status).toBe(403)
    expect(h.setListSubscription).not.toHaveBeenCalled()
  })

  it('EMAIL-LISTS-04: an RB adds a member of ANOTHER ecclesia to their own ecclesia’s lists (even own-members ones), never to the other ecclesia’s', async () => {
    h.target = NORTH_MEMBER
    signIn(EAST_RB)
    const v = await (await get('?person=p-north')).json()
    expect(v.managing).toMatchObject({ personId: 'p-north', access: 'list-owner', canStopAll: false })
    expect(v.email).not.toBe('member1@example.org') // masked: they manage lists, not the address
    expect(ids(v.listGroups)).toEqual(['east-newsletter', 'east-recap', 'east-youth'])
    await post({ person: 'p-north', lists: { 'east-newsletter': true, 'east-youth': true, 'north-news': true }, unsubscribeAll: true })
    expect(writes()).toEqual([
      ['east-newsletter', true, 'rb-assist'],
      ['east-youth', true, 'rb-assist'],
    ])
    expect(h.setUnsubscribeAll).not.toHaveBeenCalled()
  })

  it('EMAIL-LISTS-05: the RB of the person’s own ecclesia manages every list they could choose', async () => {
    h.target = EAST_MEMBER
    signIn(EAST_RB)
    const v = await (await get('?person=p-east')).json()
    expect(v.managing.access).toBe('editor')
    expect(ids(v.listGroups)).toEqual(['east-newsletter', 'east-recap', 'east-youth'])
    h.rows.set('east-recap', 'opt_in')
    await post({ person: 'p-east', lists: { 'east-recap': false } })
    expect(writes()).toEqual([['east-recap', false, 'rb-assist']])
  })

  it('EMAIL-LISTS-06: owner/admin can remove anyone from any list, and turn "Stop all email" on (never off)', async () => {
    h.target = NORTH_MEMBER
    signIn({ personId: 'p-admin', primaryEmail: 'admin@example.org', ecclesia: 'Example West' }, 'admin')
    const v = await (await get('?person=p-north')).json()
    expect(v.managing).toMatchObject({ access: 'admin', canStopAll: true })
    // Their lists are shown; every other self-serve list is findable.
    expect(ids(v.findGroups)).toEqual(['east-youth'])
    h.rows.set('north-news', 'opt_in')
    await post({ person: 'p-north', lists: { 'north-news': false }, unsubscribeAll: true })
    expect(writes()).toEqual([['north-news', false, 'rb-assist']])
    expect(h.setUnsubscribeAll).toHaveBeenCalledWith('member1@example.org', true)
    h.setUnsubscribeAll.mockClear()
    await post({ person: 'p-north', unsubscribeAll: false })
    expect(h.setUnsubscribeAll).not.toHaveBeenCalled()
  })

  it('EMAIL-LISTS-07: an admin with regions manages people in those regions; elsewhere only their own ecclesia’s lists', async () => {
    h.target = NORTH_MEMBER // Ontario
    signIn({ personId: 'p-admin', primaryEmail: 'admin@example.org', ecclesia: 'Example West', managedRegions: ['CA-BC'] }, 'admin')
    const v = await (await get('?person=p-north')).json()
    expect(v.managing.access).toBe('list-owner')
  })

  it('EMAIL-LISTS-08: a person with no real address → nothing to manage; saving is refused', async () => {
    h.target = { ...NORTH_MEMBER, primaryEmail: 'pending-1-x@family.local' }
    signIn(EAST_RB)
    const v = await (await get('?person=p-north')).json()
    expect(v.email).toBeNull()
    expect(v.listGroups).toEqual([])
    expect((await post({ person: 'p-north', lists: { 'east-newsletter': true } })).status).toBe(409)
  })

  it('EMAIL-LISTS-14: a Rep set up through their ecclesia office (no stored mark) manages like a Rep', async () => {
    h.target = NORTH_MEMBER
    signIn({ personId: 'p-rep', primaryEmail: 'rep@example.org', ecclesia: 'Example East' })
    expect((await get('?person=p-north')).status).toBe(403)
    h.officeRep = true
    const v = await (await get('?person=p-north')).json()
    expect(v.managing.access).toBe('list-owner')
  })
})
