/**
 * Unified Post model — PII-aware by construction.
 *
 * One entity for News AND Events. "Event-shaped" vs "news-shaped" is DERIVED
 * from `lifecycle`, not a type. Every block field that can hold PII carries a
 * declared {@link PiiClass}, so redaction is a single server-side traversal
 * (`redactPost`) instead of an audit of every string-interpolation site.
 *
 * Phase 0 of the Consolidated CMS epic (#131). See
 * docs/UNIFIED_POST_MODEL_DESIGN.md §2–§3 for the design this file realizes.
 *
 * Cross-platform: pure types, no platform imports — safe to import from web,
 * native, and email render paths.
 */

import type { DocumentAttachment, EventSharingScope, OnlineMeetingInfo } from './events'
import type { RichNode } from '../features/post-editor/rich-text'
import type { Withheld } from '../utils/viewer-pii'
import type { SmartWithheldReason } from './smart-refs'

// Re-export so the post model is a single import surface for consumers. The
// canonical PiiClass definition lives in viewer-pii.ts (the redaction primitive);
// re-exporting avoids a second, divergable copy.
export type { PiiClass } from '../utils/viewer-pii'

/**
 * Post reach ladder (design §8.4): public < recognized < members < admins.
 * Maps onto the assurance tiers + access roles. Gates whether a viewer can see
 * the post (or block) AT ALL — distinct from per-field PII scrubbing.
 */
export type Visibility = 'public' | 'recognized' | 'members' | 'admins'

/**
 * Geo reach of a post (own ecclesia / region / global). Reuses the existing
 * event sharing scope so there is ONE sharing resolver for posts.
 */
export type SharingScope = EventSharingScope

/**
 * Occasion is DATA, not a code path (design §8.5). One generic post; occasion
 * tags free-combine (e.g. `['wedding','shower']`). Legacy `EventType` values and
 * news categories map onto these during adaptation — no new code per occasion.
 */
/**
 * Exposure states. `'ready'` is the LEGACY spelling of `'published'`, accepted
 * on read so records written before the rename still load; it is normalized
 * away at the read boundary and never written.
 */
export type PostStatus = 'draft' | 'published' | 'archived'
export type LegacyPostStatus = PostStatus | 'ready'

export type OccasionTag =
  | 'baptism'
  | 'wedding'
  | 'shower'
  | 'funeral'
  | 'engagement'
  | 'study-weekend'
  | 'general'
  | 'recurring'
  | 'election-cycle'
  | 'news'
  | 'medical'
  | 'announcement'

export type BlockKind =
  | 'text'
  | 'person'
  | 'location'
  | 'time'
  | 'flyer'
  | 'registration'
  | 'link'

/**
 * Kinds that read naturally as a phrase inside prose. A flyer or a registration
 * panel is structurally standalone; a time, a person, a place or a link is a
 * value the author is likely to mention mid-sentence.
 *
 * NOTE this is a hint for the toolbar, NOT a layout property. Where a block
 * renders is DERIVED from where its marker sits in the prose (see
 * `inline-markers.ts`): a marker alone on its line stacks; a marker among words
 * flows inline. Layout is never a field an author sets — the stack just happens
 * to be stacked.
 */
export const PHRASE_KINDS = ['time', 'person', 'location', 'link'] as const
export type PhraseKind = (typeof PHRASE_KINDS)[number]

export function isPhraseKind(kind: BlockKind): kind is PhraseKind {
  return (PHRASE_KINDS as readonly string[]).includes(kind)
}

export interface BlockBase {
  id: string
  kind: BlockKind
  /**
   * Optional per-block override of {@link Post.visibility} (e.g. a flyer or an
   * obituary text block set to `members`). When absent the block inherits the
   * post's reach.
   */
  visibility?: Visibility
  /**
   * THE AUTHOR'S OWN WORDS for a phrase tagged in their prose (#390): exactly
   * what they selected — "Bro. John Smith (Cambridge Ecclesia)", "January
   * 15 - 17, 2027", "Cambridge CYC". Tagging LINKS these words to a record or a
   * value; it never rewrites them, so an inline phrase always renders this text
   * verbatim and the structured fields are the link behind it. Absent on a block
   * inserted blank (then the structured fields render, as before).
   */
  text?: string
}

/**
 * Rich text / markdown. Copy-paste-from-email lands here. Free prose can hide
 * PII the redactor can't locate, so under a PII-bearing occasion this block
 * defaults to `visibility: 'members'` (design §5, §8.3) — anon simply never sees
 * it. `containsPii` drives a save-time author warning + future auto-detection.
 */
