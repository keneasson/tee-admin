import { describe, it, expect } from 'vitest'
import {
  buildPlaceRows,
  buildPersonRows,
  directoryPlaceText,
  isPlaceLinked,
  keepPersonAsTyped,
  keepPlaceAsTyped,
  linkDirectoryPerson,
  linkDirectoryPlace,
  linkGooglePlace,
  linkedPerson,
  pickPersonContact,
  pickPlaceContact,
  toggleContactDetail,
  unlinkContact,
  unlinkPerson,
  unlinkPlace,
  contactRuleHolds,
  type PlacePrediction,
} from '@my/app/features/post-editor/resolvers/lookup-rows'
import { ecclesiaSearchQueries } from '@my/app/features/post-editor/resolvers/phrase-parse'
import { redactBlock } from '@my/app/utils/redact-post'
import { ANONYMOUS_VIEWER } from '@my/app/utils/viewer-pii'
import type { LocationBlock, PersonBlock, RegistrationBlock } from '@my/app/types/post'

const loc = (extra: Partial<LocationBlock> = {}): LocationBlock => ({ id: 'l1', kind: 'location', mode: 'plain', ...extra })
const person = (extra: Partial<PersonBlock> = {}): PersonBlock => ({
  id: 'p1',
  kind: 'person',
  role: 'speaker',
  people: [{ id: 'x', firstName: 'Alex' }],
  ...extra,
})
const reg = (extra: Partial<RegistrationBlock> = {}): RegistrationBlock => ({
  id: 'r1',
  kind: 'registration',
  deadline: '2027-01-05T05:00:00.000Z',
  registrationUrl: 'https://example.com/register',
  fee: 25,
  notes: 'Bring a dish',
  ...extra,
})

const cambridgeOn = { ecclesiaId: 'cambridge-on', name: 'Cambridge', city: 'Cambridge', province: 'ON', country: 'Canada', address: '1 Example St', postalCode: 'N1N 1N1' }
const cambridgeNz = { ecclesiaId: 'cambridge-nz', name: 'Cambridge', city: 'Cambridge', province: 'Waikato', country: 'New Zealand' }
const google: PlacePrediction = { placeId: 'PLACE_1', description: '1 Example St, Cambridge, ON, Canada', mainText: 'Example Hall', secondaryText: 'Cambridge, ON' }

describe('search seeding', () => {
  it('a partial word is searched as written, so substring matching finds Cambridge', () => {
    expect(ecclesiaSearchQueries('Cambrid')).toContain('Cambrid')
  })
})

describe('buildPlaceRows', () => {
  it('lists directory matches first and tells same-name places apart by region', () => {
    const rows = buildPlaceRows({ query: 'Cambridge', directory: [cambridgeOn, cambridgeNz], google: [google], googleReplaceEnabled: false })
    expect(rows.map((r) => r.source)).toEqual(['directory', 'directory'])
    expect(rows.map((r) => r.subtitle)).toEqual(['Cambridge, ON', 'Cambridge, Waikato'])
    expect(rows.every((r) => r.canReplace)).toBe(true)
  })
  it('offers Google only when the directory has no match, and hides replace while the switch is off', () => {
    const off = buildPlaceRows({ query: 'Example Hall', directory: [], google: [google], googleReplaceEnabled: false })
    expect(off).toHaveLength(1)
    expect(off[0].source).toBe('google')
    expect(off[0].canReplace).toBe(false)
    const on = buildPlaceRows({ query: 'Example Hall', directory: [], google: [google], googleReplaceEnabled: true })
    expect(on[0].canReplace).toBe(true)
  })
  it('offers "keep as typed" only when nothing matched', () => {
    expect(buildPlaceRows({ query: 'Somewhere', directory: [], google: [], googleReplaceEnabled: false }).map((r) => r.source)).toEqual(['typed'])
    expect(buildPlaceRows({ query: 'x', directory: [], google: [], googleReplaceEnabled: false })).toEqual([])
    expect(buildPlaceRows({ query: 'Cambridge', directory: [cambridgeOn], google: [], googleReplaceEnabled: false }).some((r) => r.source === 'typed')).toBe(false)
  })
})

