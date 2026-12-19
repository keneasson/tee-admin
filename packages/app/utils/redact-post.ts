/**
 * The single read boundary for the unified Post model (design §4).
 *
 * `redactPost(post, viewer, { channel })` walks a post's typed blocks and:
 *   1. REACH-gates the post, then each block, by {@link Visibility} vs the
 *      viewer's tier (channel-aware — the curated newsletter email is a member
 *      audience, design §8.2). A block the viewer can't reach is dropped.
 *   2. PII-scrubs each surviving block's fields by class (§4 table), reusing the
 *      viewer-pii primitives so name/location/bio shaping lives in ONE place.
 *
 * Sanitation happens HERE, before serialization — a redacted post literally
 * cannot carry a surname / street address / obituary (no ship-then-hide leak).
 * Obtaining full data requires an explicit reveal-tier Viewer or the
 * `newsletter-email` channel (design §4.1: the narrow, audited full-data door).
 *
 * Pure + I/O-free — unit-tests cleanly, runs in any context. Cross-platform:
 * no platform imports.
 */

import type {
  Block,
  LocationBlock,
  PersonBlock,
  Post,
  RegistrationBlock,
  TimeBlock,
  Visibility,
} from '../types/post'
import {
  canRevealPii,
  noteWithheld,
  revealBio,
  shapeLocation,
  shapePersonName,
  type Channel,
  type Viewer,
  type Withheld,
} from './viewer-pii'
import { occasionIsPiiBearing } from './occasion-pii'
import { findMarkers, flattenMarkers, markerFor } from '../features/post-editor/inline-markers'

interface RedactOptions {
  channel?: Channel
}

// Reach ranks — higher sees more. Mirrors the assurance/role ladder.
const VISIBILITY_RANK: Record<Visibility, number> = {
  public: 0,
  recognized: 1,
  members: 2,
  admins: 3,
}

/**
 * The reach tier a (viewer, channel) can see UP TO. Channel-aware: the curated
 * `newsletter-email` renders at member tier (§8.2). Otherwise derived from the
 * viewer's assurance + effective role (already capped for recognized viewers).
 */
function viewerReach(viewer: Viewer, channel: Channel): number {
  if (channel === 'newsletter-email') return VISIBILITY_RANK.members
  if (viewer.assurance === 'anonymous') return VISIBILITY_RANK.public
  if (viewer.assurance === 'authenticated' && (viewer.role === 'owner' || viewer.role === 'admin')) {
    return VISIBILITY_RANK.admins
  }
  // Any identified reader — an email-link (recognized) visitor or a signed-in
  // member/guest — sees what the member newsletter shows: members reach (#252).
  // A web reader must never see less than the email that sent them here.
  return VISIBILITY_RANK.members
}

/** Reach gate: may this (viewer, channel) see content at `visibility`? */
export function canSee(
  visibility: Visibility,
  viewer: Viewer,
  channel: Channel = 'public-web'
): boolean {
  return viewerReach(viewer, channel) >= VISIBILITY_RANK[visibility]
}

