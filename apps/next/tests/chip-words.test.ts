import { describe, it, expect } from 'vitest'
import { foldLabelledBlocks, chipWords } from '../features/post-doc-editor/chip-words'
import { blocksToDocState, docToBlocks } from '@my/app/features/post-editor/doc-serialization'

const label = (id: string, body: string) => ({ id, kind: 'text', body }) as any
const time = {
  id: 't1',
  kind: 'time',
  startsAt: '2027-01-15T00:00:00.000Z',
  endsAt: '2027-01-17T00:00:00.000Z',
  timezone: 'America/Toronto',
} as any
const place = { id: 'l1', kind: 'location', mode: 'custom', venueName: 'Example Hall', address: '1 Example Street', city: 'Exampleville', province: 'ON' } as any

describe('a loaded post reads like the page: values inline, underlined, on their label line', () => {
  it('moves a date block next to its "Dates:" label, as inline words', () => {
    const out = foldLabelledBlocks([label('a', 'Intro\n\n**Dates:**'), time])
    expect((out[0] as any).body).toContain('{{time:t1}}')
    expect((out[1] as any).text).toBeTruthy()
    const state = blocksToDocState(out)
    const top = (state.root.children as any[]).map((n) => n.type)
    expect(top.includes('post-block')).toBe(false) // nothing stacked as its own widget
  })

  it('shows a place as its venue and address words', () => {
    expect(chipWords(place)).toBe('Example Hall, 1 Example Street, Exampleville, ON')
  })

  it('keeps the author\'s own words when there are some', () => {
    expect(chipWords({ ...place, text: 'the hall' })).toBe('the hall')
  })

  it('leaves a block with no label before it where it is, and round-trips', () => {
    const blocks = [label('a', 'Hello there.'), place]
    const out = foldLabelledBlocks(blocks)
    expect(out).toEqual(blocks)
    const back = docToBlocks(blocksToDocState(foldLabelledBlocks([label('a', 'Where:'), place])))
    expect(back.some((b: any) => b.kind === 'location')).toBe(true)
  })

  it('a tag saved inside a sentence loads as an INLINE node (never its own line)', () => {
    const state = blocksToDocState([label('a', '**Where:** {{location:l1}}'), place])
    const node = (state.root.children[0] as any).children.find((c: any) => c.type === 'post-block')
    expect(node.inline).toBe(true)
  })
})