describe('place link / link and replace / un-link', () => {
  it('Link keeps the author\'s words', () => {
    const r = linkDirectoryPlace(loc({ text: 'the Cambridge hall' }), cambridgeOn, 'link', 'the Cambridge hall')
    expect(r.replaceWords).toBeUndefined()
    expect(r.block.text).toBe('the Cambridge hall')
    expect(r.block.ecclesiaId).toBe('cambridge-on')
    expect(r.block.mode).toBe('ecclesia')
  })
  it('Link freezes on-screen words when the block had none', () => {
    expect(linkDirectoryPlace(loc(), cambridgeOn, 'link', 'Cambrid').block.text).toBe('Cambrid')
  })
  it('Link and replace swaps the words for the result\'s full text', () => {
    const r = linkDirectoryPlace(loc({ text: 'Cambrid' }), cambridgeOn, 'replace', 'Cambrid')
    expect(r.replaceWords).toBe('Cambridge, Cambridge, ON')
    expect(r.replaceWords).toBe(directoryPlaceText(cambridgeOn))
    expect(r.block.text).toBe(r.replaceWords)
  })
  it('a host / home role links the ecclesia, not its street address', () => {
    const r = linkDirectoryPlace(loc(), cambridgeOn, 'link', 'Cambridge', 'host')
    expect(r.block.ecclesiaRef).toBe('Cambridge')
    expect(r.block.address).toBeUndefined()
    expect(r.block.postalCode).toBeUndefined()
  })
  it('re-linking leaves nothing of the previous place behind', () => {
    const first = linkDirectoryPlace(loc(), cambridgeOn, 'link', 'a').block
    const next = linkGooglePlace(first, google, 'link', 'a').block
    expect(next.ecclesiaId).toBeUndefined()
    expect(next.address).toBeUndefined()
    expect(next.placeId).toBe('PLACE_1')
  })
  it('a Google link stores only the place_id plus the author\'s words, never Google\'s address text', () => {
    const r = linkGooglePlace(loc({ text: 'our hall' }), google, 'link', 'our hall')
    expect(r.block.placeId).toBe('PLACE_1')
    expect(r.block.text).toBe('our hall')
    expect(r.block.mode).toBe('geo')
    expect(JSON.stringify(r.block)).not.toContain('Example St')
    expect(r.block.address).toBeUndefined()
    expect(r.block.venueName).toBeUndefined()
  })
  it('un-link clears the link and keeps the words', () => {
    const linked = linkGooglePlace(loc({ text: 'our hall' }), google, 'link', 'our hall').block
    expect(isPlaceLinked(linked)).toBe(true)
    const un = unlinkPlace(linked, 'our hall')
    expect(isPlaceLinked(un)).toBe(false)
    expect(un.text).toBe('our hall')
    expect(un.placeId).toBeUndefined()
    expect(isPlaceLinked(keepPlaceAsTyped(loc(), 'x'))).toBe(false)
  })
})

describe('placeId redaction class (none)', () => {
  it('survives the anonymous floor while the street address does not', () => {
    const b = loc({ mode: 'geo', placeId: 'PLACE_1', address: '1 Example St', venueName: 'Example Hall', city: 'Cambridge' })
    const out = redactBlock(b, ANONYMOUS_VIEWER) as LocationBlock
    expect(out.placeId).toBe('PLACE_1')
    expect(out.address).toBeUndefined()
  })
})

describe('person rows and links', () => {
  const alexA = { id: 'a', name: 'Alex Example', ecclesia: 'Toronto East' }
  const alexB = { id: 'b', name: 'Alex Example', ecclesia: 'Cambridge' }
  it('rows read "Name - ecclesia" and end with a "?" row for the typed name', () => {
    const rows = buildPersonRows('Alex Example', [alexA, alexB])
    expect(rows.map((r) => r.title)).toEqual(['Alex Example - Toronto East', 'Alex Example - Cambridge', '?'])
    expect(rows[2].subtitle).toBe('Alex Example')
    expect(rows[2].canReplace).toBe(false)
  })
  it('Link keeps the words and records personId', () => {
    const r = linkDirectoryPerson(person({ text: 'Bro. Alex Example' }), alexA, 'link', 'Bro. Alex Example')
    expect(r.block.text).toBe('Bro. Alex Example')
    expect(r.block.people).toHaveLength(1)
    expect(r.block.people[0].personId).toBe('a')
    expect(r.block.people[0].ecclesia).toBe('Toronto East')
    expect(r.replaceWords).toBeUndefined()
  })
  it('Link and replace uses only the display name (with the honorific the author wrote)', () => {
    const r = linkDirectoryPerson(person(), alexA, 'replace', 'Bro. Alex')
    expect(r.replaceWords).toBe('Brother Alex Example')
    expect(linkDirectoryPerson(person(), alexA, 'replace', 'Alex').replaceWords).toBe('Alex Example')
  })
  it('the "?" row keeps a visiting person: no personId, ecclesia blank', () => {
    const b = keepPersonAsTyped(person(), 'Sam Visitor', 'Sam Visitor')
    expect(b.people[0].personId).toBeUndefined()
    expect(b.people[0].ecclesia).toBeUndefined()
    expect(b.people[0].firstName).toBe('Sam')
    expect(b.people[0].lastName).toBe('Visitor')
  })
  it('un-link drops personId and ecclesia, keeps the words', () => {
    const linked = linkDirectoryPerson(person({ text: 'Alex Example' }), alexA, 'link', 'Alex Example').block
    expect(linkedPerson(linked)).toBeDefined()
    const un = unlinkPerson(linked, 'Alex Example')
    expect(linkedPerson(un)).toBeUndefined()
    expect(un.people[0].ecclesia).toBeUndefined()
    expect(un.text).toBe('Alex Example')
  })
})

