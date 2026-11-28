import { describe, it, expect } from 'vitest'
import { sheetsFallbackEnabled, sheetsSyncEnabled } from '../utils/sheets-switches'

describe('sheets switches', () => {
  it('are ON by default (production unchanged)', () => {
    expect(sheetsFallbackEnabled({})).toBe(true)
    expect(sheetsSyncEnabled({})).toBe(true)
    expect(sheetsFallbackEnabled({ SCHEDULE_SHEETS_FALLBACK: 'on' })).toBe(true)
    expect(sheetsFallbackEnabled({ SCHEDULE_SHEETS_FALLBACK: '' })).toBe(true)
  })
  it('turn OFF only on "off" (any case)', () => {
    expect(sheetsFallbackEnabled({ SCHEDULE_SHEETS_FALLBACK: 'off' })).toBe(false)
    expect(sheetsFallbackEnabled({ SCHEDULE_SHEETS_FALLBACK: ' OFF ' })).toBe(false)
    expect(sheetsSyncEnabled({ SCHEDULE_SHEETS_SYNC: 'off' })).toBe(false)
  })
  it('are independent', () => {
    expect(sheetsSyncEnabled({ SCHEDULE_SHEETS_FALLBACK: 'off' })).toBe(true)
    expect(sheetsFallbackEnabled({ SCHEDULE_SHEETS_SYNC: 'off' })).toBe(true)
  })
})
