'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { YStack, XStack, Text, Heading, Paragraph, Input, Button, Card, Spinner, TextArea } from '@my/ui'

/**
 * Sunday announcements doc (#376), on the ecclesia's directory page for those
 * who can edit it. Choose the Drive folder, make the key, copy the script, and
 * follow the setup steps once; after that the doc appears every Sunday at 6am.
 */

const INPUT_STYLE = {
  backgroundColor: '$backgroundStrong',
  borderColor: '$borderColor',
  borderWidth: 1,
  color: '$color12',
} as const

interface Setting {
  ecclesia: string
  folderName: string
  folderId: string | null
  hasKey: boolean
  keyCreatedAt: string | null
  script: string
  key?: string
}

const folderLinkOf = (id: string | null) => (id ? `https://drive.google.com/drive/folders/${id}` : '')

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function AnnouncementsDocCard({ ecclesiaName }: { ecclesiaName: string }) {
  const url = `/api/ecclesia/${encodeURIComponent(ecclesiaName)}/announcements-doc`
  const [setting, setSetting] = useState<Setting | null>(null)
  const [hidden, setHidden] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderLink, setFolderLink] = useState('')
  const [busy, setBusy] = useState<'load' | 'save' | 'key' | null>('load')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const apply = useCallback((s: Setting) => {
    setSetting(s)
    setFolderName(s.folderName)
    setFolderLink(folderLinkOf(s.folderId))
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
        if (!cancelled) setError('Could not load the announcements setting.')
      } finally {
        if (!cancelled) setBusy(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [url, apply])

  const send = async (method: 'PUT' | 'POST', body?: object) => {
    setBusy(method === 'PUT' ? 'save' : 'key')
    setError(null)
    setMessage(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'That didn’t work. Please try again.')
        return
      }
      apply(data)
      setMessage(method === 'PUT' ? 'Saved.' : 'New key made. Copy the script now: the key is only shown this once.')
    } catch {
      setError('That didn’t work. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  if (hidden) return null

  if (!setting) {
    return (
      <Card padding="$4" margin="$4" bordered>
        {error ? <Text color="$red10">{error}</Text> : <Spinner size="small" width={20} height={20} />}
      </Card>
    )
  }

  const keyShown = Boolean(setting.key)

  return (
    <Card padding="$4" margin="$4" bordered>
      <YStack gap="$3">
        <Heading size="$6">Sunday announcements doc</Heading>
        <Paragraph color="$gray11">
          Every Sunday at 6am, a Google Doc called “Announcements” with that Sunday’s date is made in your Google
          Drive, with this week’s and next week’s arrangements and the notices already laid out.
        </Paragraph>

        <YStack gap="$2">
          <Text fontWeight="700">Folder in your Google Drive</Text>
          <Input
            {...INPUT_STYLE}
            value={folderName}
            onChangeText={setFolderName}
            placeholder="TEE announcements"
            aria-label="Folder name"
          />
          <Text fontSize="$2" color="$gray11">
            The folder is made at the top of your My Drive the first time, if it isn’t there yet.
          </Text>
          <Input
            {...INPUT_STYLE}
            value={folderLink}
            onChangeText={setFolderLink}
            placeholder="Or paste a folder link (optional)"
            aria-label="Folder link (optional)"
          />
          <XStack>
            <Button
              variant="action"
              onPress={() => send('PUT', { folderName, folderLink })}
              disabled={busy !== null || !folderName.trim()}
            >
              {busy === 'save' ? 'Saving…' : 'Save folder'}
            </Button>
          </XStack>
        </YStack>

        <YStack gap="$2">
          <Text fontWeight="700">Key</Text>
          <Text fontSize="$2" color="$gray11">
            {setting.hasKey
              ? `A key was made${setting.keyCreatedAt ? ` on ${new Date(setting.keyCreatedAt).toLocaleDateString()}` : ''}. Making a new one stops the old one working.`
              : 'The script needs a key to fetch your announcements. It only fetches these announcements.'}
          </Text>
          <XStack>
            <Button variant="action" onPress={() => send('POST')} disabled={busy !== null}>
              {busy === 'key' ? 'Making…' : setting.hasKey ? 'Make a new key' : 'Make a key'}
            </Button>
          </XStack>
        </YStack>

        {message ? <Text color="$green10">{message}</Text> : null}
        {error ? <Text color="$red10">{error}</Text> : null}

        <YStack gap="$2">
          <Text fontWeight="700">The script</Text>
          <Text fontSize="$2" color="$gray11">
            {keyShown
              ? 'Your new key is already filled in below.'
              : 'Make a key first: the script below has a space for it, and the key is only shown right after it’s made.'}
          </Text>
          <TextArea {...INPUT_STYLE} value={setting.script} editable={false} minHeight={160} fontFamily="$mono" fontSize="$2" />
          <XStack>
            <Button
              onPress={async () => setMessage((await copy(setting.script)) ? 'Script copied.' : 'Select the script and copy it.')}
              borderColor="$borderColor"
              hoverStyle={{ borderColor: '$borderColorHover' }}
            >
              Copy script
            </Button>
          </XStack>
        </YStack>

        <YStack gap="$1">
          <Text fontWeight="700">Setting it up (once)</Text>
          <Text>1. Make a key, then press Copy script.</Text>
          <Text>2. Go to script.google.com, signed in to the Google account whose Drive should hold the docs, and choose New project.</Text>
          <Text>3. Delete what’s there, paste the script, and save (name it “Sunday announcements”).</Text>
          <Text>4. In the toolbar, choose “setup” and press Run. Google asks you to allow access: allow it.</Text>
          <Text>
            {`5. This Sunday’s doc appears in ${setting.folderId ? 'the folder you linked' : `the “${setting.folderName}” folder`} straight away. From then on, one is made every Sunday at 6am.`}
          </Text>
        </YStack>
      </YStack>
    </Card>
  )
}
