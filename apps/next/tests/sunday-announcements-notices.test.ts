import { describe, it, expect, vi } from 'vitest'

/** Event notices in the Sunday doc (#376). Placeholders only. */

vi.mock('@my/app/services/news-service', () => ({ listNewsItems: vi.fn(async () => []) }))
vi.mock('@/utils/get-upcoming-program', () => ({ get_upcoming_program: vi.fn(async () => []) }))
vi.mock('@/utils/dynamodb/locations', () => ({ getEcclesiaByName: vi.fn(async () => null) }))
vi.mock('@/utils/email/newsletter-events', () => ({ fetchNewsletterEvents: vi.fn(async () => []) }))

import { eventNotice } from '@/utils/announcements/sunday-doc-data'

const event = (startDate: string): any => ({
  type: 'general',
  title: 'Example Class',
  startDate,
  location: { name: 'Example Hall' },
})

describe('eventNotice', () => {
  it('shows an upcoming date with the place', () => {
    expect(eventNotice(event('2026-12-10T19:30:00Z'), '2026-12-06')).toEqual({
      title: 'Example Class',
      text: 'Thursday, December 10, 2026, Example Hall',
    })
  })

  it('leaves out a date that has passed (a series keeps its start date)', () => {
    expect(eventNotice(event('2025-10-08T19:30:00Z'), '2026-12-06')).toEqual({ title: 'Example Class', text: 'Example Hall' })
  })
})
