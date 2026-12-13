import { describe, expect, it } from 'vitest'
import { makeSeededToolBlock, timeBlockFromPhrase } from '@my/app/features/post-editor/tool-blocks'
import { inlineSummary } from '@my/ui/src/post-view/inline-summary'
import { formatTimeBlock } from '@my/ui/src/post-view/post-view-format'
import { utcToWallTime } from '@my/app/features/post-editor/resolvers/time-resolve'
import { redactBlock } from '@my/app/utils/redact-post'
import { ANONYMOUS_VIEWER, type Viewer } from '@my/app/utils/viewer-pii'
import type { LocationBlock, PersonBlock, TimeBlock } from '@my/app/types/post'

// #390: tagging selected words LINKS them; it never rewrites them.
const TODAY = new Date(2026, 11, 13)
const TZ = 'America/Toronto'

describe('a tagged phrase keeps the author\'s words', () => {
  it('person: the words stay, the name and ecclesia are read from them', () => {
    const b = makeSeededToolBlock('person', 'Bro. Shawn Moynihan (Cambridge Ecclesia)') as PersonBlock
    expect(b.text).toBe('Bro. Shawn Moynihan (Cambridge Ecclesia)')
    expect(b.people).toHaveLength(1)
    expect(b.people[0]).toMatchObject({ firstName: 'Shawn', lastName: 'Moynihan', title: 'Brother', ecclesia: 'Cambridge' })
    // Never "Brother Bro. Shawn Moynihan".
    expect(inlineSummary(b)).toBe('Bro. Shawn Moynihan (Cambridge Ecclesia)')
  })

  it('location: the words stay even after linking an ecclesia with another venue name', () => {
    const b = makeSeededToolBlock('location', 'Cambridge CYC') as LocationBlock
    const linked: LocationBlock = { ...b, mode: 'ecclesia', ecclesiaRef: 'Cambridge', venueName: 'Some Other Hall' }
    expect(inlineSummary(linked)).toBe('Cambridge CYC')
  })

  it('date: "January 15 - 17, 2027" stays as written and becomes an all-day 15–17 Jan', () => {
    const b = makeSeededToolBlock('time', 'January 15 - 17, 2027', TODAY) as TimeBlock
    expect(b.text).toBe('January 15 - 17, 2027')
    expect(b.allDay).toBe(true)
    expect(utcToWallTime(b.startsAt, TZ)).toBe('2027-01-15T00:00')
    expect(utcToWallTime(b.endsAt, TZ)).toBe('2027-01-17T23:59')
    expect(inlineSummary(b)).toBe('January 15 - 17, 2027')
    // Shown elsewhere (e.g. a date facet) it is days only — never "12:00am".
    expect(formatTimeBlock(b).timeLine).toBe('')
    expect(formatTimeBlock(b).dateLine).toContain('January 15, 2027')
    expect(formatTimeBlock(b).dateLine).toContain('January 17, 2027')
  })

  it('date with a time: a timed event, not all-day', () => {
    const b = timeBlockFromPhrase('Saturday, January 16, 2027 at 7:30pm', TZ, TODAY)
    expect(b.allDay).toBeUndefined()
    expect(utcToWallTime(b.startsAt, TZ)).toBe('2027-01-16T19:30')
  })

  it('unreadable date words stay, with no date guessed', () => {
    const b = timeBlockFromPhrase('every Wednesday evening', TZ, TODAY)
    expect(b.text).toBe('every Wednesday evening')
    expect(b.startsAt).toBeUndefined()
  })
})

describe('redaction of a tagged name', () => {
  const block = makeSeededToolBlock('person', 'Bro. Shawn Moynihan (Cambridge Ecclesia)') as PersonBlock
  const anon = ANONYMOUS_VIEWER
  const member: Viewer = { assurance: 'authenticated', role: 'member', tenant: 'Toronto East', email: 'm@example.invalid' }

  it('below the reveal tier the words (with the surname) are withheld; the first name remains', () => {
    const out = redactBlock(block, anon, 'public-web') as PersonBlock
    expect(out.text).toBeUndefined()
    expect(out.people[0].lastName).toBeUndefined()
    expect(inlineSummary(out)).toContain('Shawn')
    expect(inlineSummary(out)).not.toContain('Moynihan')
  })

  it('at the reveal tier the words are kept', () => {
    const out = redactBlock(block, member, 'public-web') as PersonBlock
    expect(out.text).toBe('Bro. Shawn Moynihan (Cambridge Ecclesia)')
  })

  it('a tagged location keeps its words for everyone', () => {
    const loc = { ...(makeSeededToolBlock('location', 'Cambridge CYC') as LocationBlock), address: '1 Main St' }
    const out = redactBlock(loc, anon, 'public-web') as LocationBlock
    expect(out.text).toBe('Cambridge CYC')
    expect(out.address).toBeUndefined()
  })
})
