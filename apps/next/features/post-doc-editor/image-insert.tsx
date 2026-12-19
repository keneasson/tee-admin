'use client'

/**
 * Placing an image straight into the document (#390) — like Google Docs:
 *  - choosing "Image / Flyer" opens the file picker at once, and the chosen
 *    image is placed where the caret is;
 *  - pasting or dropping an image into the document places it too.
 * No empty "Add an image" placeholder to come back to.
 */

import { useCallback, useEffect, useState } from 'react'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import {
  $createRangeSelection,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
  PASTE_COMMAND,
} from 'lexical'
import { $insertNodeToNearestRoot } from '@lexical/utils'
import { makeToolBlock } from '@my/app/features/post-editor/tool-blocks'
import type { DocumentAttachment } from '@my/app/types/events'
import type { FlyerBlock } from '@my/app/types/post'
import { FLYER_ACCEPT } from '@my/app/features/post-editor/resolvers/flyer-resolve'
import { $createPostBlockNode } from './post-block-node'
import { uploadFlyerFile } from './widgets/flyer-uploader'
import { ATTACHMENT_DRAG_TYPE, useAttachments } from './attachments-context'

/** True for a file the flyer upload accepts as an image. */
function isImageFile(f: File): boolean {
  return f.type.startsWith('image/')
}

/** Upload a file and place it as a flyer at the caret. Returns an error message, or null. */
export function useInsertImage() {
  const [editor] = useLexicalComposerContext()
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { registerAttachment } = useAttachments()

  /** Place an already-uploaded attachment in the document (own line until a layout is chosen). */
  const placeAttachment = useCallback(
    (document: DocumentAttachment, point?: { x: number; y: number }) => {
      editor.update(() => {
        if (point) $selectAtPoint(point)
        const block = makeToolBlock('flyer') as FlyerBlock
        $insertNodeToNearestRoot($createPostBlockNode({ ...block, layout: 'none', document }))
      })
    },
    [editor]
  )

  const insertFile = useCallback(
    async (file: File) => {
      setError(null)
      setUploading(true)
      const result = await uploadFlyerFile(file)
      setUploading(false)
      if ('error' in result) {
        setError(result.error)
        return
      }
      // Every upload is kept as an attachment too (the footer's safety copy).
      registerAttachment(result.document)
      placeAttachment(result.document)
    },
    [placeAttachment, registerAttachment]
  )

  /** Open the system file picker now (must run inside the click that asked for it). */
  const pickAndInsert = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = FLYER_ACCEPT
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) void insertFile(file)
    }
    input.click()
  }, [insertFile])

  return { pickAndInsert, insertFile, placeAttachment, uploading, error, clearError: () => setError(null) }
}

/** Put the caret where the pointer is, so a drop lands exactly there. */
function $selectAtPoint(point: { x: number; y: number }): void {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  let range: Range | null = null
  if (doc.caretRangeFromPoint) {
    range = doc.caretRangeFromPoint(point.x, point.y)
  } else if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(point.x, point.y)
    if (pos) {
      range = document.createRange()
      range.setStart(pos.offsetNode, pos.offset)
    }
  }
  if (!range) return
  const selection = $createRangeSelection()
  selection.applyDOMRange(range)
  $setSelection(selection)
}

/** Read the attachment a footer row is dragging, if this drop carries one. */
function draggedAttachment(e: DragEvent): DocumentAttachment | null {
  try {
    const raw = e.dataTransfer?.getData(ATTACHMENT_DRAG_TYPE)
    return raw ? (JSON.parse(raw) as DocumentAttachment) : null
  } catch {
    return null
  }
}

/** Paste or drop an image into the document → it is uploaded and placed. */
export function ImagePasteDropPlugin() {
  const [editor] = useLexicalComposerContext()
  const { insertFile, placeAttachment } = useInsertImage()
  const onFile = useCallback((file: File) => void insertFile(file), [insertFile])
  useEffect(() => {
    const offPaste = editor.registerCommand(
      PASTE_COMMAND,
      (e) => {
        const files = (e as ClipboardEvent).clipboardData?.files
        const img = files ? Array.from(files).find(isImageFile) : undefined
        if (!img) return false
        e.preventDefault()
        onFile(img)
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
    const offDrop = editor.registerCommand(
      DROP_COMMAND,
      (e) => {
        // A footer attachment dragged into the page: place it where it was dropped.
        const attachment = draggedAttachment(e)
        if (attachment) {
          e.preventDefault()
          placeAttachment(attachment, { x: e.clientX, y: e.clientY })
          return true
        }
        const files = e.dataTransfer?.files
        const img = files ? Array.from(files).find(isImageFile) : undefined
        if (!img) return false
        e.preventDefault()
        onFile(img)
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
    // Without this the browser refuses the drop on a non-text payload.
    const offOver = editor.registerCommand(
      DRAGOVER_COMMAND,
      (e) => {
        if (!e.dataTransfer?.types?.includes(ATTACHMENT_DRAG_TYPE)) return false
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
    return () => {
      offPaste()
      offDrop()
      offOver()
    }
  }, [editor, onFile, placeAttachment])
  return null
}
