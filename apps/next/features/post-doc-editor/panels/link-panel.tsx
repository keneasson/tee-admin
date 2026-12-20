'use client'

/**
 * Link panel (owner sketch, 2026-12-19): the link text and the URL, nothing else.
 * The URL is stored in full (https:// added when missing) and shown trimmed.
 */
import { useState } from 'react'
import { YStack, XStack, Text, Input, Button } from '@my/ui'
import type { LinkBlock } from '@my/app/types/post'
import {
  buildLinkUrl,
  linkKindOf,
  linkTypedValue,
  trimUrlForDisplay,
  type LinkKind,
} from '@my/app/features/post-editor/resolvers/link-resolve'
import type { PanelProps } from './types'

const KINDS: Array<{ kind: LinkKind; label: string; placeholder: string }> = [
  { kind: 'website', label: 'Website', placeholder: 'example.com' },
  { kind: 'email', label: 'Email', placeholder: 'name@example.org' },
  { kind: 'phone', label: 'Phone', placeholder: '519 555 0100' },
]

export function LinkPanel({ block, onChange, words, wordsShownByHost }: PanelProps<LinkBlock>) {
  const [kind, setKind] = useState<LinkKind>(() => linkKindOf(block.url))
  const [typed, setTyped] = useState(() => linkTypedValue(block.url))
  const text = block.text ?? block.label ?? words
  const stored = buildLinkUrl(kind, typed)

  const write = (nextKind: LinkKind, nextTyped: string) => {
    setKind(nextKind)
    setTyped(nextTyped)
    onChange({ ...block, url: buildLinkUrl(nextKind, nextTyped) })
  }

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
        <XStack gap="$1.5">
          {KINDS.map((k) => (
            <Button
              key={k.kind}
              size="$2"
              theme={kind === k.kind ? 'blue' : undefined}
              backgroundColor={kind === k.kind ? '$blue5' : undefined}
              aria-pressed={kind === k.kind}
              onPress={() => write(k.kind, typed)}
            >
              {k.label}
            </Button>
          ))}
        </XStack>
        <Input
          value={typed}
          onChangeText={(t) => write(kind, t)}
          aria-label={KINDS.find((k) => k.kind === kind)?.label ?? 'Link'}
          placeholder={KINDS.find((k) => k.kind === kind)?.placeholder}
          keyboardType={kind === 'email' ? 'email-address' : kind === 'phone' ? 'phone-pad' : 'url'}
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
