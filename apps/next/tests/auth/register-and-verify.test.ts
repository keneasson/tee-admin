import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

/**
 * Registering an account and verifying its email address.
 * One test per behaviour; the dynamo-level token rules live in
 * tests/db/credentials-users.test.ts.
 */

const h = vi.hoisted(() => ({
  createUser: vi.fn(),
  findUser: vi.fn(),
  validateInvite: vi.fn(),
  createVerifyToken: vi.fn(),
  verifyEmailToken: vi.fn(),
  sendVerification: vi.fn(),
  validatePassword: vi.fn(),
}))

vi.mock('../../utils/dynamodb/credentials-users', () => ({
  createCredentialsUser: h.createUser,
  findCredentialsUserByEmail: h.findUser,
  validateInvitationCode: h.validateInvite,
  createEmailVerificationToken: h.createVerifyToken,
  verifyEmailToken: h.verifyEmailToken,
}))
vi.mock('../../utils/email/send-verification-email', () => ({ sendVerificationEmail: h.sendVerification }))
vi.mock('../../utils/password', () => ({ validatePassword: h.validatePassword }))

import { POST as registerPOST } from '../../app/api/auth/register/route'
import { GET as verifyGET } from '../../app/api/auth/verify-email/route'

const post = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const get = (query: string) => ({ url: `http://localhost:3000/api/auth/verify-email${query}` }) as unknown as NextRequest

const FORM = {
  email: 'person@example.com',
  password: 'a long passphrase here',
  firstName: 'Test',
  lastName: 'Person',
  ecclesia: 'Example Ecclesia',
}

beforeEach(() => {
  vi.clearAllMocks()
  h.validatePassword.mockReturnValue({ isValid: true, errors: [] })
  h.findUser.mockResolvedValue(null)
  h.createUser.mockResolvedValue({ id: 'user-1' })
  h.createVerifyToken.mockResolvedValue('verify-token')
})

describe('register', () => {
  it('creates a guest account and emails a verification link', async () => {
    const res = await registerPOST(post(FORM))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, userId: 'user-1' })
    expect(h.createUser).toHaveBeenCalledWith(expect.objectContaining({ email: FORM.email, role: 'guest' }))
    expect(h.sendVerification).toHaveBeenCalledWith(FORM.email, 'verify-token', 'Test Person')
  })

  it('an invitation code decides the role and details, not the form', async () => {
    h.validateInvite.mockResolvedValue({ firstName: 'Invited', lastName: 'Guest', ecclesia: 'Invited Ecclesia', role: 'member' })
    const res = await registerPOST(post({ ...FORM, invitationCode: 'ABCD1234' }))
    expect(res.status).toBe(200)
    expect(h.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: 'Invited',
        lastName: 'Guest',
        ecclesia: 'Invited Ecclesia',
        role: 'member',
        invitationCode: 'ABCD1234',
      })
    )
  })

  it.each([
    ['an invalid or used invitation code', () => h.validateInvite.mockResolvedValue(null), { invitationCode: 'BAD' }, 400],
    ['an email that already has an account', () => h.findUser.mockResolvedValue({ id: 'x' }), {}, 409],
    ['a weak password', () => h.validatePassword.mockReturnValue({ isValid: false, errors: ['too short'] }), {}, 400],
    ['a malformed email', () => undefined, { email: 'not-an-email' }, 400],
    ['missing fields', () => undefined, { lastName: '' }, 400],
  ])('rejects %s and creates nothing', async (_name, arrange, extra, status) => {
    arrange()
    const res = await registerPOST(post({ ...FORM, ...extra }))
    expect(res.status).toBe(status)
    expect(h.createUser).not.toHaveBeenCalled()
    expect(h.sendVerification).not.toHaveBeenCalled()
  })
})

describe('verify email', () => {
  it('a good token verifies the address', async () => {
    h.verifyEmailToken.mockResolvedValue({ email: FORM.email })
    const res = await verifyGET(get('?token=verify-token'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, email: FORM.email })
  })

  it.each([
    ['an invalid or expired token', '?token=stale', 400],
    ['no token', '', 400],
  ])('rejects %s', async (_name, query, status) => {
    h.verifyEmailToken.mockResolvedValue(null)
    expect((await verifyGET(get(query))).status).toBe(status)
  })
})
