/**
 * Pure model behind the Date & Time panel: the four wall-clock fields the author
 * sees (start/end date + time), how they are first filled from the author's
 * words, and how they turn back into the stored TimeBlock values.
 *
 * Rules (owner, 2026-12-19): a date with no time leaves the time BLANK (never
 * 00:00, never "all day"); ends may be blank; words only prefill a block that has
 * no `startsAt` yet.
 */
import type { TimeBlock } from '../../../types/post'
import { parseDatePhrase } from './phrase-parse'
import { utcToWallParts, wallTimeToUtc } from './time-resolve'

export interface TimeFields {
  startDate: string // 'YYYY-MM-DD' or ''
  startTime: string // 'HH:mm' or ''
  endDate: string
  endTime: string
}

export const EMPTY_FIELDS: TimeFields = { startDate: '', startTime: '', endDate: '', endTime: '' }

const TIME_ONLY = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?![a-z])/gi

function clock(h: string, m: string | undefined, ap: string): string {
  let hour = Number(h) % 12
  if (ap.toLowerCase() === 'p') hour += 12
  return `${String(hour).padStart(2, '0')}:${m ?? '00'}`
}

/** What the words name, as panel fields. A time with no date gives the time only. */
export function prefillFromWords(words: string, today: Date = new Date()): TimeFields {
  const text = (words ?? '').trim()
  if (!text) return { ...EMPTY_FIELDS }
  const parsed = parseDatePhrase(text, today)
  if (parsed) {
    return {
      startDate: parsed.startDate,
      startTime: parsed.startTime ?? '',
      endDate: parsed.endDate ?? '',
      endTime: parsed.endTime ?? '',
    }
  }
  const times = [...text.matchAll(TIME_ONLY)].map((m) => clock(m[1]!, m[2], m[3]!))
  return { ...EMPTY_FIELDS, startTime: times[0] ?? '', endTime: times[1] ?? '' }
}

/** The fields a stored block shows. Date-only blocks show blank times. */
export function fieldsFromBlock(block: TimeBlock, timezone: string): TimeFields {
  const s = utcToWallParts(block.startsAt, timezone)
  const e = utcToWallParts(block.endsAt, timezone)
  const dateOnly = !!block.allDay
  const sameDayEnd = dateOnly && e.date === s.date
  return {
    startDate: s.date,
    startTime: dateOnly ? '' : s.time,
    // A date-only block's stored end is just the bound of its last day.
    endDate: sameDayEnd ? '' : e.date,
    endTime: dateOnly ? '' : e.time,
  }
}

/**
 * Fields → block. Stored values stay valid for the existing readers: a date with
 * no time is a dates-only block (`allDay`, midnight .. 23:59 bounding the days);
 * with no start date there is no `startsAt` at all.
 */
export function applyFields(block: TimeBlock, f: TimeFields, timezone: string): TimeBlock {
  const next: TimeBlock = { ...block, timezone, display: undefined }
  if (!f.startDate) {
    next.allDay = undefined
    next.startsAt = undefined
    next.endsAt = f.endDate ? wallTimeToUtc(`${f.endDate}T${f.endTime || '23:59'}`, timezone) : undefined
    return next
  }
  if (!f.startTime) {
    const last = f.endDate && f.endDate >= f.startDate ? f.endDate : f.startDate
    next.allDay = true
    next.startsAt = wallTimeToUtc(`${f.startDate}T00:00`, timezone)
    next.endsAt = wallTimeToUtc(`${last}T23:59`, timezone)
    return next
  }
  next.allDay = undefined
  next.startsAt = wallTimeToUtc(`${f.startDate}T${f.startTime}`, timezone)
  if (f.endDate) next.endsAt = wallTimeToUtc(`${f.endDate}T${f.endTime || '23:59'}`, timezone)
  else if (f.endTime) next.endsAt = wallTimeToUtc(`${f.startDate}T${f.endTime}`, timezone)
  else next.endsAt = undefined
  return next
}

/** "EST America/Toronto" — the zone's short name at `at`, then its id. */
export function timezoneLabel(timezone: string, at: Date = new Date()): string {
  try {
    const abbr = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, timeZoneName: 'short' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value
    return abbr ? `${abbr} ${timezone}` : timezone
  } catch {
    return timezone
  }
}
