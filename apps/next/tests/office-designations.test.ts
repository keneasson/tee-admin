/**
 * Office holders pass the narrow RB-or-Rep gate (speaker invitations, schedule
 * setup, schedule editor), not only people with the older stored mark.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ held: [] as any[], ecclesia: null as any, throws: false }))
vi.mock('@my/app/provider/dynamodb/repositories/office-repository', async (orig) => {
  const real: any = await orig()
  return {
    ...real,
    officeRepository: {
      listOfficesHeldBy: vi.fn(async () => {
        if (h.throws) throw new Error('boom')
        return h.held
      }),
    },
  }
})
vi.mock('../utils/dynamodb/locations', () => ({ getEcclesiaByName: vi.fn(async () => h.ecclesia) }))

import { withOfficeDesignations } from '../utils/office-designations'
import { canSendSpeakerInvite } from '../utils/speaker-invite-permissions'

const person = (extra: Record<string, unknown> = {}) =>
  ({ personId: 'p-1', ecclesia: 'Sample Ecclesia', role: 'member', ...extra }) as any

beforeEach(() => {
  h.held = []
  h.ecclesia = { ecclesiaId: 'sample', name: 'Sample Ecclesia' }
  h.throws = false
})

describe('withOfficeDesignations + canSendSpeakerInvite', () => {
  it('the holder of their own ecclesia\'s Recording Brother office passes', async () => {
    h.held = [{ kind: 'rb', ecclesiaId: 'sample' }]
    const p = await withOfficeDesignations(person())
    expect(p.isRecordingBrother).toBe(true)
    expect(canSendSpeakerInvite(p, 'member', 'Sample Ecclesia')).toBe(true)
  })

  it('the holder of a Rep office of their own ecclesia passes', async () => {
    h.held = [{ kind: 'rep', ecclesiaId: 'sample' }]
    const p = await withOfficeDesignations(person())
    expect(canSendSpeakerInvite(p, 'member', 'Sample Ecclesia')).toBe(true)
  })

  it('an office in ANOTHER ecclesia does not count', async () => {
    h.held = [{ kind: 'rb', ecclesiaId: 'elsewhere' }, { kind: 'rep', ecclesiaId: 'elsewhere' }]
    const p = await withOfficeDesignations(person())
    expect(canSendSpeakerInvite(p, 'member', 'Sample Ecclesia')).toBe(false)
  })

  it('an office holder still cannot act for a different ecclesia', async () => {
    h.held = [{ kind: 'rb', ecclesiaId: 'sample' }]
    const p = await withOfficeDesignations(person())
    expect(canSendSpeakerInvite(p, 'member', 'Other Ecclesia')).toBe(false)
  })

  it('a member with no office and no stored mark is refused', async () => {
    const p = await withOfficeDesignations(person())
    expect(canSendSpeakerInvite(p, 'member', 'Sample Ecclesia')).toBe(false)
  })

  it('the stored mark still counts, and a lookup error falls back to it', async () => {
    h.throws = true
    const marked = await withOfficeDesignations(person({ isRecordingBrother: true }))
    expect(canSendSpeakerInvite(marked, 'member', 'Sample Ecclesia')).toBe(true)
    const unmarked = await withOfficeDesignations(person())
    expect(canSendSpeakerInvite(unmarked, 'member', 'Sample Ecclesia')).toBe(false)
  })
})
