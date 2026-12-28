'use client'

/**
 * FloatingToolbar — the Photoshop-style floating, draggable, collapsible tool
 * palette (Consolidated CMS Phase 2R-1 keystone). It has TWO modes:
 *
 *  • INSERT mode (default) — a tool palette. Clicking a tool ARMS it; the next
 *    click in the document drops that structured element at the caret (see
 *    {@link ArmedToolPlugin}). Clicking the armed tool again — or Escape — disarms.
 *
 *  • EDIT mode — entered when an element in the document is opened for editing
 *    ({@link useEditSession} holds its node key). The palette is replaced by that
 *    element's REAL editor (the registry `Editor`), hosted HERE in the floating
 *    tool rather than inline in the document. Every keystroke writes the full next
 *    block back onto the Lexical node, so the document's FINAL display updates
 *    live. "Done" returns to Insert mode.
 *
 * This is the whole point of the tool floating: the document stays the finished,
 * WYSIWYG version; all the form/metadata affordances live in the tool.
 *
 * Web-only editor chrome: raw DOM drag (never runs on native), Tamagui shell.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { SKIP_DOM_SELECTION_TAG, $getNodeByKey, $getSelection, $isRangeSelection, BLUR_COMMAND, COMMAND_PRIORITY_LOW, FOCUS_COMMAND } from 'lexical'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { YStack, XStack, Text, Button, Separator, Input } from '@my/ui'
import { inlineSummary } from '@my/ui/src/post-view/inline-summary'
import { Calendar, GripVertical, Image as ImageIcon, Link as LinkIcon, MapPin, Ticket, User, X } from '@tamagui/lucide-icons'
import type {
  Block,
  FlyerBlock,
  LinkBlock,
  LocationBlock,
  PersonBlock,
  RegistrationBlock,
  TimeBlock,
} from '@my/app/types/post'
import { getBlockDef } from '@my/ui/src/post-editor/registry'
import { registerDefaultBlocks } from '@my/ui/src/post-editor/register-default-blocks'
import { TOOLS, type ToolKind } from '@my/app/features/post-editor/tool-blocks'
import { useEditSession } from './edit-session'
import { keyboardInset } from './keyboard-inset'
import { $isPostBlockNode } from './post-block-node'
import { DateTimePanel } from './panels/date-time-panel'
import { LinkPanel } from './panels/link-panel'
import { PlacePanel } from './panels/place-panel'
import { PersonPanel } from './panels/person-panel'
import { RegistrationPanel } from './panels/registration-panel'
import { ImagePanel } from './panels/image-panel'
import { PANEL_TITLE, type PanelProps } from './panels/types'
import { useInsertImage } from './image-insert'

const TOOL_ICON: Record<ToolKind, typeof MapPin> = {
  location: MapPin,
  person: User,
  time: Calendar,
  link: LinkIcon,
  flyer: ImageIcon,
  registration: Ticket,
}

// Populate the block registry (idempotent) so Edit mode can look up each kind's
// encapsulated editor. Same registry the block-form editor uses.
registerDefaultBlocks()

export interface FloatingToolbarProps {
  armed: ToolKind | null
  onArm: (kind: ToolKind | null) => void
}

export function FloatingToolbar({ armed, onArm }: FloatingToolbarProps) {
  const [editor] = useLexicalComposerContext()
  const [pos, setPos] = useState({ x: 24, y: 120 })
  const [focused, setFocused] = useState(false)
  const [hoverToolbar, setHoverToolbar] = useState(false)
  const dragOffset = useRef<{ dx: number; dy: number } | null>(null)
  const { editingKey, endEdit } = useEditSession()
  const panelTitle = useEditingTitle(editingKey)
  // Phones and tablets: no hover, and the panel would cover the post. There it
  // shows only while words are selected (or a tool waits for a tap, or a tag is
  // open), and sits along the bottom of the screen.
  const [touch, setTouch] = useState(false)
  const [hasSelection, setHasSelection] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)')
    const update = () => setTouch(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  // The part of the screen the keyboard leaves visible: the panel sits on top
  // of the keyboard, never behind it.
  const [view, setView] = useState<{ inset: number; height: number; top: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!touch || !vv) return
    const update = () => setView({ inset: keyboardInset(window.innerHeight, vv.height, vv.offsetTop), height: vv.height, top: vv.offsetTop })
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [touch])
  // Is there selected text inside THIS editor? Read from the page selection, so
  // it comes back every time words are selected again (no dependence on focus
  // events, which a tap on the tool itself can swallow).
  useEffect(() => {
    const check = () => {
      const root = editor.getRootElement()
      const sel = window.getSelection()
      const inside =
        !!root &&
        !!sel &&
        sel.rangeCount > 0 &&
        !sel.isCollapsed &&
        root.contains(sel.anchorNode) &&
        sel.toString().trim().length > 0
      setHasSelection(inside)
    }
    check()
    document.addEventListener('selectionchange', check)
    const off = editor.registerUpdateListener(check)
    return () => {
      document.removeEventListener('selectionchange', check)
      off()
    }
  }, [editor])

  // This toolbar belongs to ONE editor. On a page with several editors (e.g. the
  // showcase) each renders its own fixed toolbar; without gating they'd stack.
  // Show it only when THIS editor is engaged: focused, hovering its own toolbar,
  // a tool is armed, or an element is open for editing.
  useEffect(() => {
    const offFocus = editor.registerCommand(
      FOCUS_COMMAND,
      () => {
        setFocused(true)
        return false
      },
      COMMAND_PRIORITY_LOW
    )
    const offBlur = editor.registerCommand(
      BLUR_COMMAND,
      () => {
        setFocused(false)
        return false
      },
      COMMAND_PRIORITY_LOW
    )
    return () => {
      offFocus()
      offBlur()
    }
  }, [editor])

  const onHandleDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      dragOffset.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }
      const move = (ev: MouseEvent) => {
        if (!dragOffset.current) return
        setPos({ x: ev.clientX - dragOffset.current.dx, y: ev.clientY - dragOffset.current.dy })
      }
      const up = () => {
        dragOffset.current = null
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    },
    [pos.x, pos.y]
  )

  // Escape disarms the current tool (Edit mode owns its own Escape via the panel).
  useEffect(() => {
    if (!armed || editingKey) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onArm(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [armed, editingKey, onArm])

  const editing = editingKey != null
  // Phones: the tool icons are ALWAYS pinned to the top (the keyboard can never
  // cover them); the open tag's panel is the only thing that rides above the
  // keyboard. Laptops: the floating palette as before.
  const visible = touch ? true : armed != null || editing || hasSelection

  // Phones: the panel must not hide the words being worked on. Give the page
  // room to scroll past the panel, then bring the selection (or the open tag)
  // to just above it.
  const panelRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = barRef.current
    if (!touch || !bar) return
    const before = document.body.style.paddingTop
    document.body.style.paddingTop = `${bar.offsetHeight}px`
    return () => {
      document.body.style.paddingTop = before
    }
  }, [touch])
  useEffect(() => {
    const panel = panelRef.current
    if (!touch || !visible || !panel || !editing) return
    const before = document.body.style.paddingBottom
    // Room for the panel AND the keyboard under it.
    document.body.style.paddingBottom = `${panel.offsetHeight + (view?.inset ?? 0) + 16}px`
    const sel = window.getSelection()
    const target = editingKey
      ? editor.getElementByKey(editingKey)?.getBoundingClientRect()
      : sel && sel.rangeCount > 0
        ? sel.getRangeAt(0).getBoundingClientRect()
        : undefined
    const panelTop = panel.getBoundingClientRect().top
    if (target && target.height > 0 && target.bottom > panelTop - 12) {
      window.scrollBy({ top: target.bottom - panelTop + 24, behavior: 'smooth' })
    }
    return () => {
      document.body.style.paddingBottom = before
    }
  }, [touch, visible, editing, editingKey, view?.inset, editor])

  if (!visible) return null

  if (touch) {
    return (
      <>
        <div
          ref={barRef}
          style={{ position: 'fixed', left: 0, right: 0, top: view?.top ?? 0, zIndex: 1000 }}
          // Tapping a tool must not move focus (or the selected words are lost).
          onPointerDown={(e) => e.preventDefault()}
        >
          <YStack backgroundColor="$background" borderBottomWidth={1} borderColor="$borderColor" shadowColor="$shadowColor" shadowRadius={8}>
            <InsertPanel armed={armed} onArm={onArm} compact />
          </YStack>
        </div>
        {editing ? (
          <div
            ref={panelRef}
            style={{ position: 'fixed', left: 8, right: 8, bottom: 8 + (view?.inset ?? 0), zIndex: 1000 }}
          >
            <YStack
              borderWidth={1}
              borderColor="$borderColor"
              backgroundColor="$background"
              borderRadius="$4"
              shadowColor="$shadowColor"
              shadowRadius={16}
              elevation="$4"
              overflow="hidden"
              maxHeight={view ? Math.round(view.height * 0.5) : '50vh'}
            >
              <XStack alignItems="center" justifyContent="space-between" paddingHorizontal="$3" paddingVertical="$2" backgroundColor="$backgroundHover">
                <Text fontSize="$3" fontWeight="700">
                  {panelTitle}
                </Text>
                <Button size="$1" chromeless circular icon={X} aria-label="Close" onPress={endEdit} />
              </XStack>
              <EditPanel key={editingKey} nodeKey={editingKey!} />
            </YStack>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <div
      ref={panelRef}
      style={
        touch
          ? { position: 'fixed', left: 8, right: 8, bottom: 8 + (view?.inset ?? 0), zIndex: 1000 }
          : { position: 'fixed', left: pos.x, top: pos.y, zIndex: 1000, width: editing ? 320 : 244 }
      }
      onMouseEnter={touch ? undefined : () => setHoverToolbar(true)}
      onMouseLeave={touch ? undefined : () => setHoverToolbar(false)}
      // Keep the selection when a tool is tapped: without this, the tap moves
      // focus out of the post and the selected words are lost.
      onPointerDown={touch && !editing ? (e) => e.preventDefault() : undefined}
    >
      <YStack
        borderWidth={1}
        borderColor="$borderColor"
        backgroundColor="$background"
        borderRadius="$4"
        shadowColor="$shadowColor"
        shadowRadius={16}
        shadowOffset={{ width: 0, height: 4 }}
        elevation="$4"
        overflow="hidden"
        maxHeight={touch ? (view ? Math.round(view.height * 0.5) : '50vh') : '80vh'}
      >
        {/* Drag handle / header — a native div so DOM mouse-drag is reliable. */}
        {editing ? (
        <div onMouseDown={onHandleDown} style={{ cursor: 'grab' }}>
          <XStack
            alignItems="center"
            justifyContent="space-between"
            paddingHorizontal="$3"
            paddingVertical="$2"
            backgroundColor="$backgroundHover"
          >
            <XStack alignItems="center" gap="$2">
              <GripVertical size={16} color="$color10" />
              <Text fontSize="$3" fontWeight="700">
                {panelTitle}
              </Text>
            </XStack>
            <Button size="$1" chromeless circular icon={X} aria-label="Close" onPress={endEdit} />
          </XStack>
        </div>
        ) : null}

        {editing ? (
          <EditPanel key={editingKey} nodeKey={editingKey!} />
        ) : (
          <InsertPanel armed={armed} onArm={onArm} compact={touch} />
        )}
      </YStack>
    </div>
  )
}

