'use client'

import { useEffect, useState } from 'react'

import {
  YStack,
  XStack,
  Card,
  Text,
  H2,
  Separator,
  Image,
  Paragraph,
} from 'tamagui'
import {
  Calendar,
  Clock,
  MapPin,
  Users,
  FileImage,
  ClipboardCheck,
  Video,
} from '@tamagui/lucide-icons'
import type {
  Block,
  FlyerBlock,
  LinkBlock,
  LocationBlock,
  PersonBlock,
  Post,
  RegistrationBlock,
  TextBlock,
  TimeBlock,
} from '@my/app/types/post'
import { inlineSummary } from './inline-summary'
import { readerInline, programLines } from './reader-inline'
import { getUserTimezone } from '@my/app/utils/timezone'
import {
  blockIndex,
  findMarkers,
  flattenMarkers,
} from '@my/app/features/post-editor/inline-markers'
import { getPlatformDisplayName } from '@my/app/types/events'
import {
  formatFileSize,
  layoutItems,
  pageImageUrl,
  unplacedAttachments,
} from '@my/app/utils/post-attachments'
import { MarkdownLiteText } from '../markdown-lite-text'
import { ExtLink } from '../ext-link'
import { WithheldBanner, WithheldInline } from '../privacy/withheld-notice'
import { contactDisplayName } from '@my/app/features/post-editor/resolvers/registration-resolve'
import { trimUrlForDisplay } from '@my/app/features/post-editor/resolvers/link-resolve'
import {
  formatDateFacet,
  formatOccasions,
  blockPersonName,
  formatTimeBlock,
  locationAddressLines,
  locationMapsHref,
  looksLikeImage,
  personMetaLine,
  personRoleLabel,
} from './post-view-format'

/**
 * PostView — the READ-ONLY display twin of {@link PostEditor} (Consolidated CMS
 * epic #131, Phase 3). Given an ALREADY-REDACTED {@link Post} it renders the
 * header (title, occasion, date facet) and each block read-only, one renderer
 * per block kind — mirroring the editor's 7-kind coverage so the two stay in
 * lock-step.
 *
 * CONTRACT: `post` MUST be the output of `redactPost(post, viewer, {channel})`.
 * PostView does NO gating and NO PII scrubbing — a surname / precise address /
 * bio is present here ONLY because the redactor chose to reveal it. This keeps
 * the display dumb and the single redaction boundary authoritative (no
 * ship-then-hide leak: what isn't in the object can't render).
 *
 * Cross-platform: only Tamagui + Lucide + the shared `MarkdownLiteText` /
 * `ExtLink` primitives; no `next-*` imports; ternary JSX only (RN-safe).
 */
export interface PostViewProps {
  post: Post
  /**
   * Platform sign-in (returns to this page). When the redactor withheld
   * anything (`post.withheld`), PostView says so and offers this (#252).
   */
  onSignIn?: () => void
}

// ---- Per-kind block renderers -----------------------------------------------

function BlockHeader({
  icon: Icon,
  label,
}: {
  icon: React.FC<{ size?: number | string; color?: string }>
  label: string
}) {
  return (
    <XStack alignItems="center" gap="$2">
      <Icon size={16} color="$color10" />
      <Text fontSize="$3" fontWeight="600" color="$color10">
        {label}
      </Text>
    </XStack>
  )
}

/**
 * Prose, with any `{{kind:id}}` marker resolved to its value's one-line reading —
 * so "First class starts at {{time:t1}} (doors 1:30)" publishes as one sentence,
 * with the author's own words around the typed value preserved.
 *
 * A marker whose block is absent (deleted, or REDACTED AWAY for this viewer)
 * collapses to nothing rather than leaking `{{…}}`.
 */
function TextBlockView({ block, blocks }: { block: TextBlock; blocks?: Block[] }) {
  // Tags read as links / notes for this reader (#398). The reader's time zone
  // is only known in the browser, so it joins after the first paint (no
  // hydration mismatch with the server render).
  const [readerZone, setReaderZone] = useState<string | undefined>(undefined)
  useEffect(() => setReaderZone(getUserTimezone()), [])
  const body = flattenMarkers(
    block.body ?? '',
    (b) => readerInline(b, readerZone),
    blockIndex(blocks ?? [])
  )
  if (!body.trim()) return null
  return <MarkdownLiteText text={body} fontSize="$4" color="$color12" />
}

