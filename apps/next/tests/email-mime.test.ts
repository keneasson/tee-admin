import { describe, it, expect } from 'vitest'
import { buildMimeMessage, encodeAddress, encodeHeaderText } from '@/utils/email/mime'

/** The raw message that carries a calendar event (Gmail's "Add to calendar"). Placeholders only. */

const ICS = 'BEGIN:VCALENDAR\r\nMETHOD:PUBLISH\r\nBEGIN:VEVENT\r\nUID:x@example.test\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'

function build(overrides: Partial<Parameters<typeof buildMimeMessage>[0]> = {}) {
  let n = 0
  return buildMimeMessage({
    from: '"Example Ecclesia" <communications@example.test>',
    to: 'speaker@example.test',
    replyTo: 'rb@example.test',
    subject: 'Your exhortation is confirmed',
    html: '<p>Thank you!</p>',
    text: 'Thank you!',
    calendar: { ics: ICS, method: 'PUBLISH', filename: 'invite.ics' },
    boundary: () => `B${++n}`,
    ...overrides,
  })
}

/** Decode each base64 part body, keyed by its Content-Type line. */
function parts(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const chunk of raw.split(/\r\n--B\d(?:--)?\r\n/)) {
    const [head, body] = chunk.split('\r\n\r\n')
    const type = /Content-Type: ([^\r\n]+)/.exec(head)?.[1]
    if (type && /base64/.test(head)) out[type] = Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')
  }
  return out
}

describe('buildMimeMessage', () => {
  it('mixed → alternative (text, html, text/calendar method=PUBLISH) + the .ics attachment', () => {
    const raw = build()
    expect(raw).toContain('Content-Type: multipart/mixed; boundary="B1"')
    expect(raw).toContain('Content-Type: multipart/alternative; boundary="B2"')
    const p = parts(raw)
    expect(p['text/plain; charset=UTF-8']).toBe('Thank you!')
    expect(p['text/html; charset=UTF-8']).toBe('<p>Thank you!</p>')
    expect(p['text/calendar; charset=UTF-8; method=PUBLISH']).toBe(ICS)
    expect(p['application/ics; name="invite.ics"']).toBe(ICS)
    expect(raw).toContain('Content-Disposition: attachment; filename="invite.ics"')
    // The calendar is an alternative, the attachment comes after the alternatives close.
    expect(raw.indexOf('method=PUBLISH')).toBeLessThan(raw.indexOf('--B2--'))
    expect(raw.indexOf('application/ics')).toBeGreaterThan(raw.indexOf('--B2--'))
    expect(raw.trimEnd().endsWith('--B1--')).toBe(true)
  })

  it('headers: From, To, Reply-To, Subject, MIME-Version', () => {
    const raw = build()
    const head = raw.split('\r\n\r\n')[0]
    expect(head).toContain('From: "Example Ecclesia" <communications@example.test>')
    expect(head).toContain('To: speaker@example.test')
    expect(head).toContain('Reply-To: rb@example.test')
    expect(head).toContain('Subject: Your exhortation is confirmed')
    expect(head).toContain('MIME-Version: 1.0')
  })

  it('no Reply-To or text part when not given; CANCEL method is carried through', () => {
    const raw = build({ replyTo: undefined, text: undefined, calendar: { ics: ICS, method: 'CANCEL', filename: 'invite.ics' } })
    expect(raw).not.toContain('Reply-To:')
    expect(raw).not.toContain('text/plain')
    expect(raw).toContain('method=CANCEL')
  })

  it('a header value can never start a new header', () => {
    const raw = build({ subject: 'Hi\r\nBcc: someone@example.test', to: 'a@example.test\r\nBcc: x@example.test' })
    const head = raw.split('\r\n\r\n')[0]
    expect(head).not.toMatch(/^Bcc:/m)
  })

  it('every body line stays within 76 characters', () => {
    const raw = build({ html: `<p>${'x'.repeat(5000)}</p>` })
    for (const line of raw.split('\r\n')) expect(line.length).toBeLessThanOrEqual(998)
    const bodyLines = raw.split('\r\n').filter((l) => /^[A-Za-z0-9+/=]+$/.test(l))
    for (const line of bodyLines) expect(line.length).toBeLessThanOrEqual(76)
  })
})

describe('header encoding', () => {
  it('plain ASCII stays as written; anything else becomes a UTF-8 encoded-word', () => {
    expect(encodeHeaderText('Confirmed')).toBe('Confirmed')
    const enc = encodeHeaderText('Confirmé — Sunday')
    expect(enc).toMatch(/^=\?UTF-8\?B\?.+\?=$/)
    expect(Buffer.from(enc.slice(10, -2), 'base64').toString('utf8')).toBe('Confirmé — Sunday')
  })

  it('encodes a non-ASCII display name but never the address', () => {
    expect(encodeAddress('"Example" <a@example.test>')).toBe('"Example" <a@example.test>')
    expect(encodeAddress('"Écclesia" <a@example.test>')).toMatch(/^=\?UTF-8\?B\?.+\?= <a@example\.test>$/)
    expect(encodeAddress('a@example.test')).toBe('a@example.test')
  })
})