/** The open element's kind -> the title the tool's header shows (e.g. 'Place'). */
function useEditingTitle(editingKey: string | null): string {
  const [editor] = useLexicalComposerContext()
  if (!editingKey) return 'Insert'
  let title = 'Edit'
  editor.getEditorState().read(() => {
    const node = $getNodeByKey(editingKey)
    if ($isPostBlockNode(node)) title = PANEL_TITLE[node.getBlock().kind] ?? 'Edit'
  })
  return title
}

// ---- Insert mode: the tool palette ------------------------------------------

function InsertPanel({
  armed,
  onArm,
  compact,
}: {
  armed: ToolKind | null
  onArm: (kind: ToolKind | null) => void
  /** Phones: one scrolling row, so it never fills the space above the keyboard. */
  compact?: boolean
}) {
  // Image / Flyer opens the file picker right away and places the chosen image
  // at the caret (#390) — never an empty "Add an image" box to come back to.
  const image = useInsertImage()

  return (
    <YStack padding="$2" gap="$2">
      {image.uploading ? (
        <Text fontSize="$2" color="$blue11" paddingHorizontal="$1">
          Placing your image…
        </Text>
      ) : image.error ? (
        <Text fontSize="$2" color="$red11" paddingHorizontal="$1">
          {image.error}
        </Text>
      ) : null}

      <XStack gap="$1.5" flexWrap={compact ? 'nowrap' : 'wrap'} overflow="scroll">
        {TOOLS.map((tool) => {
          const isArmed = armed === tool.kind
          return (
            <Button
              key={tool.kind}
              size="$3"
              flexShrink={0}
              disabled={!tool.enabled}
              opacity={tool.enabled ? 1 : 0.5}
              theme={isArmed ? 'blue' : undefined}
              backgroundColor={isArmed ? '$blue5' : undefined}
              hoverStyle={isArmed ? { backgroundColor: '$blue6' } : undefined}
              onPress={() => {
                if (!tool.enabled) return
                if (tool.kind === 'flyer') {
                  onArm(null)
                  image.pickAndInsert()
                  return
                }
                onArm(isArmed ? null : tool.kind)
              }}
              {...(compact ? { 'aria-label': tool.label, title: tool.label } : {})}
              icon={compact ? TOOL_ICON[tool.kind] : undefined}
            >
              {compact ? null : (
              <XStack flex={1} justifyContent="space-between" alignItems="center">
                <Text fontSize="$3">{tool.label}</Text>
                {tool.enabled ? null : (
                  <Text fontSize="$1" color="$color10">
                    soon
                  </Text>
                )}
              </XStack>
              )}
            </Button>
          )
        })}
      </XStack>
    </YStack>
  )
}

