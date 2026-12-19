/**
 * Armed-tool catalogue + fresh-block factories for the document-canvas editor
 * (Consolidated CMS Phase 2R-1 / 2R-2). The floating toolbar's tools map 1:1 onto
 * the unified Post block kinds; arming a tool then clicking the canvas inserts a
 * fresh block of that kind at the caret, which opens straight into its editor in
 * the floating tool.
 *
 * PURE (types + pure `genId`/mapping helpers only) so it is shared by BOTH the
 * live editor (toolbar + insert plugin) and the serialization unit tests without
 * dragging in Tamagui / lucide. Rendering of a block is the decorator node's job.
 *
 * WIRED end-to-end: Location (2R-1), Speaker/Person + Date/Time + Link (2R-2a),
 * Image/Flyer + Registration (2R-2b) — all six tools.
 */

import type {
  Block,
  BlockPerson,
  FlyerBlock,
  LinkBlock,
  LocationBlock,
  PersonBlock,
  RegistrationBlock,
  TimeBlock,
} from '@my/app/types/post'
import { genId } from '@my/ui/src/post-editor/post-reducer'
import { DEFAULT_TIMEZONE } from '@my/app/utils/timezone'
import { parseDatePhrase, parsePersonPhrase, parseProgram } from './resolvers/phrase-parse'
import { wallTimeToUtc } from './resolvers/time-resolve'
import { looksLikeUrl, normalizeUrl } from './resolvers/link-resolve'

export type ToolKind = 'location' | 'person' | 'time' | 'flyer' | 'registration' | 'link'

export interface ToolDef {
  kind: ToolKind
  label: string
  /** Wired end-to-end? Disabled tools are "coming soon" (a later slice). */
  enabled: boolean
}

/** Toolbar order. */
export const TOOLS: ToolDef[] = [
  { kind: 'location', label: 'Location', enabled: true },
  { kind: 'person', label: 'Speaker / Person', enabled: true },
  { kind: 'time', label: 'Date / Time', enabled: true },
  { kind: 'link', label: 'Link', enabled: true },
  { kind: 'flyer', label: 'Image / Flyer', enabled: true },
  { kind: 'registration', label: 'Registration', enabled: true },
]

/**
 * A fresh, empty flyer block — an image-less {@link FlyerBlock} whose document is
 * blank strings + `uploadedAt: new Date(0)` (mirrors `emptyFlyer()` in
 * templates.ts). The doc renders it as an "Add an image" placeholder; the
 * FlyerUploader fills the document on a successful upload.
 */
function emptyFlyerBlock(): FlyerBlock {
  return {
    id: genId(),
    kind: 'flyer',
    document: {
      id: genId(),
      documentType: 'upload',
      fileName: '',
      originalName: '',
      fileUrl: '',
      fileSize: 0,
      mimeType: '',
      uploadedAt: new Date(0),
      uploadedBy: '',
    },
  }
}

/**
 * Fresh, empty block for an armed tool. Mirrors the packages/ui `make*` factories
 * but stays dependency-light so it is safe to import from tests. Empty-but-typed
 * so the document renders it as a labelled placeholder until filled from the tool.
 */
export function makeToolBlock(kind: ToolKind): Block {
  switch (kind) {
    case 'location':
      return { id: genId(), kind: 'location', mode: 'plain' } satisfies LocationBlock
    case 'person':
      return { id: genId(), kind: 'person', role: 'speaker', people: [] } satisfies PersonBlock
    case 'time':
      return { id: genId(), kind: 'time', timezone: DEFAULT_TIMEZONE } satisfies TimeBlock
    case 'link':
      return { id: genId(), kind: 'link', url: '' } satisfies LinkBlock
    case 'flyer':
      return emptyFlyerBlock()
    case 'registration':
      return { id: genId(), kind: 'registration' } satisfies RegistrationBlock
  }
}

