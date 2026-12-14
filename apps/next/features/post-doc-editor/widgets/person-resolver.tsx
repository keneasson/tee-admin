'use client'

/**
 * PersonResolver — the PROGRESSIVE Speaker/Person widget for the document-canvas
 * editor (Consolidated CMS 2R-2). The person analogue of {@link LocationResolver}:
 * NOT a form — a single resolving input over OUR member directory.
 *
 *   1. Pick "who is this" (role) — drives the published block header.
 *   2. Type a name → autocomplete against `/api/people?search=` → pick a match →
 *      it becomes a compact person chip (the 80% path). No internal match → "Add
 *      '<name>' as typed" captures a visiting speaker / off-directory person.
 *   3. Each person's honorific / sub-role / bio / contact hide behind a per-person
 *      "Details" expander (progressive disclosure), so the common case stays a
 *      name and a click.
 *
 * A person block is a SNAPSHOT (see person-resolve.ts) — the directory id is not
 * stored; picking copies the display fields. Web-only (fetch); the pure mapping
 * lives in {@link person-resolve.ts} (unit-tested there).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { YStack, XStack, Text, Button, Input, Spinner, Separator, TextArea } from '@my/ui'
import { Users, Search, UserPlus, X, ChevronDown, ChevronRight } from '@tamagui/lucide-icons'
import type { BlockPerson, PersonBlock } from '@my/app/types/post'
import { formatPersonName, personMetaLine } from '@my/ui/src/post-view/post-view-format'
import {
  type PersonSuggestion,
  PERSON_ROLES,
  addPerson,
  patchPerson,
  plainNameToPerson,
  removePerson,
  suggestionToPerson,
} from '@my/app/features/post-editor/resolvers/person-resolve'
import {
  parsePersonPhrase,
  personSearchName,
  rankByEcclesia,
  tidyPersonWords,
} from '@my/app/features/post-editor/resolvers/phrase-parse'
import { PhraseHeader, MatchList } from './phrase-link-parts'

export interface PersonResolverProps {
  block: PersonBlock
  onChange: (next: PersonBlock) => void
}

async function searchPeople(q: string): Promise<PersonSuggestion[]> {
  try {
    const res = await fetch(`/api/people?search=${encodeURIComponent(q)}`)
    const data = await res.json()
    if (!data?.success || !Array.isArray(data.members)) return []
    return (data.members as Array<{ id: string; name: string; ecclesia?: string }>)
      .slice(0, 6)
      .map((m) => ({ id: m.id, name: m.name, ecclesia: m.ecclesia }))
  } catch {
    return []
  }
}

export function PersonResolver(props: PersonResolverProps) {
  // A name tagged in the author's prose connects their words to a person in the
  // directory; it is not a speaker form (#390).
  if (props.block.text?.trim()) return <PhrasePersonLinker block={props.block} onChange={props.onChange} />
  return <PersonForm {...props} />
}

function PersonForm({ block, onChange }: PersonResolverProps) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<PersonSuggestion[]>([])
  const [searching, setSearching] = useState(false)
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()

  const runSearch = useCallback(async (q: string) => {
    if (q.trim().length < 2) {
      setSuggestions([])
      return
    }
    setSearching(true)
    setSuggestions(await searchPeople(q.trim()))
    setSearching(false)
  }, [])

  const onQueryChange = useCallback(
    (text: string) => {
      setQuery(text)
      if (debounceRef.current) clearTimeout(debounceRef.current)
      if (text.trim().length < 2) {
        setSuggestions([])
        return
      }
      debounceRef.current = setTimeout(() => void runSearch(text), 300)
    },
    [runSearch]
  )

  const commitPerson = useCallback(
    (person: BlockPerson) => {
      onChange(addPerson(block, person))
      setQuery('')
      setSuggestions([])
    },
    [block, onChange]
  )

  const noMatch = query.trim().length >= 2 && !searching && suggestions.length === 0

  return (
    <YStack gap="$3">
      {/* WHO — role drives the published block header. */}
      <YStack gap="$1">
        <Text fontSize="$2" fontWeight="600" color="$color11">
          Who is this?
        </Text>
        <XStack gap="$1.5" flexWrap="wrap">
          {PERSON_ROLES.map((r) => {
            const on = block.role === r.value
            return (
              <Button
                key={r.value}
                size="$2"
                theme={on ? 'blue' : undefined}
                backgroundColor={on ? '$blue5' : undefined}
                hoverStyle={on ? { backgroundColor: '$blue6' } : undefined}
                onPress={() => onChange({ ...block, role: r.value })}
              >
                {r.label}
              </Button>
            )
          })}
        </XStack>
      </YStack>

      {/* Already-added people. */}
      {block.people.length > 0 ? (
        <YStack gap="$2">
          {block.people.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              open={openDetailsId === person.id}
              onToggleDetails={() =>
                setOpenDetailsId((id) => (id === person.id ? null : person.id))
              }
              onPatch={(patch) => onChange(patchPerson(block, person.id, patch))}
              onRemove={() => {
                onChange(removePerson(block, person.id))
                if (openDetailsId === person.id) setOpenDetailsId(null)
              }}
            />
          ))}
        </YStack>
      ) : null}

      <Separator />

      {/* Resolving add-input. */}
      <YStack gap="$2">
        <XStack alignItems="center" gap="$2">
          <Search size={16} color="$color10" />
          <Input
            flex={1}
            value={query}
            onChangeText={onQueryChange}
            placeholder={
              block.people.length > 0 ? 'Add another person…' : 'Search our directory, or type a name…'
            }
            autoComplete="off"
            autoCorrect={false}
            spellCheck={false}
          />
          {searching ? <Spinner size="small" /> : null}
        </XStack>

        {suggestions.length > 0 ? (
          <YStack borderWidth={1} borderColor="$borderColor" borderRadius="$3" overflow="hidden">
            {suggestions.map((s, i) => (
              <Button
                key={s.id}
                chromeless
                justifyContent="flex-start"
                borderRadius={0}
                borderBottomWidth={i < suggestions.length - 1 ? 1 : 0}
                borderBottomColor="$borderColor"
                hoverStyle={{ backgroundColor: '$blue2' }}
                onPress={() => commitPerson(suggestionToPerson(s))}
              >
                <YStack alignItems="flex-start" width="100%">
                  <Text fontSize="$3" fontWeight="600">
                    {s.name}
                  </Text>
                  {s.ecclesia ? (
                    <Text fontSize="$2" color="$color10">
                      {s.ecclesia}
                    </Text>
                  ) : null}
                </YStack>
              </Button>
            ))}
          </YStack>
        ) : null}

        {noMatch ? (
          <Button
            size="$3"
            variant="outlined"
            icon={UserPlus}
            justifyContent="flex-start"
            onPress={() => commitPerson(plainNameToPerson(query))}
          >
            {`Add "${query.trim()}" as typed (not in our directory)`}
          </Button>
        ) : null}
      </YStack>
    </YStack>
  )
}

