/**
 * CONTACT-ADD: a person is keyed by personId, so somebody with no email of
 * their own can be added (with their phone), and the send guard never mails a
 * `…@family.local` stand-in. Placeholder data only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  create: vi.fn(async (input: any) => ({
    personId: 'p-new',
    primaryEmail: input.email ?? '',
    displayName: `${input.firstName} ${input.lastName}`,
    ecclesia: input.ecclesia,
  })),
  addPhone: vi.fn(async () => ({})),
  getByEmail: vi.fn(async () => null as any),
  draftCreate: vi.fn(async (input: any) => ({ draftId: 'd1', status: 'pending', ...input, email: input.email ?? '' })),
}))
vi.mock('@/utils/auth', () => ({ auth: h.auth }))
vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: {
    create: h.create,
    addPhone: h.addPhone,
    getByEmail: h.getByEmail,
    getAllPersonsByEmail: vi.fn(async () => []),
  },
}))
vi.mock('@my/app/provider/dynamodb/repositories/draft-member-repository', () => ({
  draftMemberRepository: { create: h.draftCreate },
}))
vi.mock('@/utils/session-person', () => ({
  personForSessionEmail: vi.fn(async () => ({ personId: 'viewer', ecclesia: 'Example Ecclesia', displayName: 'Viewer Example' })),
}))
vi.mock('@/utils/ecclesia-assignment', () => ({ refuseClosedEcclesia: vi.fn(async () => null) }))
vi.mock('../app/api/people/cache', () => ({ invalidatePeopleCache: vi.fn() }))

import { POST } from '../app/api/people/add/route'
import { shouldSkipRecipient } from '../utils/email/send-guard'

const call = (body: any) =>
  POST(new Request('http://x/api/people/add', { method: 'POST', body: JSON.stringify(body) }) as any)

beforeEach(() => {
  vi.clearAllMocks()
  h.auth.mockResolvedValue({ user: { email: 'admin@example.org', role: 'admin' } })
  h.getByEmail.mockResolvedValue(null)
})

describe('CONTACT-ADD: adding somebody with no email', () => {
  it('CONTACT-ADD-01: no email → added (no email row), with their phone saved', async () => {
    const res = await call({ firstName: 'Ann', lastName: 'Example', ecclesia: 'Example Ecclesia', role: 'member', phone: '555-0100' })
    expect(res.status).toBe(200)
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ email: undefined, allowNoEmail: true, memberStatus: 'member' }))
    expect(h.getByEmail).not.toHaveBeenCalled()
    expect(h.addPhone).toHaveBeenCalledWith('p-new', { type: 'mobile', number: '555-0100', isPrimary: true })
  })

  it('CONTACT-ADD-02: an email, when given, is still checked and de-duplicated', async () => {
    expect((await call({ firstName: 'Ann', lastName: 'Example', ecclesia: 'Example Ecclesia', email: 'not-an-email' })).status).toBe(400)
    h.getByEmail.mockResolvedValue({ personId: 'someone-else' })
    expect((await call({ firstName: 'Ann', lastName: 'Example', ecclesia: 'Example Ecclesia', email: 'Ann@Example.org' })).status).toBe(409)
    expect(h.getByEmail).toHaveBeenCalledWith('ann@example.org')
    expect(h.create).not.toHaveBeenCalled()
  })

  it('CONTACT-ADD-03: name and ecclesia are still required; a too-short phone is refused', async () => {
    expect((await call({ firstName: 'Ann', ecclesia: 'Example Ecclesia' })).status).toBe(400)
    expect((await call({ firstName: 'Ann', lastName: 'Example' })).status).toBe(400)
    expect((await call({ firstName: 'Ann', lastName: 'Example', ecclesia: 'Example Ecclesia', phone: '12' })).status).toBe(400)
    expect(h.create).not.toHaveBeenCalled()
  })

  it('CONTACT-ADD-04: someone who can only draft can draft without an email, phone kept', async () => {
    h.auth.mockResolvedValue({ user: { email: 'member@example.org', role: 'member' } })
    const res = await call({ firstName: 'Ann', lastName: 'Example', ecclesia: 'Other Example Ecclesia', phone: '555-0100' })
    expect(res.status).toBe(200)
    expect((await res.json()).mode).toBe('draft')
    expect(h.draftCreate).toHaveBeenCalledWith(expect.objectContaining({ email: undefined, phone: '555-0100' }))
    expect(h.create).not.toHaveBeenCalled()
  })

  it('CONTACT-ADD-05: a `…@family.local` stand-in is never mailed', () => {
    expect(shouldSkipRecipient('pending-123-abc@family.local')).toBe(true)
    expect(shouldSkipRecipient('Someone@Family.Local')).toBe(true)
    // Look-alikes are ordinary mailboxes.
    expect(shouldSkipRecipient('someone@family.localmail.org')).toBe(false)
    expect(shouldSkipRecipient('local@placeholder.org')).toBe(false)
  })
})
