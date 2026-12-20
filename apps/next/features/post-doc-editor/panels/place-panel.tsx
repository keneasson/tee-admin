'use client'

/**
 * Place panel (owner sketches, 2026-12-19). One component for every role a
 * place plays: the venue, a speaker's home ecclesia, a host ecclesia.
 *
 * Searches as you type (seeded from the author's words): our directory first;
 * Google Places only when the directory has no match. Each row offers "Link"
 * (keeps the author's words) and "Link and replace" (swaps them for the
 * result's full text). A Google link stores only the place_id.
 */
import { useMemo } from 'react'
import { YStack } from '@my/ui'
import type { LocationBlock } from '@my/app/types/post'
import {
  type PlaceRole,
  type PlacePrediction,
  buildPlaceRows,
  isPlaceLinked,
  keepPlaceAsTyped,
  linkDirectoryPlace,
  linkGooglePlace,
  selectedPlaceRow,
  unlinkPlace,
} from '@my/app/features/post-editor/resolvers/lookup-rows'
import type { EcclesiaSuggestion } from '@my/app/features/post-editor/resolvers/location-resolve'
import type { PanelProps } from './types'
import { LookupList, searchDirectoryPlaces, searchGooglePlaces, useLookup } from './lookup-list'

/**
 * Google's terms may not allow replacing the author's words with Google's text.
 * Hidden on Google rows until the owner confirms; directory rows always get it.
 */
export const GOOGLE_LINK_AND_REPLACE_ENABLED = false

export interface PlacePanelProps extends PanelProps<LocationBlock> {
  /** What this place is for. Default: the venue. */
  role?: PlaceRole
}

export function PlacePanel({ block, onChange, words, onReplaceWords, onClose, role = 'venue' }: PlacePanelProps) {
  const query = words
  const directory = useLookup(query, searchDirectoryPlaces)
  // Google is only asked once the directory has answered with nothing.
  const googleQuery = directory.settled && directory.results.length === 0 ? query : ''
  const google = useLookup(googleQuery, searchGooglePlaces)

  const rows = useMemo(
    () =>
      directory.settled && (google.settled || googleQuery === '')
        ? buildPlaceRows({
            query,
            directory: directory.results,
            google: google.results,
            googleReplaceEnabled: GOOGLE_LINK_AND_REPLACE_ENABLED,
            linked: { ecclesiaId: block.ecclesiaId, ecclesiaRef: block.ecclesiaRef, placeId: block.placeId },
          })
        : [],
    [query, directory.settled, directory.results, google.settled, google.results, googleQuery, block.ecclesiaId, block.ecclesiaRef, block.placeId]
  )

  const linked = isPlaceLinked(block)

  return (
    <YStack gap="$2">
      <LookupList
        rows={rows}
        selected={selectedPlaceRow(block, words)}
        searching={directory.searching || google.searching}
        onUnlink={linked ? () => onChange(unlinkPlace(block, words)) : undefined}
        onLink={(row, mode) => {
          if (row.source === 'typed') {
            onChange(keepPlaceAsTyped(block, words))
            onClose()
            return
          }
          const result =
            row.source === 'google'
              ? linkGooglePlace(block, row.payload as PlacePrediction, mode, words)
              : linkDirectoryPlace(block, row.payload as EcclesiaSuggestion, mode, words, role)
          // Replace words first, then write the whole block: the host's
          // onReplaceWords closes over the block as it was, so the block write
          // must come last to be the one that sticks (it carries the new words).
          if (result.replaceWords !== undefined) onReplaceWords(result.replaceWords)
          onChange(result.block)
          // Picking is the decision: close, so the post shows the linked tag.
          onClose()
        }}
      />
    </YStack>
  )
}