function redactPerson(
  block: PersonBlock,
  viewer: Viewer,
  channel: Channel,
  withheld: Withheld
): PersonBlock {
  if (!canRevealPii(viewer, channel)) {
    for (const p of block.people) {
      if (p.lastName) noteWithheld(withheld, 'name')
      if (p.bio) noteWithheld(withheld, 'bio')
      if (p.contact) noteWithheld(withheld, 'contact')
    }
  }
  // The author's own words (#390) usually carry the surname ("Bro. John
  // Smith"). Below the reveal tier the surname is withheld, so the words are
  // too: the phrase then reads from the first-name floor, never a View-Source leak.
  const { text, ...rest } = block
  const keepText = canRevealPii(viewer, channel) || !block.people.some((p) => p.lastName)
  return {
    ...rest,
    ...(keepText && text ? { text } : {}),
    people: block.people.map((p) => {
      // shapePersonName drops lastName below reveal tier — no View-Source leak.
      const named = shapePersonName(p, viewer, channel)
      const out: PersonBlock['people'][number] = {
        id: p.id, // pii:'none' — always carried (keying, not shown)
        firstName: named.firstName,
      }
      if (named.lastName) out.lastName = named.lastName
      const bio = revealBio(p.bio, viewer, channel)
      if (bio) out.bio = bio
      // contact-class — dropped below reveal tier, and SAID so (#254): the view
      // shows "Sign in to view contact details" instead of an empty slot.
      if (p.contact) {
        if (canRevealPii(viewer, channel)) out.contact = p.contact
        else out.contactWithheld = true
      }
      // LINKAGE to the Contact List record. Carried only at the tier that may
      // see contact-class detail: the Contact List is itself member-gated, so a
      // link shown to anon would both 403 and reveal that the person is in the
      // directory. redactPerson rebuilds by allowlist, so omitting it here is
      // what keeps it out — it is never carried by accident.
      if (p.personId && canRevealPii(viewer, channel)) out.personId = p.personId
      // The public reads a first name only ("John", owner decision
      // 2026-12-13); title and ecclesia come with the full name.
      if (canRevealPii(viewer, channel)) {
        if (p.ecclesia) out.ecclesia = p.ecclesia
        if (p.title) out.title = p.title
      }
      if (typeof p.age === 'number') out.age = p.age
      if (p.label) out.label = p.label
      return out
    }),
  }
}

/**
 * Shape a LocationBlock. Reuses `shapeLocation` for the venue+city floor and the
 * private-residence drop. Returns `null` when the whole block must disappear
 * (private residence, non-reveal viewer) so `redactPost` can filter it out.
 */
function redactLocation(
  block: LocationBlock,
  viewer: Viewer,
  channel: Channel,
  withheld: Withheld
): LocationBlock | null {
  if (
    !canRevealPii(viewer, channel) &&
    (block.privateResidence ||
      block.address ||
      block.postalCode ||
      block.lat !== undefined ||
      block.directions ||
      block.mapsUrl)
  ) {
    noteWithheld(withheld, 'location-precise')
  }
  const shaped = shapeLocation(
    {
      venueName: block.venueName,
      city: block.city,
      province: block.province,
      address: block.address,
      postalCode: block.postalCode,
      lat: block.lat,
      lng: block.lng,
      privateResidence: block.privateResidence,
    },
    viewer,
    channel
  )
  if (!shaped) return null // private residence, non-reveal — drop whole block

  if (canRevealPii(viewer, channel)) return block // reveal tier keeps everything

  // Non-reveal: rebuild carrying ONLY the safe floor + non-PII fields. Precise
  // street/geo/directions/maps are omitted from the object entirely.
  const out: LocationBlock = {
    id: block.id,
    kind: 'location',
    mode: block.mode,
  }
  if (block.visibility) out.visibility = block.visibility
  // The author's words (#390) were already prose in the post; a tag links them,
  // it does not make them more private.
  // But words that spell out a street address read as the town for the
  // public: "a location in Cambridge", not "341 This Place, Cambridge".
  if (block.text) out.text = publicPlaceWords(block.text, block.address, shaped.city)
  if (block.ecclesiaRef) out.ecclesiaRef = block.ecclesiaRef
  if (block.placeId) out.placeId = block.placeId // pii:'none'
  if (block.label) out.label = block.label
  if (shaped.venueName) out.venueName = shaped.venueName
  if (shaped.city) out.city = shaped.city
  if (shaped.province) out.province = shaped.province
  if (block.country) out.country = block.country
  if (block.onlineMeeting || block.onlineWithheld) {
    out.onlineWithheld = true
    noteWithheld(withheld, 'online')
  }
  return out
}

