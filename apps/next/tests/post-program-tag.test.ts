import { describe, expect, it } from 'vitest'
import { parseProgram } from '@my/app/features/post-editor/resolvers/phrase-parse'

// Programs (#398): lines that start with times. Placeholder names only.
const PASTE = `2:00pm Class 1 - Joab
3:pm break
3:30 Class 2 - Ahinoam
4:30 break
5:00 Class 2 - Uriah`

describe('parseProgram', () => {
  it('reads each line as a slot, with am/pm carried and inferred', () => {
    const slots = parseProgram(PASTE, '2027-01-16')!
    expect(slots.map((s) => [s.time, s.until, s.what, s.who])).toEqual([
      ['14:00', '15:00', 'Class 1', 'Joab'],
      ['15:00', '15:30', 'break', undefined],
      ['15:30', '16:30', 'Class 2', 'Ahinoam'],
      ['16:30', '17:00', 'break', undefined],
      ['17:00', undefined, 'Class 2', 'Uriah'],
    ])
    expect(slots.every((s) => s.day === '2027-01-16')).toBe(true)
    expect(slots[1].line).toBe('3:pm break')
  })

  it('a morning program reads am, and crossing noon turns pm', () => {
    const slots = parseProgram('9:30 Welcome\n11:00 Study - John Smith\n1:00 Lunch', '2027-01-16')!
    expect(slots.map((s) => s.time)).toEqual(['09:30', '11:00', '13:00'])
    expect(slots[1].who).toBe('John Smith')
  })

  it('a weekday heading starts the next day', () => {
    const slots = parseProgram('Friday\n7:00pm Welcome\n8:00 Class 1\nSaturday\n9:00am Class 2\n10:30 Class 3', '2027-01-15')!
    expect(slots.map((s) => `${s.day} ${s.time}`)).toEqual([
      '2027-01-15 19:00', '2027-01-15 20:00', '2027-01-16 09:00', '2027-01-16 10:30',
    ])
  })

  it('is not a program unless two lines start with times', () => {
    expect(parseProgram('Saturday, January 16 at 7:00pm')).toBeNull()
    expect(parseProgram('3 classes\n2 breaks')).toBeNull()
  })

  it('works without a date: slots carry times only', () => {
    const slots = parseProgram(PASTE)!
    expect(slots[0].day).toBeUndefined()
    expect(slots[0].time).toBe('14:00')
  })
})

import { timeBlockFromPhrase } from '@my/app/features/post-editor/tool-blocks'
import { programLines } from '@my/ui/src/post-view/reader-inline'
import { redactBlock } from '@my/app/utils/redact-post'
import { ANONYMOUS_VIEWER } from '@my/app/utils/viewer-pii'
import type { TimeBlock } from '@my/app/types/post'

const member = { assurance: 'authenticated', role: 'member', tenant: 'Toronto East', email: 'm@example.org' } as const

describe('a program tag', () => {
  const block = timeBlockFromPhrase(PASTE.replace('Joab', 'John Smith'), 'America/Toronto', new Date('2027-01-01'), '2027-01-16')

  it('selected lines with times become one program on the event date', () => {
    expect(block.label).toBe('Program')
    expect(block.slots).toHaveLength(5)
    expect(block.startsAt).toBeUndefined()
    expect(block.text).toContain('2:00pm Class 1 - John Smith')
  })

  it('readers get each line as typed, their own time, and now / next on the day', () => {
    const lines = programLines(block, 'America/Los_Angeles', new Date('2027-01-16T20:10:00Z')) // 3:10pm Toronto
    expect(lines[0]).toMatchObject({ line: '2:00pm Class 1 - John Smith', note: '11:00am Los Angeles time' })
    expect(lines[1].status).toBe('now')
    expect(lines.filter((l) => l.status)).toHaveLength(1)

    const between = programLines(block, 'America/Toronto', new Date('2027-01-16T18:30:00Z')) // 1:30pm Toronto
    expect(between[0].status).toBe('next')
    expect(between[0].note).toBe('')
  })

  it('the public reads first names in a program; members read them as typed', () => {
    const pub = redactBlock(block, ANONYMOUS_VIEWER) as TimeBlock
    expect(pub.slots![0].line).toBe('2:00pm Class 1 - John')
    expect(pub.text).not.toContain('Smith')
    expect((redactBlock(block, member as any) as TimeBlock).slots![0].line).toBe('2:00pm Class 1 - John Smith')
  })

  it('a single time is still a plain time tag', () => {
    expect(timeBlockFromPhrase('Saturday, January 16 at 7:00pm', 'America/Toronto', new Date('2027-01-01')).slots).toBeUndefined()
  })
})
