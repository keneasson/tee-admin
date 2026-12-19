/**
 * A tag inside a sentence, as a READER gets it (#398): the words, plus what the
 * tag adds for this reader. Returns light markdown (`[words](href)` links) for
 * MarkdownLiteText.
 *
 *   person  → a link to their profile (where "Ask" lives) when the reader may
 *             see it (redaction strips `personId` below member tier).
 *   place   → a link to the ecclesia's directory page; "Join online" for
 *             members; "also online, for members" for the public.
 *   time    → "(4:00pm Vancouver time)" when the reader is in another zone.
 *
 * Redaction has already shaped the block for this reader, so this only reads
 * what is there. Pure (unit-tested in plain node).
 */

import type { Block, TimeBlock } from '@my/app/types/post'
import { wallTimeToUtc } from '@my/app/features/post-editor/resolvers/time-resolve'
import {
  DEFAULT_TIMEZONE,
  formatDateInTimezone,
  formatTimeInTimezone,
  getTimezoneCityName,
} from '@my/app/utils/timezone'
import { inlineSummary } from './inline-summary'
import { locationMapsHref } from './post-view-format'

/** Square brackets in the words would end the link text early. */
const linkText = (s: string) => s.replace(/[[\]]/g, '')

/**
 * The event's time in the reader's zone, when it differs: "4:00pm Vancouver
 * time", or "1:00am Saturday London time" when the day changes too.
 */
export function readerZoneNote(block: Block, readerZone?: string): string {
  if (block.kind !== 'time' || !block.startsAt || block.allDay || !readerZone) return ''
  const eventZone = block.timezone || DEFAULT_TIMEZONE
  if (readerZone === eventZone) return ''
  const at = new Date(block.startsAt)
  if (Number.isNaN(at.getTime())) return ''
  const time = formatTimeInTimezone(at, readerZone)
  if (time === formatTimeInTimezone(at, eventZone)) return '' // same offset, nothing to add
  const day = (zone: string) => formatDateInTimezone(at, zone, { weekday: 'long' })
  const dayPart = day(readerZone) !== day(eventZone) ? ` ${day(readerZone)}` : ''
  return `${time}${dayPart} ${getTimezoneCityName(readerZone)} time`
}

function mapsSearch(words: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(words)}`
}

export function readerInline(block: Block, readerZone?: string): string {
  const words = inlineSummary(block)
  switch (block.kind) {
    case 'person': {
      const linked = block.people.find((p) => p.personId)
      if (!words || !linked?.personId) return words
      return `[${linkText(words)}](/people/${encodeURIComponent(linked.personId)})`
    }
    case 'location': {
      let out = words
      if (words && block.mode === 'ecclesia' && block.ecclesiaRef) {
        out = `[${linkText(words)}](/directory/ecclesias/${encodeURIComponent(block.ecclesiaRef)})`
      } else if (words) {
        // Any other place: the words are a map pin. The address fields (already
        // redacted for this reader) make the query; with none, the words do.
        const href = locationMapsHref(block) ?? mapsSearch(words)
        out = `[${linkText(words)}](${href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`
      }
      if (block.onlineMeeting?.link) out += ` ([join online](${block.onlineMeeting.link}))`
      else if (block.onlineWithheld) out += ' (also online, for members)'
      return out
    }
    case 'time': {
      const note = readerZoneNote(block, readerZone)
      return note ? `${words} (${note})` : words
    }
    default:
      return words
  }
}

/**
 * A tag inside a sentence, as an EMAIL reads it (#398): the words, plus the
 * online note. No links on names or places (an email has no reader session),
 * and no reader time zone (unknown in an inbox). A bare join URL is
 * auto-linked by the email's text renderer.
 */
export function emailInline(block: Block): string {
  const words = inlineSummary(block)
  if (block.kind !== 'location') return words
  if (block.onlineMeeting?.link) return `${words} (join online: ${block.onlineMeeting.link})`
  if (block.onlineWithheld) return `${words} (also online, for members)`
  return words
}

/** One program line as a reader gets it. */
export interface ProgramLine {
  line: string
  /** "4:00pm Los Angeles time" when the reader is in another zone. */
  note: string
  /** On the day: the slot happening now, or the one coming next. */
  status?: 'now' | 'next'
}

/**
 * A program's lines (#398): exactly as typed, plus each slot in the reader's
 * zone and "now" / "next" on the day. A slot with no date (the post has no
 * date tag yet) gets no note.
 */
export function programLines(block: TimeBlock, readerZone?: string, now?: Date): ProgramLine[] {
  const zone = block.timezone || DEFAULT_TIMEZONE
  const out: ProgramLine[] = []
  let nextMarked = false
  for (const slot of block.slots ?? []) {
    const startsAt = slot.day ? wallTimeToUtc(`${slot.day}T${slot.time}`, zone) : undefined
    const endsAt = slot.day && slot.until ? wallTimeToUtc(`${slot.day}T${slot.until}`, zone) : undefined
    const item: ProgramLine = {
      line: slot.line,
      note: startsAt ? readerZoneNote({ id: '', kind: 'time', timezone: zone, startsAt }, readerZone) : '',
    }
    if (now && startsAt) {
      const s = new Date(startsAt).getTime()
      const e = endsAt ? new Date(endsAt).getTime() : s + 60 * 60 * 1000
      const t = now.getTime()
      const sameDay = new Date(startsAt).toDateString() === now.toDateString()
      if (t >= s && t < e) item.status = 'now'
      else if (!nextMarked && t < s && sameDay) {
        item.status = 'next'
        nextMarked = true
      }
    }
    out.push(item)
  }
  if (out.some((l) => l.status === 'now')) {
    // "next" only matters between slots; during one, the next line is obvious.
    for (const l of out) if (l.status === 'next') delete l.status
  }
  return out
}
