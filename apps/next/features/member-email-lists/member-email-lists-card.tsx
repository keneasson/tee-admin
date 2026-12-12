'use client'

import React, { useEffect, useState } from 'react'
import { YStack, XStack, Text, Heading, Paragraph, Card, Spinner, Button, PlainCheckbox } from '@my/ui'

/**
 * Email lists for a member, on their profile (CONTACT-LISTS). Shown to the
 * person's editors (owner/admin, or the RB/Rep of their ecclesia): tick the
 * lists the member should get, Save. Writes the same list registry as the
 * member's own /email-preferences page. "Stop all email" is the member's own
 * choice: shown here, never changed here.
 */

interface ListPref {
  listId: string
  name: string
  description: string
  subscribed: boolean
}
interface Group {
  ownerType: string
  ownerId: string
  ownerName: string
  lists: ListPref[]
}
interface View {
  email: string | null
  verified: boolean
  unsubscribedAll: boolean
  listGroups: Group[]
}

const choicesOf = (v: View) =>
  Object.fromEntries(v.listGroups.flatMap((g) => g.lists.map((l) => [l.listId, l.subscribed] as const)))

export function MemberEmailListsCard({ personKey, firstName }: { personKey: string; firstName?: string }) {
  const url = `/api/people/${encodeURIComponent(personKey)}/email-lists`
  const [view, setView] = useState<View | null>(null)
  const [hidden, setHidden] = useState(false)
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const who = firstName || 'This member'

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(url)
        if (cancelled) return
        if (!res.ok) {
          setHidden(true)
          return
        }
        const v: View = await res.json()
        setView(v)
        setChoices(choicesOf(v))
      } catch {
        if (!cancelled) setMessage({ ok: false, text: 'Could not load the email lists.' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [url])

  if (hidden) return null
  if (!view) {
    return (
      <Card padding="$4" bordered>
        {message ? <Text color="$red10">{message.text}</Text> : <Spinner size="small" width={20} height={20} />}
      </Card>
    )
  }

  const saved = choicesOf(view)
  const changed = Object.keys(choices).some((id) => choices[id] !== saved[id])

  const save = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lists: choices }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessage({ ok: false, text: data?.error || 'That didn’t save. Please try again.' })
        return
      }
      setView(data)
      setChoices(choicesOf(data))
      setMessage({ ok: true, text: 'Saved.' })
    } catch {
      setMessage({ ok: false, text: 'That didn’t save. Please try again.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card padding="$4" bordered>
      <YStack gap="$3">
        <Heading size="$5">Email lists</Heading>

        {!view.email ? (
          <Paragraph color="$textSecondary">
            {`${who} has no email address on file, so there is nothing to send to. Add one above first.`}
          </Paragraph>
        ) : (
          <>
            <Paragraph fontSize="$2" color="$textSecondary">{`Sent to ${view.email}`}</Paragraph>
            {!view.verified ? (
              <Text color="$orange10">
                This address hasn’t been confirmed yet, so nothing is sent to it until it is.
              </Text>
            ) : null}
            {view.unsubscribedAll ? (
              <Text color="$orange10">
                {`${who} chose “Stop all email from us”, so no list reaches them whatever is ticked here. Only they can undo that, on their email preferences page.`}
              </Text>
            ) : null}

            {view.listGroups.length === 0 ? (
              <Paragraph color="$textSecondary">There are no lists for this member’s ecclesia yet.</Paragraph>
            ) : (
              <YStack gap="$3">
                {view.listGroups.map((g) => (
                  <YStack key={`${g.ownerType}#${g.ownerId}`} gap="$2">
                    <Text fontSize="$3" fontWeight="700">{g.ownerName}</Text>
                    {g.lists.map((l) => (
                      <PlainCheckbox
                        key={l.listId}
                        checked={!!choices[l.listId]}
                        disabled={saving}
                        onCheckedChange={(v) => setChoices((cur) => ({ ...cur, [l.listId]: v }))}
                        label={l.name}
                        description={l.description || undefined}
                      />
                    ))}
                  </YStack>
                ))}
              </YStack>
            )}

            {message ? <Text color={message.ok ? '$green10' : '$red10'}>{message.text}</Text> : null}

            {view.listGroups.length > 0 ? (
              <XStack>
                <Button variant="action" onPress={save} disabled={saving || !changed}>
                  {saving ? 'Saving…' : 'Save email lists'}
                </Button>
              </XStack>
            ) : null}
          </>
        )}
      </YStack>
    </Card>
  )
}
