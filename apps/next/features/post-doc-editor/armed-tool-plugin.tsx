'use client'

/**
 * ArmedToolPlugin — the Photoshop-style armed-tool mechanic with the
 * paste-and-distil CONVERT-SELECTION interaction (Consolidated CMS Phase 2R-1b).
 * When a tool is armed (parent state, set by the floating toolbar), two things
 * can happen:
 *
 *  - CONVERT (selection): if a NON-collapsed text selection exists at the moment
 *    the tool is armed, its text is extracted, the range is deleted, and a
 *    {@link PostBlockNode} SEEDED with that text is dropped in its place (for
 *    Location the seed becomes the resolver's initial query). This is the primary
 *    paste-a-raw-email → select "Toronto East Ecclesial Hall" → click Location
 *    workflow. Reads Lexical's editor-state selection (which survives the toolbar
 *    click's DOM blur), so no click in the canvas is needed.
 *  - INSERT (caret): with only a caret, the next click in the canvas drops a
 *    BLANK block at the caret via `$insertNodeToNearestRoot` (the original
 *    keystone behavior), then disarms.
 *
 * The pure state-transition equivalent of the insert is {@link insertBlockNodeAt}
 * in doc-serialization.ts; the seed factory is {@link makeSeededToolBlock}. Both
 * are what the unit tests exercise (the full Lexical editor can't mount headless
 * in vitest cleanly).
 */

import { useEffect, useRef } from 'react'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import {
  $getSelection,
  $isRangeSelection,
  CLICK_COMMAND,
  COMMAND_PRIORITY_LOW,
} from 'lexical'
import { $insertNodeToNearestRoot } from '@lexical/utils'
import { $nextMemory, $restoreRange, type RangeMemory } from './selection-memory'
import { $createPostBlockNode, $isPostBlockNode } from './post-block-node'
import { $getRoot } from 'lexical'
import { makeToolBlock, makeSeededToolBlock, type ToolKind } from '@my/app/features/post-editor/tool-blocks'
import { isPhraseKind, type TimeBlock } from '@my/app/types/post'
import { utcToWallTime } from '@my/app/features/post-editor/resolvers/time-resolve'
import { useEditSession } from './edit-session'

export interface ArmedToolPluginProps {
  armed: ToolKind | null
  onInserted: () => void
}

/**
 * Resolve a decorator's CURRENT Lexical key by the stable id of the block it
 * carries. Node keys are Lexical's own identity and can change across an
 * insertion; the block id is ours and does not.
 */
function findNodeKeyByBlockId(
  editor: ReturnType<typeof useLexicalComposerContext>[0],
  blockId: string
): string | null {
  let key: string | null = null
  editor.getEditorState().read(() => {
    const walk = (nodes: ReturnType<typeof $getRoot>['getChildren'] extends () => infer R ? R : never) => {
      for (const node of nodes as any[]) {
        if ($isPostBlockNode(node) && node.getBlock().id === blockId) {
          key = node.getKey()
          return
        }
        if (typeof node.getChildren === 'function') walk(node.getChildren())
        if (key) return
      }
    }
    walk($getRoot().getChildren() as any)
  })
  return key
}

/** The event's date ('YYYY-MM-DD'): the first dated, non-program time tag in the post. */
function $eventDate(): string | undefined {
  let found: string | undefined
  const walk = (nodes: any[]) => {
    for (const node of nodes) {
      if (found) return
      if ($isPostBlockNode(node)) {
        const b = node.getBlock()
        if (b.kind === 'time' && b.startsAt && !(b as TimeBlock).slots?.length) {
          found = utcToWallTime(b.startsAt, b.timezone || 'America/Toronto').slice(0, 10) || undefined
        }
      }
      if (typeof node.getChildren === 'function') walk(node.getChildren())
    }
  }
  walk($getRoot().getChildren() as any)
  return found
}

