'use client'

/** Placeholder wrapper around the previous widget; replaced by the sketch-driven panel. */
import type { TimeBlock } from '@my/app/types/post'
import { TimePicker } from '@my/ui/src/post-editor/widgets/time-picker'
import type { PanelProps } from './types'

export function DateTimePanel({ block, onChange }: PanelProps<TimeBlock>) {
  return <TimePicker block={block} onChange={onChange} />
}