function PersonBlockView({ block, onSignIn }: { block: PersonBlock; onSignIn?: () => void }) {
  if (block.people.length === 0) return null
  return (
    <YStack gap="$2">
      <BlockHeader icon={Users} label={personRoleLabel(block.role)} />
      <YStack gap="$3">
        {block.people.map((person) => {
          const meta = personMetaLine(person)
          return (
            <YStack key={person.id} gap="$1">
              {/* LINKAGE, not a new field: a person picked from the Contact List
                  keeps its `personId`, so the name links to that record —
                  `/people/{id}` is the route the Contact List itself uses
                  (directory/people/page.tsx). Absent for a visiting speaker or a
                  free-typed name, and stripped by redaction below member tier. */}
              {person.personId ? (
                <ExtLink href={`/people/${encodeURIComponent(person.personId)}`}>
                  {blockPersonName(block, person)}
                </ExtLink>
              ) : (
                <Text fontSize="$4" fontWeight="600" color="$color12">
                  {blockPersonName(block, person)}
                </Text>
              )}
              {meta ? (
                <Text fontSize="$2" color="$color10">
                  {meta}
                </Text>
              ) : null}
              {/* Never an empty slot (#254): full contact, or say it's withheld. */}
              {person.contact ? (
                <Text fontSize="$3" color="$color11">
                  {person.contact}
                </Text>
              ) : person.contactWithheld ? (
                <WithheldInline what="contact details" onSignIn={onSignIn} />
              ) : null}
              {person.bio ? (
                <Paragraph fontSize="$3" color="$color11" whiteSpace="pre-wrap">
                  {person.bio}
                </Paragraph>
              ) : null}
            </YStack>
          )
        })}
      </YStack>
    </YStack>
  )
}

function LocationBlockView({ block, onSignIn }: { block: LocationBlock; onSignIn?: () => void }) {
  const lines = locationAddressLines(block)
  const mapsHref = locationMapsHref(block)
  const online = block.onlineMeeting

  // An 'ecclesia'-mode block with no captured fields is a read-time inherit
  // placeholder — nothing to show until inheritance is resolved.
  if (lines.length === 0 && !online && block.mode === 'ecclesia') {
    return null
  }

  return (
    <YStack gap="$2">
      <BlockHeader icon={MapPin} label={block.label || 'Location'} />
      {lines.length > 0 ? (
        <YStack gap="$0.5">
          {lines.map((line, i) => (
            <Text
              key={i}
              fontSize={i === 0 ? '$4' : '$3'}
              fontWeight={i === 0 ? '600' : '400'}
              color={i === 0 ? '$color12' : '$color11'}
            >
              {line}
            </Text>
          ))}
        </YStack>
      ) : null}
      {/* LINKAGE, not a new field: `ecclesiaRef` already holds the ecclesia NAME,
          which is exactly the key the Ecclesial Directory routes on
          (directory/ecclesias/page.tsx). It was stored and never used. */}
      {block.mode === 'ecclesia' && block.ecclesiaRef ? (
        <ExtLink href={`/directory/ecclesias/${encodeURIComponent(block.ecclesiaRef)}`}>
          {block.ecclesiaRef} in the Ecclesial Directory
        </ExtLink>
      ) : null}
      {mapsHref ? (
        <ExtLink href={mapsHref}>Get directions</ExtLink>
      ) : null}
      {block.directions ? (
        <Text fontSize="$3" color="$color11">
          {block.directions}
        </Text>
      ) : null}
      {block.parkingInfo ? (
        <Text fontSize="$3" color="$color11">
          Parking: {block.parkingInfo}
        </Text>
      ) : null}

      {online ? (
        <YStack
          gap="$1"
          marginTop="$2"
          padding="$2"
          borderRadius="$3"
          backgroundColor="$backgroundHover"
        >
          <XStack alignItems="center" gap="$2">
            <Video size={16} color="$color10" />
            <Text fontSize="$3" fontWeight="600" color="$color11">
              {online.platform ? getPlatformDisplayName(online.platform) : 'Online meeting'}
            </Text>
          </XStack>
          {online.link ? <ExtLink href={online.link}>Join online</ExtLink> : null}
          {online.meetingId ? (
            <Text fontSize="$3" color="$color11">
              Meeting ID: {online.meetingId}
            </Text>
          ) : null}
          {online.password ? (
            <Text fontSize="$3" color="$color11">
              Password: {online.password}
            </Text>
          ) : null}
          {online.dialInNumber ? (
            <Text fontSize="$3" color="$color11">
              Dial-in: {online.dialInNumber}
            </Text>
          ) : null}
          {online.additionalInfo ? (
            <Text fontSize="$3" color="$color11">
              {online.additionalInfo}
            </Text>
          ) : null}
        </YStack>
      ) : block.onlineWithheld ? (
        <XStack alignItems="center" gap="$2" marginTop="$2" flexWrap="wrap">
          <Video size={16} color="$color10" />
          <Text fontSize="$3" color="$color11">
            Also online, for members.
          </Text>
          <WithheldInline what="the link to join" onSignIn={onSignIn} />
        </XStack>
      ) : null}
    </YStack>
  )
}

