'use client'

/** Placeholder wrapper around the previous widget; replaced by the sketch-driven panel. */
import type { LinkBlock } from '@my/app/types/post'
import { LinkEditor } from '@my/ui/src/post-editor/widgets/link-editor'
import type { PanelProps } from './types'

export function LinkPanel({ block, onChange }: PanelProps<LinkBlock>) {
  return <LinkEditor block={block} onChange={onChange} />
}
