import { vi, describe, it, expect, beforeEach } from 'vitest'

/**
 * EMAIL-LISTS: an ecclesia's keepers see who is on its lists (members or not)
 * and can take someone off. Placeholder data only.
 */

const h = vi.hoisted(() => ({
  session: null as any,
  canEdit: vi.fn(async () => true),
  setListSubscription: vi.fn(async () => 'unsubscribed'),
}))

vi.mock('@/utils/auth', () => ({ auth: vi.fn(async () => h.session) }))
vi.mock('@/utils/ecclesia-permissions', () => ({ checkEcclesiaEditPermission: h.canEdit }))
vi.mock('@/utils/dynamodb/locations', () => ({ getEcclesiaByName: vi.fn(async (n: string) => ({ name: n })) }))
vi.mock('@/utils/mailing-lists/list-access', () => ({ ecclesiaIdForName: vi.fn(async () => 'example-east') }))
vi.mock('@/utils/mailing-lists/subscriptions', () => ({
  defaultSubscriptionDeps: vi.fn(async () => ({})),
  setListSubscription: h.setListSubscription,
}))
const list = (listId: string, ownerId: string, extra: any = {}) => ({
  listId, name: listId, ownerType: 'ecclesia', ownerId, scope: 'global', category: 'newsletters', status: 'active', ...extra,
})
vi.mock('@my/app/provider/dynamodb/repositories/mailing-list-repository', () => ({
  mailingListRepository: {
    listAllLists: vi.fn(async () => [
      list('east-newsletter', 'example-east'),
      list('east-members', 'example-east', { category: 'operational' }),
      list('north-news', 'example-north'),
    ]),
    listSubscribers: vi.fn(async (listId: string) =>
      listId === 'east-newsletter'
        ? [{ pkey: 'PERSON#p-north', emailId: 'e1', email: 'member1@example.org', status: 'opt_in' }]
        : []
    ),
  },
}))
vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: {
    getById: vi.fn(async () => ({ personId: 'p-north', displayName: 'Ann Example', ecclesia: 'Example North' })),
  },
}))

import { GET, DELETE } from '../app/api/ecclesia/[name]/email-lists/route'

const params = { params: Promise.resolve({ name: 'Example%20East' }) }
const get = () => GET(new Request('http://x') as any, params)
const del = (body: any) => DELETE(new Request('http://x', { method: 'DELETE', body: JSON.stringify(body) }) as any, params)

beforeEach(() => {
  vi.clearAllMocks()
  h.session = { user: { email: 'rb@example.org', role: 'member' } }
  h.canEdit.mockResolvedValue(true)
})

describe('EMAIL-LISTS: an ecclesia’s subscriber lists', () => {
  it('EMAIL-LISTS-09: signed out → 404; a member who doesn’t look after the ecclesia → "Permission denied"', async () => {
    h.session = null
    expect((await get()).status).toBe(404)
    h.session = { user: { email: 'member2@example.org', role: 'member' } }
    h.canEdit.mockResolvedValue(false)
    const res = await get()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Permission denied')
    expect((await del({ listId: 'east-newsletter', key: 'e1' })).status).toBe(403)
  })

  it('EMAIL-LISTS-10: its own self-serve lists, with subscribers from any ecclesia; addresses masked', async () => {
    const res = await get()
    const body = await res.json()
    expect(body.lists.map((l: any) => l.listId)).toEqual(['east-newsletter'])
    expect(body.lists[0].subscribers).toEqual([
      expect.objectContaining({ personId: 'p-north', name: 'Ann Example', ecclesia: 'Example North', key: 'e1' }),
    ])
    expect(JSON.stringify(body)).not.toContain('member1@example.org')
  })

  it('EMAIL-LISTS-11: Remove takes that subscription off, as an editor’s choice; never another ecclesia’s list', async () => {
    expect((await del({ listId: 'east-newsletter', key: 'e1' })).status).toBe(200)
    expect(h.setListSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ listId: 'east-newsletter', email: 'member1@example.org', subscribed: false, source: 'rb-assist' }),
      expect.anything()
    )
    expect((await del({ listId: 'north-news', key: 'e1' })).status).toBe(404)
    expect((await del({ listId: 'east-newsletter', key: 'nope' })).status).toBe(404)
    expect(h.setListSubscription).toHaveBeenCalledTimes(1)
  })
})
