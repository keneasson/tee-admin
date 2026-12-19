import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * The token and invitation store behind register, verify-email and reset-password.
 * (tests/setup.ts mocks this module globally, so it is unmocked here to test the
 * real code against a mocked DynamoDB.)
 */
vi.unmock('../../utils/dynamodb/credentials-users')

const db = vi.hoisted(() => ({
  put: vi.fn(),
  get: vi.fn(),
  query: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  scan: vi.fn(),
}))

vi.mock('@aws-sdk/lib-dynamodb', () => ({ DynamoDBDocument: { from: vi.fn(() => db) } }))
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDB: vi.fn() }))
vi.mock('../../utils/email/sesClient', () => ({ getAwsDbConfig: vi.fn(() => ({})) }))

import {
  createCredentialsUser,
  createEmailVerificationToken,
  verifyEmailToken,
  validateInvitationCode,
  createPasswordResetToken,
  validatePasswordResetToken,
  resetPassword,
} from '../../utils/dynamodb/credentials-users'
import { isTokenExpired } from '../../utils/tokens'

const EMAIL = 'person@example.com'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isTokenExpired).mockReturnValue(false)
})

describe('create account', () => {
  it('stores a guest keyed by the lowercased email, and burns the invitation code it used', async () => {
    db.scan.mockResolvedValue({ Items: [] })
    db.query.mockResolvedValue({ Items: [] })
    const user = await createCredentialsUser({
      email: ' Person@Example.com ',
      password: 'a long passphrase here',
      firstName: 'Test',
      lastName: 'Person',
      ecclesia: 'Example Ecclesia',
      invitationCode: 'ABCD1234',
    })
    expect(user).toMatchObject({ email: EMAIL, role: 'guest', provider: 'credentials' })
    expect(db.put.mock.calls[0][0].Item).toMatchObject({ gsi1pk: `USER#${EMAIL}`, hashedPassword: 'hashed-password' })
    expect(db.update.mock.calls[0][0].Key).toEqual({ pkey: 'INVITE_CODE#ABCD1234', skey: 'INVITE_CODE#ABCD1234' })
  })

  it('refuses an email that any account (Google or password) already uses', async () => {
    db.scan.mockResolvedValue({ Items: [{ id: 'u', provider: 'google' }] })
    await expect(
      createCredentialsUser({ email: EMAIL, password: 'x', firstName: 'T', lastName: 'P', ecclesia: 'E' })
    ).rejects.toThrow('already exists')
    expect(db.put).not.toHaveBeenCalled()
  })
})

describe('invitation code', () => {
  it('a fresh unused code is accepted; used or expired ones are not', async () => {
    const code = { code: 'ABCD1234', used: false, createdAt: new Date() }
    db.get.mockResolvedValue({ Item: code })
    expect(await validateInvitationCode('ABCD1234')).toEqual(code)

    db.get.mockResolvedValue({ Item: { ...code, used: true } })
    expect(await validateInvitationCode('ABCD1234')).toBeNull()

    db.get.mockResolvedValue({ Item: code })
    vi.mocked(isTokenExpired).mockReturnValue(true)
    expect(await validateInvitationCode('ABCD1234')).toBeNull()

    db.get.mockResolvedValue({})
    expect(await validateInvitationCode('NOPE')).toBeNull()
  })
})

describe('email verification token', () => {
  const stored = { email: EMAIL, tokenType: 'email_verification', createdAt: new Date() }

  it('verifying marks the account verified and the token is single-use', async () => {
    db.get.mockResolvedValue({ Item: stored })
    db.query.mockResolvedValue({ Items: [{ id: 'user-1' }] })
    expect(await verifyEmailToken('tok')).toEqual({ email: EMAIL })
    expect(db.update.mock.calls[0][0]).toMatchObject({ Key: { pkey: 'USER#user-1', skey: 'USER#user-1' } })
    expect(db.delete.mock.calls[0][0].Key.pkey).toBe('VERIFY_TOKEN#tok')
  })

  it('an unknown, expired, or wrong-type token verifies nothing', async () => {
    db.get.mockResolvedValue({})
    expect(await verifyEmailToken('tok')).toBeNull()

    db.get.mockResolvedValue({ Item: { ...stored, tokenType: 'password_reset' } })
    expect(await verifyEmailToken('tok')).toBeNull()

    db.get.mockResolvedValue({ Item: stored })
    vi.mocked(isTokenExpired).mockReturnValue(true)
    expect(await verifyEmailToken('tok')).toBeNull()
    expect(db.update).not.toHaveBeenCalled()
  })

  it('creating one stores it under the lowercased email', async () => {
    const token = await createEmailVerificationToken('Person@Example.com')
    expect(db.put.mock.calls[0][0].Item).toMatchObject({ pkey: `VERIFY_TOKEN#${token}`, email: EMAIL })
  })
})

describe('password reset token', () => {
  const stored = { email: EMAIL, tokenType: 'password_reset', createdAt: new Date() }

  it('reset stores the new hash on the account and consumes the token', async () => {
    const token = await createPasswordResetToken('Person@Example.com')
    expect(db.put.mock.calls[0][0].Item).toMatchObject({ pkey: `RESET_TOKEN#${token}`, email: EMAIL })

    db.get.mockResolvedValue({ Item: stored })
    db.query.mockResolvedValue({ Items: [{ id: 'user-1' }] })
    expect(await resetPassword(token, 'a new long passphrase')).toBe(true)
    expect(db.update.mock.calls[0][0].ExpressionAttributeValues).toEqual({ ':password': 'hashed-password' })
    expect(db.delete.mock.calls[0][0].Key.pkey).toBe(`RESET_TOKEN#${token}`)
  })

  it('an unknown, expired, or wrong-type token changes nothing', async () => {
    db.get.mockResolvedValue({})
    expect(await validatePasswordResetToken('tok')).toBeNull()

    db.get.mockResolvedValue({ Item: { ...stored, tokenType: 'email_verification' } })
    expect(await validatePasswordResetToken('tok')).toBeNull()

    db.get.mockResolvedValue({ Item: stored })
    vi.mocked(isTokenExpired).mockReturnValue(true)
    expect(await resetPassword('tok', 'a new long passphrase')).toBe(false)
    expect(db.update).not.toHaveBeenCalled()
  })

  it('a valid token for an address with no legacy account resets nothing (the route handles the PersonRecord)', async () => {
    db.get.mockResolvedValue({ Item: stored })
    db.query.mockResolvedValue({ Items: [] })
    expect(await resetPassword('tok', 'a new long passphrase')).toBe(false)
    expect(db.update).not.toHaveBeenCalled()
  })
})
