import { describe, expect, it } from 'vitest'
import type { TimeBlock } from '@my/app/types/post'
import { applyFields, fieldsFromBlock, prefillFromWords, timezoneLabel } from '@my/app/features/post-editor/resolvers/time-panel-model'
import { normalizeUrl, trimUrlForDisplay } from '@my/app/features/post-editor/resolvers/link-resolve'

const today = new Date('2026-12-19T12:00:00Z')
const base: TimeBlock = { id: 't1', kind: 'time' }

describe('prefillFromWords', () => {
  it('a time alone fills the start time only', () => {
    expect(prefillFromWords('2:00 pm', today)).toEqual({ startDate: '', startTime: '14:00', endDate: '', endTime: '' })
  })
  it('a date range fills start and end dates, times blank', () => {
    expect(prefillFromWords('January 15-17, 2027', today)).toEqual({
      startDate: '2027-01-15', startTime: '', endDate: '2027-01-17', endTime: '',
    })
  })
  it('nothing recognisable stays blank', () => {
    expect(prefillFromWords('see you there', today)).toEqual({ startDate: '', startTime: '', endDate: '', endTime: '' })
  })
})

describe('applyFields', () => {
  const tz = 'America/Toronto'
  it('a date with no time stores a dates-only block and shows blank times', () => {
    const b = applyFields(base, { startDate: '2027-01-15', startTime: '', endDate: '2027-01-17', endTime: '' }, tz)
    expect(b.allDay).toBe(true)
    expect(b.startsAt).toBe('2027-01-15T05:00:00.000Z')
    const f = fieldsFromBlock(b, tz)
    expect(f).toEqual({ startDate: '2027-01-15', startTime: '', endDate: '2027-01-17', endTime: '' })
  })
  it('a date and time round-trips through UTC', () => {
    const b = applyFields(base, { startDate: '2027-07-10', startTime: '14:00', endDate: '', endTime: '' }, tz)
    expect(b.allDay).toBeUndefined()
    expect(b.startsAt).toBe('2027-07-10T18:00:00.000Z')
    expect(b.endsAt).toBeUndefined()
    expect(fieldsFromBlock(b, tz).startTime).toBe('14:00')
  })
  it('no start date means no startsAt', () => {
    const b = applyFields(base, { startDate: '', startTime: '14:00', endDate: '', endTime: '' }, tz)
    expect(b.startsAt).toBeUndefined()
  })
})

describe('timezoneLabel', () => {
  it('shows the short name then the id', () => {
    expect(timezoneLabel('America/Toronto', new Date('2027-01-15T12:00:00Z'))).toBe('EST America/Toronto')
  })
})

describe('link url', () => {
  it('adds https when missing, keeps http', () => {
    expect(normalizeUrl('example.com/a')).toBe('https://example.com/a')
    expect(normalizeUrl('http://example.com')).toBe('http://example.com')
    expect(normalizeUrl('youth@example.org')).toBe('mailto:youth@example.org')
    expect(normalizeUrl('mailto:youth@example.org')).toBe('mailto:youth@example.org')
    expect(normalizeUrl('+1 (555) 010-0199')).toBe('tel:+15550100199')
    expect(normalizeUrl('sms:+15550100199')).toBe('sms:+15550100199')
    expect(trimUrlForDisplay('mailto:youth@example.org')).toBe('youth@example.org')
  })
  it('trims scheme, www and trailing slash for display', () => {
    expect(trimUrlForDisplay('https://www.example.com/')).toBe('example.com')
    expect(trimUrlForDisplay('http://example.com/path/')).toBe('example.com/path')
  })
})

import { buildLinkUrl, linkKindOf, linkTypedValue } from '@my/app/features/post-editor/resolvers/link-resolve'

describe('a link is a website, an email or a phone', () => {
  it('builds the stored URL from the chosen kind', () => {
    expect(buildLinkUrl('website', 'example.com')).toBe('https://example.com')
    expect(buildLinkUrl('email', 'youth@example.org')).toBe('mailto:youth@example.org')
    expect(buildLinkUrl('phone', '(519) 555-0100')).toBe('tel:5195550100')
    expect(buildLinkUrl('email', '')).toBe('')
  })
  it('reads the kind and the editable value back from a stored URL', () => {
    expect(linkKindOf('mailto:a@b.co')).toBe('email')
    expect(linkKindOf('tel:5195550100')).toBe('phone')
    expect(linkKindOf('https://example.com')).toBe('website')
    expect(linkTypedValue('mailto:a@b.co')).toBe('a@b.co')
    expect(linkTypedValue('https://example.com')).toBe('https://example.com')
  })
})