// ---- One added person: chip + progressive details ---------------------------

const TITLES: Array<{ label: string; value: string | undefined }> = [
  { label: 'None', value: undefined },
  { label: 'Brother', value: 'Brother' },
  { label: 'Sister', value: 'Sister' },
]

function PersonRow({
  person,
  open,
  onToggleDetails,
  onPatch,
  onRemove,
}: {
  person: BlockPerson
  open: boolean
  onToggleDetails: () => void
  onPatch: (patch: Partial<BlockPerson>) => void
  onRemove: () => void
}) {
  const meta = personMetaLine(person)
  const name = formatPersonName(person) || person.firstName || 'Unnamed'
  return (
    <YStack borderWidth={1} borderColor="$borderColor" borderRadius="$3" padding="$2" gap="$2">
      <XStack alignItems="center" gap="$2">
        <Users size={14} color="$color10" />
        <YStack flex={1}>
          <Text fontSize="$3" fontWeight="700" color="$color12">
            {name}
          </Text>
          {meta ? (
            <Text fontSize="$2" color="$color10">
              {meta}
            </Text>
          ) : null}
        </YStack>
        <Button
          size="$2"
          chromeless
          icon={open ? ChevronDown : ChevronRight}
          onPress={onToggleDetails}
        >
          Details
        </Button>
        <Button size="$2" chromeless icon={X} aria-label={`Remove ${name}`} onPress={onRemove} />
      </XStack>

      {open ? (
        <YStack gap="$2" paddingLeft="$2">
          <YStack gap="$1">
            <Text fontSize="$2" fontWeight="600" color="$color11">
              Honorific
            </Text>
            <XStack gap="$1.5">
              {TITLES.map((t) => {
                const on = (person.title ?? undefined) === t.value
                return (
                  <Button
                    key={t.label}
                    size="$2"
                    theme={on ? 'blue' : undefined}
                    backgroundColor={on ? '$blue5' : undefined}
                    hoverStyle={on ? { backgroundColor: '$blue6' } : undefined}
                    onPress={() => onPatch({ title: t.value })}
                  >
                    {t.label}
                  </Button>
                )
              })}
            </XStack>
          </YStack>
          <FieldRow label="Role in this post (optional)">
            <Input
              value={person.label ?? ''}
              onChangeText={(t) => onPatch({ label: t || undefined })}
              placeholder="e.g. best man, proposer"
            />
          </FieldRow>
          <FieldRow label="About (bio, testimony) — members only">
            <TextArea
              value={person.bio ?? ''}
              onChangeText={(t) => onPatch({ bio: t || undefined })}
              placeholder="Shown to members; hidden from the public"
            />
          </FieldRow>
          <FieldRow label="Contact (phone / email) — members only">
            <Input
              value={person.contact ?? ''}
              onChangeText={(t) => onPatch({ contact: t || undefined })}
              placeholder="Shown to members; hidden from the public"
              autoCapitalize="none"
            />
          </FieldRow>
        </YStack>
      ) : null}
    </YStack>
  )
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <YStack gap="$1">
      <Text fontSize="$2" fontWeight="600" color="$color11">
        {label}
      </Text>
      {children}
    </YStack>
  )
}

