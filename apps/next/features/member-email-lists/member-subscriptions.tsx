'use client'

import React, { useEffect, useState } from 'react'
import { SubscriptionsSummary } from '@my/ui/src/profile/subscriptions-summary'

/**
 * On someone else's profile, under their email: the lists they're on, and
 * "Manage" (the email preferences page, for them). Shown only to people who
 * may change their lists (EMAIL-LISTS); for anyone else it renders nothing.
 */
export function MemberSubscriptions({ personId }: { personId: string }) {
  const [lists, setLists] = useState<string[] | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/subscribe?person=${encodeURIComponent(personId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.email) return
        const groups = [...(d.listGroups ?? []), ...(d.findGroups ?? [])] as Array<{ lists: Array<{ name: string; subscribed: boolean }> }>
        setLists(groups.flatMap((g) => g.lists.filter((l) => l.subscribed).map((l) => l.name)))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [personId])

  if (!lists) return null
  return <SubscriptionsSummary lists={lists} manageHref={`/email-preferences?person=${encodeURIComponent(personId)}`} />
}