export function ArmedToolPlugin({ armed, onInserted }: ArmedToolPluginProps) {
  const [editor] = useLexicalComposerContext()
  const { beginEdit } = useEditSession()
  // The last real selection (see selection-memory.ts): a tool tap on a phone can
  // leave the editor with no selection while the words are still highlighted.
  const lastRange = useRef<RangeMemory | null>(null)

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) => {
        editorState.read(() => {
          const next = $nextMemory()
          if ('set' in next) lastRange.current = next.set
          else if ('clear' in next) lastRange.current = null
        })
      }),
    [editor]
  )

  useEffect(() => {
    if (!armed) return

    // CONVERT-SELECTION: if there is a live non-collapsed selection when the tool
    // is armed, replace it with a seeded block immediately (no canvas click).
    //
    // The key is resolved AFTER the update commits, by looking the node up by
    // its block id. `sel.insertNodes()` may clone the node during normalisation,
    // so a key captured before insertion can already be stale — which showed up
    // as "This element is no longer in the document." the moment the floating
    // editor opened. `$insertNodeToNearestRoot` did not have that problem, so
    // the bug arrived with inline placement.
    // An image never comes from selected text: the toolbar opens the file
    // picker itself and places the chosen image (#390), so there is nothing to
    // arm here.
    if (armed === 'flyer') return

    let pendingOpen: (() => void) | null = null
    // The editor opens on the new element once Lexical has COMMITTED it
    // (`onUpdate`). Looking it up straight after `editor.update()` read the old
    // state — updates are batched — found nothing, and never opened the editor,
    // so the author had to click the phrase a second time (#390).
    const openWhenCommitted = (id: string) => () => {
      onInserted()
      const key = findNodeKeyByBlockId(editor, id)
      // Open the seeded element in the floating tool so its editor (pre-filled
      // from the selected words) is ready — never an inline form.
      if (key) beginEdit(key)
    }

    let converted = false
    editor.update(
      () => {
        let sel = $getSelection()
        if ((!$isRangeSelection(sel) || sel.isCollapsed()) && lastRange.current) {
          // Lost on the tap but still the author's selection: put it back.
          sel = $restoreRange(lastRange.current)
        }
        if (!$isRangeSelection(sel) || sel.isCollapsed()) return
        const text = sel.getTextContent().trim()
        if (text.length === 0) return

        const block = makeSeededToolBlock(armed, text, new Date(), $eventDate())
        converted = true

        // A phrase kind stays WHERE THE AUTHOR WROTE IT. Identifying "11:00 AM"
        // as a Time must not tear it out of "First class starts at 11:00 AM in
        // the hall" and restack it. `insertNodes` puts the inline node at the
        // caret inside the paragraph; `$insertNodeToNearestRoot` would lift it.
        // A program is several lines: it keeps its own place, as a block.
        const isProgram = block.kind === 'time' && !!block.slots?.length
        if (isPhraseKind(block.kind) && !isProgram) {
          sel.removeText()
          sel.insertNodes([$createPostBlockNode(block, true)])
        } else {
          // A registration panel is genuinely standalone — its own line.
          sel.removeText()
          $insertNodeToNearestRoot($createPostBlockNode(block))
        }
        pendingOpen = openWhenCommitted(block.id)
      },
      { onUpdate: () => pendingOpen?.() }
    )
    if (converted) return

    // INSERT-AT-CARET: otherwise arm a one-shot click that drops a blank block.
    return editor.registerCommand(
      CLICK_COMMAND,
      () => {
        let open: (() => void) | null = null
        editor.update(
          () => {
            const block = makeToolBlock(armed)
            $insertNodeToNearestRoot($createPostBlockNode(block))
            // Open the freshly-placed element straight into the floating editor
            // once it is committed — the user never meets an inline form.
            open = openWhenCommitted(block.id)
          },
          { onUpdate: () => open?.() }
        )
        return true
      },
      COMMAND_PRIORITY_LOW
    )
  }, [editor, armed, onInserted, beginEdit])

  return null
}