// ---- A tagged name: connect the author's words to a person (#390) ------------

/**
 * Link "Bro. John Smith (Cambridge Ecclesia)" to that brother's record in
 * the Person Directory, without touching the words. Opens already searching
 * with the name the words give (titles and the bracketed ecclesia set aside;
 * the ecclesia puts its members first). The author picks; nothing is picked for
 * them. No roles, bios or contact fields — the words already say who this is.
 */
function PhrasePersonLinker({
  block,
  onChange,
}: {
  block: PersonBlock
  onChange: (next: PersonBlock) => void
}) {
  const text = block.text ?? ''
  const parsed = parsePersonPhrase(text)
  const linkedPerson = block.people.find((p) => p.personId)
  const [changing, setChanging] = useState(!linkedPerson)
  // Once connected, offer the name as the directory spells it (a repeated
  // title or a typo in pasted text). Only on request.
  const tidied = linkedPerson ? tidyPersonWords(text, linkedPerson) : text
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PersonSuggestion[]>([])
  const [searching, setSearching] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()

  // Opening: search the full name; if nobody matches (a spelling variant of the
  // first name), search the surname. Put the named ecclesia's members first.
  useEffect(() => {
    if (!changing) return
    let cancelled = false
    void (async () => {
      setSearching(true)
      const full = personSearchName(parsed)
      let found = full.length >= 2 ? await searchPeople(full) : []
      if (found.length === 0 && parsed.lastName && parsed.lastName.length >= 2) {
        found = await searchPeople(parsed.lastName)
      }
      if (!cancelled) {
        setResults(rankByEcclesia(found, parsed.ecclesia))
        setSearching(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // The words are fixed for this block (`parsed` derives from `text`), so
    // this re-runs only when the search is (re)opened.
  }, [changing, text])

  const onQueryChange = useCallback((q: string) => {
    setQuery(q)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (q.trim().length < 2) return
    debounceRef.current = setTimeout(async () => {
      setSearching(true)
      setResults(await searchPeople(q.trim()))
      setSearching(false)
    }, 300)
  }, [])

  const link = (s: PersonSuggestion) => {
    const person = suggestionToPerson(s)
    if (parsed.title) person.title = parsed.title
    onChange({ ...block, people: [person] })
    setChanging(false)
  }

  const unlink = () => {
    const person: BlockPerson = { id: block.people[0]?.id ?? linkedPerson?.id ?? 'p', firstName: parsed.firstName }
    if (parsed.lastName) person.lastName = parsed.lastName
    if (parsed.title) person.title = parsed.title
    if (parsed.ecclesia) person.ecclesia = parsed.ecclesia
    onChange({ ...block, people: [person] })
    setChanging(true)
  }

  return (
    <YStack gap="$3">
      <PhraseHeader text={text} />
      {linkedPerson && !changing ? (
        <YStack gap="$2">
          <XStack alignItems="flex-start" gap="$2">
            <Users size={14} color="$blue10" style={{ marginTop: 3, flexShrink: 0 }} />
            <Text fontSize="$3" color="$color12" flexShrink={1}>
              Connected to{' '}
              <Text fontWeight="700">{[linkedPerson.firstName, linkedPerson.lastName].filter(Boolean).join(' ')}</Text>
              {linkedPerson.ecclesia ? <Text color="$color10">{` · ${linkedPerson.ecclesia}`}</Text> : null}
            </Text>
          </XStack>
          {linkedPerson.lastName ? (
            <Text fontSize="$2" color="$color10">
              The public sees “{linkedPerson.firstName}”; signed-in members see the full name.
            </Text>
          ) : null}
          {tidied !== text ? (
            <Button
              size="$2"
              chromeless
              justifyContent="flex-start"
              borderWidth={1}
              borderColor="$borderColor"
              hoverStyle={{ backgroundColor: '$color4', borderColor: '$borderColorHover' }}
              height="auto"
              paddingVertical="$2"
              onPress={() => onChange({ ...block, text: tidied })}
            >
              <Text fontSize="$3" color="$color12" flexShrink={1}>
                {`Write it as “${tidied}”`}
              </Text>
            </Button>
          ) : null}
          <XStack gap="$2">
            <Button size="$2" icon={Search} onPress={() => setChanging(true)}>
              Change
            </Button>
            <Button size="$2" chromeless onPress={unlink}>
              Disconnect
            </Button>
          </XStack>
        </YStack>
      ) : (
        <YStack gap="$2">
          <Text fontSize="$2" color="$color11">
            Who is this?
          </Text>
          <MatchList
            searching={searching}
            items={results.map((r) => ({
              key: r.id,
              title: r.name,
              subtitle: r.ecclesia,
              onPick: () => link(r),
            }))}
            empty="Not in our directory. Try another spelling below, or just close this: the name reads fine as it is."
          />
          <XStack alignItems="center" gap="$2">
            <Search size={16} color="$color10" />
            <Input
              flex={1}
              value={query}
              onChangeText={onQueryChange}
              placeholder="Search by another name…"
              autoComplete="off"
              autoCorrect={false}
              spellCheck={false}
            />
          </XStack>
          {linkedPerson ? (
            <Button size="$2" chromeless alignSelf="flex-start" onPress={() => setChanging(false)}>
              Keep the current link
            </Button>
          ) : null}
        </YStack>
      )}
    </YStack>
  )
}
