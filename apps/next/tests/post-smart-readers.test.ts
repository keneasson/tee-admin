import { describe, expect, it } from 'vitest'
import type { LocationBlock, PersonBlock, TimeBlock } from '@my/app/types/post'
import { ANONYMOUS_VIEWER, type Viewer } from '@my/app/utils/viewer-pii'
import { publicPlaceWords, redactBlock } from '@my/app/utils/redact-post'
import { readerInline, readerZoneNote } from '@my/ui/src/post-view/reader-inline'

// Smart features for readers (#398): each tag gives a reader what they need,
// shaped for who is reading. Placeholder names only.
const anon: Viewer = ANONYMOUS_VIEWER
const member: Viewer = { assurance: 'authenticated', role: 'member', tenant: 'Toronto East', email: 'm@x.z' }

const person: PersonBlock = {
  id: 'p1',
  kind: 'person',
  role: 'other',
  text: 'Bro. John Smith (Cambridge Ecclesia)',
  people: [{ id: 'x', personId: 'PERSON-1', firstName: 'John', lastName: 'Smith', title: 'Brother', ecclesia: 'Cambridge' }],
}

const hall: LocationBlock = {
  id: 'l1',
  kind: 'location',
  mode: 'ecclesia',
  text: 'Cambridge CYC',
  ecclesiaRef: 'Cambridge',
  city: 'Cambridge',
  onlineMeeting: { platform: 'zoom', link: 'https://zoom.us/j/123', meetingId: '123', password: 'secret' },
}

describe('person tag', () => {
  it('the public reads the first name only, with no link', () => {
    const r = redactBlock(person, anon) as PersonBlock
    expect(readerInline(r)).toBe('John')
  })

  it('a member reads the words as written, linked to the profile (where Ask lives)', () => {
    const r = redactBlock(person, member) as PersonBlock
    expect(readerInline(r)).toBe('[Bro. John Smith (Cambridge Ecclesia)](/people/PERSON-1)')
  })
})

describe('place tag', () => {
  it('the public gets no meeting link, ID or password, only that there is one', () => {
    const r = redactBlock(hall, anon) as LocationBlock
    expect(r.onlineMeeting).toBeUndefined()
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(r.onlineWithheld).toBe(true)
    expect(readerInline(r)).toBe('[Cambridge CYC](/directory/ecclesias/Cambridge) (also online, for members)')
  })

  it('a member gets the join link', () => {
    const r = redactBlock(hall, member) as LocationBlock
    expect(readerInline(r)).toBe(
      '[Cambridge CYC](/directory/ecclesias/Cambridge) ([join online](https://zoom.us/j/123))'
    )
  })

  it('words with a street address read as the town for the public', () => {
    expect(publicPlaceWords('341 Example Street, Cambridge', undefined, 'Cambridge')).toBe('a location in Cambridge')
    expect(publicPlaceWords('the hall on Example St', 'Example St', 'Cambridge')).toBe('a location in Cambridge')
    expect(publicPlaceWords('Cambridge CYC', undefined, 'Cambridge')).toBe('Cambridge CYC')
    const home: LocationBlock = { id: 'l2', kind: 'location', mode: 'plain', text: '12 Example Ave', address: '12 Example Ave', city: 'Guelph' }
    expect((redactBlock(home, anon) as LocationBlock).text).toBe('a location in Guelph')
    expect((redactBlock(home, member) as LocationBlock).text).toBe('12 Example Ave')
  })
})

describe('time tag', () => {
  // 7:00pm Toronto on Jan 16, 2027 = 00:00 UTC Jan 17.
  const time: TimeBlock = { id: 't1', kind: 'time', timezone: 'America/Toronto', text: '7:00pm', startsAt: '2027-01-17T00:00:00.000Z' }

  it('adds the reader’s own time when they are in another zone', () => {
    // (Not Vancouver: BC keeps daylight time year-round in current tz data, so
    // the exact hour there depends on the machine's tz version.)
    expect(readerInline(time, 'America/Los_Angeles')).toBe('7:00pm (4:00pm Los Angeles time)')
    expect(readerZoneNote(time, 'Europe/London')).toBe('12:00am Sunday London time')
  })

  it('adds nothing for a reader in the same zone, or for dates with no times', () => {
    expect(readerInline(time, 'America/Toronto')).toBe('7:00pm')
    expect(readerInline({ ...time, allDay: true }, 'America/Vancouver')).toBe('7:00pm')
    expect(readerInline(time)).toBe('7:00pm')
  })
})
