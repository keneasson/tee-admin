/**
 * Cell types for the schedule editor (docs/NATIVE_SCHEDULE_EDITOR.md §4).
 *
 * Pure: no I/O, no platform imports. A cell's TYPE (from the catalogue) decides
 * the check on write, how the value is stored, and how it is shown. The editor
 * (web grid), the API and the invitation writes all go through here, so a hymn
 * means the same thing everywhere.
 *
 * Storage keeps readers working: every stored cell value is a STRING in the
 * schedule row's `data` (or the overlay's `roleFields`), exactly like the sheet
 * sync writes it. yes/no is stored as "Yes" / "" and a meeting connection as
 * JSON text; the grid sees booleans and objects.
 */
import type { CellType } from '../../config/schedule-fields'

export type PersonCell = { name: string; personId?: string }
export type PlaceCell = { text: string; ecclesiaId?: string }
export type MeetingCell = { url: string; meetingId?: string; passcode?: string }

/** What the grid and the API exchange for one cell. `null` clears it. */
export type CellValue = string | boolean | PersonCell | PlaceCell | MeetingCell | null

export type CellCheck<T> = { ok: true; value: T } | { ok: false; message: string }

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message })

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** Digits with at most one trailing letter: "123", "123a". */
export const HYMN_RE = /^\d{1,4}[a-zA-Z]?$/

/**
 * A Bible reference: optional book number, a book name, then chapter[:verses],
 * several references allowed ("Rom 8:1-17", "1 Cor 13", "Ps 23; John 3:16").
 * Deliberately forgiving about the book name (any run of letters): the check
 * catches obvious slips ("8:1-17" alone, "hello"), not misspelt books.
 */
const REF = String.raw`(?:[1-3]\s?)?[A-Za-z]{2,}\.?(?:\s+(?:of\s+)?[A-Za-z]+)?\s+\d{1,3}(?:\s*:\s*\d{1,3}(?:\s*[-–]\s*\d{1,3}(?::\d{1,3})?)?(?:\s*,\s*\d{1,3}(?:\s*[-–]\s*\d{1,3})?)*)?(?:\s*[-–]\s*\d{1,3})?`
export const PASSAGE_RE = new RegExp(`^${REF}(?:\\s*[;,]\\s*${REF})*$`)

export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
  } catch {
    return false
  }
}

const MEETING_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)zoom\.(us|com)$/i, 'Zoom'],
  [/(^|\.)meet\.google\.com$/i, 'Google Meet'],
  [/(^|\.)teams\.(microsoft|live)\.com$/i, 'Teams'],
]

