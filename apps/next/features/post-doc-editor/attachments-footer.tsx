'use client'

/**
 * AttachmentsFooter — the uploader at the bottom of EVERY post.
 *
 * Upload an image or a PDF. Every uploaded file stays listed here as an
 * "Attachment" (name, type, size, full-size download link): the safety copy if
 * the inline image is deleted by accident, and — for a PDF "full details"
 * flyer — the thing readers download and print.
 *
 * An IMAGE row also offers "Drag this into the page": dropping it on the
 * document places it inline at that spot (see ImagePasteDropPlugin). The
 * published page, email and newsletter show the image only where it was placed;
 * an attachment never placed is offered to readers in their own Attachments
 * footer.
 *
 * Web-only (fetch + drag and drop).
 */

import { useCallback, useRef, useState } from 'react'
import { YStack, XStack, Text, Button, Spinner } from '@my/ui'
import { FileText, GripVertical, Paperclip, Trash2, Download } from '@tamagui/lucide-icons'
import type { DocumentAttachment } from '@my/app/types/events'
import { formatFileSize } from '@my/app/utils/post-attachments'
import { uploadFlyerFile } from './widgets/flyer-uploader'
import { ATTACHMENT_DRAG_TYPE } from './attachments-context'

/** Images and PDFs (a PDF is the usual "full details" flyer). */
const ATTACHMENT_ACCEPT = 'image/*,application/pdf'

export interface AttachmentsFooterProps {
  attachments: DocumentAttachment[]
  onAdd: (doc: DocumentAttachment) => void
  onRemove: (id: string) => void
}

function isImage(doc: DocumentAttachment): boolean {
  return (doc.mimeType || '').startsWith('image/')
}

/** "image" / "PDF" / the file's own extension. */
function typeLabel(doc: DocumentAttachment): string {
  if (isImage(doc)) return 'Image'
  if (doc.mimeType === 'application/pdf') return 'PDF'
  const ext = doc.originalName?.split('.').pop()
  return ext ? ext.toUpperCase() : 'File'
}

export function AttachmentsFooter({ attachments, onAdd, onRemove }: AttachmentsFooterProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  const upload = useCallback(
    async (files: File[]) => {
      setError(null)
      setUploading(true)
      for (const file of files) {
        const result = await uploadFlyerFile(file)
        if ('error' in result) {
          setError(result.error)
          break
        }
        onAdd(result.document)
      }
      setUploading(false)
    },
    [onAdd]
  )

  const onPick = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? [])
      e.target.value = '' // so choosing the same file again still fires
      if (files.length > 0) void upload(files)
    },
    [upload]
  )

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragOver(false)
      const files = Array.from(e.dataTransfer.files ?? [])
      if (files.length > 0) void upload(files)
    },
    [upload]
  )

  return (
    <YStack
      gap="$2"
      marginTop="$3"
      paddingTop="$3"
      borderTopWidth={1}
      borderTopColor="$borderColor"
      data-testid="attachments-footer"
    >
      <XStack alignItems="center" gap="$2">
        <Paperclip size={16} color="$color10" />
        <Text fontSize="$3" fontWeight="600" color="$color11">
          Attachments
        </Text>
      </XStack>

      {attachments.map((doc) => {
        const size = formatFileSize(doc.fileSize)
        const image = isImage(doc)
        const thumb = image ? doc.previewUrl || doc.fileUrl : doc.thumbnailUrl
        return (
          <XStack
            key={doc.id}
            alignItems="center"
            gap="$3"
            padding="$2"
            borderRadius="$3"
            borderWidth={1}
            borderColor="$borderColor"
            flexWrap="wrap"
          >
            {thumb ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={thumb}
                alt=""
                style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }}
              />
            ) : (
              <FileText size={28} color="$color10" />
            )}
            <YStack flex={1} minWidth={140}>
              <Text fontSize="$3" fontWeight="600" numberOfLines={1}>
                {doc.originalName || 'Attachment'}
              </Text>
              <Text fontSize="$2" color="$color10">
                {[typeLabel(doc), size].filter(Boolean).join(' · ')}
              </Text>
            </YStack>

            {image ? (
              // Native element: real DOM drag, carrying the attachment to the page.
              <div
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(ATTACHMENT_DRAG_TYPE, JSON.stringify(doc))
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                title="Drag this into the page"
                style={dragChipStyle}
              >
                <GripVertical size={14} />
                Drag this into the page
              </div>
            ) : null}

            <a
              href={doc.fileUrl}
              target="_blank"
              rel="noreferrer"
              download={doc.originalName || undefined}
              aria-label={`Download ${doc.originalName || 'attachment'}`}
              style={downloadStyle}
            >
              <Download size={14} />
              Download
            </a>
            <Button
              size="$2"
              circular
              variant="chromeless"
              icon={<Trash2 size={14} />}
              aria-label={`Remove ${doc.originalName || 'attachment'}`}
              onPress={() => onRemove(doc.id)}
            />
          </XStack>
        )
      })}

      <input
        ref={inputRef}
        type="file"
        accept={ATTACHMENT_ACCEPT}
        multiple
        style={{ display: 'none' }}
        onChange={onPick}
      />
      <div
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: '14px 16px',
          borderRadius: 10,
          border: `1px dashed ${dragOver ? 'var(--blue8)' : 'var(--borderColor)'}`,
          background: dragOver ? 'var(--blue3)' : 'var(--color1)',
          cursor: 'pointer',
          fontSize: 14,
        }}
      >
        {uploading ? (
          <>
            <Spinner size="small" /> Uploading…
          </>
        ) : (
          'Add an image or PDF — click or drop a file here'
        )}
      </div>

      {error ? (
        <Text fontSize="$2" color="$red10">
          {error}
        </Text>
      ) : null}
    </YStack>
  )
}

const dragChipStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '4px 10px',
  borderRadius: 999,
  border: '1px solid var(--blue7)',
  background: 'var(--blue2)',
  color: 'var(--blue11)',
  fontSize: 13,
  cursor: 'grab',
  userSelect: 'none',
}

const downloadStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  fontSize: 13,
  color: 'var(--blue11)',
  textDecoration: 'underline',
}
