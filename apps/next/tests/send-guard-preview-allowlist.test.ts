/** On a preview build (staging), email goes only to the allowed list; production is unaffected. */
import { describe, it, expect } from 'vitest'
import { shouldSkipRecipient, onPreviewAllowlist, dropUnsendable } from '../utils/email/send-guard'

const preview = { VERCEL_ENV: 'preview', PREVIEW_EMAIL_ALLOWLIST: 'tester@placeholder.org, Other@Placeholder.net' }

describe('send guard: preview allowed list', () => {
  it('sends to a listed address and its +tags, any case', () => {
    expect(shouldSkipRecipient('tester@placeholder.org', preview)).toBe(false)
    expect(shouldSkipRecipient('tester+speaker@placeholder.org', preview)).toBe(false)
    expect(shouldSkipRecipient('TESTER+x@Placeholder.org', preview)).toBe(false)
    expect(shouldSkipRecipient('other@placeholder.net', preview)).toBe(false)
  })
  it('skips everyone else on a preview, including look-alikes', () => {
    expect(shouldSkipRecipient('member@placeholder.org', preview)).toBe(true)
    expect(shouldSkipRecipient('tester@placeholder.org.evil', preview)).toBe(true)
    expect(shouldSkipRecipient('xtester@placeholder.org', preview)).toBe(true)
    expect(shouldSkipRecipient('', preview)).toBe(true)
  })
  it('a preview with no list sends to nobody', () => {
    expect(shouldSkipRecipient('tester@placeholder.org', { VERCEL_ENV: 'preview' })).toBe(true)
  })
  it('the undeliverable rule still wins over the list', () => {
    const p = { VERCEL_ENV: 'preview', PREVIEW_EMAIL_ALLOWLIST: 'p1@example.com' }
    expect(shouldSkipRecipient('p1@example.com', p)).toBe(true)
  })
  it('production and local development ignore the list', () => {
    expect(shouldSkipRecipient('member@placeholder.org', { VERCEL_ENV: 'production' })).toBe(false)
    expect(shouldSkipRecipient('member@placeholder.org', {})).toBe(false)
  })
  it('helpers', () => {
    expect(onPreviewAllowlist('tester+a@placeholder.org', preview)).toBe(true)
    expect(dropUnsendable(['tester@placeholder.org', 'member@placeholder.org'], preview)).toEqual(['tester@placeholder.org'])
  })
})