function ProgramView({ block }: { block: TimeBlock }) {
  // Reader zone and "now" are the reader's, so they wait for the browser.
  const [reader, setReader] = useState<{ zone: string; now: Date } | null>(null)
  useEffect(() => setReader({ zone: getUserTimezone(), now: new Date() }), [])
  const lines = programLines(block, reader?.zone, reader?.now)
  return (
    <YStack gap="$1">
      <BlockHeader icon={Clock} label={block.label || 'Program'} />
      {lines.map((l, i) => (
        <XStack key={i} gap="$2" alignItems="baseline" flexWrap="wrap">
          <Text fontSize="$4" color="$color12" fontWeight={l.status === 'now' ? '700' : '400'}>
            {l.line}
          </Text>
          {l.note ? (
            <Text fontSize="$2" color="$color10">
              ({l.note})
            </Text>
          ) : null}
          {l.status ? (
            <Text fontSize="$2" fontWeight="700" color={l.status === 'now' ? '$green10' : '$color10'}>
              {l.status === 'now' ? 'Now' : 'Next'}
            </Text>
          ) : null}
        </XStack>
      ))}
    </YStack>
  )
}

function TimeBlockView({ block }: { block: TimeBlock }) {
  if (block.slots?.length) return <ProgramView block={block} />
  const { label, dateLine, timeLine } = formatTimeBlock(block)
  if (!dateLine && !timeLine && !label) return null
  return (
    <YStack gap="$1">
      <BlockHeader icon={Clock} label={label || 'Date & time'} />
      {dateLine ? (
        <Text fontSize="$4" fontWeight="600" color="$color12">
          {dateLine}
        </Text>
      ) : null}
      {timeLine ? (
        <Text fontSize="$3" color="$color11">
          {timeLine}
        </Text>
      ) : null}
    </YStack>
  )
}

function FlyerBlockView({ block, wrapped }: { block: FlyerBlock; wrapped?: boolean }) {
  const { document } = block
  const url = document.fileUrl?.trim()
  if (!url) return null

  const title = document.originalName || 'Attachment'
  const isImage = looksLikeImage(url, document.mimeType)
  // A block with a `layout` was PLACED by the editor: it shows as a bare inline
  // image (no "Flyer" label), the ~1200px copy on the page, the original one
  // click away. A block without one is a legacy flyer and renders as it always did.
  const placed = block.layout !== undefined
  const shownUrl = isImage ? (placed ? pageImageUrl(document) : url) : document.thumbnailUrl

  // Presentation-only controls from the doc-editor's in-canvas handles. Clamp
  // defensively so a bad stored value can't blow out the layout.
  const widthPct = Math.min(100, Math.max(10, block.displayWidth ?? 100))
  const rotation = ((block.rotation ?? 0) % 360) as 0 | 90 | 180 | 270
  const rotated = rotation === 90 || rotation === 270
  const imageProps = {
    width: '100%' as const,
    height: wrapped ? 240 : 320,
    objectFit: 'contain' as const,
    borderRadius: '$3' as const,
    borderWidth: 1,
    borderColor: '$borderColor' as const,
    ...(rotation ? { transform: [{ rotate: `${rotation}deg` }] } : {}),
  }

  return (
    <YStack gap="$2">
      {placed ? null : <BlockHeader icon={FileImage} label="Flyer" />}
      {shownUrl ? (
        <YStack
          width={wrapped ? '100%' : `${widthPct}%`}
          maxWidth={480}
          paddingVertical={rotated ? '$5' : 0}
        >
          <Image source={{ uri: shownUrl }} alt={document.description || title} {...imageProps} />
        </YStack>
      ) : null}
      {document.description ? (
        <Text fontSize="$3" color="$color11">
          {document.description}
        </Text>
      ) : null}
      <ExtLink href={url}>{isImage ? `View ${title}` : `Open ${title}`}</ExtLink>
    </YStack>
  )
}