describe('registration contact', () => {
  const alex = { id: 'a', name: 'Alex Example', ecclesia: 'Toronto East' }
  it('picking a person names the contact and preserves every other field', () => {
    const before = reg()
    const after = pickPersonContact(before, alex)
    expect(after.contactPerson).toEqual({ firstName: 'Alex', lastName: 'Example', personId: 'a' })
    expect(after.deadline).toBe(before.deadline)
    expect(after.registrationUrl).toBe(before.registrationUrl)
    expect(after.fee).toBe(25)
    expect(after.notes).toBe('Bring a dish')
  })
  it('ticking sets the detail, unticking removes it, the name stays so the rule holds', () => {
    const picked = pickPersonContact(reg(), alex)
    const details = { email: 'alex@example.com', phone: '555-0100' }
    const withEmail = toggleContactDetail(picked, 'email', true, details)
    expect(withEmail.contactEmail).toBe('alex@example.com')
    expect(withEmail.contactPhone).toBeUndefined()
    expect(contactRuleHolds(withEmail)).toBe(true)
    const both = toggleContactDetail(withEmail, 'phone', true, details)
    expect(both.contactPhone).toBe('555-0100')
    expect(toggleContactDetail(both, 'email', false, details).contactEmail).toBeUndefined()
  })
  it('a detail the record does not have can never be set', () => {
    const picked = pickPersonContact(reg(), alex)
    expect(toggleContactDetail(picked, 'phone', true, { email: 'alex@example.com' })).toBe(picked)
  })
  it('a place contact is named by the ecclesia', () => {
    const b = pickPlaceContact(reg(), { name: 'Toronto East', contactEmail: 'hall@example.com' })
    expect(b.contactPerson).toEqual({ firstName: 'Toronto East' })
  })
  it('un-link removes the contact and its details together', () => {
    const b = toggleContactDetail(pickPersonContact(reg(), alex), 'email', true, { email: 'alex@example.com' })
    const un = unlinkContact(b)
    expect(un.contactPerson).toBeUndefined()
    expect(un.contactEmail).toBeUndefined()
    expect(un.fee).toBe(25)
    expect(contactRuleHolds(un)).toBe(true)
  })
})

describe('what a tag is already linked to is not offered again', () => {
  const people = [
    { id: 'p1', name: 'Alex Example', ecclesia: 'Example Ecclesia' },
    { id: 'p2', name: 'Alex Example', ecclesia: 'Other Ecclesia' },
  ] as any

  it('person: the linked record is left out, and so is the "?" row', () => {
    const rows = buildPersonRows('Alex Example', people, 'p1')
    expect(rows.map((r) => r.key)).toEqual(['p:p2'])
  })

  it('person: an unlinked tag still gets every match and the "?" row', () => {
    expect(buildPersonRows('Alex Example', people).map((r) => r.key)).toEqual(['p:p1', 'p:p2', 'visiting'])
  })

  it('place: the linked ecclesia is left out; no "keep as typed" row once linked', () => {
    const directory = [{ ecclesiaId: 'e1', name: 'Example Ecclesia' }] as any
    const rows = buildPlaceRows({ query: 'Example', directory, google: [], googleReplaceEnabled: false, linked: { ecclesiaId: 'e1' } })
    expect(rows).toEqual([])
    const typedOnly = buildPlaceRows({ query: 'Somewhere', directory: [], google: [], googleReplaceEnabled: false, linked: { placeId: 'g1' } })
    expect(typedOnly).toEqual([])
  })
})

describe('linking never wipes the author\'s own address', () => {
  const withAddress = { id: 'l1', kind: 'location', mode: 'plain', venueName: 'Example Hall', address: '1 Example Street', city: 'Exampleville', province: 'ON' } as any
  it('a Google link keeps the venue and address and adds only the place id', () => {
    const { block } = linkGooglePlace(withAddress, { placeId: 'g1', description: 'x', mainText: 'x', secondaryText: '' }, 'link', 'Example Hall')
    expect(block).toMatchObject({ venueName: 'Example Hall', address: '1 Example Street', city: 'Exampleville', placeId: 'g1' })
  })
  it('un-linking a Google link keeps the address', () => {
    const linked = { ...withAddress, mode: 'geo', placeId: 'g1' }
    expect(unlinkPlace(linked, 'Example Hall')).toMatchObject({ venueName: 'Example Hall', address: '1 Example Street' })
    expect(unlinkPlace(linked, 'Example Hall').placeId).toBeUndefined()
  })
})