export interface TextBlock extends BlockBase {
  kind: 'text'
  /**
   * The plain-markdown PROJECTION of {@link TextBlock.rich} — always derived
   * from it when `rich` is present, never hand-edited.
   *
   * It is not deprecated. It is the graceful-degradation path (plain-text mail
   * parts, summaries, search) and the reason every renderer that predates
   * `rich` keeps working unchanged. Lossy by design: a mark markdown cannot
   * spell (underline, highlight, alignment) is absent here but preserved on
   * `rich`. See ADR-0004.
   */
  body: string
  /**
   * Lossless rich text. Source of truth when present.
   *
   * Storage captures every mark the editor can produce, whether or not any
   * renderer displays it yet; renderers upgrade one at a time and ignore marks
   * they do not know. Portable JSON — no Lexical or DOM types — so an Expo
   * canvas can read and write it (ADR-0003 §3, ADR-0004).
   */
  rich?: RichNode[]
  containsPii: boolean
}

/** A person's field-classes: firstName always shown; lastName/bio/contact gated. */
export interface BlockPerson {
  id: string // pii:'none' — stable per-entry id (React keying; NOT shown/PII)
  firstName: string // pii:'name' — ALWAYS shown (first-name floor)
  lastName?: string // pii:'name' — dropped below reveal tier
  bio?: string // pii:'bio' — obituary / testimony / about — hidden below member
  contact?: string // pii:'contact' — phone / personal email — hidden below member
  /**
   * pii:'none' — set ONLY by the redactor (never stored): this person HAD
   * contact detail that was withheld from this reader. The view renders
   * "Sign in to view contact details" in its place — never an empty slot (#254).
   */
  contactWithheld?: boolean
  /**
   * pii:'none' — LINKAGE to the Contact List record this person is, when they
   * were picked from the directory (`/api/people` → `/people/{personId}`).
   *
   * The display fields stay a SNAPSHOT so the post still renders if the record
   * later changes and so redaction operates on the copied values; this is the
   * pointer alongside it, not a replacement for it. Absent for a visiting
   * speaker or anyone typed free-hand.
   */
  personId?: string
  ecclesia?: string // pii:'none'
  title?: string // pii:'none' — honorific (Brother/Sister/…)
  age?: number // pii:'none'
  /** pii:'none' — sub-role label (e.g. 'proposer', 'best man'). */
  label?: string
}

export interface PersonBlock extends BlockBase {
  kind: 'person'
  role: 'speaker' | 'candidate' | 'deceased' | 'bride' | 'groom' | 'sponsor' | 'contact' | 'other'
  people: BlockPerson[]
}

/**
 * Location — geo-aware address | plain text address | inherit-from-ecclesia.
 * `venueName`/`city`/`province`/`country` are the anon-safe floor (pii:'none');
 * `address`/`postalCode`/`lat`/`lng`/`directions`/`mapsUrl` are
 * `location-precise` and coarsened/hidden for anon. A `privateResidence` block
 * is dropped ENTIRELY for anon (design §8.1).
 */
export interface LocationBlock extends BlockBase {
  kind: 'location'
  mode: 'geo' | 'plain' | 'ecclesia'
  ecclesiaRef?: string // when mode==='ecclesia' — the ecclesia NAME (display + directory link)
  /**
   * pii:'none' — the REFERENCE (plan §0 R6): the ecclesia's stable id, set when
   * it was picked from the directory. `POST /api/smart-refs` resolves it to the
   * ecclesia's current location and offices for the viewer.
   */
  ecclesiaId?: string
  /**
   * pii:'none' — a Google Places `place_id`, set when the author linked their
   * words to a Google result. ONLY the id is kept (never Google's formatted
   * address text); the author's own words stay in `text`.
   */
  placeId?: string
  label?: string // e.g. 'Service', 'Visitation', 'Ceremony', 'Reception'
  venueName?: string // pii:'none'
  city?: string // pii:'none' (coarse — safe floor)
  province?: string // pii:'none'
  country?: string // pii:'none'
  address?: string // pii:'location-precise'
  postalCode?: string // pii:'location-precise'
  lat?: number // pii:'location-precise'
  lng?: number // pii:'location-precise'
  directions?: string // pii:'location-precise'
  parkingInfo?: string // pii:'location-precise'
  mapsUrl?: string // pii:'location-precise'
  /** Author toggle: a private residence is hidden whole for anon (design §8.1). */
  privateResidence?: boolean
  // Members only (owner decision 2026-12-13): the link, ID and password let
  // anyone into the meeting. Below the reveal tier it is dropped and
  // `onlineWithheld` says there is one ("Also online, for members").
  onlineMeeting?: OnlineMeetingInfo
  onlineWithheld?: boolean
}

