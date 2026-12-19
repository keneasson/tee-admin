/**
 * Remember the author's last real text selection so a tool tap can still tag
 * it. On a phone, tapping a tool can leave Lexical without a selection even
 * though the words stay highlighted on screen; the tool then thought nothing
 * was selected and waited for a click in the document instead of tagging the
 * words. A COLLAPSED selection means the author moved on, so it clears the
 * memory; a missing selection (focus left the editor) keeps it.
 */
import {
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type RangeSelection,
} from 'lexical'

interface Point {
  key: string
  offset: number
  type: 'text' | 'element'
}

export interface RangeMemory {
  anchor: Point
  focus: Point
}

/** What to do with the memory after reading the current selection. */
export type MemoryUpdate = { set: RangeMemory } | { clear: true } | { keep: true }

export function $nextMemory(): MemoryUpdate {
  const sel = $getSelection()
  if (!$isRangeSelection(sel)) return { keep: true }
  if (sel.isCollapsed() || sel.getTextContent().trim().length === 0) return { clear: true }
  return {
    set: {
      anchor: { key: sel.anchor.key, offset: sel.anchor.offset, type: sel.anchor.type },
      focus: { key: sel.focus.key, offset: sel.focus.offset, type: sel.focus.type },
    },
  }
}

function pointStillValid(p: Point): boolean {
  const node = $getNodeByKey(p.key)
  if (!node) return false
  if (p.type === 'text') return $isTextNode(node) && p.offset <= node.getTextContentSize()
  return true
}

/** Put the remembered selection back. Returns it, or null when the words are gone. */
export function $restoreRange(m: RangeMemory): RangeSelection | null {
  if (!pointStillValid(m.anchor) || !pointStillValid(m.focus)) return null
  const sel = $createRangeSelection()
  sel.anchor.set(m.anchor.key, m.anchor.offset, m.anchor.type)
  sel.focus.set(m.focus.key, m.focus.offset, m.focus.type)
  if (sel.isCollapsed() || sel.getTextContent().trim().length === 0) return null
  $setSelection(sel)
  return sel
}
