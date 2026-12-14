/**
 * Read the words an author selected before tagging them (#390).
 *
 * Tagging LINKS the author's words; it never rewrites them. These readers only
 * work out what the words point at — a date range, a person's name and
 * ecclesia, an ecclesia to search for — so the tag's editor opens already filled
 * in. The words themselves are kept verbatim on the block (`Block.text`).
 *
 * Pure and I/O-free (unit-tested in plain node).
 */

import * as chrono from 'chrono-node'

// ---- Dates -------------------------------------------------------------------

/** What a date phrase means, as wall-clock parts in the post's timezone. */
export interface ParsedDatePhrase {
  /** 'YYYY-MM-DD' */
  startDate: string
  /** 'YYYY-MM-DD' — only when the phrase spans more than one day. */
  endDate?: string
  /** 'HH:mm' (24h) */
  startTime?: string
  /** 'HH:mm' (24h) */
  endTime?: string
}

export interface ParseDateOptions {
  /**
   * How to read an all-number date such as "12-07-2026". Canada writes the day
   * first (12 July); the US writes the month first (December 7). Default:
   * day first. A date that only works one way ("25/12/2026") is read that way.
   */
  dayFirst?: boolean
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

/** "12-07-2026", "12/7/26", "12.07.2026" — a date written only in numbers. */
const NUMERIC_DATE = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/

function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function dateOf(c: chrono.ParsedComponents): string {
  return ymd(c.get('year') ?? 0, c.get('month') ?? 0, c.get('day') ?? 0)
}

function timeOf(c: chrono.ParsedComponents): string | undefined {
  if (!c.isCertain('hour')) return undefined
  return `${pad(c.get('hour') ?? 0)}:${pad(c.get('minute') ?? 0)}`
}

/**
 * "12-07-2026" → 'YYYY-MM-DD', read day-first or month-first. chrono's own
 * day-first mode also misreads month-name dates ("January 30 – February 1"),
 * so all-number dates are read here and everything else goes to chrono.
 */
function numericDate(s: string, dayFirst: boolean): string | null {
  const m = s.match(NUMERIC_DATE)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  const [d1, m1] = dayFirst ? [a, b] : [b, a]
  if (validDay(y, m1, d1)) return ymd(y, m1, d1)
  // Only valid the other way round ("25/12/2026" in the US order): read it so.
  if (validDay(y, d1, m1)) return ymd(y, d1, m1)
  return null
}

/**
 * Both ways to read an all-number date, when both are real and different:
 * "12-07-2026" → { dayFirst: '2026-07-12', monthFirst: '2026-12-07' }.
 * Null when the words hold no number date or it can only mean one day
 * ("25/12/2026", "07-07-2026"). The editor offers the other reading; the
 * author, who knows the event, decides.
 */
export function numberDateReadings(text: string): { raw: string; dayFirst: string; monthFirst: string } | null {
  const m = (text ?? '').match(NUMERIC_DATE)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  if (a === b || !validDay(y, b, a) || !validDay(y, a, b)) return null
  return { raw: m[0], dayFirst: ymd(y, b, a), monthFirst: ymd(y, a, b) }
}

/**
 * Swap the number date in the author's words for the chosen day in words:
 * ("12-07-2026 at 11am", '2026-07-12') → "July 12, 2026 at 11am".
 * Only when the author asks; the rest of their words are untouched.
 */
export function rewriteNumberDate(text: string, isoDate: string): string {
  return text.replace(NUMERIC_DATE, formatLongDate(isoDate))
}

/** 'YYYY-MM-DD' → "July 12, 2026". */
export function formatLongDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d))
  )
}

/**
 * Read a date phrase as the author wrote it (chrono-node, #219):
 *   "January 15 - 17, 2027"         → 15–17 Jan 2027, no times
 *   "Jan 30 – Feb 1, 2027"          → 30 Jan – 1 Feb 2027
 *   "Saturday, January 16, 2027 at 7:30pm"
 *   "March 3rd 10am – 4pm"          → next 3 March, 10:00–16:00
 *   "2027-01-15", "12-07-2026"      → 12 July 2026 (day first)
 * A year-less date is the next time it comes round. Returns null when no
 * calendar date is found ("every Wednesday"): then the words stay as written
 * and the author sets the date by hand.
 */