/**
 * The author's place words, safe for the public. Words naming a hall, an
 * ecclesia or a town stay as written. Words that contain the street address,
 * or a house number ("341 Main St"), become "a location in {town}" (so "Supper
 * is at …" still reads), or "a private location" when no town is known.
 */
export function publicPlaceWords(text: string, address: string | undefined, city: string | undefined): string {
  const hasAddress =
    (!!address && text.toLowerCase().includes(address.toLowerCase())) || /\b\d{1,6}[a-z]?\s+[a-z]/i.test(text)
  if (!hasAddress) return text
  return city ? `a location in ${city}` : 'a private location'
}

function redactRegistration(
  block: RegistrationBlock,
  viewer: Viewer,
  channel: Channel,
  withheld: Withheld
): RegistrationBlock {
  // A referenced contact was already shaped for this viewer at read
  // (`resolvePostReferences`); report what it withheld. A `scope` gap is not
  // something signing in fixes, so it does not raise the sign-in banner.
  if (block.contactWithheld && block.contactWithheldReason !== 'scope') noteWithheld(withheld, 'contact')
  if (canRevealPii(viewer, channel)) return block
  // contact-class — drop email/phone; keep the public registration url + logistics.
  const { contactEmail: _e, contactPhone: _p, contactPerson, ...rest } = block
  const out: RegistrationBlock = rest
  // name-class — the contact's FIRST NAME is the floor and always survives
  // ("Contact Ann"); surname + directory linkage do not.
  if (contactPerson?.firstName) {
    out.contactPerson = { firstName: contactPerson.firstName }
    if (contactPerson.lastName) noteWithheld(withheld, 'name')
  }
  if (block.contactEmail || block.contactPhone) {
    noteWithheld(withheld, 'contact')
    out.contactWithheld = true
  }
  return out
}

/**
 * Scrub a single block's PII fields for a (viewer, channel). Returns `null` when
 * the block must be removed (a private-residence location for a non-reveal
 * viewer). Reach gating is done by the caller. Blocks with no PII-class fields
 * (time, flyer, link, text) pass through unchanged — text/flyer are protected by
 * their `visibility` reach gate, not by field scrubbing.
 */
/**
 * A program's names (#398): the public reads "Class 1 - Joab", never a
 * surname — the same first-name rule as a Person tag. The lines are otherwise
 * kept as typed. A time block with no slots passes through untouched.
 */
function redactProgram(block: TimeBlock, viewer: Viewer, channel: Channel, withheld: Withheld): TimeBlock {
  if (!block.slots?.length || canRevealPii(viewer, channel)) return block
  let text = block.text
  let changed = false
  const slots = block.slots.map((slot) => {
    if (!slot.who) return slot
    const first = publicFirstName(slot.who)
    if (first === slot.who) return slot
    changed = true
    if (text) text = text.split(slot.who).join(first)
    return { ...slot, who: first, line: slot.line.split(slot.who).join(first) }
  })
  if (!changed) return block
  noteWithheld(withheld, 'name')
  const out: TimeBlock = { ...block, slots }
  if (text !== undefined) out.text = text
  return out
}

/** "Bro. John Smith" → "John"; "Joab" → "Joab". */
export function publicFirstName(name: string): string {
  const words = name.replace(/^(?:Bro|Sis|Brother|Sister|Mr|Mrs|Ms|Dr)\.?\s+/i, '').trim().split(/\s+/)
  return words[0] || name
}

export function redactBlock(
  block: Block,
  viewer: Viewer,
  channel: Channel = 'public-web',
  withheld: Withheld = []
): Block | null {
  switch (block.kind) {
    case 'person':
      return redactPerson(block, viewer, channel, withheld)
    case 'location':
      return redactLocation(block, viewer, channel, withheld)
    case 'registration':
      return redactRegistration(block, viewer, channel, withheld)
    case 'time':
      return redactProgram(block, viewer, channel, withheld)
    case 'text':
    case 'flyer':
    case 'link':
      return block
  }
}

