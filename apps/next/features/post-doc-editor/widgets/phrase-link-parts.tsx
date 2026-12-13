'use client'

/**
 * Shared pieces of the "connect your words" editors (#390): a tagged phrase
 * shows the author's words exactly as they stay in the post, then the records
 * those words could mean, for the author to pick.
 */

import { YStack, Text, Button, Spinner } from '@my/ui'

/** The author's words, as they read (and will keep reading) in the post. */
export function PhraseHeader({ text }: { text: string }) {
  return (
    <YStack gap="$1">
      <Text fontSize="$1" fontWeight="600" color="$color10" textTransform="uppercase" letterSpacing={0.5}>
        In your post
      </Text>
      <Text fontSize="$4" color="$color12">
        “{text}”
      </Text>
      <Text fontSize="$2" color="$color10">
        These words stay exactly as you wrote them.
      </Text>
    </YStack>
  )
}

export interface MatchItem {
  key: string
  title: string
  subtitle?: string
  onPick: () => void
}

/** The records the words could mean. One click links; nothing is picked for the author. */
export function MatchList({
  items,
  searching,
  empty,
}: {
  items: MatchItem[]
  searching: boolean
  empty: string
}) {
  if (searching && items.length === 0) {
    return <Spinner size="small" alignSelf="flex-start" />
  }
  if (items.length === 0) {
    return (
      <Text fontSize="$2" color="$color10">
        {empty}
      </Text>
    )
  }
  return (
    <YStack borderWidth={1} borderColor="$borderColor" borderRadius="$3" overflow="hidden">
      {items.map((it, i) => (
        <Button
          key={it.key}
          chromeless
          justifyContent="flex-start"
          borderRadius={0}
          height="auto"
          paddingVertical="$2"
          borderBottomWidth={i < items.length - 1 ? 1 : 0}
          borderBottomColor="$borderColor"
          hoverStyle={{ backgroundColor: '$blue2' }}
          onPress={it.onPick}
        >
          <YStack alignItems="flex-start" width="100%">
            <Text fontSize="$3" fontWeight="600">
              {it.title}
            </Text>
            {it.subtitle ? (
              <Text fontSize="$2" color="$color10">
                {it.subtitle}
              </Text>
            ) : null}
          </YStack>
        </Button>
      ))}
    </YStack>
  )
}
