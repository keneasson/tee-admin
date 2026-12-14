import { describe, expect, it } from 'vitest'
import type { Block } from '@my/app/types/post'
import { emailInline } from '@my/ui/src/post-view/reader-inline'
import { memberRecipients } from '../utils/email/recipient-tier'
import { trimUrl } from 'email-builder/components/AutoLinkText'

// One announcement email, two versions (#398). Placeholder data only.
describe('emailInline', () => {
  it('adds the join link for members and a note for the public', () => {
    const member = { id: 'l1', kind: 'location', mode: 'plain', text: 'the hall', onlineMeeting: { link: 'https://zoom.us/j/1' } } as Block
    const pub = { id: 'l1', kind: 'location', mode: 'plain', text: 'the hall', onlineWithheld: true } as Block
    expect(emailInline(member)).toBe('the hall (join online: https://zoom.us/j/1)')
    expect(emailInline(pub)).toBe('the hall (also online, for members)')
  })
  it('leaves people and times as written', () => {
    const t = { id: 't1', kind: 'time', text: 'Saturday at 7pm', timezone: 'America/Toronto' } as Block
    expect(emailInline(t)).toBe('Saturday at 7pm')
  })
})

describe('memberRecipients', () => {
  const roles: Record<string, string | undefined> = {
    'a@example.com': 'member',
    'b@example.com': 'guest',
    'c@example.com': 'rep',
  }
  const lookup = async (e: string) => {
    if (e === 'boom@example.com') throw new Error('down')
    return e in roles ? { role: roles[e] } : null
  }
  it('members and above read the member version; guests, strangers and errors read the public one', async () => {
    const set = await memberRecipients(['A@example.com', 'b@example.com', 'c@example.com', 'nobody@example.com', 'boom@example.com'], lookup)
    expect([...set].sort()).toEqual(['a@example.com', 'c@example.com'])
  })
})

describe('trimUrl', () => {
  it('leaves sentence punctuation and an unmatched bracket out of the link', () => {
    expect(trimUrl('https://zoom.us/j/1)')).toBe('https://zoom.us/j/1')
    expect(trimUrl('https://example.org/a.')).toBe('https://example.org/a')
    expect(trimUrl('https://en.wikipedia.org/wiki/X_(y)')).toBe('https://en.wikipedia.org/wiki/X_(y)')
  })
})