/**
 * An image with the prose that follows it wrapped beside it. CSS float on the
 * web (the paragraph text flows around the picture and under it); on a phone
 * the float is dropped and the picture stacks above the text.
 */
function WrappedImageView({
  flyer,
  text,
  side,
  blocks,
  onSignIn,
}: {
  flyer: FlyerBlock
  text: TextBlock
  side: 'left' | 'right'
  blocks: Block[]
  onSignIn?: () => void
}) {
  return (
    <YStack display={'block' as any} overflow="hidden">
      <YStack
        float={side}
        width="42%"
        marginRight={side === 'left' ? '$4' : 0}
        marginLeft={side === 'right' ? '$4' : 0}
        marginBottom="$2"
        $xs={{ float: 'none', width: '100%', marginRight: 0, marginLeft: 0 }}
      >
        <FlyerBlockView block={flyer} wrapped />
      </YStack>
      <BlockView block={text} blocks={blocks} onSignIn={onSignIn} />
    </YStack>
  )
}

/** Attachments no flyer places: the reader's footer, full-size download links. */
function AttachmentsFooter({ post }: { post: Post }) {
  const files = unplacedAttachments(post)
  if (files.length === 0) return null
  return (
    <YStack gap="$2">
      <Separator />
      <BlockHeader icon={FileImage} label="Attachments" />
      {files.map((file) => {
        const size = formatFileSize(file.fileSize)
        return (
          <XStack key={file.id} gap="$2" alignItems="center" flexWrap="wrap">
            <ExtLink href={file.fileUrl}>{file.originalName || 'Attachment'}</ExtLink>
            {size ? (
              <Text fontSize="$2" color="$color10">
                {size}
              </Text>
            ) : null}
          </XStack>
        )
      })}
    </YStack>
  )
}

function RegistrationBlockView({
  block,
  onSignIn,
}: {
  block: RegistrationBlock
  onSignIn?: () => void
}) {
  const contactName = contactDisplayName(block.contactPerson)
  const hasContact = !!(contactName || block.contactEmail || block.contactPhone || block.contactWithheld)
  const hasAnything =
    block.required ||
    block.deadline ||
    block.registrationUrl ||
    hasContact ||
    block.hasFee ||
    block.notes
  if (!hasAnything) return null

  return (
    <YStack gap="$1">
      <BlockHeader icon={ClipboardCheck} label="Registration" />
      {block.required ? (
        <Text fontSize="$3" fontWeight="600" color="$color12">
          Registration required
        </Text>
      ) : null}
      {block.deadline ? (
        <Text fontSize="$3" color="$color11">
          Deadline: {block.deadline}
        </Text>
      ) : null}
      {block.hasFee ? (
        <Text fontSize="$3" color="$color11">
          Fee: {typeof block.fee === 'number' ? `$${block.fee}` : 'see details'}
        </Text>
      ) : null}
      {block.paymentInstructions ? (
        <Text fontSize="$3" color="$color11">
          {block.paymentInstructions}
        </Text>
      ) : null}
      {/* Smart contact field (#254, ADR-0005) — exactly two renderings:
          full: "Contact Ann Example" + email/phone
          floor: "Contact Ann" + "Sign in to view contact details" */}
      {hasContact ? (
        <YStack gap="$1">
          {contactName ? (
            <Text fontSize="$3" fontWeight="600" color="$color12">
              Contact {contactName}
            </Text>
          ) : null}
          {block.contactEmail ? (
            <ExtLink href={`mailto:${block.contactEmail}`}>{block.contactEmail}</ExtLink>
          ) : null}
          {block.contactPhone ? (
            <Text fontSize="$3" color="$color11">
              {block.contactPhone}
            </Text>
          ) : null}
          {block.contactWithheld ? (
            <WithheldInline what="contact details" onSignIn={onSignIn} />
          ) : null}
        </YStack>
      ) : null}
      {block.notes ? (
        <Text fontSize="$3" color="$color11">
          {block.notes}
        </Text>
      ) : null}
      {block.registrationUrl ? (
        <ExtLink href={block.registrationUrl}>Register</ExtLink>
      ) : null}
    </YStack>
  )
}