/**
 * Author-controlled reminder offset anchored to a {@link TimeBlock}'s `startsAt`
 * or a {@link RegistrationBlock}'s `deadline`. Extensible (data, not a code path
 * per-type — mirrors {@link OccasionTag}). Both offsets always resolve to a
 * THURSDAY, matching the weekly newsletter cadence (post-lifecycle.ts):
 *  - `'eve-of'` — the Thursday immediately before the anchor date (the Phase 4a
 *    "final reminder" rule; if the anchor itself IS a Thursday, the PRIOR
 *    Thursday, 7 days back).
 *  - `'week-before'` — the Thursday exactly 7 calendar days before the
 *    `'eve-of'` Thursday (so ~9–13 days before the anchor, always a Thursday).
 */
export type ReminderOffset = 'eve-of' | 'week-before'

/** Timezone-aware date/time. Presence of a FUTURE `startsAt` drives the event facet. */
export interface TimeBlock extends BlockBase {
  kind: 'time'
  label?: string // e.g. 'Service', 'Baptism', a schedule item title
  startsAt?: string // ISO-8601
  endsAt?: string // ISO-8601
  timezone?: string // IANA (e.g. 'America/Toronto')
  display?: string // free-text time when no ISO value (e.g. '7:30pm')
  /**
   * DATES ONLY — the words name days with no clock time: "January 15 - 17,
   * 2027" (#390). It does NOT mean "all day": a weekend is usually Friday
   * evening, Saturday afternoon and evening, Sunday morning, and the author
   * knows which. `startsAt` / `endsAt` (midnight of the first day, 23:59 of
   * the last, in `timezone`) only bound the days for listing and reminders;
   * readers are shown the dates and never a time. (Stored key kept as
   * `allDay` for the posts already saved.)
   */
  allDay?: boolean
  /**
   * pii:'none' — which reminder(s) to fire before `startsAt`. Unset (or empty)
   * ⇒ defaults to `['eve-of']`, preserving the Phase 4a behaviour exactly.
   */
  remind?: ReminderOffset[]
  /**
   * A program (#398): the words are several lines that start with times
   * ("2:00pm Class 1 - Joab"). Each line is a slot. The lines stay as typed on
   * `text`; the slots are the data behind them. pii: `who` is a person's name.
   */
  slots?: ProgramSlot[]
}

/** One line of a program, as wall-clock time in the block's `timezone`. */
export interface ProgramSlot {
  /** 'YYYY-MM-DD' when the program names its days; else the block's own date. */
  day?: string
  /** 'HH:mm' 24h */
  time: string
  /** 'HH:mm' 24h — the next slot's start on the same day. */
  until?: string
  /** What happens ("Class 1", "break"). */
  what: string
  /** Who leads it, as written ("Joab"). */
  who?: string
  /** The line exactly as typed. */
  line: string
}

/** PDF/image attachment. PII can be baked into pixels — unredactable — so under a
 * PII-bearing occasion this defaults to `visibility: 'members'` (design §5). */
export interface FlyerBlock extends BlockBase {
  kind: 'flyer'
  document: DocumentAttachment
  /**
   * pii:'none' — presentation-only display controls set from the doc-editor's
   * in-canvas image handles (Google-Docs style). Both the editor's live preview
   * and the published {@link PostView} honour them, so the document stays the
   * final version. Additive & optional: absent ⇒ full width, no rotation.
   */
  displayWidth?: number // percent of the content column, 10–100 (default 100)
  rotation?: number // degrees clockwise, one of 0 | 90 | 180 | 270 (default 0)
  /**
   * pii:'none' — how the placed image sits with the prose that follows it:
   * `'none'` (own line, default), `'left'` (image left, text beside it) or
   * `'right'`. Absent ⇒ `'none'`.
   */
  layout?: ImageLayout
}

export type ImageLayout = 'none' | 'left' | 'right'

/**
 * Who to contact about a registration — a PERSON, not a bare address, so there
 * is always a safe fallback to show (#254, ADR-0005): an unidentified reader
 * sees "Contact Ann — Sign in to view contact details", never nothing.
 */
export interface RegistrationContact {
  firstName: string // pii:'name' — ALWAYS shown (the floor)
  lastName?: string // pii:'name' — dropped below reveal tier
  /**
   * pii:'none' linkage — carried only at reveal tier (like BlockPerson). When
   * set it is the SOURCE (plan §0 R6, ADR-0006 §7): the block stores no email
   * or phone, and the post read fills them from the person's record for the
   * viewer (`resolvePostReferences`). Blocks without it keep their snapshot.
   */
  personId?: string
}

