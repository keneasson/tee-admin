import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

/**
 * Sign in with a one-time code emailed to the address (typed code, or the
 * magic link in the same email). Behaviour of the verify route and of the
 * code check itself; wrong / used / expired codes must never sign anyone in.
 */

const h = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  verifyAndConsume: vi.fn(),
  getByEmail: vi.fn(),
  create: vi.fn(),
  markEmailVerified: vi.fn(),
  updatePerson: vi.fn(),
}))

vi.mock('@my/app/provider/dynamodb/repositories/token-repository', async (orig) => ({
  ...(await orig<object>()),
  tokenRepository: { verifyOtp: h.verifyOtp, verifyAndConsume: h.verifyAndConsume },
}))
vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: {
    getByEmail: h.getByEmail,
    create: h.create,
    markEmailVerified: h.markEmailVerified,
    updatePerson: h.updatePerson,
  },
}))
vi.mock('@/utils/dynamodb/locations', () => ({ signInOfficeFlags: vi.fn(async () => ({ isInterEcclesiaRep: false })) }))
vi.mock('@my/app/provider/auth/get-user-from-legacy', () => ({
  getUserFromLegacyDirectory: vi.fn(async () => null),
  getRoleFromLegacyUser: vi.fn(),
}))

import { POST } from '../../app/api/auth/verify-otp/route'
import { TokenRepository } from '@my/app/provider/dynamodb/repositories/token-repository'

const post = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const EMAIL = 'person@example.com'

beforeEach(() => {
  vi.clearAllMocks()
  h.getByEmail.mockResolvedValue({ personId: 'person-1', primaryEmail: EMAIL, role: 'member', emailVerified: '2026-01-01' })
})

describe('verify-otp route', () => {
  it('the right code signs the person in', async () => {
    h.verifyOtp.mockResolvedValue({ valid: true })
    const res = await POST(post({ email: ' Person@Example.com ', code: '123456' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, email: EMAIL, personId: 'person-1', isNewUser: false })
    expect(h.verifyOtp).toHaveBeenCalledWith(EMAIL, '123456')
  })

  it('a first-time address gets a verified PersonRecord', async () => {
    h.verifyOtp.mockResolvedValue({ valid: true })
    h.getByEmail.mockResolvedValue(null)
    h.create.mockResolvedValue({ personId: 'new-1' })
    const res = await POST(post({ email: EMAIL, code: '123456' }))
    expect(await res.json()).toMatchObject({ personId: 'new-1', isNewUser: true })
    expect(h.markEmailVerified).toHaveBeenCalledWith('new-1')
  })

  it('the magic link in the email signs in the address it was sent to', async () => {
    h.verifyAndConsume.mockResolvedValue({ valid: true, token: { email: EMAIL } })
    const res = await POST(post({ magicLinkToken: 'link-token' }))
    expect(await res.json()).toMatchObject({ success: true, email: EMAIL, personId: 'person-1' })
    expect(h.verifyAndConsume).toHaveBeenCalledWith('link-token', 'otp')
  })

  it.each(['not_found', 'expired', 'already_used', 'max_attempts', 'invalid_code'])(
    'a code that fails with %s is refused and creates nothing',
    async (error) => {
      h.verifyOtp.mockResolvedValue({ valid: false, error })
      h.getByEmail.mockResolvedValue(null)
      const res = await POST(post({ email: EMAIL, code: '123456' }))
      expect(res.status).toBe(400)
      expect(h.create).not.toHaveBeenCalled()
    }
  )

  it('a used or expired magic link is refused', async () => {
    h.verifyAndConsume.mockResolvedValue({ valid: false, error: 'already_used' })
    expect((await POST(post({ magicLinkToken: 'link-token' }))).status).toBe(400)
  })

  it('a malformed code never reaches the code check', async () => {
    expect((await POST(post({ email: EMAIL, code: '12ab' }))).status).toBe(400)
    expect((await POST(post({ email: EMAIL }))).status).toBe(400)
    expect(h.verifyOtp).not.toHaveBeenCalled()
  })
})

describe('TokenRepository.verifyOtp', () => {
  const future = new Date(Date.now() + 600_000).toISOString()
  const token = (over: object = {}) => ({
    pkey: 'PERSON#p',
    skey: 'TOKEN#otp#t',
    otpCode: '123456',
    attempts: 0,
    expiresAt: future,
    ...over,
  })

  function repoWith(found: object | null) {
    const repo = new TokenRepository()
    vi.spyOn(repo, 'findActiveOtpByEmail').mockResolvedValue(found as never)
    const update = vi.spyOn(repo, 'update').mockImplementation(async (_pk, _sk, patch) => ({ ...token(), ...patch }) as never)
    return { repo, update }
  }

  it('the right code is accepted once and marked used', async () => {
    const { repo, update } = repoWith(token())
    const result = await repo.verifyOtp(EMAIL, '123456')
    expect(result.valid).toBe(true)
    expect(update.mock.calls[0][2]).toHaveProperty('usedAt')
  })

  it('a wrong code is rejected and counts an attempt', async () => {
    const { repo, update } = repoWith(token())
    expect(await repo.verifyOtp(EMAIL, '000000')).toMatchObject({ valid: false, error: 'invalid_code' })
    expect(update.mock.calls[0][2]).toEqual({ attempts: 1 })
  })

  it('too many wrong attempts locks the code, even if the next guess is right', async () => {
    const { repo, update } = repoWith(token({ attempts: 5, maxAttempts: 5 }))
    expect(await repo.verifyOtp(EMAIL, '123456')).toMatchObject({ valid: false, error: 'max_attempts' })
    expect(update.mock.calls[0][2]).toHaveProperty('usedAt')
  })

  it('an expired, already-used, or missing code is rejected', async () => {
    expect(await repoWith(token({ expiresAt: '2000-01-01T00:00:00.000Z' })).repo.verifyOtp(EMAIL, '123456')).toMatchObject({
      error: 'expired',
    })
    expect(await repoWith(token({ usedAt: '2026-01-01T00:00:00.000Z' })).repo.verifyOtp(EMAIL, '123456')).toMatchObject({
      error: 'already_used',
    })
    expect(await repoWith(null).repo.verifyOtp(EMAIL, '123456')).toMatchObject({ error: 'not_found' })
  })
})
