import { vi, describe, it, expect, beforeEach } from 'vitest'

/** EMAIL-LISTS-12: owner/admin change who a list is offered to. Placeholder data only. */
const h = vi.hoisted(() => ({
  role: 'admin',
  list: null as any,
  updateScope: vi.fn(async () => ({})),
}))
vi.mock('@/utils/auth-trust', () => ({
  requireAssurance: vi.fn(async () => ({ ok: true, ctx: { session: { user: { role: h.role } } } })),
}))
vi.mock('@my/app/provider/dynamodb/repositories/mailing-list-repository', () => ({
  mailingListRepository: { getList: vi.fn(async () => h.list), updateScope: h.updateScope },
}))
vi.mock('@/utils/mailing-lists/owners', () => ({
  listOwners: vi.fn(), ownerNamesFor: vi.fn(), ownerNameOf: vi.fn(), listDisplayName: vi.fn(),
}))

import { PATCH } from '../app/api/admin/mailing-lists/route'

const patch = (body: any) => PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as any)

beforeEach(() => {
  vi.clearAllMocks()
  h.role = 'admin'
  h.list = { listId: 'L1', ownerType: 'ecclesia', ownerId: 'example-east', name: 'Newsletter' }
})

describe('EMAIL-LISTS-12: change who a list is offered to', () => {
  it('an admin opens a list to everyone; nobody is subscribed by it', async () => {
    expect((await patch({ listId: 'L1', scope: 'global' })).status).toBe(200)
    expect(h.updateScope).toHaveBeenCalledWith('L1', 'global', '')
  })
  it('back to its own members uses the owning ecclesia', async () => {
    await patch({ listId: 'L1', scope: 'ecclesia', scopeValue: 'something-else' })
    expect(h.updateScope).toHaveBeenCalledWith('L1', 'ecclesia', 'example-east')
  })
  it('a bad region, an unknown list, or a non-admin is refused', async () => {
    expect((await patch({ listId: 'L1', scope: 'region', scopeValue: 'nowhere' })).status).toBe(400)
    h.list = null
    expect((await patch({ listId: 'L9', scope: 'global' })).status).toBe(404)
    h.role = 'member'
    h.list = { listId: 'L1', ownerType: 'ecclesia', ownerId: 'example-east', name: 'Newsletter' }
    expect((await patch({ listId: 'L1', scope: 'global' })).status).toBe(403)
    expect(h.updateScope).not.toHaveBeenCalled()
  })
})
