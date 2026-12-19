/**
 * The contract every tag panel honours (owner's hand-drawn sketches, 2026-12-19).
 *
 * A panel is hosted by the floating tool's Edit mode. The tool's header already
 * draws the drag grip, the panel's title and the close X, so a panel draws ONLY
 * its body: no Remove, Cancel, minimize, Save or explanatory text. Changes apply
 * as they are made (`onChange` writes straight back to the document node).
 *
 * The author's words are shown above the body by the host (always editable), so
 * a panel never renders them itself; it receives them read-only as `words` to
 * seed its lookups.
 */
import type { Block } from '@my/app/types/post'

export interface PanelProps<B extends Block = Block> {
  block: B
  /** Write the next block back to the document (live). */
  onChange: (next: B) => void
  /** The author's words behind this tag ('' when there are none). Read-only here. */
  words: string
  /** Replace the author's words (used by "Link and replace"). */
  onReplaceWords: (text: string) => void
  /** True when the host already draws the editable words field above the body. */
  wordsShownByHost: boolean
  /** Close the panel. */
  onClose: () => void
}

/** Title shown in the tool header while a block of this kind is open. */
export const PANEL_TITLE: Record<Block['kind'], string> = {
  time: 'Date & Time',
  location: 'Place',
  person: 'Person',
  link: 'Link',
  registration: 'Registration',
  flyer: 'Image',
  text: 'Text',
}