export interface RegistrationBlock extends BlockBase {
  kind: 'registration'
  required?: boolean
  deadline?: string // ISO-8601
  registrationUrl?: string // pii:'none'
  /** The named contact. REQUIRED to publish when contactEmail/contactPhone is set. */
  contactPerson?: RegistrationContact
  contactEmail?: string // pii:'contact'
  contactPhone?: string // pii:'contact'
  /** pii:'none' — set ONLY by the redactor: email/phone were withheld from this reader. */
  contactWithheld?: boolean
  /**
   * pii:'none' — set ONLY at read, for a `contactPerson.personId` contact: why
   * it was withheld (`sign-in`, or `scope` = the person's privacy does not
   * reach this signed-in reader). ADR-0005 rule 5.
   */
  contactWithheldReason?: SmartWithheldReason
  hasFee?: boolean
  fee?: number
  paymentInstructions?: string
  notes?: string
  /**
   * pii:'none' — which reminder(s) to fire before `deadline`. Unset (or empty)
   * ⇒ no deadline reminder (this is new, opt-in behaviour; Phase 4a had none).
   */
  remindDeadline?: ReminderOffset[]
}

export interface LinkBlock extends BlockBase {
  kind: 'link'
  url: string
  label?: string
}

export type Block =
  | TextBlock
  | PersonBlock
  | LocationBlock
  | TimeBlock
  | FlyerBlock
  | RegistrationBlock
  | LinkBlock

export interface PostLifecycle {
  publishDate?: string // when it becomes visible (source of truth)
  startsAt?: string // a FUTURE start ⇒ event-shaped; absent/past ⇒ news-shaped
  endsAt?: string
  expiresAt?: string // news retrospective window
}

export interface Post {
  id: string
  tenant: string // owning ecclesia/org (today's ownerEcclesia / ecclesiaId)
  authorId: string

  title: string
  occasion: OccasionTag[] // DATA, not a code path
  summary?: string // short, PII-safe headline/teaser (public floor)

  /**
   * pii:'none' — shared id linking related Posts into ONE story/series (design
   * "Connect/series"): a death's separate events (funeral, celebration-of-life
   * weeks later), or a recurring annual gathering's yearly instances. Posts
   * with the same `seriesId` cross-reference and can be browsed as a series.
   * Unset for a post with no known relations. Never PII — just an internal
   * grouping id, so the redactor carries it through unchanged.
   */
  seriesId?: string

  // Reach — coarse gate resolved vs viewer tier.
  visibility: Visibility
  sharingScope: SharingScope

  lifecycle: PostLifecycle

  blocks: Block[] // where all content (and all PII) lives
  /**
   * Every file uploaded to this post (images and PDFs), ALWAYS kept here even
   * after an image is placed inline — the safety copy if the inline one is
   * deleted by accident, and the "full details" download for a PDF flyer. An
   * image shows in the document ONLY where a FlyerBlock places it (matched by
   * `document.id`); an attachment never placed is offered in the Attachments
   * footer. PII: an attachment can carry PII in its pixels, so under a
   * PII-bearing occasion `redactPost` withholds the list from anyone who may not
   * reveal PII (see `redactAttachments`).
   */
  attachments?: DocumentAttachment[]
  /**
   * Set ONLY by `redactPost` (never stored): what was removed for this viewer —
   * scrubbed fields and whole blocks above their reach. The view MUST tell the
   * reader and offer sign-in whenever this is non-empty (#252).
   */
  withheld?: Withheld

  createdAt: string
  updatedAt: string
  /**
   * EXPOSURE — the single answer to "is this ready for readers?".
   *
   *  - `draft`     — a placeholder. Never appears on the web feed or in the
   *                  newsletter. Still SENDABLE as a one-off announcement email
   *                  (atomic and independently testable), which carries a DRAFT
   *                  warning.
   *  - `published` — live, unless `lifecycle.publishDate` is still in the
   *                  future, in which case it is scheduled.
   *  - `archived`  — END of the lifecycle: keep the record, drop it from the
   *                  lists. Not deleted, not live, not listed. Already honoured
   *                  by the repository (`archivePost`, and list reads filter it
   *                  out); deliberately NOT surfaced in the editor yet — it is a
   *                  retirement concern, not an authoring one.
   *
   * ONE word for exposure: **publish**. `'ready'` was the old spelling of
   * `'published'` and is accepted on read for records written before the rename
   * (`normalizePost` maps it); nothing writes it any more. Do not add a second
   * liveness flag — read it through `isPostLive()`.
   */
  status: PostStatus
}
