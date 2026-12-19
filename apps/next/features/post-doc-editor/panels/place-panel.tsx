'use client'

/** Placeholder wrapper around the previous widget; replaced by the sketch-driven panel. */
import type { LocationBlock } from '@my/app/types/post'
import { LocationResolver } from '../widgets/location-resolver'
import type { PanelProps } from './types'

export function PlacePanel({ block, onChange }: PanelProps<LocationBlock>) {
  return <LocationResolver block={block} onChange={onChange} />
}
