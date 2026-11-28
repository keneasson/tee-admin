/**
 * /api/schedule/[type]: with SCHEDULE_SHEETS_FALLBACK=off a stale store is served
 * as is and the live Google Sheet is never read (staging, #351). Default is
 * unchanged: stale data falls back to the Sheet. Mocked; placeholder data only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  isDataFresh: vi.fn(),
  getScheduleData: vi.fn(),
  getSheet: vi.fn(),
}))

vi.mock('@my/app/provider/dynamodb/schedule-service', () => ({
  ScheduleService: vi.fn().mockImplementation(() => ({
    isDataFresh: h.isDataFresh,
    getScheduleData: h.getScheduleData,
  })),
}))
vi.mock('next/server', () => ({
  NextRequest: vi.fn(),
  NextResponse: {
    json: (data: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      json: async () => data,
      status: init?.status ?? 200,
      headers: new Headers(init?.headers),
    }),
  },
}))
vi.mock('../utils/get-google-sheets', () => ({ get_google_sheet: h.getSheet }))
vi.mock('@my/app/utils/redact-schedule', () => ({ redactScheduleData: (d: unknown) => d }))

import { GET } from '../app/api/schedule/[type]/route'

const call = () =>
  GET({} as any, { params: Promise.resolve({ type: 'memorial' }) })

describe('schedule route Sheets fallback switch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.isDataFresh.mockResolvedValue(false)
    h.getSheet.mockResolvedValue({ content: [{ Preside: 'Placeholder' }] })
  })
  afterEach(() => {
    delete process.env.SCHEDULE_SHEETS_FALLBACK
  })

  it('default: stale data falls back to the live Sheet', async () => {
    const res = await call()
    expect(h.getSheet).toHaveBeenCalled()
    expect(res.headers.get('X-Data-Source')).toBe('google-sheets-fallback')
  })

  it('off: serves the stored (stale) data and never reads the Sheet', async () => {
    process.env.SCHEDULE_SHEETS_FALLBACK = 'off'
    h.getScheduleData.mockResolvedValue({ content: [], lastUpdated: 'x' })
    const res = await call()
    expect(h.getSheet).not.toHaveBeenCalled()
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Data-Source')).toBe('dynamodb-cache')
  })

  it('off with nothing stored: a clear 503, still no Sheet read', async () => {
    process.env.SCHEDULE_SHEETS_FALLBACK = 'off'
    h.getScheduleData.mockResolvedValue(null)
    const res = await call()
    expect(h.getSheet).not.toHaveBeenCalled()
    expect(res.status).toBe(503)
  })
})
