import { isUndeliverableAddress } from '@my/app/utils/test-personas'

/**
 * THE one send-layer guard, called immediately before each SES call in
 * `sendEmail` and `chunkSend`, so every path (broadcast, cron queue, 1:1 send,
 * transactional) inherits it.
 *
 *  1. Never send to an undeliverable address: the reserved `.invalid` domain
 *     (test personas) or `example.com` (the scrambled staging addresses) (#349).
 *  2. On a PREVIEW build (staging), send only to the addresses listed in
 *     `PREVIEW_EMAIL_ALLOWLIST` (comma-separated); a `+tag` of a listed address
 *     is allowed too. Nothing listed → nothing sent from a preview. Production
 *     and local development are unaffected (owner, 2026-11-30).
 */
type Env = Record<string, string | undefined>

/** `name+tag@domain` → `name@domain`, lower-cased and trimmed. */
function baseAddress(email: string): string {
  const e = email.trim().toLowerCase().replace(/^<|>$/g, '')
  const at = e.lastIndexOf('@')
  if (at < 1) return e
  const local = e.slice(0, at).split('+')[0]
  return `${local}${e.slice(at)}`
}

/** Is this address (or its `+tag` base) on the preview's allowed list? */
export function onPreviewAllowlist(email: string | null | undefined, env: Env = process.env): boolean {
  if (!email) return false
  const allowed = (env.PREVIEW_EMAIL_ALLOWLIST || '')
    .split(',')
    .map((a) => baseAddress(a))
    .filter((a) => a.includes('@'))
  return allowed.includes(baseAddress(email))
}

export function shouldSkipRecipient(email: string | null | undefined, env: Env = process.env): boolean {
  if (isUndeliverableAddress(email)) return true
  if (env.VERCEL_ENV === 'preview' && !onPreviewAllowlist(email, env)) return true
  return false
}

/** The addresses that may be sent to. */
export function dropUnsendable<T extends string>(emails: T[], env: Env = process.env): T[] {
  return emails.filter((e) => !shouldSkipRecipient(e, env))
}
