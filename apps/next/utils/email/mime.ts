import { randomUUID } from 'crypto'

/**
 * A raw MIME message for SES `Content.Raw`, used when an email must carry a
 * calendar event (our SES SDK's `Content.Simple` cannot attach files).
 *
 * Layout (the shape Google Calendar's own invitations use, which Gmail, Apple
 * Mail and Outlook all recognise):
 *
 *   multipart/mixed
 *     multipart/alternative
 *       text/plain
 *       text/html
 *       text/calendar; method=…      ← what mail apps read to offer "Add to calendar"
 *     application/ics attachment      ← the same file, for apps that only show attachments
 *
 * Every part is base64, so no body line ever needs folding or escaping.
 */

export interface MimeCalendar {
  /** The full VCALENDAR text (CRLF line endings). */
  ics: string
  /** Must match the file's METHOD line. */
  method: 'PUBLISH' | 'CANCEL'
  /** e.g. `invite.ics`. */
  filename: string
}

export interface MimeMessageInput {
  from: string
  to: string
  replyTo?: string
  subject: string
  html: string
  text?: string
  calendar: MimeCalendar
  /** Injected for deterministic tests. */
  boundary?: () => string
}

const CRLF = '\r\n'

/** Strips CR/LF so a value can never start a new header. */
function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

/** RFC 2047 encoded-word for a header value that is not plain ASCII. */
export function encodeHeaderText(value: string): string {
  const clean = oneLine(value)
  if (!/[^\x20-\x7e]/.test(clean)) return clean
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`
}

/** `"Name" <a@b>` with a non-ASCII name → encoded-word name; the address is left alone. */
export function encodeAddress(value: string): string {
  const clean = oneLine(value)
  const m = /^"?(.*?)"?\s*<([^<>]+)>$/.exec(clean)
  if (!m) return clean
  const name = m[1].trim()
  if (!name) return `<${m[2]}>`
  const encoded = /[^\x20-\x7e]/.test(name) ? encodeHeaderText(name) : `"${name.replace(/["\\]/g, '')}"`
  return `${encoded} <${m[2]}>`
}

function base64Lines(content: string): string {
  return (Buffer.from(content, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join(CRLF)
}

function part(headers: string[], content: string): string {
  return [...headers, 'Content-Transfer-Encoding: base64', '', base64Lines(content)].join(CRLF)
}

/** A filename safe inside a quoted header parameter. */
function safeFilename(name: string): string {
  return oneLine(name).replace(/["\\/]/g, '') || 'invite.ics'
}

export function buildMimeMessage(input: MimeMessageInput): string {
  const boundary = input.boundary ?? (() => `=_${randomUUID().replace(/-/g, '')}`)
  const mixed = boundary()
  const alt = boundary()
  const filename = safeFilename(input.calendar.filename)

  const alternatives = [
    ...(input.text ? [part(['Content-Type: text/plain; charset=UTF-8'], input.text)] : []),
    part(['Content-Type: text/html; charset=UTF-8'], input.html),
    part([`Content-Type: text/calendar; charset=UTF-8; method=${input.calendar.method}`], input.calendar.ics),
  ]

  const headers = [
    `From: ${encodeAddress(input.from)}`,
    `To: ${oneLine(input.to)}`,
    ...(input.replyTo ? [`Reply-To: ${oneLine(input.replyTo)}`] : []),
    `Subject: ${encodeHeaderText(input.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
  ]

  return [
    ...headers,
    '',
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    ...alternatives.flatMap((p) => [`--${alt}`, p]),
    `--${alt}--`,
    '',
    `--${mixed}`,
    part(
      [
        `Content-Type: application/ics; name="${filename}"`,
        `Content-Disposition: attachment; filename="${filename}"`,
      ],
      input.calendar.ics
    ),
    `--${mixed}--`,
    '',
  ].join(CRLF)
}
