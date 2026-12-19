/**
 * Pure helpers for the post's attachments + placed images.
 *
 * An uploaded file ALWAYS lives in `Post.attachments` (the safety copy and the
 * download list). An IMAGE is placed in the document by a {@link FlyerBlock}
 * whose `document.id` matches the attachment. The reader views show an image
 * only where it was placed; an attachment nobody placed is offered in the
 * Attachments footer instead.
 *
 * Cross-platform: no platform imports.
 */

import type { DocumentAttachment } from '../types/events'
import type { Block, FlyerBlock, ImageLayout, Post, TextBlock } from '../types/post'

/** The layout of a placed image; absent/unknown ⇒ `'none'` (own line). */
export function imageLayoutOf(block: FlyerBlock): ImageLayout {
  return block.layout === 'left' || block.layout === 'right' ? block.layout : 'none'
}

/** Ids of every attachment a flyer block places in the document. */
export function placedAttachmentIds(blocks: Block[]): Set<string> {
  const ids = new Set<string>()
  for (const b of blocks) if (b.kind === 'flyer' && b.document?.id) ids.add(b.document.id)
  return ids
}

/** Attachments no flyer block places — what the reader's footer lists. */
export function unplacedAttachments(post: Pick<Post, 'attachments' | 'blocks'>): DocumentAttachment[] {
  const placed = placedAttachmentIds(post.blocks)
  return (post.attachments ?? []).filter((a) => a?.fileUrl && !placed.has(a.id))
}

/** What to show for a placed image on the web page: the ~1200px copy, else the original. */
export function pageImageUrl(doc: DocumentAttachment): string {
  return (doc.previewUrl || doc.fileUrl || '').trim()
}

/** What to show in email: the ~600px copy, else the page copy, else the original. */
export function emailImageUrl(doc: DocumentAttachment): string {
  return (doc.emailUrl || doc.previewUrl || doc.fileUrl || '').trim()
}

/** One unit of document layout: a lone block, or an image paired with the prose after it. */
export type LayoutItem =
  | { type: 'single'; block: Block }
  | { type: 'wrapped'; flyer: FlyerBlock; text: TextBlock; side: 'left' | 'right' }

/**
 * Pair every image whose layout is `left`/`right` with the text block that
 * follows it (the prose that wraps beside it). A wrapped image with no text
 * after it simply stays a single block.
 */
export function layoutItems(blocks: Block[]): LayoutItem[] {
  const out: LayoutItem[] = []
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.kind === 'flyer' && imageLayoutOf(b) !== 'none') {
      const next = blocks[i + 1]
      if (next && next.kind === 'text' && typeof next.body === 'string' && next.body.trim()) {
        out.push({ type: 'wrapped', flyer: b, text: next, side: imageLayoutOf(b) as 'left' | 'right' })
        i++
        continue
      }
    }
    out.push({ type: 'single', block: b })
  }
  return out
}

/** "2.4 MB" / "310 KB" for the attachment list. */
export function formatFileSize(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