/** "Zoom" / "Google Meet" / "Teams", or the host name for anything else. */
export function meetingPlatform(url: string): string {
  try {
    const host = new URL(url).hostname
    for (const [re, name] of MEETING_HOSTS) if (re.test(host)) return name
    return host.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** Check and normalise an incoming value for a cell of `type`. */
export function checkCell(type: CellType, input: unknown): CellCheck<CellValue> {
  if (input === null || input === undefined) return { ok: true, value: null }
  switch (type) {
    case 'person': {
      const v = typeof input === 'string' ? { name: input } : (input as PersonCell)
      const name = typeof v?.name === 'string' ? v.name.trim() : ''
      if (!name) return { ok: true, value: null }
      if (v.personId !== undefined && typeof v.personId !== 'string') return fail('Pick a person from the list.')
      return { ok: true, value: { name, ...(v.personId ? { personId: v.personId } : {}) } }
    }
    case 'place': {
      const v = typeof input === 'string' ? { text: input } : (input as PlaceCell)
      const text = typeof v?.text === 'string' ? v.text.trim() : ''
      if (!text) return { ok: true, value: null }
      return { ok: true, value: { text, ...(v.ecclesiaId ? { ecclesiaId: v.ecclesiaId } : {}) } }
    }
    case 'text': {
      if (typeof input !== 'string') return fail('Enter text.')
      const t = input.trim()
      return { ok: true, value: t === '' ? null : t }
    }
    case 'passage': {
      if (typeof input !== 'string') return fail('Enter a Bible reference such as Rom 8:1-17.')
      const t = input.trim()
      if (t === '') return { ok: true, value: null }
      if (!PASSAGE_RE.test(t)) return fail('That does not look like a Bible reference. Try "Rom 8:1-17".')
      return { ok: true, value: t }
    }
    case 'hymn': {
      const t = String(input).trim()
      if (t === '') return { ok: true, value: null }
      if (!HYMN_RE.test(t)) return fail('A hymn is a number, optionally followed by one letter (123 or 123a).')
      return { ok: true, value: t }
    }
    case 'yesno': {
      if (typeof input === 'boolean') return { ok: true, value: input }
      const t = String(input).trim().toLowerCase()
      if (['yes', 'y', 'true', '1', '✓'].includes(t)) return { ok: true, value: true }
      if (['no', 'n', 'false', '0', ''].includes(t)) return { ok: true, value: false }
      return fail('Use yes or no.')
    }
    case 'link': {
      if (typeof input !== 'string') return fail('Enter a web address.')
      const t = input.trim()
      if (t === '') return { ok: true, value: null }
      if (!isHttpUrl(t)) return fail('A link must start with http:// or https://.')
      return { ok: true, value: t }
    }
    case 'meeting': {
      const v = typeof input === 'string' ? { url: input } : (input as MeetingCell)
      const url = typeof v?.url === 'string' ? v.url.trim() : ''
      if (!url) return { ok: true, value: null }
      if (!isHttpUrl(url)) return fail('A meeting link must start with http:// or https://.')
      const meetingId = typeof v.meetingId === 'string' ? v.meetingId.trim() : ''
      const passcode = typeof v.passcode === 'string' ? v.passcode.trim() : ''
      return { ok: true, value: { url, ...(meetingId ? { meetingId } : {}), ...(passcode ? { passcode } : {}) } }
    }
  }
}

// ---------------------------------------------------------------------------
// Storage <-> cell
// ---------------------------------------------------------------------------

export interface StoredCell {
  /** The string kept in `data[field]` / `roleFields[field]`. '' = a blank that hides the sheet value. */
  text: string
  /** PersonRecord id (person) or ecclesia id (place), kept in `roleFieldRefs[field]`. */
  ref?: string
}

/** A checked cell value → what is stored. `null` clears (the store removes the key). */
export function toStored(type: CellType, value: CellValue): StoredCell | null {
  if (value === null || value === undefined) return null
  switch (type) {
    case 'person': {
      const v = value as PersonCell
      return { text: v.name, ...(v.personId ? { ref: v.personId } : {}) }
    }
    case 'place': {
      const v = value as PlaceCell
      return { text: v.text, ...(v.ecclesiaId ? { ref: v.ecclesiaId } : {}) }
    }
    case 'yesno':
      return value === true ? { text: 'Yes' } : null
    case 'meeting':
      return { text: JSON.stringify(value) }
    default:
      return { text: String(value) }
  }
}

/** A stored string (+ ref) → the cell value the grid works with. */
export function fromStored(type: CellType, text: unknown, ref?: string): CellValue {
  if (text === undefined || text === null) return null
  if (typeof text === 'boolean') return type === 'yesno' ? text : String(text)
  const s = typeof text === 'string' ? text : String(text)
  switch (type) {
    case 'person':
      return s.trim() === '' ? null : { name: s, ...(ref ? { personId: ref } : {}) }
    case 'place':
      return s.trim() === '' ? null : { text: s, ...(ref ? { ecclesiaId: ref } : {}) }
    case 'yesno':
      return /^(yes|y|true|✓)$/i.test(s.trim()) ? true : false
    case 'meeting': {
      if (typeof text === 'object') return text as MeetingCell
      try {
        const o = JSON.parse(s)
        if (o && typeof o.url === 'string') return o as MeetingCell
      } catch {
        /* plain text: treat as a bare link below */
      }
      return isHttpUrl(s.trim()) ? { url: s.trim() } : null
    }
    default:
      return s === '' ? null : s
  }
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/** Plain-text rendering of a cell (copy, aria labels, tests). */
export function displayCell(type: CellType, value: CellValue): string {
  if (value === null || value === undefined) return ''
  switch (type) {
    case 'person':
      return (value as PersonCell).name
    case 'place':
      return (value as PlaceCell).text
    case 'hymn':
      return `Hymn ${String(value)}`
    case 'yesno':
      return value === true ? '✓' : ''
    case 'link': {
      try {
        return new URL(String(value)).hostname.replace(/^www\./, '')
      } catch {
        return String(value)
      }
    }
    case 'meeting': {
      const p = meetingPlatform((value as MeetingCell).url)
      return p ? `Join on ${p}` : 'Join meeting'
    }
    default:
      return String(value)
  }
}

/** The text a cell puts on the clipboard (what you would type to get it back). */
export function copyText(type: CellType, value: CellValue): string {
  if (value === null || value === undefined) return ''
  switch (type) {
    case 'person':
      return (value as PersonCell).name
    case 'place':
      return (value as PlaceCell).text
    case 'yesno':
      return value === true ? 'Yes' : ''
    case 'meeting':
      return (value as MeetingCell).url
    default:
      return String(value)
  }
}

export function sameCell(type: CellType, a: CellValue, b: CellValue): boolean {
  return JSON.stringify(toStored(type, a)) === JSON.stringify(toStored(type, b))
}
