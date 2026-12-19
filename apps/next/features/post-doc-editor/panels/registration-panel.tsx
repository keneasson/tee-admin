'use client'

/**
 * Registration panel (owner sketches, 2026-12-19): who to contact. Look up a
 * person or a place by name; after picking, "Email" and "Phone" checkboxes
 * appear ONLY for the details that record actually has. Ticking one sets
 * contactEmail / contactPhone on the block. Everything else on the block
 * (deadline, link, fee, notes, reminders) is left exactly as it was.
 */
import { useEffect, useMemo, useState } from 'react'
import { YStack, XStack, Button, Input } from '@my/ui'
import { CheckSquare, Square } from '@tamagui/lucide-icons'
import type { RegistrationBlock } from '@my/app/types/post'
import type { EcclesiaSuggestion } from '@my/app/features/post-editor/resolvers/location-resolve'
import type { PersonSuggestion } from '@my/app/features/post-editor/resolvers/person-resolve'
import {
  type ContactDetails,
  type LookupRow,
  buildPersonRows,
  hasContactEmail,
  hasContactPhone,
  pickPersonContact,
  pickPlaceContact,
  toggleContactDetail,
  unlinkContact,
  placeRegion,
} from '@my/app/features/post-editor/resolvers/lookup-rows'
import type { PanelProps } from './types'
import { LookupList, searchDirectoryPeople, searchDirectoryPlaces, useLookup } from './lookup-list'

type Found = { kind: 'person'; person: PersonSuggestion } | { kind: 'place'; place: EcclesiaSuggestion }

/** What a person's record has, for this viewer (the same shaping the post uses). */
async function personDetails(id: string): Promise<ContactDetails> {
  try {
    const res = await fetch('/api/smart-refs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refs: [{ type: 'person', id }] }),
    })
    const data = await res.json()
    const r = data?.results?.[0]
    return r?.found ? { email: r.email, phone: r.phone } : {}
  } catch {
    return {}
  }
}

async function searchBoth(q: string): Promise<Found[]> {
  const [people, places] = await Promise.all([searchDirectoryPeople(q), searchDirectoryPlaces(q)])
  return [
    ...people.map((person) => ({ kind: 'person' as const, person })),
    ...places.map((place) => ({ kind: 'place' as const, place })),
  ]
}

export function RegistrationPanel({ block, onChange, words }: PanelProps<RegistrationBlock>) {
  const [query, setQuery] = useState(words)
  const { results, searching, settled } = useLookup(query, searchBoth)
  const [details, setDetails] = useState<ContactDetails>({})

  const contact = block.contactPerson
  // Reopened on a saved contact: ask the record again what it has.
  useEffect(() => {
    if (!contact?.personId) return
    let cancelled = false
    void personDetails(contact.personId).then((d) => {
      if (!cancelled) setDetails((prev) => ({ ...d, email: d.email ?? prev.email, phone: d.phone ?? prev.phone }))
    })
    return () => {
      cancelled = true
    }
  }, [contact?.personId])

  const rows = useMemo<LookupRow[]>(() => {
    if (!settled) return []
    const people = buildPersonRows('', results.filter((r) => r.kind === 'person').map((r) => (r as { person: PersonSuggestion }).person))
    const places = results
      .filter((r) => r.kind === 'place')
      .map((r) => {
        const place = (r as { place: EcclesiaSuggestion }).place
        return {
          key: `d:${place.ecclesiaId ?? place.name}`,
          source: 'directory' as const,
          title: place.name,
          subtitle: placeRegion(place) || undefined,
          canReplace: false,
          payload: place,
        }
      })
    return [...people, ...places]
  }, [settled, results])

  const emailOn = !!block.contactEmail
  const phoneOn = !!block.contactPhone
  // A checkbox exists for what the record has, and for whatever is already set.
  const showEmail = hasContactEmail(details) || emailOn
  const showPhone = hasContactPhone(details) || phoneOn
  const effective: ContactDetails = {
    email: details.email ?? block.contactEmail,
    phone: details.phone ?? block.contactPhone,
  }

  const selected: LookupRow | null = contact
    ? {
        key: 'selected',
        source: contact.personId ? 'person' : 'directory',
        title: [contact.firstName, contact.lastName].filter(Boolean).join(' '),
        canReplace: false,
      }
    : null

  return (
    <YStack gap="$2">
      <Input
        value={query}
        onChangeText={setQuery}
        aria-label="Person or place"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
      />
      <LookupList
        pickOnly
        rows={rows}
        selected={selected}
        searching={searching}
        onUnlink={contact ? () => { setDetails({}); onChange(unlinkContact(block)) } : undefined}
        onLink={(row) => {
          if (row.source === 'person') {
            const s = row.payload as PersonSuggestion
            onChange(pickPersonContact(block, s))
            setDetails({})
            void personDetails(s.id).then(setDetails)
          } else {
            const e = row.payload as EcclesiaSuggestion
            onChange(pickPlaceContact(block, e))
            setDetails({ email: e.contactEmail, phone: e.phone })
          }
        }}
      />
      {contact && (showEmail || showPhone) ? (
        <XStack gap="$2" flexWrap="wrap">
          {showEmail ? (
            <Button
              size="$3"
              chromeless
              icon={emailOn ? CheckSquare : Square}
              theme={emailOn ? 'blue' : undefined}
              onPress={() => onChange(toggleContactDetail(block, 'email', !emailOn, effective))}
            >
              Email
            </Button>
          ) : null}
          {showPhone ? (
            <Button
              size="$3"
              chromeless
              icon={phoneOn ? CheckSquare : Square}
              theme={phoneOn ? 'blue' : undefined}
              onPress={() => onChange(toggleContactDetail(block, 'phone', !phoneOn, effective))}
            >
              Phone
            </Button>
          ) : null}
        </XStack>
      ) : null}
    </YStack>
  )
}
