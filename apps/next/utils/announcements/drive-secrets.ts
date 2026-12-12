import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'crypto'

/**
 * Secrets for the Sunday announcements Drive connection (#376).
 *
 * - The Google refresh token is stored ENCRYPTED (AES-256-GCM). The key is
 *   derived from the app's auth secret, so nothing new has to be configured,
 *   and a database reader alone can't use the token. If the auth secret is
 *   ever changed, stored tokens can't be opened: the card then asks for the
 *   Drive to be connected again, which is the right outcome.
 * - The OAuth `state` is SIGNED (HMAC-SHA256) and expires, so a callback can
 *   only finish a connection this app started, for the ecclesia it started it
 *   for, by the person who started it.
 */

type Env = Record<string, string | undefined>

function rootSecret(env: Env): string {
  const secret = env.AUTH_SECRET || env.NEXTAUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET is not set')
  return secret
}

/** Node's Buffer typed as the plain bytes the crypto calls take. */
const u8 = (b: Buffer | ArrayBuffer): Uint8Array => (b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength))

function derive(env: Env, purpose: string): Uint8Array {
  return u8(hkdfSync('sha256', rootSecret(env), 'tee-admin', `announcements-drive:${purpose}`, 32))
}

/** `v1.<iv>.<tag>.<ciphertext>`, base64url parts. */
export function sealToken(plain: string, env: Env = process.env): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(env, 'token'), u8(iv))
  const data = Buffer.concat([u8(cipher.update(plain, 'utf8')), u8(cipher.final())])
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.')
}

/** The token, or null when it can't be opened (tampered, or sealed under another secret). */
export function openToken(sealed: string | undefined | null, env: Env = process.env): string | null {
  if (!sealed) return null
  const [v, iv, tag, data] = sealed.split('.')
  if (v !== 'v1' || !iv || !tag || !data) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', derive(env, 'token'), u8(Buffer.from(iv, 'base64url')))
    decipher.setAuthTag(u8(Buffer.from(tag, 'base64url')))
    return Buffer.concat([u8(decipher.update(u8(Buffer.from(data, 'base64url')))), u8(decipher.final())]).toString('utf8')
  } catch {
    return null
  }
}

export interface ConnectState {
  ecclesia: string
  /** Who pressed Connect: the callback must be finished by the same signed-in person. */
  email: string
  /** Also set as a cookie on this browser: the callback must come back to it. */
  nonce: string
  /** ms since epoch */
  exp: number
}

const STATE_TTL_MS = 10 * 60 * 1000

export function newConnectState(ecclesia: string, email: string, now = Date.now()): ConnectState {
  return { ecclesia, email, nonce: randomBytes(16).toString('base64url'), exp: now + STATE_TTL_MS }
}

export function signState(state: ConnectState, env: Env = process.env): string {
  const body = Buffer.from(JSON.stringify(state), 'utf8').toString('base64url')
  const sig = createHmac('sha256', derive(env, 'state')).update(body).digest('base64url')
  return `${body}.${sig}`
}

/** The state when the signature is good and it hasn't expired; else null. */
export function verifyState(value: string | null | undefined, env: Env = process.env, now = Date.now()): ConnectState | null {
  if (!value) return null
  const [body, sig] = value.split('.')
  if (!body || !sig) return null
  const expected = u8(createHmac('sha256', derive(env, 'state')).update(body).digest())
  const given = u8(Buffer.from(sig, 'base64url'))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const state = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ConnectState
    if (typeof state.ecclesia !== 'string' || typeof state.email !== 'string' || typeof state.nonce !== 'string') return null
    if (typeof state.exp !== 'number' || state.exp < now) return null
    return state
  } catch {
    return null
  }
}

export const CONNECT_COOKIE = 'announcements_drive_nonce'
