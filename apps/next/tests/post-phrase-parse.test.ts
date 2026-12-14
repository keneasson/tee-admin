import { describe, expect, it } from 'vitest'
import {
  ecclesiaSearchQueries,
  formatLongDate,
  numberDateReadings,
  rewriteNumberDate,
  tidyPersonWords,
  parseDatePhrase,
  parsePersonPhrase,
  personSearchName,
  rankByEcclesia,
} from '@my/app/features/post-editor/resolvers/phrase-parse'

// A fixed "today" so year-less phrases are deterministic.
const TODAY = new Date(2026, 11, 13) // 13 Dec 2026

describe('parseDatePhrase (#390)', () => {
  it('reads a three-day program with no times', () => {
    expect(parseDatePhrase('January 15 - 17, 2027', TODAY)).toEqual({
      startDate: '2027-01-15',
      endDate: '2027-01-17',
    })
  })

  it('reads en dashes, "to", short months and ordinals', () => {
    expect(parseDatePhrase('Jan 15–17, 2027', TODAY)).toEqual({ startDate: '2027-01-15', endDate: '2027-01-17' })
    expect(parseDatePhrase('Jan. 15th to 17th 2027', TODAY)).toEqual({ startDate: '2027-01-15', endDate: '2027-01-17' })
  })

  it('reads a range across months and across New Year', () => {
    expect(parseDatePhrase('January 30 – February 1, 2027', TODAY)).toEqual({
      startDate: '2027-01-30',
      endDate: '2027-02-01',
    })
    expect(parseDatePhrase('Dec 30 - Jan 2, 2027', TODAY)).toEqual({ startDate: '2026-12-30', endDate: '2027-01-02' })
  })

  it('reads a single day with a weekday and a time', () => {
    expect(parseDatePhrase('Saturday, January 16, 2027 at 7:30pm', TODAY)).toEqual({
      startDate: '2027-01-16',
      startTime: '19:30',
    })
  })

  it('reads a time range and carries the meridiem back', () => {
    expect(parseDatePhrase('March 3rd 10am – 4pm', TODAY)).toEqual({
      startDate: '2027-03-03',
      startTime: '10:00',
      endTime: '16:00',
    })
    expect(parseDatePhrase('Feb 6, 2027, 7 - 9pm', TODAY)).toEqual({
      startDate: '2027-02-06',
      startTime: '19:00',
      endTime: '21:00',
    })
  })

  it('infers the next occurrence when the year is missing', () => {
    expect(parseDatePhrase('December 20', TODAY)?.startDate).toBe('2026-12-20')
    expect(parseDatePhrase('December 1', TODAY)?.startDate).toBe('2027-12-01')
  })

  it('reads ISO and day-first dates', () => {
    expect(parseDatePhrase('2027-01-15', TODAY)).toEqual({ startDate: '2027-01-15' })
    expect(parseDatePhrase('16 January 2027', TODAY)).toEqual({ startDate: '2027-01-16' })
  })

  it('reads number dates day first, as Canada writes them', () => {
    expect(parseDatePhrase('12-07-2026', TODAY)).toEqual({ startDate: '2026-07-12' })
    expect(parseDatePhrase('12/07/2026 at 7pm', TODAY)).toEqual({ startDate: '2026-07-12', startTime: '19:00' })
    expect(parseDatePhrase('12-07-2026', TODAY, { dayFirst: false })).toEqual({ startDate: '2026-12-07' })
  })

  it('reads a number date the only way it works', () => {
    expect(parseDatePhrase('12/25/2026', TODAY)).toEqual({ startDate: '2026-12-25' })
    expect(parseDatePhrase('25/12/2026', TODAY, { dayFirst: false })).toEqual({ startDate: '2026-12-25' })
  })

  it('reads a dash with no spaces and a date inside a sentence', () => {
    expect(parseDatePhrase('Jan 15–17, 2027', TODAY)).toEqual({ startDate: '2027-01-15', endDate: '2027-01-17' })
    expect(parseDatePhrase('Cambridge CYC is hosting January 15 - 17, 2027 with classes', TODAY)).toEqual({
      startDate: '2027-01-15',
      endDate: '2027-01-17',
    })
  })

  it('returns null when there is no calendar date', () => {
    expect(parseDatePhrase('every Wednesday at 7:30pm', TODAY)).toBeNull()
    expect(parseDatePhrase('February 30, 2027', TODAY)).toBeNull()
    expect(parseDatePhrase('', TODAY)).toBeNull()
  })
})

