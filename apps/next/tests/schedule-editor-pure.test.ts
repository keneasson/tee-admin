/**
 * Schedule editor: the pure rules (docs/NATIVE_SCHEDULE_EDITOR.md §3, §4, §11).
 * Made-up people only.
 */
import { describe, it, expect } from 'vitest'
import { checkCell, toStored, fromStored, displayCell, meetingPlatform } from '@my/app/utils/schedule-cells/cell-types'
import { parseClipboard, planPaste, toClipboard } from '@my/app/utils/schedule-cells/paste'
import {
  planRows,
  gridWindow,
  clampMonthsAhead,
  MONTHS_AHEAD_OPTIONS,
  addMonths,
  dayOfWeek,
} from '@my/app/utils/schedule-cells/rows'
import { inlineToHtml, htmlToInline } from '@my/app/utils/schedule-cells/inline-markup'
import { BUILT_IN_ROSTER_ROLES } from '@my/app/provider/schedule-sources/roster-roles'
import { SCHEDULE_TYPE_CATALOGUE, mergeWithCatalogue, fieldCellType } from '@my/app/config/schedule-fields'

describe('cell types (§4, acceptance 5)', () => {
  it('hymn: a number with at most one suffix letter', () => {
    expect(checkCell('hymn', '123')).toEqual({ ok: true, value: '123' })
    expect(checkCell('hymn', '123a')).toEqual({ ok: true, value: '123a' })
    expect(checkCell('hymn', '12ab').ok).toBe(false)
    expect(checkCell('hymn', 'abc').ok).toBe(false)
    expect(checkCell('hymn', '').ok && (checkCell('hymn', '') as any).value).toBe(null)
    expect(displayCell('hymn', '123')).toBe('Hymn 123')
  })
  it('link must be http(s)', () => {
    expect(checkCell('link', 'https://youtube.com/watch?v=abc').ok).toBe(true)
    expect(checkCell('link', 'ftp://example.com').ok).toBe(false)
    expect(checkCell('link', 'javascript:alert(1)').ok).toBe(false)
    expect(checkCell('link', 'not a url').ok).toBe(false)
    expect(displayCell('link', 'https://www.youtube.com/watch?v=abc')).toBe('youtube.com')
  })
  it('passage checks the shape of a Bible reference', () => {
    for (const ok of ['Rom 8:1-17', '1 Cor 13', 'Psalm 23', 'John 3:16', 'Ps 23; John 3:16', 'Isa. 40:1-11']) {
      expect(checkCell('passage', ok).ok, ok).toBe(true)
    }
    for (const bad of ['8:1-17', 'hello', 'Romans']) expect(checkCell('passage', bad).ok, bad).toBe(false)
  })
  it('yes/no toggles; stored as "Yes" or cleared so readers keep reading text', () => {
    expect(checkCell('yesno', true)).toEqual({ ok: true, value: true })
    expect(checkCell('yesno', 'yes')).toEqual({ ok: true, value: true })
    expect(checkCell('yesno', 'maybe').ok).toBe(false)
    expect(toStored('yesno', true)).toEqual({ text: 'Yes' })
    expect(toStored('yesno', false)).toBeNull()
    expect(fromStored('yesno', 'Yes')).toBe(true)
    expect(fromStored('yesno', undefined)).toBeNull()
  })
  it('person keeps name and personId; place keeps text and ecclesia id', () => {
    const c = checkCell('person', { name: ' Sam Sample ', personId: 'p1' })
    expect(c).toEqual({ ok: true, value: { name: 'Sam Sample', personId: 'p1' } })
    expect(toStored('person', (c as any).value)).toEqual({ text: 'Sam Sample', ref: 'p1' })
    expect(fromStored('person', 'Sam Sample', 'p1')).toEqual({ name: 'Sam Sample', personId: 'p1' })
    expect(fromStored('place', 'Example Hall', 'eccl-1')).toEqual({ text: 'Example Hall', ecclesiaId: 'eccl-1' })
  })
  it('meeting needs an http(s) link; shows the platform', () => {
    const v = (checkCell('meeting', { url: 'https://zoom.us/j/123', meetingId: '123', passcode: 'x' }) as any).value
    expect(v.url).toBe('https://zoom.us/j/123')
    expect(fromStored('meeting', toStored('meeting', v)!.text)).toEqual(v)
    expect(checkCell('meeting', { url: 'zoom.us/j/1' }).ok).toBe(false)
    expect(displayCell('meeting', v)).toBe('Join on Zoom')
    expect(meetingPlatform('https://meet.google.com/abc-defg')).toBe('Google Meet')
  })
  it('every catalogue field has a type, and the new keys are there with existing keys unchanged', () => {
    for (const def of Object.values(SCHEDULE_TYPE_CATALOGUE)) for (const f of def.fields) expect(f.type).toBeTruthy()
    const mem = SCHEDULE_TYPE_CATALOGUE.memorial.fields.map((f) => f.key)
    for (const k of ['Exhort', 'Preside', 'Reading1', 'Reading2', 'Reader1', 'Reader2', 'Lunch', 'YouTube', 'Location', 'MeetingConnection']) {
      expect(mem).toContain(k)
    }
    expect(fieldCellType('memorial', 'Reading1')).toBe('passage')
    expect(fieldCellType('memorial', 'Reader1')).toBe('person')
    expect(fieldCellType('bibleClass', 'Host')).toBe('place')
    expect(fieldCellType('cyc', 'location')).toBe('place')
  })
  it('saved column order is kept by the catalogue merge only when the editor asks; new fields follow, disabled', () => {
    const saved = { memorial: { fields: [{ key: 'Preside', enabled: true }, { key: 'Exhort', enabled: true }] } }
    // Every other surface keeps catalogue order, exactly as before.
    expect(mergeWithCatalogue(saved).memorial.fields.slice(0, 2).map((f) => f.key)).toEqual(['Exhort', 'Preside'])
    const merged = mergeWithCatalogue(saved, { keepSavedOrder: true })
    const keys = merged.memorial.fields.map((f) => f.key)
    expect(keys.slice(0, 2)).toEqual(['Preside', 'Exhort'])
    expect(merged.memorial.fields.find((f) => f.key === 'Reader1')!.enabled).toBe(false)
  })
})

