'use client'

/**
 * The plain, phone-friendly list the Place, Person and Registration panels
 * share (owner sketches, 2026-12-19): result rows with "Link" and "Link and
 * replace", the linked record as a selected row, and "Un-link" only when
 * something is linked. No other text, no help, no extra buttons.
 *
 * The fetch seams live here too (web-only); the row building and the link
 * decisions are pure and live in `lookup-rows.ts` (unit-tested there).
 */
import { useEffect, useState } from 'react'
import { YStack, XStack, Text, Button, Spinner } from '@my/ui'
import { Check } from '@tamagui/lucide-icons'
import {
  parsePersonPhrase,
  personSearchName,
  rankByEcclesia,
  ecclesiaSearchQueries,
} from '@my/app/features/post-editor/resolvers/phrase-parse'
import type { EcclesiaSuggestion } from '@my/app/features/post-editor/resolvers/location-resolve'
import type { PersonSuggestion } from '@my/app/features/post-editor/resolvers/person-resolve'
import type { LookupRow, PlacePrediction } from '@my/app/features/post-editor/resolvers/lookup-rows'

// ---- Fetch seams ----------------------------------------------------------------

async function fetchDirectory(q: string): Promise<EcclesiaSuggestion[]> {
  try {
    const res = await fetch(`/api/ecclesia/search?q=${encodeURIComponent(q)}&limit=8`)
    const data = await res.json()
    return data?.success ? (data.data as EcclesiaSuggestion[]) : []
  } catch {
    return []
  }
}

/** Directory places for the words; partial words match ("Cambrid" finds "Cambridge"). */
export async function searchDirectoryPlaces(words: string): Promise<EcclesiaSuggestion[]> {
  for (const q of ecclesiaSearchQueries(words)) {
    const found = await fetchDirectory(q)
    if (found.length > 0) return found
  }
  return []
}

export async function searchGooglePlaces(q: string): Promise<PlacePrediction[]> {
  try {
    const res = await fetch('/api/places/autocomplete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: q, country: 'CA' }),
    })
    const data = await res.json()
    return (data?.predictions as PlacePrediction[]) ?? []
  } catch {
    return []
  }
}

async function fetchPeople(q: string): Promise<PersonSuggestion[]> {
  try {
    const res = await fetch(`/api/people?search=${encodeURIComponent(q)}`)
    const data = await res.json()
    if (!data?.success || !Array.isArray(data.members)) return []
    return (data.members as Array<{ id: string; name: string; ecclesia?: string }>)
      .slice(0, 8)
      .map((m) => ({ id: m.id, name: m.name, ecclesia: m.ecclesia }))
  } catch {
    return []
  }
}

/** People for the words: full name first, then the surname; the named ecclesia's members first. */
export async function searchDirectoryPeople(words: string): Promise<PersonSuggestion[]> {
  const parsed = parsePersonPhrase(words)
  const full = personSearchName(parsed)
  let found = full.length >= 2 ? await fetchPeople(full) : []
  if (found.length === 0 && parsed.lastName && parsed.lastName.length >= 2) {
    found = await fetchPeople(parsed.lastName)
  }
  return rankByEcclesia(found, parsed.ecclesia)
}

/**
 * Run `search(query)` shortly after `query` stops changing. Stale answers are
 * discarded. Returns the latest results and whether a search is in flight.
 */
export function useLookup<T>(query: string, search: (q: string) => Promise<T[]>): { results: T[]; searching: boolean; settled: boolean } {
  const [state, setState] = useState<{ results: T[]; searching: boolean; settled: boolean }>({
    results: [],
    searching: false,
    settled: false,
  })
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setState({ results: [], searching: false, settled: true })
      return
    }
    let cancelled = false
    setState((s) => ({ ...s, searching: true, settled: false }))
    const t = setTimeout(() => {
      void search(q).then((results) => {
        if (!cancelled) setState({ results, searching: false, settled: true })
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
    // `search` is a stable module function in every caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])
  return state
}

// ---- The list ---------------------------------------------------------------------

export interface LookupListProps {
  rows: LookupRow[]
  /** The record already linked, shown as the selected row. */
  selected?: LookupRow | null
  searching?: boolean
  onLink: (row: LookupRow, mode: 'link' | 'replace') => void
  /** Present only when something is linked: renders the "Un-link" button. */
  onUnlink?: () => void
  /** Registration picks a record; it has no "Link and replace". */
  pickOnly?: boolean
}

export function LookupList({ rows, selected, searching, onLink, onUnlink, pickOnly }: LookupListProps) {
  return (
    <YStack gap="$2">
      {selected ? (
        <XStack
          alignItems="center"
          gap="$2"
          padding="$2"
          borderRadius="$3"
          borderWidth={1}
          borderColor="$blue6"
          backgroundColor="$blue2"
        >
          <Check size={16} color="$blue10" />
          <YStack flex={1}>
            <Text fontSize="$3" fontWeight="700">
              {selected.title}
            </Text>
            {selected.subtitle ? (
              <Text fontSize="$2" color="$color10">
                {selected.subtitle}
              </Text>
            ) : null}
          </YStack>
          {onUnlink ? (
            <Button size="$2" onPress={onUnlink}>
              Un-link
            </Button>
          ) : null}
        </XStack>
      ) : null}

      {searching && rows.length === 0 ? <Spinner size="small" alignSelf="flex-start" /> : null}

      {rows.length > 0 ? (
        <YStack borderWidth={1} borderColor="$borderColor" borderRadius="$3" overflow="hidden">
          {rows.map((row, i) => (
            <YStack
              key={row.key}
              padding="$2"
              gap="$2"
              borderBottomWidth={i < rows.length - 1 ? 1 : 0}
              borderBottomColor="$borderColor"
            >
              <YStack>
                <Text fontSize="$3" fontWeight="600">
                  {row.title}
                </Text>
                {row.subtitle ? (
                  <Text fontSize="$2" color="$color10">
                    {row.subtitle}
                  </Text>
                ) : null}
              </YStack>
              <XStack gap="$2" flexWrap="wrap">
                <Button size="$2" onPress={() => onLink(row, 'link')}>
                  {row.source === 'typed' ? 'Use' : 'Link'}
                </Button>
                {row.canReplace && !pickOnly ? (
                  <Button size="$2" onPress={() => onLink(row, 'replace')}>
                    Link and replace
                  </Button>
                ) : null}
              </XStack>
            </YStack>
          ))}
        </YStack>
      ) : null}
    </YStack>
  )
}
