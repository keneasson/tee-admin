'use client'

/** Placeholder wrapper around the previous widget; replaced by the sketch-driven panel. */
import type { PersonBlock } from '@my/app/types/post'
import { PersonResolver } from '../widgets/person-resolver'
import type { PanelProps } from './types'

export function PersonPanel({ block, onChange }: PanelProps<PersonBlock>) {
  return <PersonResolver block={block} onChange={onChange} />
}
