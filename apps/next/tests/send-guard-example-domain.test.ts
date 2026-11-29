/** The send guard also drops the scrambled staging addresses (example.com). */
import { describe, it, expect } from 'vitest'
import { shouldSkipRecipient, dropUnsendable } from '../utils/email/send-guard'

describe('send guard: example.com and .invalid', () => {
  it('skips example.com, its subdomains, and .invalid', () => {
    expect(shouldSkipRecipient('someone@example.com')).toBe(true)
    expect(shouldSkipRecipient('Someone@Example.COM')).toBe(true)
    expect(shouldSkipRecipient('someone@mail.example.com')).toBe(true)
    expect(shouldSkipRecipient('<someone@example.com>')).toBe(true)
    expect(shouldSkipRecipient('persona@test-personas.invalid')).toBe(true)
  })
  it('does not skip look-alike or ordinary domains', () => {
    expect(shouldSkipRecipient('someone@notexample.com')).toBe(false)
    expect(shouldSkipRecipient('someone@example.com.au')).toBe(false)
    expect(shouldSkipRecipient('someone@placeholder.org')).toBe(false)
  })
  it('dropUnsendable filters them out', () => {
    expect(dropUnsendable(['a@example.com', 'b@placeholder.org'])).toEqual(['b@placeholder.org'])
  })
})
