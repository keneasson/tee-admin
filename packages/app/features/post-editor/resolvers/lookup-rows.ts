/**
 * Pure logic behind the Place, Person and Registration panels (owner sketches,
 * 2026-12-19): the rows a lookup offers, and what "Link", "Link and replace"
 * and "Un-link" do to a block.
 *
 * Tagging LINKS the author's words; it never rewrites them. "Link" therefore
 * keeps the words exactly as written, and only "Link and replace" swaps them
 * for the record's own text. No React, no fetch: unit-tested in plain node.
 */
import type { BlockPerson, LocationBlock, PersonBlock, RegistrationBlock } from '@my/app/types/post'
import { slugifyEcclesia } from '@my/app/provider/dynamodb/people-index/keys'
import {
  type EcclesiaSuggestion,
  ecclesiaToLocationBlock,
} from './location-resolve'
import { parsePersonPhrase } from './phrase-parse'
import { type PersonSuggestion, suggestionToPerson } from './person-resolve'
import { registrationContactError } from './registration-resolve'

// ---- Rows ---------------------------------------------------------------------

export type LookupSource = 'directory' | 'google' | 'person' | 'typed'

/** One line in a lookup list. `payload` is the record behind it. */
export interface LookupRow<T = unknown> {
  key: string
  source: LookupSource
  title: string
  /** Region (places) or home ecclesia (people): what tells same-name rows apart. */
  subtitle?: string
  /** Whether "Link and replace" is offered on this row. */
  canReplace: boolean
  payload?: T
}

/** A Google Places autocomplete prediction (what /api/places/autocomplete returns). */
export interface PlacePrediction {
  placeId: string
  description: string
  mainText: string
  secondaryText: string
}

/** "Cambridge, ON": how same-name places are told apart. */
export function placeRegion(e: Pick<EcclesiaSuggestion, 'city' | 'province' | 'country'>): string {
  return [e.city, e.province].filter(Boolean).join(', ') || e.country || ''
}

/** The result's full text, used by "Link and replace" for a directory place. */
export function directoryPlaceText(e: EcclesiaSuggestion): string {
  const region = placeRegion(e)
  return region ? `${e.name}, ${region}` : e.name
}

/** Case-insensitive, whitespace-collapsed: for "is this the same as what was typed". */
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

export interface PlaceRowsInput {
  /** What the author typed / the words behind the tag. */
  query: string
  directory: EcclesiaSuggestion[]
  google: PlacePrediction[]
  /** Owner switch: may Google rows offer "Link and replace"? */
  googleReplaceEnabled: boolean
  /** What the tag is ALREADY linked to: it is shown as the selected row, never offered again. */
  linked?: { ecclesiaId?: string; ecclesiaRef?: string; placeId?: string }
}

/**
 * Directory matches first; Google results only when the directory has NO match;
 * and a final "keep as typed" row only when nothing at all matched.
 */
export function buildPlaceRows(input: PlaceRowsInput): Array<LookupRow<EcclesiaSuggestion | PlacePrediction | string>> {
  const { query, google, googleReplaceEnabled, linked } = input
  const isLinked = !!(linked && (linked.ecclesiaId || linked.ecclesiaRef || linked.placeId))
  const directory = input.directory.filter(
    (e) =>
      !(
        linked &&
        ((linked.ecclesiaId && e.ecclesiaId === linked.ecclesiaId) ||
          (linked.ecclesiaRef && norm(e.name) === norm(linked.ecclesiaRef)))
      )
  )
  if (input.directory.length > 0) {
    return directory.map((e, i) => ({
      key: `d:${e.ecclesiaId || slugifyEcclesia(e.name)}:${i}`,
      source: 'directory' as const,
      title: e.name,
      subtitle: placeRegion(e) || undefined,
      canReplace: true,
      payload: e,
    }))
  }
  if (google.length > 0) {
    return google
      .filter((p) => !(linked?.placeId && p.placeId === linked.placeId))
      .map((p) => ({
      key: `g:${p.placeId}`,
      source: 'google' as const,
      title: p.mainText || p.description,
      subtitle: p.secondaryText || undefined,
      canReplace: googleReplaceEnabled,
      payload: p,
    }))
  }
  const typed = query.trim()
  // Already linked: "keep as typed" is what Un-link is for.
  if (typed.length >= 2 && !isLinked) {
    return [{ key: 'typed', source: 'typed', title: typed, canReplace: false, payload: typed }]
  }
  return []
}

