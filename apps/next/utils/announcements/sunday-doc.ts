/**
 * The Sunday announcements Google Doc (#376), as plain paragraphs.
 *
 * Built here and written into the ecclesia's connected Google Drive as a Google
 * Doc (see `drive.ts`, `run.ts`). The layout follows
 * the docs the editors have been making by hand:
 *
 *   We welcome [visitors …]   (a reminder: the editor fills it in, or deletes it)
 *   All our announcements are subject to the will of God.
 *   **Sunday, December 6, 2026**
 *   Sunday School at 9:30am / Refreshments provided by: …
 *   **Memorial Service at 11:00am** / Presiding … Doorkeeper / Second Collection is for … / lunch
 *   **Wednesday, December 9, 2026**
 *   Bible Class at 7:30pm / Presiding / Leader / topic
 *   **Sunday, December 13, 2026** (as above)
 *   notices (news + upcoming events), each a bold title and its text
 *
 * The show/hide rules are the newsletter's (Newsletter.tsx): a per-occurrence
 * override wins; otherwise Sunday School runs when it has refreshments, the
 * Memorial when it has a presider or an exhorter, and Bible Class when it has a
 * speaker.
 */

export type SundayDocStyle = 'bold' | 'normal' | 'blank'

export interface SundayDocParagraph {
  style: SundayDocStyle
  text: string
}

export interface SundayDoc {
  /** "Announcements, Dec 13, 2026" — the Sunday the doc is for. */
  title: string
  /** YYYY-MM-DD */
  sunday: string
  paragraphs: SundayDocParagraph[]
}

/** One schedule row as `get_upcoming_program` returns it (override fields merged in). */
export interface SundayDocProgramItem {
  Key: 'memorial' | 'sundaySchool' | 'bibleClass' | 'cyc' | string
  /** YYYY-MM-DD */
  occurrenceDate?: string
  overrideStatus?: 'cancelled' | 'active' | string
  overrideMessage?: string
  overrideNote?: string
  // Sunday School
  Refreshments?: string
  // Memorial
  Preside?: string
  Exhort?: string
  Organist?: string
  Steward?: string
  Doorkeeper?: string
  Collection?: string
  Lunch?: string
  Activities?: string
  'Holidays and Special Events'?: string
  // Bible Class
  Presider?: string
  Speaker?: string
  Topic?: string
  Host?: string
  MetaData?: string
  InPerson?: string
}

export interface SundayDocServiceTimes {
  sundaySchool: { label: string; displayTime: string }
  memorial: { label: string; displayTime: string }
  bibleClass: { label: string; displayTime: string }
}

export interface SundayDocNotice {
  title: string
  /** May hold several lines. */
  text?: string
}

export interface SundayDocInput {
  /** YYYY-MM-DD; must be a Sunday. */
  sunday: string
  /** null = this ecclesia has no schedule in tee-admin: the schedule sections are left out. */
  program: SundayDocProgramItem[] | null
  serviceTimes: SundayDocServiceTimes
  notices: SundayDocNotice[]
  /** The no-in-person-service wording (newsletter's `resolveNoInPersonServicesMessage`). */
  noServiceMessage: string
}

export const OPENING_LINE = 'All our announcements are subject to the will of God.'

/**
 * Visitors (those who aren't regular members) are welcomed first, by name and
 * home ecclesia. tee-admin doesn't know who will come, so the doc carries a
 * reminder for the editor to fill in on the morning, or delete.
 */