describe('parsePersonPhrase (#390)', () => {
  it('reads a title, the name and the bracketed ecclesia', () => {
    const p = parsePersonPhrase('Bro. John Smith (Cambridge Ecclesia)')
    expect(p).toEqual({ title: 'Brother', firstName: 'John', lastName: 'Smith', ecclesia: 'Cambridge' })
    expect(personSearchName(p)).toBe('John Smith')
  })

  it('strips a repeated title', () => {
    expect(parsePersonPhrase('Brother Bro. Jane Doe')).toMatchObject({ title: 'Brother', firstName: 'Jane', lastName: 'Doe' })
  })

  it('reads a trailing ecclesia after a comma or "of"', () => {
    expect(parsePersonPhrase('Sis. Jane Doe, Cambridge Ecclesia')).toEqual({
      title: 'Sister',
      firstName: 'Jane',
      lastName: 'Doe',
      ecclesia: 'Cambridge',
    })
    expect(parsePersonPhrase('Jane Doe of Toronto East')).toMatchObject({ firstName: 'Jane', lastName: 'Doe', ecclesia: 'Toronto East' })
  })

  it('reads a bare name', () => {
    expect(parsePersonPhrase('Jane Doe')).toEqual({ firstName: 'Jane', lastName: 'Doe' })
    expect(parsePersonPhrase('Jane')).toEqual({ firstName: 'Jane' })
  })

  it('puts matches from the named ecclesia first and drops none', () => {
    const r = rankByEcclesia(
      [
        { id: '1', ecclesia: 'Toronto East' },
        { id: '2', ecclesia: 'Cambridge Ecclesia' },
        { id: '3' },
      ],
      'Cambridge'
    )
    expect(r.map((x) => x.id)).toEqual(['2', '1', '3'])
  })
})

describe('ecclesiaSearchQueries (#390)', () => {
  it('tries the whole phrase, then the words that can name an ecclesia', () => {
    expect(ecclesiaSearchQueries('Cambridge CYC')).toEqual(['Cambridge CYC', 'Cambridge'])
    expect(ecclesiaSearchQueries("The Cambridge Ecclesia's CYC")).toEqual(["The Cambridge Ecclesia's CYC", 'Cambridge'])
    expect(ecclesiaSearchQueries('Toronto East hall')).toEqual(['Toronto East hall', 'Toronto East', 'Toronto', 'East'])
  })
})

describe('numberDateReadings (#219)', () => {
  it('gives both readings when a number date could mean two days', () => {
    expect(numberDateReadings('12-07-2026')).toEqual({ raw: '12-07-2026', dayFirst: '2026-07-12', monthFirst: '2026-12-07' })
    expect(numberDateReadings('Sunday 3/4/27 at 11am')).toEqual({ raw: '3/4/27', dayFirst: '2027-04-03', monthFirst: '2027-03-04' })
  })

  it('gives nothing when the date can only mean one day', () => {
    expect(numberDateReadings('25/12/2026')).toBeNull()
    expect(numberDateReadings('07-07-2026')).toBeNull()
    expect(numberDateReadings('January 15 - 17, 2027')).toBeNull()
  })

  it('writes the chosen day into the words only when asked', () => {
    expect(rewriteNumberDate('Memorial on 12-07-2026 at 11am', '2026-12-07')).toBe('Memorial on December 7, 2026 at 11am')
  })

  it('writes dates out in words', () => {
    expect(formatLongDate('2026-07-12')).toBe('July 12, 2026')
    expect(formatLongDate('2026-12-07')).toBe('December 7, 2026')
  })
})

describe('tidyPersonWords', () => {
  it('drops a repeated title and keeps the rest of the words', () => {
    expect(tidyPersonWords('Brother Bro. John Smith (Cambridge Ecclesia)', { firstName: 'John', lastName: 'Smith' })).toBe(
      'Brother John Smith (Cambridge Ecclesia)'
    )
  })

  it('writes the name as the directory spells it', () => {
    expect(tidyPersonWords('Bro. Jhon Smith', { firstName: 'John', lastName: 'Smith' })).toBe('Bro. John Smith')
  })

  it('leaves words that are already tidy alone', () => {
    const words = 'Sis. Jane Doe of Toronto East'
    expect(tidyPersonWords(words, { firstName: 'Jane', lastName: 'Doe' })).toBe(words)
  })
})
