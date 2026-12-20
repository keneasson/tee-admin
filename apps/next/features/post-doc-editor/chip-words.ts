/**
 * What a smart tag shows IN the page: just the words, underlined, nothing else.
 * A tag the author made keeps their exact words (`block.text`). A block that
 * arrived without words (a published post, an imported email) is shown as the
 * plain phrase a reader would see: the date range, the person's name, the venue
 * and its address.
 */
import type { Block, LocationBlock } from '@my/app/types/post'
import { inlineSummary } from '@my/ui/src/post-view/inline-summary'
import { markerFor } from '@my/app/features/post-editor/inline-markers'

function placeWords(block: LocationBlock): string {
  return [block.venueName, block.address, block.city, block.province, block.country]
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(', ')
}

export function chipWords(block: Block): string {
  if (block.text?.trim()) return block.text
  if (block.kind === 'location') {
    const words = placeWords(block)
    if (words) return words
  }
  return inlineSummary(block)
}

/** Kinds that read as words inside a sentence (never a program: several lines). */
export function readsAsWords(block: Block): boolean {
  if (block.kind === 'time') return !block.slots?.length
  return block.kind === 'person' || block.kind === 'location' || block.kind === 'link'
}

/**
 * A post written as "Dates:" followed by its own date block (an imported email, an
 * older post) shows in the editor exactly as it reads: "Dates: Friday, January 15,
 * 2027 – Sunday, January 17, 2027", the value underlined on the SAME line. The
 * block moves into the label's paragraph through the ordinary inline marker, and
 * keeps the words the author saw as its own words.
 */
export function foldLabelledBlocks(blocks: Block[]): Block[] {
  const out: Block[] = []
  for (const block of blocks) {
    const prev = out[out.length - 1]
    if (
      prev &&
      prev.kind === 'text' &&
      typeof prev.body === 'string' &&
      readsAsWords(block) &&
      /:\**\s*$/.test(prev.body.trimEnd()) &&
      chipWords(block).trim()
    ) {
      out[out.length - 1] = { ...prev, body: `${prev.body.trimEnd()} ${markerFor(block)}` }
      out.push({ ...block, text: chipWords(block) } as Block)
      continue
    }
    out.push(block)
  }
  return out
}