export function parseDatePhrase(
  input: string,
  today: Date = new Date(),
  options: ParseDateOptions = {}
): ParsedDatePhrase | null {
  // chrono needs spaces around a range dash: "Jan 15–17" → "Jan 15 - 17".
  const s = (input ?? '').replace(/\s*[–—]\s*/g, ' - ').replace(/\s+/g, ' ').trim()
  if (!s) return null

  const numeric = numericDate(s, options.dayFirst ?? true)
  if (numeric) {
    // Times still come from chrono, with the date given unambiguously.
    const rest = chrono.en.parse(s.replace(NUMERIC_DATE, numeric), today, { forwardDate: true })[0]
    const out: ParsedDatePhrase = { startDate: numeric }
    const st = rest ? timeOf(rest.start) : undefined
    const et = rest?.end ? timeOf(rest.end) : undefined
    if (st) out.startTime = st
    if (et) out.endTime = et
    return out
  }

  const hit = chrono.en.parse(s, today, { forwardDate: true })[0]
  if (!hit) return null
  const { start, end } = hit
  // A weekday alone ("every Wednesday") is not a calendar date.
  if (!start.isCertain('day') || !start.isCertain('month')) return null

  const out: ParsedDatePhrase = { startDate: dateOf(start) }
  const startTime = timeOf(start)
  if (startTime) out.startTime = startTime
  if (end) {
    const endDate = dateOf(end)
    if (endDate > out.startDate) out.endDate = endDate
    const endTime = timeOf(end)
    if (endTime) out.endTime = endTime
  }
  return out
}

// ---- Programs ----------------------------------------------------------------

/** A line that starts with a clock time: "2:00pm", "3:pm", "3:30", "10am". */
const SLOT_LINE = /^\s*(\d{1,2})(?:[:.](\d{2})?)?\s*(a\.?m\.?|p\.?m\.?)?(?=[\s\-–—:,]|$)\s*[-–—:,]?\s*(.*)$/i
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

export interface ParsedSlot {
  day?: string
  time: string
  until?: string
  what: string
  who?: string
  line: string
}

/** True for a line that is a time slot: needs a colon or am/pm, so "3 classes" is not one. */
function slotParts(line: string): { h: number; m: number; mer?: 'am' | 'pm'; rest: string } | null {
  const m = SLOT_LINE.exec(line)
  if (!m) return null
  const hasColon = /^\s*\d{1,2}[:.]/.test(line)
  if (!hasColon && !m[3]) return null
  const h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (h > 23 || min > 59) return null
  const mer = m[3] ? (m[3].toLowerCase().startsWith('a') ? 'am' : 'pm') : undefined
  return { h, m: min, mer, rest: (m[4] ?? '').trim() }
}

/** "Class 1 - Joab" → what "Class 1", who "Joab". A name is 1–4 capitalised words. */
function whatAndWho(rest: string): { what: string; who?: string } {
  const i = Math.max(rest.lastIndexOf(' - '), rest.lastIndexOf(' – '), rest.lastIndexOf(' — '))
  if (i > 0) {
    const who = rest.slice(i + 3).trim()
    if (/^(?:(?:Bro|Sis|Brother|Sister|Mr|Mrs|Ms|Dr)\.?\s+)?[A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*){0,3}$/.test(who)) {
      return { what: rest.slice(0, i).trim(), who }
    }
  }
  return { what: rest }
}

function nextWeekday(fromIso: string, weekday: number): string {
  const d = new Date(`${fromIso}T12:00:00Z`)
  const add = (weekday - d.getUTCDay() + 7) % 7
  d.setUTCDate(d.getUTCDate() + add)
  return d.toISOString().slice(0, 10)
}

/**
 * Read a pasted program (#398): several lines that start with times. Returns
 * null unless at least two lines are slots.
 *
 *  - "3:pm" reads as 3pm; a time with no am/pm takes the one before it, and
 *    turns pm when it would otherwise go backwards ("3:30" after 3pm).
 *    The first bare time reads as pm for 1–7 o'clock, am for 8–11.
 *  - Each slot runs until the next one starts on the same day.
 *  - A line such as "Saturday" or "Jan 16" starts the next day's slots; days
 *    are worked out from `startDate` (the event's date) when there is one.
 */