export const VISITORS_PLACEHOLDER =
  "We welcome [visitors' names and where they're from: fill in, or delete this line if there are none]."

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function parts(iso: string): { y: number; m: number; d: number } {
  const match = ISO_DATE.exec(iso)
  if (!match) throw new Error(`Not a date: ${iso}`)
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const { y, m, d } = parts(value)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

export function isSunday(iso: string): boolean {
  const { y, m, d } = parts(iso)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0
}

export function addDays(iso: string, days: number): string {
  const { y, m, d } = parts(iso)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The Sunday a doc made on `todayIso` is for: today if Sunday, else the coming one. */
export function comingSunday(todayIso: string): string {
  const { y, m, d } = parts(todayIso)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return addDays(todayIso, dow === 0 ? 0 : 7 - dow)
}

/** "Announcements, Dec 13, 2026" (September is "Sept", as the editors write it). */
export function sundayDocTitle(sunday: string): string {
  const { y, m, d } = parts(sunday)
  return `Announcements, ${MONTHS[m - 1]} ${d}, ${y}`
}

/** "Sunday, December 13, 2026" */
export function longDate(iso: string): string {
  const { y, m, d } = parts(iso)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

const clean = (v: string | undefined | null) => (typeof v === 'string' ? v.trim() : '')

const at = (svc: { label: string; displayTime: string }) => (svc.displayTime ? `${svc.label} at ${svc.displayTime}` : svc.label)

const normal = (text: string): SundayDocParagraph => ({ style: 'normal', text })
const bold = (text: string): SundayDocParagraph => ({ style: 'bold', text })
const BLANK: SundayDocParagraph = { style: 'blank', text: '' }

function lines(text: string | undefined): SundayDocParagraph[] {
  return clean(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map(normal)
}

function sundaySchoolBlock(item: SundayDocProgramItem | undefined, times: SundayDocServiceTimes): SundayDocParagraph[] {
  if (!item) return []
  const cancelled = item.overrideStatus === 'cancelled'
  const forced = item.overrideStatus === 'active'
  const runs = forced || (!cancelled && !!clean(item.Refreshments))
  const out: SundayDocParagraph[] = []
  if (runs) {
    out.push(normal(at(times.sundaySchool)))
    if (clean(item.Refreshments)) out.push(normal(`Refreshments provided by: ${clean(item.Refreshments)}`))
  } else {
    out.push(normal(clean(item.overrideMessage) || `No ${times.sundaySchool.label} this week`))
  }
  out.push(...lines(item.overrideNote))
  return out
}

function memorialBlock(item: SundayDocProgramItem | undefined, times: SundayDocServiceTimes, noServiceMessage: string): SundayDocParagraph[] {
  if (!item) return []
  const cancelled = item.overrideStatus === 'cancelled'
  const forced = item.overrideStatus === 'active'
  const noService = cancelled || (!forced && !clean(item.Exhort) && !clean(item.Preside))

  if (noService) {
    const explanation = clean(item.overrideNote) || clean(item.Activities) || clean(item['Holidays and Special Events'])
    return [
      bold(clean(item.overrideMessage) || noServiceMessage),
      ...lines(explanation),
      // A replacement event's title sits in Lunch; it is also listed under notices.
      ...lines(item.Lunch),
    ]
  }

  const role = (label: string, value: string | undefined, empty = '') => normal(`${label}: ${clean(value) || empty}`.trimEnd())
  return [
    bold(at(times.memorial)),
    role('Presiding', item.Preside),
    // As the newsletter: a presider with no exhorter yet is shown as "--".
    role('Exhorting', item.Exhort, '--'),
    role('Organist', item.Organist),
    role('Steward', item.Steward),
    role('Doorkeeper', item.Doorkeeper),
    ...(clean(item.Collection) ? [normal(`Second Collection is for ${clean(item.Collection)}`)] : []),
    ...lines(item.Lunch),
    ...lines(item.overrideNote),
  ]
}

function bibleClassBlock(item: SundayDocProgramItem, times: SundayDocServiceTimes): SundayDocParagraph[] {
  const cancelled = item.overrideStatus === 'cancelled'
  const forced = item.overrideStatus === 'active'
  const runs = forced || (!cancelled && !!clean(item.Speaker))
  if (!runs) {
    return [normal(clean(item.overrideMessage) || `No ${times.bibleClass.label} this week`), ...lines(item.overrideNote)]
  }
  const host = clean(item.Host)
  const heading = host
    ? `Joint ${times.bibleClass.label} with ${host}${times.bibleClass.displayTime ? ` at ${times.bibleClass.displayTime}` : ''}`
    : at(times.bibleClass)
  return [
    normal(heading),
    ...lines(item.MetaData),
    ...(host && clean(item.InPerson) ? [normal(clean(item.InPerson) === 'Yes' ? `In person at ${host}, and on Zoom` : `In person at ${clean(item.InPerson)}, and on Zoom`)] : []),
    normal(`Presiding: ${clean(item.Presider)}`.trimEnd()),
    normal(`Leader: ${clean(item.Speaker)}`.trimEnd()),
    ...lines(item.Topic),
    ...lines(item.overrideNote),
  ]
}

function sundaySection(date: string, program: SundayDocProgramItem[], input: SundayDocInput): SundayDocParagraph[] {
  const on = program.filter((p) => p.occurrenceDate === date)
  const ss = sundaySchoolBlock(on.find((p) => p.Key === 'sundaySchool'), input.serviceTimes)
  const mem = memorialBlock(on.find((p) => p.Key === 'memorial'), input.serviceTimes, input.noServiceMessage)
  if (ss.length === 0 && mem.length === 0) return []
  return [
    bold(longDate(date)),
    ...ss,
    ...(ss.length > 0 && mem.length > 0 ? [BLANK] : []),
    ...mem,
    BLANK,
  ]
}

export function buildSundayDoc(input: SundayDocInput): SundayDoc {
  const { sunday } = input
  if (!isIsoDate(sunday) || !isSunday(sunday)) throw new Error(`Not a Sunday: ${sunday}`)
  const nextSunday = addDays(sunday, 7)

  const paragraphs: SundayDocParagraph[] = [normal(VISITORS_PLACEHOLDER), BLANK, normal(OPENING_LINE), BLANK]

  if (input.program) {
    const program = input.program
    paragraphs.push(...sundaySection(sunday, program, input))

    const midweek = program
      .filter((p) => p.Key === 'bibleClass' && p.occurrenceDate && p.occurrenceDate > sunday && p.occurrenceDate < nextSunday)
      .sort((a, b) => (a.occurrenceDate! < b.occurrenceDate! ? -1 : 1))
    for (const bc of midweek) {
      paragraphs.push(bold(longDate(bc.occurrenceDate!)), ...bibleClassBlock(bc, input.serviceTimes), BLANK)
    }

    paragraphs.push(...sundaySection(nextSunday, program, input))
  }

  for (const notice of input.notices) {
    const title = clean(notice.title)
    const body = lines(notice.text)
    if (!title && body.length === 0) continue
    paragraphs.push(...(title ? [bold(title)] : []), ...body, BLANK)
  }

  // No trailing blank line.
  while (paragraphs.length > 0 && paragraphs[paragraphs.length - 1].style === 'blank') paragraphs.pop()

  return { title: sundayDocTitle(sunday), sunday, paragraphs }
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The doc as HTML for Drive to convert into a Google Doc: one paragraph per
 * line, bold lines in bold, blank lines kept. The same shape as the test doc
 * the editor approved on 2026-12-06.
 */
export function sundayDocHtml(doc: SundayDoc): string {
  const body = doc.paragraphs
    .map((p) => {
      if (p.style === 'blank') return '<p><br></p>'
      const text = escapeHtml(p.text)
      return p.style === 'bold' ? `<p><b>${text}</b></p>` : `<p>${text}</p>`
    })
    .join('')
  return `<html><head><meta charset="utf-8"><title>${escapeHtml(doc.title)}</title></head><body style="font-family:Arial">${body}</body></html>`
}
