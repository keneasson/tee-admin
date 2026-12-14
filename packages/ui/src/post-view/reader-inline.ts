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

import type { Block } from '@my/app/types/post'
import {
  DEFAULT_TIMEZONE,
  formatDateInTimezone,
  formatTimeInTimezone,
  getTimezoneCityName,
} from '@my/app/utils/timezone'
import { inlineSummary } from './inline-summary'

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