export function parseProgram(text: string, startDate?: string, today: Date = new Date()): ParsedSlot[] | null {
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const slots: ParsedSlot[] = []
  let day = startDate
  let prevMinutes = -1
  let prevMer: 'am' | 'pm' | undefined
  for (const line of lines) {
    const parts = slotParts(line)
    if (!parts) {
      // A day heading starts the next day's slots.
      const word = line.toLowerCase().replace(/[^a-z]/g, '')
      const wd = WEEKDAYS.indexOf(word)
      if (wd >= 0 && day) {
        day = nextWeekday(slots.length ? addDays(day, 1) : day, wd)
        prevMinutes = -1
        prevMer = undefined
        continue
      }
      const d = parseDatePhrase(line, today)
      if (d && !d.startTime) {
        day = d.startDate
        prevMinutes = -1
        prevMer = undefined
      }
      continue
    }
    let { h } = parts
    let mer = parts.mer ?? (h > 12 ? undefined : prevMer)
    if (!parts.mer && prevMer === undefined && h <= 12) mer = h >= 8 && h <= 11 ? 'am' : 'pm'
    if (mer === 'pm' && h < 12) h += 12
    if (mer === 'am' && h === 12) h = 0
    let minutes = h * 60 + parts.m
    if (!parts.mer && minutes < prevMinutes && h < 12) {
      h += 12
      minutes += 12 * 60
    }
    prevMinutes = minutes
    prevMer = h >= 12 ? 'pm' : 'am'
    const time = `${String(h).padStart(2, '0')}:${String(parts.m).padStart(2, '0')}`
    const slot: ParsedSlot = { time, line, ...whatAndWho(parts.rest) }
    if (day) slot.day = day
    const prev = slots[slots.length - 1]
    if (prev && prev.day === slot.day && prev.time < time) prev.until = time
    slots.push(slot)
  }
  return slots.length >= 2 ? slots : null
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// ---- People ------------------------------------------------------------------

const TITLE_WORDS: Record<string, string | undefined> = {
  bro: 'Brother',
  brother: 'Brother',
  sis: 'Sister',
  sister: 'Sister',
  mr: undefined,
  mrs: undefined,
  ms: undefined,
  miss: undefined,
  dr: undefined,
}

/** What a selected person phrase says: the name, any honorific, any ecclesia. */
export interface ParsedPersonPhrase {
  firstName: string
  lastName?: string
  /** 'Brother' / 'Sister' when the phrase said so. */
  title?: string
  /** The ecclesia the phrase names, e.g. "(Cambridge Ecclesia)" → "Cambridge". */
  ecclesia?: string
}

/** "Cambridge Ecclesia" / "the Cambridge ecclesia" → "Cambridge". */
export function ecclesiaHintFrom(raw: string): string | undefined {
  const s = raw
    .replace(/\b(the|of|from)\b/gi, ' ')
    .replace(/\b(christadelphian|christadelphians|ecclesia|ecclesial|hall|church)\b/gi, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return s || undefined
}

/**
 * Read "Bro. John Smith (Cambridge Ecclesia)":
 *   → { title: 'Brother', firstName: 'John', lastName: 'Smith', ecclesia: 'Cambridge' }
 * Also "Sister Jane Doe of Cambridge", "John Smith, Cambridge Ecclesia".
 */
export function parsePersonPhrase(input: string): ParsedPersonPhrase {
  let s = (input ?? '').replace(/\s+/g, ' ').trim()
  let ecclesia: string | undefined

  const paren = s.match(/\(([^)]*)\)/)
  if (paren) {
    ecclesia = ecclesiaHintFrom(paren[1])
    s = s.replace(paren[0], ' ')
  }
  if (!ecclesia) {
    // "…, Cambridge Ecclesia" / "… - Cambridge" / "… of Cambridge" / "… from Cambridge".
    const tail = s.match(/^(.*?)(?:\s*,\s*|\s+[-–—]\s+|\s+(?:of|from)\s+)(.+)$/i)
    if (tail) {
      const before = tail[1].trim()
      const hint = ecclesiaHintFrom(tail[2])
      // Never eat the surname: what is left must still be a name.
      const nameWords = before.split(' ').filter((w) => !(w.toLowerCase().replace(/[.,]/g, '') in TITLE_WORDS))
      if (hint && nameWords.length >= 1) {
        ecclesia = hint
        s = before
      }
    }
  }

  const words = s.replace(/[,;]+$/g, '').split(' ').filter(Boolean)
  let title: string | undefined
  while (words.length > 0) {
    const key = words[0].toLowerCase().replace(/[.,]/g, '')
    if (!(key in TITLE_WORDS)) break
    title = title ?? TITLE_WORDS[key]
    words.shift()
  }
  const [firstName = '', ...rest] = words
  const out: ParsedPersonPhrase = { firstName }
  if (rest.length > 0) out.lastName = rest.join(' ')
  if (title) out.title = title
  if (ecclesia) out.ecclesia = ecclesia
  return out
}

/**
 * The author's words with the name written as the directory has it, once a
 * person is connected — offered, never applied unasked:
 *   "Brother Bro. John Smith (Cambridge Ecclesia)" → "Brother John Smith (Cambridge Ecclesia)"
 *   "Bro. Jhon Smith"  (record: John Smith)       → "Bro. John Smith"
 * Keeps the first title as the author wrote it and everything after the name.
 * Returns the words unchanged when there is nothing to tidy.
 */
export function tidyPersonWords(text: string, person: { firstName: string; lastName?: string }): string {
  const words = (text ?? '').replace(/\s+/g, ' ').trim()
  const parsed = parsePersonPhrase(words)
  const nameEnd = parsed.lastName || parsed.firstName
  if (!nameEnd || !person.firstName) return text
  const at = words.toLowerCase().indexOf(nameEnd.toLowerCase())
  if (at < 0) return text
  const rest = words.slice(at + nameEnd.length)
  const first = words.split(' ')[0] ?? ''
  const title = first.toLowerCase().replace(/[.,]/g, '') in TITLE_WORDS ? `${first} ` : ''
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ')
  const tidy = `${title}${name}${rest}`
  return tidy === words ? text : tidy
}

/** The name to search the Person Directory with: "John Smith". */
export function personSearchName(p: ParsedPersonPhrase): string {
  return [p.firstName, p.lastName].filter(Boolean).join(' ')
}

/**
 * Order directory matches so the ones in the phrase's ecclesia come first.
 * Nothing is dropped and nothing is picked — the author chooses.
 */
export function rankByEcclesia<T extends { ecclesia?: string }>(results: T[], ecclesia?: string): T[] {
  if (!ecclesia) return results
  const hint = ecclesia.toLowerCase()
  const score = (r: T) => (r.ecclesia?.toLowerCase().includes(hint) ? 0 : 1)
  return [...results].sort((a, b) => score(a) - score(b))
}

// ---- Ecclesias ---------------------------------------------------------------

/** Words that describe a group or a place but never name an ecclesia. */
const NOT_A_NAME = new Set([
  'the', 'a', 'an', 'of', 'in', 'at', 'and', 'for', 'to', 'by', 'is', 'are',
  'ecclesia', 'ecclesias', 'ecclesial', 'ecclesia’s', "ecclesia's", 'christadelphian', 'christadelphians',
  'hall', 'church', 'cyc', 'youth', 'group', 'sunday', 'school', 'bible', 'class',
  'hosting', 'hosted', 'host', 'hosts', 'challenge', 'community', 'centre', 'center',
])

/**
 * The directory searches to try, best first, for a selected phrase:
 *   "The Cambridge Ecclesia's CYC" → ["The Cambridge Ecclesia's CYC", "Cambridge"]
 *   "Cambridge CYC"               → ["Cambridge CYC", "Cambridge"]
 * The author still picks; this only gets the right ecclesia onto the list.
 */
export function ecclesiaSearchQueries(input: string): string[] {
  const full = (input ?? '').replace(/\s+/g, ' ').trim()
  if (!full) return []
  const words = full
    .replace(/['’]s\b/gi, '')
    .split(/[\s,()/-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !NOT_A_NAME.has(w.toLowerCase()))
  const queries = [full]
  if (words.length > 0) queries.push(words.join(' '))
  for (const w of words) queries.push(w)
  return [...new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))]
}
