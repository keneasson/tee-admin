'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { YStack, XStack, Text, Heading, Paragraph, Input, Button, Card, Spinner } from '@my/ui'

/**
 * Sunday announcements doc (#376), on the ecclesia's directory page for those
 * who can edit it. Press "Connect Google Drive" once; after that tee-admin
 * makes the doc in that Drive every Sunday at 6am. Any ecclesia can connect
 * its own Drive.
 */

const INPUT_STYLE = {
  backgroundColor: '$backgroundStrong',
  borderColor: '$borderColor',
  borderWidth: 1,
  color: '$color12',
} as const

const OUTLINE = { borderColor: '$borderColor', hoverStyle: { borderColor: '$borderColorHover' } } as const

interface LastRun {
  at: string
  sunday: string
  ok: boolean
  docUrl?: string
  created?: boolean
  error?: string
}

interface Setting {
  ecclesia: string
  folderName: string
  folderUrl: string | null
  connected: boolean
  googleEmail: string | null
  connectedBy: string | null
  connectedAt: string | null
  needsReconnect: boolean
  lastRun: LastRun | null
  nextSunday: string
  result?: { ok: boolean; created?: boolean; docUrl?: string; error?: string }
}

const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Google Drive is connected, and this Sunday’s doc has been made.' },
  'connected-no-doc': { ok: true, text: 'Google Drive is connected. This Sunday’s doc couldn’t be made yet: see below.' },
  cancelled: { ok: false, text: 'Connecting was cancelled on Google’s screen. Nothing was changed.' },
  'no-drive': { ok: false, text: 'Google’s screen needs the Drive box ticked. Please connect again and leave it ticked.' },
  expired: { ok: false, text: 'That took too long or was started somewhere else. Please press Connect again.' },
  denied: { ok: false, text: 'Permission denied.' },
  failed: { ok: false, text: 'Connecting didn’t work. Please try again.' },
}

const day = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })

export function AnnouncementsDocCard({ ecclesiaName }: { ecclesiaName: string }) {
  const url = `/api/ecclesia/${encodeURIComponent(ecclesiaName)}/announcements-doc`
  const [setting, setSetting] = useState<Setting | null>(null)
  const [hidden, setHidden] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [busy, setBusy] = useState<'load' | 'save' | 'make' | 'disconnect' | null>('load')
  const [message, setMessage] = useState<{ ok: boolean; text: string; link?: string } | null>(null)

  const apply = useCallback((s: Setting) => {
    setSetting(s)
    setFolderName(s.folderName)
  }, [])

  useEffect(() => {
    // The outcome Google's round trip came back with, shown once.
    const params = new URLSearchParams(window.location.search)
    const outcome = params.get('announcements')
    if (outcome && OUTCOMES[outcome]) {
      setMessage(OUTCOMES[outcome])
      params.delete('announcements')
      const rest = params.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
    }
  }, [])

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
        apply(await res.json())
      } catch {
        if (!cancelled) setMessage({ ok: false, text: 'Could not load the announcements setting.' })
      } finally {
        if (!cancelled) setBusy(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [url, apply])

  const call = async (method: 'PUT' | 'POST' | 'DELETE', kind: 'save' | 'make' | 'disconnect', body?: object) => {
    setBusy(kind)
    setMessage(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const data = await res.json().catch(() => ({}))
      if (data?.ecclesia) apply(data)
      if (kind === 'make' && data?.result) {
        const r = data.result
        setMessage(
          r.ok
            ? { ok: true, text: r.created ? 'This Sunday’s doc has been made.' : 'This Sunday’s doc was already there; it was left as it is.', link: r.docUrl }
            : { ok: false, text: r.error || 'The doc couldn’t be made.' }
        )
        return
      }
      if (!res.ok) {
        setMessage({ ok: false, text: data?.error || 'That didn’t work. Please try again.' })
        return
      }
      setMessage({ ok: true, text: kind === 'save' ? 'Saved.' : 'Google Drive is disconnected. No more docs will be made.' })
    } catch {
      setMessage({ ok: false, text: 'That didn’t work. Please try again.' })
    } finally {
      setBusy(null)
    }
  }

  if (hidden) return null

  if (!setting) {
    return (
      <Card id="announcements-doc" padding="$4" margin="$4" bordered>
        {message ? <Text color="$red10">{message.text}</Text> : <Spinner size="small" width={20} height={20} />}
      </Card>
    )
  }

  const connect = () => {
    window.location.href = `${url}/connect`
  }
  const folderChanged = folderName.trim() !== setting.folderName
  const last = setting.lastRun

  return (
    <Card id="announcements-doc" padding="$4" margin="$4" bordered>
      <YStack gap="$3">
        <Heading size="$6">Sunday announcements doc</Heading>
        <Paragraph color="$gray11">
          Every Sunday at 6am, tee-admin makes a Google Doc called “Announcements” with that Sunday’s date, with this
          week’s and next week’s arrangements and the notices already laid out.
        </Paragraph>

        {setting.connected ? (
          <YStack gap="$1">
            <Text fontWeight="700">{setting.needsReconnect ? 'Google Drive needs connecting again' : 'Google Drive is connected'}</Text>
            <Text color="$gray11">
              {`Docs go in ${setting.googleEmail ? `${setting.googleEmail}’s` : 'the connected'} Google Drive`}
              {setting.connectedBy ? `, connected by ${setting.connectedBy}` : ''}
              {setting.connectedAt ? ` on ${new Date(setting.connectedAt).toLocaleDateString()}` : ''}.
            </Text>
            {setting.needsReconnect ? (
              <Text color="$red10">
                Google stopped accepting the permission, so no doc can be made until it’s connected again.
              </Text>
            ) : (
              <Text color="$gray11">{`Next doc: ${day(setting.nextSunday)}, 6am.`}</Text>
            )}
          </YStack>
        ) : (
          <YStack gap="$1">
            <Text color="$gray11">
              Press Connect once and allow access on Google’s screen. tee-admin can only see and change the files it makes
              itself (the folder and the docs), never anything else in your Drive.
            </Text>
          </YStack>
        )}

        <YStack gap="$2">
          <Text fontWeight="700">Folder</Text>
          {setting.folderUrl ? (
            <Text>
              <a href={setting.folderUrl} target="_blank" rel="noreferrer">
                {setting.folderName}
              </a>
              {' at the top of My Drive'}
            </Text>
          ) : (
            <Text fontSize="$2" color="$gray11">
              Made at the top of My Drive with the first doc.
            </Text>
          )}
          <XStack gap="$2" alignItems="center" flexWrap="wrap">
            <Input
              {...INPUT_STYLE}
              flex={1}
              minWidth={200}
              value={folderName}
              onChangeText={setFolderName}
              placeholder="TEE announcements"
              aria-label="Folder name"
            />
            <Button {...OUTLINE} onPress={() => call('PUT', 'save', { folderName })} disabled={busy !== null || !folderName.trim() || !folderChanged}>
              {busy === 'save' ? 'Saving…' : 'Save name'}
            </Button>
          </XStack>
          {folderChanged && setting.folderUrl ? (
            <Text fontSize="$2" color="$gray11">
              A new folder with this name is made for the next doc; the old folder and its docs stay where they are.
            </Text>
          ) : null}
        </YStack>

        {last ? (
          <YStack gap="$1">
            <Text fontWeight="700">Last doc</Text>
            {last.ok ? (
              <Text>
                {`${day(last.sunday)}: `}
                {last.docUrl ? (
                  <a href={last.docUrl} target="_blank" rel="noreferrer">
                    open the doc
                  </a>
                ) : (
                  'made'
                )}
              </Text>
            ) : (
              <Text color="$red10">{`${day(last.sunday)}: ${last.error || 'not made'}`}</Text>
            )}
          </YStack>
        ) : null}

        {message ? (
          <Text color={message.ok ? '$green10' : '$red10'}>
            {message.text}
            {message.link ? (
              <>
                {' '}
                <a href={message.link} target="_blank" rel="noreferrer">
                  Open it
                </a>
              </>
            ) : null}
          </Text>
        ) : null}

        <XStack gap="$2" flexWrap="wrap">
          {!setting.connected || setting.needsReconnect ? (
            <Button variant="action" onPress={connect} disabled={busy !== null}>
              {setting.connected ? 'Connect Google Drive again' : 'Connect Google Drive'}
            </Button>
          ) : (
            <Button variant="action" onPress={() => call('POST', 'make')} disabled={busy !== null}>
              {busy === 'make' ? 'Making…' : 'Make this Sunday’s doc now'}
            </Button>
          )}
          {setting.connected ? (
            <Button {...OUTLINE} onPress={() => call('DELETE', 'disconnect')} disabled={busy !== null}>
              {busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
            </Button>
          ) : null}
        </XStack>
      </YStack>
    </Card>
  )
}