export function buildPersonRows(
  query: string,
  allPeople: PersonSuggestion[],
  /** The directory person this tag is ALREADY linked to: shown as the selected row, never offered again. */
  linkedId?: string
): Array<LookupRow<PersonSuggestion | string>> {
  const people = linkedId ? allPeople.filter((p) => p.id !== linkedId) : allPeople
  const rows: Array<LookupRow<PersonSuggestion | string>> = people.map((p) => ({
    key: `p:${p.id}`,
    source: 'person' as const,
    title: personRowTitle(p),
    canReplace: true,
    payload: p,
  }))
  const typed = query.trim()
  if (typed.length >= 2 && !linkedId) {
    // The final "?" row: a visiting person, kept as typed, no directory link.
    rows.push({ key: 'visiting', source: 'typed', title: '?', subtitle: typed, canReplace: false, payload: typed })
  }
  return rows
}

/** "Alex Example - Toronto East": same-name people are told apart by ecclesia. */
export function personRowTitle(p: PersonSuggestion): string {
  return p.ecclesia ? `${p.name} - ${p.ecclesia}` : p.name
}

// ---- Place: link / replace / un-link ------------------------------------------

/** Which role a place lookup serves. */
export type PlaceRole = 'venue' | 'home' | 'host'

export interface LinkResult<B> {
  block: B
  /** Set only by "Link and replace": the author's new words. */
  replaceWords?: string
}

/** Is this location linked to a directory ecclesia or a Google place? */
export function isPlaceLinked(block: LocationBlock): boolean {
  return !!(block.ecclesiaId || block.ecclesiaRef || block.placeId)
}

/** The author's words are kept on the block even when they were only an on-screen summary. */
function keepWords<B extends { text?: string }>(block: B, words: string): B {
  return block.text || !words.trim() ? block : { ...block, text: words }
}

/** Fields a link sets or clears: re-linking never leaves the previous place's detail behind. */
const PLACE_IDENTITY_CLEARED: Partial<LocationBlock> = {
  ecclesiaRef: undefined,
  ecclesiaId: undefined,
  placeId: undefined,
  venueName: undefined,
  city: undefined,
  province: undefined,
  country: undefined,
  address: undefined,
  postalCode: undefined,
  lat: undefined,
  lng: undefined,
}

/**
 * Linking a Google place or keeping words as typed must NEVER wipe what the
 * author already has on the place (its venue name and address): that detail is
 * theirs. Only what a link itself brought is dropped.
 */
const LINK_ONLY_CLEARED: Partial<LocationBlock> = {
  ecclesiaRef: undefined,
  ecclesiaId: undefined,
  placeId: undefined,
}

/** Directory-linked details came from the directory, so un-linking one clears them; the author's own address stays. */
function detailsToDrop(block: LocationBlock): Partial<LocationBlock> {
  return block.ecclesiaId || block.ecclesiaRef ? PLACE_IDENTITY_CLEARED : LINK_ONLY_CLEARED
}

export function linkDirectoryPlace(
  block: LocationBlock,
  e: EcclesiaSuggestion,
  mode: 'link' | 'replace',
  words: string,
  role: PlaceRole = 'venue'
): LinkResult<LocationBlock> {
  let next: LocationBlock
  if (role === 'venue') {
    next = ecclesiaToLocationBlock(e, { ...block, ...PLACE_IDENTITY_CLEARED })
  } else {
    // A speaker's home / a host ecclesia is the ecclesia itself, not its street address.
    next = {
      ...block,
      ...PLACE_IDENTITY_CLEARED,
      mode: 'ecclesia',
      ecclesiaRef: e.name,
      ecclesiaId: e.ecclesiaId || slugifyEcclesia(e.name),
      venueName: e.name,
      city: e.city,
      province: e.province,
      country: e.country,
    }
  }
  return mode === 'replace'
    ? { block: { ...next, text: directoryPlaceText(e) }, replaceWords: directoryPlaceText(e) }
    : { block: keepWords(next, words) }
}

/**
 * A Google result: ONLY the place_id is stored, beside the author's words.
 * Google's formatted address is never persisted on the block (it is shown for
 * choosing, and used as the new words only by "Link and replace").
 */
export function linkGooglePlace(
  block: LocationBlock,
  p: PlacePrediction,
  mode: 'link' | 'replace',
  words: string
): LinkResult<LocationBlock> {
  const next: LocationBlock = { ...block, ...detailsToDrop(block), mode: 'geo', placeId: p.placeId }
  if (mode === 'replace') {
    const text = p.description || p.mainText
    return { block: { ...next, text }, replaceWords: text }
  }
  return { block: keepWords(next, words) }
}

/** "Keep as typed": the words stay, nothing is linked. */
export function keepPlaceAsTyped(block: LocationBlock, words: string): LocationBlock {
  return keepWords({ ...block, ...detailsToDrop(block), mode: 'plain' }, words)
}

/** Un-link: clears the link and the details it brought; the author's words and own address stay. */
export function unlinkPlace(block: LocationBlock, words: string): LocationBlock {
  return keepWords({ ...block, ...detailsToDrop(block), mode: 'plain' }, words)
}

