import React, { useState } from 'react'
import { YStack, XStack, Text } from 'tamagui'
import { Link } from 'solito/link'

/** Subscriptions shown before "See all". */
const LISTS_SHOWN = 3

/**
 * "Subscriptions • … See all N · Manage" under an email address. One component
 * for your own profile and for someone else's (where Manage opens the same
 * preferences page for them).
 */
export function SubscriptionsSummary({ lists, manageHref }: { lists: string[]; manageHref?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <YStack gap="$1" marginTop="$1">
      <Text fontSize="$2" fontWeight="600" color="$color11">Subscriptions</Text>
      {lists.length === 0 ? <Text fontSize="$2" color="$color11">None</Text> : null}
      {(open ? lists : lists.slice(0, LISTS_SHOWN)).map((name) => (
        <Text key={name} fontSize="$2" color="$color11">{`• ${name}`}</Text>
      ))}
      <XStack gap="$3" alignItems="center">
        {lists.length > LISTS_SHOWN ? (
          <Text fontSize="$2" color="$blue10" cursor="pointer" role="button" onPress={() => setOpen((o) => !o)}>
            {open ? 'Show fewer' : `See all ${lists.length}`}
          </Text>
        ) : null}
        {manageHref ? (
          <Link href={manageHref}>
            <Text fontSize="$2" color="$blue10">Manage</Text>
          </Link>
        ) : null}
      </XStack>
    </YStack>
  )
}
