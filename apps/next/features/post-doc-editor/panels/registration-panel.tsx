'use client'

/** Placeholder wrapper around the previous widget; replaced by the sketch-driven panel. */
import type { RegistrationBlock } from '@my/app/types/post'
import { RegistrationEditor } from '@my/ui/src/post-editor/widgets/registration-editor'
import type { PanelProps } from './types'

export function RegistrationPanel({ block, onChange }: PanelProps<RegistrationBlock>) {
  return <RegistrationEditor block={block} onChange={onChange} />
}
