'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { YStack, XStack, Text, Heading, Paragraph, Card, Spinner, Button } from '@my/ui'

/**
 * An ecclesia's email lists and who is on each (EMAIL-LISTS), for those who
 * look after the ecclesia. Remove takes an address off a list. Adding someone
 * is done from their profile: Manage, under Subscriptions.
 */

interface Subscriber {
  personId: string | null
  name: string
  ecclesia: string | null
  emailMasked: string
  key: string
}
interface ListView {
  listId: string
  name: string
  offeredTo: string
  subscribers: Subscriber[]
}

const OFFERED: Record<string, string> = {
  ecclesia: 'its own members',
  region: 'a region',
  continent: 'a continent',
  global: 'everyone',
}

export function EcclesiaEmailListsCard({ ecclesiaName }: { ecclesiaName: string }) {
  const url = `/api/ecclesia/${encodeURIComponent(ecclesiaName)}/email-lists`
  const [lists, setLists] = useState<ListView[] | null>(null)
  const [hidden, setHidden] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(url)
      if (!res.ok) {
        setHidden(true)
        return
      }
      setLists((await res.json()).lists)
    } catch {
      setMessage({ ok: false, text: 'Could not load the email lists.' })
    }
  }, [url])

  useEffect(() => {
    load()
  }, [load])

  const remove = async (list: ListView, s: Subscriber) => {
    setBusy(s.key)
    setMessage(null)
    try {
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listId: list.listId, key: s.key }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessage({ ok: false, text: data?.error || 'That didn’t work. Please try again.' })
        return
      }
      setMessage({ ok: true, text: `${s.name} is off ${list.name}.` })
      await load()
    } finally {
      setBusy(null)
    }
  }

  if (hidden) return null
  if (!lists) {
    return (
      <Card padding="$4" margin="$4" bordered>
        {message ? <Text color="$red10">{message.text}</Text> : <Spinner size="small" width={20} height={20} />}
      </Card>
    )
  }
  if (lists.length === 0) return null

  return (
    <Card id="email-lists" padding="$4" margin="$4" bordered>
      <YStack gap="$3">
        <Heading size="$6">Email lists</Heading>
        <Paragraph color="$gray11">
          Who is on each list, members or not. To add someone, open their profile and choose Manage under
          Subscriptions.
        </Paragraph>
        {message ? <Text color={message.ok ? '$green10' : '$red10'}>{message.text}</Text> : null}
        {lists.map((l) => (
          <YStack key={l.listId} gap="$2">
            <XStack justifyContent="space-between" alignItems="center" flexWrap="wrap" gap="$2">
              <YStack>
                <Text fontWeight="700">{l.name}</Text>
                <Text fontSize="$2" color="$gray11">{`${l.subscribers.length} subscribed · offered to ${OFFERED[l.offeredTo] ?? l.offeredTo}`}</Text>
              </YStack>
              <Button size="$2" variant="outlined" onPress={() => setOpen(open === l.listId ? null : l.listId)}>
                {open === l.listId ? 'Hide' : 'Show subscribers'}
              </Button>
            </XStack>
            {open === l.listId ? (
              <YStack gap="$1" paddingLeft="$2">
                {l.subscribers.length === 0 ? <Text color="$gray11">Nobody yet.</Text> : null}
                {l.subscribers.map((s) => (
                  <XStack key={s.key} justifyContent="space-between" alignItems="center" gap="$2" flexWrap="wrap">
                    <Text flex={1} minWidth={180}>
                      {s.personId ? (
                        <a href={`/people/${encodeURIComponent(s.personId)}`}>{s.name}</a>
                      ) : (
                        s.name
                      )}
                      <Text color="$gray11">{` · ${s.ecclesia ?? ''} · ${s.emailMasked}`}</Text>
                    </Text>
                    <Button size="$2" variant="outlined" disabled={busy !== null} onPress={() => remove(l, s)}>
                      {busy === s.key ? 'Removing…' : 'Remove'}
                    </Button>
                  </XStack>
                ))}
              </YStack>
            ) : null}
          </YStack>
        ))}
      </YStack>
    </Card>
  )
}