// ---- Edit mode: host the element's real editor in the floating tool ----------

function EditPanel({ nodeKey }: { nodeKey: string }) {
  const [editor] = useLexicalComposerContext()
  const { endEdit } = useEditSession()

  // Seed a working copy from the node once; onChange streams edits back to the
  // node (live final-display update) AND keeps this copy in sync for the form.
  const [draft, setDraft] = useState<Block | null>(() => {
    let found: Block | null = null
    editor.getEditorState().read(() => {
      const node = $getNodeByKey(nodeKey)
      if ($isPostBlockNode(node)) found = node.getBlock()
    })
    return found
  })
  // A tag sitting inside a sentence reads as words; those words are always
  // editable here, whatever the tag links them to.
  const [inline] = useState<boolean>(() => {
    let isInline = false
    editor.getEditorState().read(() => {
      const node = $getNodeByKey(nodeKey)
      if ($isPostBlockNode(node)) isInline = node.isInline()
    })
    return isInline
  })

  const writeBack = useCallback(
    (next: Block) => {
      setDraft(next)
      // 'skip-dom-selection': writing the block must not pull focus back into
      // the document, or typing in a panel field loses the field after one letter.
      editor.update(
        () => {
          const node = $getNodeByKey(nodeKey)
          if ($isPostBlockNode(node)) node.setBlock(next)
        },
        { tag: SKIP_DOM_SELECTION_TAG }
      )
    },
    [editor, nodeKey]
  )

  const removeNode = useCallback(() => {
    editor.update(() => {
      const node = $getNodeByKey(nodeKey)
      node?.remove()
    })
    endEdit()
  }, [editor, nodeKey, endEdit])

  // Escape closes the edit panel (returns the tool to Insert mode).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') endEdit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [endEdit])

  if (!draft) {
    return (
      <YStack padding="$3" gap="$2">
        <Text color="$color10">This element is no longer in the document.</Text>
        <Button size="$2" onPress={endEdit}>
          Close
        </Button>
      </YStack>
    )
  }

  // The words are editable whenever the document shows words for this tag: any
  // tag inside a sentence, and a person, which is always drawn as just a name
  // (even when placed as its own block).
  const showWords = (inline || draft.kind === 'person') && draft.kind !== 'flyer'
  const def = getBlockDef(draft.kind)
  const Editor = def?.Editor
  const panel: PanelProps = {
    block: draft,
    onChange: writeBack,
    words: draft.text ?? inlineSummary(draft),
    onReplaceWords: (t) => writeBack({ ...draft, text: t.trim() ? t : undefined }),
    wordsShownByHost: showWords,
    onClose: endEdit,
  }

  return (
    // The header (title + X) is the tool's own; the body scrolls. No footer
    // buttons: changes apply as they are made and the X closes (owner sketches).
    <YStack flexShrink={1} minHeight={0}>
      <YStack padding="$3" gap="$3" overflow="scroll" flexShrink={1} minHeight={0}>
        {showWords ? (
          <Input
            value={draft.text ?? inlineSummary(draft)}
            onChangeText={(t) => writeBack({ ...draft, text: t.trim() ? t : undefined })}
            aria-label="Words in your post"
          />
        ) : null}
        {draft.kind === 'location' ? (
          <PlacePanel {...(panel as PanelProps<LocationBlock>)} />
        ) : draft.kind === 'person' ? (
          <PersonPanel {...(panel as PanelProps<PersonBlock>)} />
        ) : draft.kind === 'time' ? (
          <DateTimePanel {...(panel as PanelProps<TimeBlock>)} />
        ) : draft.kind === 'link' ? (
          <LinkPanel {...(panel as PanelProps<LinkBlock>)} />
        ) : draft.kind === 'flyer' ? (
          <ImagePanel {...(panel as PanelProps<FlyerBlock>)} />
        ) : draft.kind === 'registration' ? (
          <RegistrationPanel {...(panel as PanelProps<RegistrationBlock>)} />
        ) : Editor ? (
          <Editor block={draft} onChange={writeBack} onRemove={removeNode} />
        ) : (
          <Text color="$color10">
            The "{draft.kind}" editor is coming in a later slice.
          </Text>
        )}
      </YStack>
      {/* Save, bottom right, as in the owner's sketches. Changes are already
          applied as they are made, so this confirms and closes. */}
      <XStack padding="$2" paddingTop="$0" justifyContent="flex-end">
        <Button size="$3" theme="blue" onPress={endEdit}>
          Save
        </Button>
      </XStack>
    </YStack>
  )
}
