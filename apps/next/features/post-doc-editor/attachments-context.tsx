'use client'

/**
 * How the document canvas tells its host about an uploaded file. Every file
 * uploaded from inside the canvas (toolbar picker, paste, drop) is ALSO an
 * attachment: it is registered here and the chrome records it on
 * `Post.attachments`, so the footer keeps a safety copy even if the inline image
 * is later deleted.
 */

import { createContext, useContext } from 'react'
import type { DocumentAttachment } from '@my/app/types/events'

export interface AttachmentsContextValue {
  registerAttachment: (doc: DocumentAttachment) => void
}

export const AttachmentsContext = createContext<AttachmentsContextValue>({
  registerAttachment: () => {},
})

export function useAttachments(): AttachmentsContextValue {
  return useContext(AttachmentsContext)
}

/** The drag payload type the footer sets and the canvas accepts. */
export const ATTACHMENT_DRAG_TYPE = 'application/x-tee-attachment'