function LinkBlockView({ block }: { block: LinkBlock }) {
  const url = block.url?.trim()
  if (!url) return null
  return <ExtLink href={url}>{block.label || trimUrlForDisplay(url)}</ExtLink>
}

/**
 * Render a single block by kind — mirrors the editor's 7-kind coverage. Exported
 * so the document-canvas editor can render each structured element's FINAL,
 * published appearance inline (the "document is the final version" contract); the
 * editor NEVER shows a form in the doc — editing happens in the floating tool.
 */
export function BlockView({
  block,
  inline = false,
  blocks,
  onSignIn,
}: {
  block: Block
  inline?: boolean
  /** Sibling blocks, so prose can resolve its inline markers. */
  blocks?: Block[]
  /** Platform sign-in, for a withheld contact's "Sign in to view" (#254). */
  onSignIn?: () => void
}) {
  // Inside prose a block collapses to its one-line reading so the sentence still
  // reads as a sentence; the full stacked panel is for standalone blocks.
  if (inline) {
    return <Text>{inlineSummary(block)}</Text>
  }
  switch (block.kind) {
    case 'text':
      return <TextBlockView block={block} blocks={blocks} />
    case 'person':
      return <PersonBlockView block={block} onSignIn={onSignIn} />
    case 'location':
      return <LocationBlockView block={block} onSignIn={onSignIn} />
    case 'time':
      return <TimeBlockView block={block} />
    case 'flyer':
      return <FlyerBlockView block={block} />
    case 'registration':
      return <RegistrationBlockView block={block} onSignIn={onSignIn} />
    case 'link':
      return <LinkBlockView block={block} />
    default:
      return null
  }
}

// ---- The post shell ---------------------------------------------------------

export function PostView({ post, onSignIn }: PostViewProps) {
  const dateFacet = formatDateFacet(post)
  const occasions = formatOccasions(post.occasion)

  // A block whose marker already places it inside prose must NOT also render as
  // its own card — it would publish twice. Everything else keeps its own slot,
  // which is exactly the behaviour posts authored before markers existed get.
  const placedInProse = new Set(
    post.blocks.flatMap((b) =>
      b.kind === 'text' && typeof b.body === 'string' ? findMarkers(b.body).map((m) => m.id) : []
    )
  )
  const standaloneBlocks = post.blocks.filter((b) => !placedInProse.has(b.id))

  return (
    <YStack gap="$4" maxWidth={720} width="100%" paddingBottom="$8">
      {/* Never hide silently (#252): say what was held back + how to see it. */}
      <WithheldBanner withheld={post.withheld} onSignIn={onSignIn} />

      {/* One card holds the whole post — title, content, attachments — so it
          reads as ONE event, not a title with a different event under it. */}
      <Card bordered padding="$4" gap="$4">
      {/* ---- Header ---- */}
      <YStack gap="$2">
        {occasions ? (
          <Text fontSize="$2" fontWeight="600" color="$color10" textTransform="uppercase">
            {occasions}
          </Text>
        ) : null}
        <H2 color="$color12">{post.title || 'Untitled'}</H2>
        {dateFacet ? (
          <XStack alignItems="center" gap="$2">
            <Calendar size={16} color="$color10" />
            <Text fontSize="$3" color="$color11">
              {dateFacet}
            </Text>
          </XStack>
        ) : null}
        {post.summary ? (
          <Paragraph fontSize="$4" color="$color11">
            {post.summary}
          </Paragraph>
        ) : null}
      </YStack>

      <Separator />

      {/* ---- Blocks ---- */}
      {standaloneBlocks.length === 0 ? (
        <Text color="$color10">This post has no content to display.</Text>
      ) : (
        <YStack gap="$4">
          {layoutItems(standaloneBlocks).map((item) =>
            item.type === 'wrapped' ? (
              <YStack key={item.flyer.id}>
                <WrappedImageView
                  flyer={item.flyer}
                  text={item.text}
                  side={item.side}
                  blocks={post.blocks}
                  onSignIn={onSignIn}
                />
              </YStack>
            ) : (
              <YStack key={item.block.id}>
                <BlockView block={item.block} blocks={post.blocks} onSignIn={onSignIn} />
              </YStack>
            )
          )}
        </YStack>
      )}

      <AttachmentsFooter post={post} />
      </Card>
    </YStack>
  )
}