describe('Reading / Reader roster fix (§11)', () => {
  it('Reading1/2 are passages, not people; Reader1/2 are the persons', () => {
    expect(BUILT_IN_ROSTER_ROLES.memorial).toEqual(['Exhort', 'Preside', 'Reader1', 'Reader2'])
  })
})

describe('paste (§3, acceptance 6)', () => {
  it('parses a 4x3 block from Sheets / Excel (tabs, CRLF, trailing newline)', () => {
    const text = 'Ann Example\t101\tYes\r\nBen Example\t102\t\r\nCy Example\t103\tYes\r\nDi Example\t104\t\r\n'
    const m = parseClipboard(text)
    expect(m).toHaveLength(4)
    expect(m.every((r) => r.length === 3)).toBe(true)
    const plan = planPaste(m, { row: 1, col: 0 }, ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'], ['Exhort', 'Hymn-opening', 'Lunch'])
    expect(plan.targets).toHaveLength(12)
    expect(plan.skipped).toBe(0)
    expect(plan.targets[0]).toEqual({ rowKey: 'd2', columnKey: 'Exhort', text: 'Ann Example' })
  })
  it('reports cells that fall off the grid instead of dropping them silently', () => {
    const plan = planPaste([['a', 'b'], ['c', 'd']], { row: 0, col: 1 }, ['d1'], ['x', 'y'])
    expect(plan.targets).toEqual([{ rowKey: 'd1', columnKey: 'y', text: 'a' }])
    expect(plan.skipped).toBe(3)
  })
  it('handles quoted cells with tabs and newlines, and round-trips', () => {
    const m = [['a\tb', 'line1\nline2', 'say "hi"']]
    expect(parseClipboard(toClipboard(m))).toEqual(m)
  })
})

describe('rows: window, cadence, booked further ahead (§3, acceptance 1, 1a)', () => {
  const today = '2026-12-02' // a Wednesday
  const sundays = (d: string) => 0
  it('offers 3 to 24 months in steps of 3, default 6', () => {
    expect([...MONTHS_AHEAD_OPTIONS]).toEqual([3, 6, 9, 12, 15, 18, 21, 24])
    expect(clampMonthsAhead(undefined)).toBe(6)
    expect(clampMonthsAhead(7)).toBe(6)
    expect(clampMonthsAhead(24)).toBe(24)
  })
  it('lists every Sunday from 4 weeks back to 6 months ahead', () => {
    const w = gridWindow(today, 6)
    expect(w.from).toBe('2026-11-04')
    expect(w.to).toBe(addMonths(today, 6))
    const rows = planRows({ window: w, dowFor: sundays, stored: [] })
    expect(rows.every((r) => r.section === 'sequential' && dayOfWeek(r.date) === 0)).toBe(true)
    expect(rows[0].date).toBe('2026-11-08')
    expect(rows.at(-1)!.date <= w.to).toBe(true)
    expect(rows.length).toBeGreaterThanOrEqual(30)
  })
  it('an extra meeting inside the window is a row in date order', () => {
    const rows = planRows({ window: gridWindow(today, 6), dowFor: sundays, stored: ['2026-12-23'] })
    const i = rows.findIndex((r) => r.date === '2026-12-23')
    expect(i).toBeGreaterThan(0)
    expect(rows[i - 1].date < '2026-12-23' && rows[i + 1].date > '2026-12-23').toBe(true)
    expect(rows[i].section).toBe('sequential')
  })
  it('a one-off 3 years ahead sits under "Booked further ahead", then moves up when the window covers it', () => {
    const far = '2029-12-09'
    const narrow = planRows({ window: gridWindow(today, 6), dowFor: sundays, stored: [far, '2028-03-05'] })
    const booked = narrow.filter((r) => r.section === 'booked-ahead')
    expect(booked.map((r) => r.date)).toEqual(['2028-03-05', far])
    expect(narrow.at(-1)!.date).toBe(far)
  })
  it('widening to 24 months moves an entry inside it up among the sequential rows', () => {
    const e = '2028-08-06'
    const at6 = planRows({ window: gridWindow(today, 6), dowFor: sundays, stored: [e] })
    expect(at6.find((r) => r.date === e)!.section).toBe('booked-ahead')
    const at24 = planRows({ window: gridWindow(today, 24), dowFor: sundays, stored: [e] })
    expect(at24.find((r) => r.date === e)!.section).toBe('sequential')
  })
})

describe('inline text markup', () => {
  it('bold, italic and links survive a round trip through the editor HTML', () => {
    const stored = 'Bring **a dish** and *a smile*: [map](https://example.com/map)'
    expect(htmlToInline(inlineToHtml(stored))).toBe(stored)
  })
  it('escapes markup characters typed as text', () => {
    expect(htmlToInline(inlineToHtml('a < b & c'))).toBe('a < b & c')
  })
})
