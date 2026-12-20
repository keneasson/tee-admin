'use client'

/**
 * Person panel (owner sketches, 2026-12-19). Rows are directory people, told
 * apart by home ecclesia; a final "?" row keeps the typed name as a visiting
 * person (no directory link). "Link" keeps the author's words; "Link and
 * replace" swaps them for the person's display name.
 */
import { useMemo } from 'react'
import { YStack } from '@my/ui'
import type { PersonBlock } from '@my/app/types/post'
import type { PersonSuggestion } from '@my/app/features/post-editor/resolvers/person-resolve'
import {
  buildPersonRows,
  keepPersonAsTyped,
  linkDirectoryPerson,
  linkedPerson,
  selectedPersonRow,
  unlinkPerson,
} from '@my/app/features/post-editor/resolvers/lookup-rows'
import type { PanelProps } from './types'
import { LookupList, searchDirectoryPeople, useLookup } from './lookup-list'

export function PersonPanel({ block, onChange, words, onReplaceWords, onClose }: PanelProps<PersonBlock>) {
  const { results, searching, settled } = useLookup(words, searchDirectoryPeople)
  const linkedId = linkedPerson(block)?.personId
  const rows = useMemo(
    () => (settled ? buildPersonRows(words, results, linkedId) : []),
    [settled, words, results, linkedId]
  )
  const linked = !!linkedId

  return (
    <YStack gap="$2">
      <LookupList
        rows={rows}
        selected={selectedPersonRow(block)}
        searching={searching}
        onUnlink={linked ? () => onChange(unlinkPerson(block, words)) : undefined}
        onLink={(row, mode) => {
          if (row.source === 'typed') {
            onChange(keepPersonAsTyped(block, row.payload as string, words))
            onClose()
            return
          }
          const result = linkDirectoryPerson(block, row.payload as PersonSuggestion, mode, words)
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