/**
 * Redact a whole post for a (viewer, channel). Returns `null` when the viewer
 * cannot reach the post at all. Otherwise: drops blocks the viewer can't reach,
 * then PII-scrubs the survivors.
 */
export function redactPost(
  post: Post,
  viewer: Viewer,
  opts: RedactOptions = {}
): Post | null {
  const channel: Channel = opts.channel ?? 'public-web'
  if (!canSee(post.visibility, viewer, channel)) return null

  const blocks: Block[] = []
  const withheld: Withheld = []

  // Attachments (uploaded images / PDFs) can carry PII baked into pixels, which
  // no field scrub can find. Under a PII-bearing occasion they are withheld from
  // anyone who may not reveal PII — the same viewers who lose gated prose — and
  // so is any inline image that PLACES one of them (it is the same file).
  const gateAttachments =
    occasionIsPiiBearing(post.occasion) &&
    (post.attachments?.length ?? 0) > 0 &&
    !canRevealPii(viewer, channel)
  const gatedAttachmentIds = new Set(gateAttachments ? post.attachments!.map((a) => a.id) : [])

  for (const block of post.blocks) {
    if (block.kind === 'flyer' && gatedAttachmentIds.has(block.document?.id)) {
      noteWithheld(withheld, 'members-content')
      continue
    }
    const reach = block.visibility ?? post.visibility
    if (!canSee(reach, viewer, channel)) {
      // Only prompt for what signing in would actually reveal — admin-only
      // blocks are hidden from members too, so they are not "withheld" from you.
      if (VISIBILITY_RANK[reach] <= VISIBILITY_RANK.members) noteWithheld(withheld, 'members-content')
      continue
    }
    const redacted = redactBlock(block, viewer, channel, withheld)
    if (redacted) blocks.push(redacted)
  }

  // An inline value the author placed in a sentence leaves a `{{kind:id}}` marker
  // in the surrounding prose. If redaction just dropped that block for this
  // viewer, the marker must go too — otherwise the redacted Post is internally
  // inconsistent, and any consumer reading `body` directly (a summary line, a
  // plain-text mail part, search indexing) would ship a literal `{{person:p3}}`
  // where a withheld name used to be. Renderers already collapse an unresolvable
  // marker; this makes the DATA correct rather than relying on every reader to
  // be careful.
  const out: Post = { ...post, blocks: dropDanglingMarkers(blocks) }
  if (gateAttachments) {
    delete out.attachments
    noteWithheld(withheld, 'members-content')
  }
  if (withheld.length > 0) out.withheld = withheld
  return out
}

/**
 * Remove markers whose target block did not survive redaction, leaving clean
 * prose. Markers whose block IS present are untouched.
 */
function dropDanglingMarkers(blocks: Block[]): Block[] {
  const survivors = new Set(blocks.map((b) => b.id))
  return blocks.map((block) => {
    if (block.kind !== 'text' || typeof block.body !== 'string') return block
    const markers = findMarkers(block.body)
    if (markers.length === 0) return block
    if (markers.every((m) => survivors.has(m.id))) return block
    return {
      ...block,
      body: flattenMarkers(
        block.body,
        // A surviving block keeps its marker (the renderer resolves it); only a
        // dropped one collapses, which `flattenMarkers` does for a missing id.
        (b) => markerFor(b),
        new Map(blocks.filter((b) => survivors.has(b.id)).map((b) => [b.id, b] as const))
      ),
    }
  })
}

/** Redact a list of posts, dropping any the viewer cannot reach. */
export function redactPosts(
  posts: Post[],
  viewer: Viewer,
  opts: RedactOptions = {}
): Post[] {
  const out: Post[] = []
  for (const p of posts) {
    const r = redactPost(p, viewer, opts)
    if (r) out.push(r)
  }
  return out
}
