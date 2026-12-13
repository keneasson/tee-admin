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
import { COMMAND_PRIORITY_HIGH, DROP_COMMAND, PASTE_COMMAND } from 'lexical'
import { $insertNodeToNearestRoot } from '@lexical/utils'
import { makeToolBlock } from '@my/app/features/post-editor/tool-blocks'
import type { FlyerBlock } from '@my/app/types/post'
import { FLYER_ACCEPT } from '@my/app/features/post-editor/resolvers/flyer-resolve'
import { $createPostBlockNode } from './post-block-node'
import { uploadFlyerFile } from './widgets/flyer-uploader'

/** True for a file the flyer upload accepts as an image. */
function isImageFile(f: File): boolean {
  return f.type.startsWith('image/')
}

/** Upload a file and place it as a flyer at the caret. Returns an error message, or null. */
export function useInsertImage() {
  const [editor] = useLexicalComposerContext()
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
      editor.update(() => {
        const block = makeToolBlock('flyer') as FlyerBlock
        $insertNodeToNearestRoot($createPostBlockNode({ ...block, document: result.document }))
      })
    },
    [editor]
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

  return { pickAndInsert, insertFile, uploading, error, clearError: () => setError(null) }
}

/** Paste or drop an image into the document → it is uploaded and placed. */
export function ImagePasteDropPlugin() {
  const [editor] = useLexicalComposerContext()
  const { insertFile } = useInsertImage()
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
        const files = e.dataTransfer?.files
        const img = files ? Array.from(files).find(isImageFile) : undefined
        if (!img) return false
        e.preventDefault()
        onFile(img)
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
    return () => {
      offPaste()
      offDrop()
    }
  }, [editor, onFile])
  return null
}
