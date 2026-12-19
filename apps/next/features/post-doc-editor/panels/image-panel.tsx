'use client'

/** Placeholder wrapper around the previous widget; replaced by the sketch-driven panel. */
import type { FlyerBlock } from '@my/app/types/post'
import { FlyerUploader } from '../widgets/flyer-uploader'
import type { PanelProps } from './types'

export function ImagePanel({ block, onChange }: PanelProps<FlyerBlock>) {
  return <FlyerUploader block={block} onChange={onChange} />
}