/**
 * SEEDED block for the convert-selection path: the author selected words in
 * their prose and chose a tool. TAGGING LINKS THE WORDS; IT NEVER REWRITES THEM
 * (#390) — the selection is kept verbatim on `text`, and what the words say
 * pre-fills the link so the editor opens ready, never as an empty form:
 *  - location → `text`; the resolver searches the directory with it. Nothing
 *               is picked and no venue is assumed — the author chooses.
 *  - person   → `text` + the name read from it ("Bro. John Smith
 *               (Cambridge Ecclesia)" → John Smith, Cambridge); the resolver
 *               searches the Person Directory to connect the real person.
 *  - time     → `text` + the dates read from it ("January 15 - 17, 2027" → an
 *               dates-only 15–17 Jan 2027, no times assumed). Unreadable → the words only.
 *  - link     → a URL-looking selection seeds `url`; otherwise `text`
 *  - registration → a URL-looking selection seeds `registrationUrl`; otherwise `notes`
 *  - flyer    → the seed is IGNORED (an image can't come from selected text)
 */
export function makeSeededToolBlock(
  kind: ToolKind,
  seed: string,
  today: Date = new Date(),
  /** 'YYYY-MM-DD' — the event's date, so a program's slots land on it. */
  eventDate?: string
): Block {
  const text = seed.trim()
  switch (kind) {
    case 'location':
      return { id: genId(), kind: 'location', mode: 'plain', text } satisfies LocationBlock
    case 'person': {
      const p = parsePersonPhrase(text)
      const person: BlockPerson = { id: genId(), firstName: p.firstName }
      if (p.lastName) person.lastName = p.lastName
      if (p.title) person.title = p.title
      if (p.ecclesia) person.ecclesia = p.ecclesia
      return { id: genId(), kind: 'person', role: 'other', people: [person], text } satisfies PersonBlock
    }
    case 'time':
      return timeBlockFromPhrase(text, DEFAULT_TIMEZONE, today, eventDate)
    case 'link':
      return looksLikeUrl(text)
        ? ({ id: genId(), kind: 'link', url: normalizeUrl(text) } satisfies LinkBlock)
        : ({ id: genId(), kind: 'link', url: '', text } satisfies LinkBlock)
    case 'registration':
      return looksLikeUrl(text)
        ? ({ id: genId(), kind: 'registration', registrationUrl: normalizeUrl(text) } satisfies RegistrationBlock)
        : ({ id: genId(), kind: 'registration', notes: text } satisfies RegistrationBlock)
    case 'flyer':
      // An image can't come from selected text — ignore the seed, open blank.
      return emptyFlyerBlock()
  }
}

/**
 * A Time block for words the author selected: the words stay as written
 * (`text`), and the dates they name become real dates. No clock time in the
 * words → the dates only; no times are assumed (the stored midnight / 23:59
 * just bound the days).
 */
export function timeBlockFromPhrase(
  text: string,
  timezone: string,
  today: Date = new Date(),
  eventDate?: string
): TimeBlock {
  const block: TimeBlock = { id: genId(), kind: 'time', timezone, text }
  // Several lines that start with times are a program (#398): one slot a line.
  const slots = parseProgram(text, eventDate, today)
  if (slots) {
    block.label = 'Program'
    block.slots = slots
    return block
  }
  const parsed = parseDatePhrase(text, today)
  if (!parsed) return block
  const lastDay = parsed.endDate ?? parsed.startDate
  if (!parsed.startTime) {
    block.allDay = true
    block.startsAt = wallTimeToUtc(`${parsed.startDate}T00:00`, timezone)
    block.endsAt = wallTimeToUtc(`${lastDay}T23:59`, timezone)
    return block
  }
  block.startsAt = wallTimeToUtc(`${parsed.startDate}T${parsed.startTime}`, timezone)
  if (parsed.endTime) block.endsAt = wallTimeToUtc(`${lastDay}T${parsed.endTime}`, timezone)
  else if (parsed.endDate) block.endsAt = wallTimeToUtc(`${parsed.endDate}T23:59`, timezone)
  return block
}
