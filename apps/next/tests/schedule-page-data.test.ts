/**
 * #353 — the /schedule page's server data is redacted PER VIEWER: a signed-in
 * reader gets full names, an anonymous visitor gets first names only.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }))
vi.mock('../utils/dynamodb/locations', () => ({ getEcclesiaByName: vi.fn().mockResolvedValue(null) }))
vi.mock('@my/app/provider/dynamodb/schedule-service', () => ({
  ScheduleService: vi.fn().mockImplementation(() => ({
    getScheduleData: vi.fn().mockResolvedValue({
      lastUpdated: '2049-01-01T00:00:00Z',
      type: 'memorial',
      content: [{ Date: '2049-06-06', Preside: 'Alex Placeholder', Exhort: 'Sam Example' }],
    }),
  })),
}))

import { getScheduleData } from '../utils/schedule-data'
import { ANONYMOUS_VIEWER, type Viewer } from '@my/app/utils/viewer-pii'

const member: Viewer = { assurance: 'authenticated', role: 'member', tenant: null, email: 'm@example.com' }

describe('getScheduleData(tab, viewer)', () => {
  it('gives a signed-in member full names', async () => {
    const { events } = await getScheduleData('memorial', member)
    expect(events[0]).toMatchObject({ Preside: 'Alex Placeholder', Exhort: 'Sam Example' })
  })

  it('gives an anonymous visitor first names only', async () => {
    const { events } = await getScheduleData('memorial', ANONYMOUS_VIEWER)
    expect(events[0]).toMatchObject({ Preside: 'Alex', Exhort: 'Sam' })
  })
})
