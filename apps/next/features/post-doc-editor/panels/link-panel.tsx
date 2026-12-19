'use client'

/**
 * Link panel (owner sketch, 2026-12-19): the link text and the URL, nothing else.
 * The URL is stored in full (https:// added when missing) and shown trimmed.
 */
import { useState } from 'react'
import { YStack, Text, Input } from '@my/ui'
import type { LinkBlock } from '@my/app/types/post'
import { normalizeUrl, trimUrlForDisplay } from '@my/app/features/post-editor/resolvers/link-resolve'
import type { PanelProps } from './types'

export function LinkPanel({ block, onChange, words, wordsShownByHost }: PanelProps<LinkBlock>) {
  const [typed, setTyped] = useState(block.url ?? '')
  const text = block.text ?? block.label ?? words
  const stored = normalizeUrl(typed)

  // One write: `text` is the author's words in the document, `label` is what the
  // published block shows. Keep them the same.
  const setText = (t: string) => onChange({ ...block, text: t.trim() ? t : undefined, label: t.trim() ? t : undefined })

  return (
    <YStack gap="$3">
      {wordsShownByHost ? null : (
        <YStack gap="$1">
          <Text fontSize="$2" fontWeight="600" color="$color11">
            Link text
          </Text>
          <Input value={text} onChangeText={setText} aria-label="Link text" />
        </YStack>
      )}
      <YStack gap="$1">
        <Text fontSize="$2" fontWeight="600" color="$color11">
          URL
        </Text>
        <Input
          value={typed}
          onChangeText={(t) => {
            setTyped(t)
            onChange({ ...block, url: normalizeUrl(t) })
          }}
          aria-label="URL"
          placeholder="example.com"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        {stored ? (
          <Text fontSize="$2" color="$color10">
            {trimUrlForDisplay(stored)}
          </Text>
        ) : null}
      </YStack>
    </YStack>
  )
}
