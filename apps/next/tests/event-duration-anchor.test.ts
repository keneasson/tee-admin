import { describe, it, expect } from 'vitest'
import { EventDurationCalculator } from '@my/app/utils/newsletter/event-duration'

const rule = { displayDuration: '3_weeks_from_first_inclusion', priority: 1, includeInSummary: true, requiresCTA: false } as any

describe('an item never sent through a newsletter still expires', () => {
  const now = new Date('2026-12-19T12:00:00Z')
  it('is gone once its publish date is more than 3 weeks back', () => {
    const r = EventDurationCalculator.shouldIncludeEvent({
      event: { publishDate: '2026-01-01T00:00:00Z' } as any,
      rule,
      currentDate: now,
    })
    expect(r.shouldInclude).toBe(false)
  })
  it('shows while it is fresh, and when it has no dates at all', () => {
    expect(
      EventDurationCalculator.shouldIncludeEvent({ event: { publishDate: '2026-12-10T00:00:00Z' } as any, rule, currentDate: now })
        .shouldInclude
    ).toBe(true)
    expect(EventDurationCalculator.shouldIncludeEvent({ event: {} as any, rule, currentDate: now }).shouldInclude).toBe(true)
  })
})

import { blocksToDocState, docToBlocks } from '@my/app/features/post-editor/doc-serialization'

describe('signature lines keep their line breaks', () => {
  it('round-trips a paragraph with single newlines', () => {
    const body = 'Questions?\nLove in Christ,\nBro. Example Person\nExample CYC'
    const state = blocksToDocState([{ id: 't1', kind: 'text', body } as any])
    const out = docToBlocks(state as any)
    expect((out[0] as any).body).toBe(body)
  })
})