/** The currently linked place as a selected row. */
export function selectedPlaceRow(block: LocationBlock, words: string): LookupRow | null {
  if (!isPlaceLinked(block)) return null
  const title = block.ecclesiaRef || block.venueName || block.text || words || 'Place'
  const subtitle = [block.city, block.province].filter(Boolean).join(', ')
  return { key: 'selected', source: block.placeId ? 'google' : 'directory', title, subtitle: subtitle || undefined, canReplace: false }
}

// ---- Person: link / replace / un-link ------------------------------------------

/** The linked person on a block (the one with a directory id), if any. */
export function linkedPerson(block: PersonBlock): BlockPerson | undefined {
  return block.people.find((p) => p.personId)
}

/** Name as the post spells a directory person: honorific from the author's words, then the name. */
export function personReplacementText(person: BlockPerson): string {
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ')
  return person.title ? `${person.title} ${name}`.trim() : name
}

export function linkDirectoryPerson(
  block: PersonBlock,
  s: PersonSuggestion,
  mode: 'link' | 'replace',
  words: string
): LinkResult<PersonBlock> {
  const person = suggestionToPerson(s)
  const title = parsePersonPhrase(words).title
  if (title) person.title = title
  const next: PersonBlock = { ...block, people: [person] }
  if (mode === 'replace') {
    const text = personReplacementText(person)
    return { block: { ...next, text }, replaceWords: text }
  }
  return { block: keepWords(next, words) }
}

/** The "?" row: the typed name kept as a visiting person. No directory link, ecclesia blank. */
export function keepPersonAsTyped(block: PersonBlock, typed: string, words: string): PersonBlock {
  const parsed = parsePersonPhrase(typed)
  const person: BlockPerson = { id: block.people[0]?.id || 'p', firstName: parsed.firstName }
  if (parsed.lastName) person.lastName = parsed.lastName
  if (parsed.title) person.title = parsed.title
  return keepWords({ ...block, people: [person] }, words)
}

/** Un-link: drops the directory link (and its ecclesia); the name as written stays. */
export function unlinkPerson(block: PersonBlock, words: string): PersonBlock {
  return keepPersonAsTyped(block, words || personReplacementText(linkedPerson(block) ?? { id: 'p', firstName: '' }), words)
}

export function selectedPersonRow(block: PersonBlock): LookupRow | null {
  const p = linkedPerson(block)
  if (!p) return null
  return {
    key: 'selected',
    source: 'person',
    title: personRowTitle({ id: p.personId ?? '', name: [p.firstName, p.lastName].filter(Boolean).join(' '), ecclesia: p.ecclesia }),
    canReplace: false,
  }
}

// ---- Registration: the contact ------------------------------------------------

/** What a picked contact record actually has. A checkbox exists only for what is true here. */
export interface ContactDetails {
  email?: string
  phone?: string
}

export const hasContactEmail = (d: ContactDetails | undefined) => !!d?.email?.trim()
export const hasContactPhone = (d: ContactDetails | undefined) => !!d?.phone?.trim()

/** A picked person → the registration's named contact (the name is the safe fallback). */
export function pickPersonContact(block: RegistrationBlock, s: PersonSuggestion): RegistrationBlock {
  const { firstName, lastName } = suggestionToPerson(s)
  return {
    ...block,
    contactPerson: { firstName, ...(lastName ? { lastName } : {}), personId: s.id || undefined },
    contactEmail: undefined,
    contactPhone: undefined,
  }
}

/** A picked place (an ecclesia) → the registration's named contact. */
export function pickPlaceContact(block: RegistrationBlock, e: EcclesiaSuggestion): RegistrationBlock {
  return { ...block, contactPerson: { firstName: e.name }, contactEmail: undefined, contactPhone: undefined }
}

/**
 * Tick / untick "Email" or "Phone". Ticking copies the record's value onto the
 * block; unticking removes it. A detail the record does not have is never set.
 * The named contact is kept, so the publish rule (a name whenever there are
 * contact details) still holds.
 */
export function toggleContactDetail(
  block: RegistrationBlock,
  field: 'email' | 'phone',
  on: boolean,
  details: ContactDetails
): RegistrationBlock {
  const key = field === 'email' ? 'contactEmail' : 'contactPhone'
  const value = details[field]?.trim()
  if (on && !value) return block
  return { ...block, [key]: on ? value : undefined }
}

/** Un-link the contact: the name and both details go together (details need a name). */
export function unlinkContact(block: RegistrationBlock): RegistrationBlock {
  const { contactPerson: _p, contactEmail: _e, contactPhone: _t, ...rest } = block
  return rest as RegistrationBlock
}

/** Does this block still satisfy "details need a named contact"? */
export function contactRuleHolds(block: RegistrationBlock): boolean {
  return registrationContactError(block) === null
}
