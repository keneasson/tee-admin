import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

/**
 * Speaker invitations write through setScheduleCell's builder (docs/NATIVE_SCHEDULE_EDITOR.md §5, §6):
 * on a NATIVE schedule the accepted speaker lands on the schedule row itself
 * (no overlay row); on a sheet-backed one it lands on the overlay, as before.
 * Same in-memory harness as speaker-invite-programs-service.test.ts.
 * Same in-memory harness as speaker-invites-service.test.ts: DynamoDB is never
 * touched, and every commit is applied atomically with its conditions.
 * Placeholder people only.
 */

const h = vi.hoisted(() => {
  const state = {
    invites: new Map<string, any>(),
    bookings: new Map<string, any>(),
    swaps: new Map<string, any>(),
    overrides: new Map<string, any>(),
    people: new Map<string, any>(),
    rows: [] as any[],
    commitGate: null as null | Promise<void>,
    commits: 0,
  }
  return { state }
})

vi.mock('@my/app/provider/dynamodb/repositories/speaker-invite-repository', async () => {
  const actual: any = await vi.importActual('@my/app/provider/dynamodb/repositories/speaker-invite-repository')
  const s = h.state
  const bk = (e: string, t: string, d: string) => `${e}|${t}|${d}`
  const clone = (x: any) => (x ? JSON.parse(JSON.stringify(x)) : null)

  const bookingOk = (cur: any, expect: any) => {
    if (expect === 'absent') return !cur
    if (!cur || cur.personId !== expect.personId) return false
    if (expect.inviteId === null && cur.inviteId !== undefined) return false
    if (typeof expect.inviteId === 'string' && cur.inviteId !== expect.inviteId) return false
    if (expect.openSwapId === null && cur.openSwapId !== undefined) return false
    if (typeof expect.openSwapId === 'string' && cur.openSwapId !== expect.openSwapId) return false
    return true
  }
  const rowKey = (i: any) => `${i.PK}|${i.SK}`
  const overrideOk = (put: any) => {
    if (put.Item.PK) {
      const cur = s.rows.find((r: any) => rowKey(r) === rowKey(put.Item))
      const cond: string = put.ConditionExpression
      if (cond === 'attribute_not_exists(PK)') return !cur
      if (cond.includes('attribute_not_exists(version)')) return !!cur && cur.version === undefined
      return !!cur && cur.version === put.ExpressionAttributeValues[':cellReadVersion']
    }
    const cur = s.overrides.get(`${put.Item.pkey}|${put.Item.skey}`)
    const cond: string = put.ConditionExpression
    if (cond === 'attribute_not_exists(pkey)') return !cur
    if (cond.includes('attribute_not_exists(version)')) return !!cur && cur.version === undefined
    return !!cur && cur.version === put.ExpressionAttributeValues[':overrideReadVersion']
  }

  const fake = {
    getInvite: async (id: string) => clone(s.invites.get(id)),
    listInvitesByEcclesia: async (e: string) => [...s.invites.values()].filter((i) => i.ecclesia === e).map(clone),
    getBooking: async (e: string, t: string, d: string) => clone(s.bookings.get(bk(e, t, d))),
    listBookings: async (e: string, t: string, from: string, to: string) =>
      [...s.bookings.values()].filter((b) => b.ecclesia === e && b.type === t && b.date >= from && b.date <= to).map(clone),
    getSwap: async (id: string) => clone(s.swaps.get(id)),
    createInvite: async (inv: any) => {
      if (s.invites.has(inv.inviteId)) throw new Error('exists')
      s.invites.set(inv.inviteId, clone(inv))
    },
    appendHistory: async (id: string, entries: any[]) => {
      const inv = s.invites.get(id)
      inv.history.push(...entries)
      inv.version += 1
    },
    commit: async (ops: any[]) => {
      if (s.commitGate) await s.commitGate
      s.commits++
      const failed: string[] = []
      for (const op of ops) {
        if (op.kind === 'putInvite') {
          const cur = s.invites.get(op.invite.inviteId)
          const ok = op.expect === 'absent' ? !cur : !!cur && cur.version === op.expect.version
          if (!ok) failed.push('putInvite')
        } else if (op.kind === 'putBooking') {
          if (!bookingOk(s.bookings.get(bk(op.booking.ecclesia, op.booking.type, op.booking.date)), op.expect)) failed.push('putBooking')
        } else if (op.kind === 'deleteBooking') {
          if (!bookingOk(s.bookings.get(bk(op.ecclesia, op.type, op.date)), op.expect)) failed.push('deleteBooking')
        } else if (op.kind === 'putSwap') {
          const cur = s.swaps.get(op.swap.swapId)
          const ok = op.expect === 'absent' ? !cur : !!cur && cur.version === op.expect.version && cur.status === op.expect.status
          if (!ok) failed.push('putSwap')
        } else if (op.kind === 'override') {
          if (!overrideOk(op.put.Put)) failed.push('override')
        }
      }
      if (failed.length) throw new actual.SpeakerWriteConflict(failed)
      for (const op of ops) {
        if (op.kind === 'putInvite') s.invites.set(op.invite.inviteId, clone(op.invite))
        else if (op.kind === 'putBooking') s.bookings.set(bk(op.booking.ecclesia, op.booking.type, op.booking.date), clone(op.booking))
        else if (op.kind === 'deleteBooking') s.bookings.delete(bk(op.ecclesia, op.type, op.date))
        else if (op.kind === 'putSwap') s.swaps.set(op.swap.swapId, clone(op.swap))
        else if (op.kind === 'override') {
          const item = op.put.Put.Item
          if (item.PK) {
            const at = s.rows.findIndex((r: any) => rowKey(r) === rowKey(item))
            if (at >= 0) s.rows[at] = clone(item)
            else s.rows.push(clone(item))
          } else s.overrides.set(`${item.pkey}|${item.skey}`, clone(item))
        }
      }
    },
  }
  return { ...actual, speakerInviteRepository: fake }
})

vi.mock('@my/app/provider/dynamodb/repositories/service-override-repository', async () => {
  const actual: any = await vi.importActual('@my/app/provider/dynamodb/repositories/service-override-repository')
  const builder = Object.create(actual.ServiceOverrideRepository.prototype)
  builder.tableName = 'tee-admin'
  return {
    ...actual,
    serviceOverrideRepository: {
      listByDateRange: async (e: string, from: string, to: string) =>
        [...h.state.overrides.values()].filter((o) => o.ecclesia === e && o.date >= from && o.date <= to),
      buildRoleFieldPut: (existing: any, change: any) => builder.buildRoleFieldPut(existing, change),
    },
  }
})

vi.mock('@my/app/provider/dynamodb/repositories/schedule-repository', () => ({
  ScheduleRepository: class {
    async getSchedulesByEcclesiaAndDateRange(q: any) {
      return {
        items: h.state.rows.filter((r) => r.ecclesia === q.ecclesia && r.date >= q.startDate && r.date <= q.endDate),
      }
    }
  },
}))

vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: {
    getById: async (id: string) => h.state.people.get(id) ?? null,
    // The household default: the holder whose EMAIL# row is not loginExcluded.
    getByEmail: async (email: string) =>
      [...h.state.people.values()].find(
        (p) => (p.primaryEmail === email || (p.emails ?? []).some((e: any) => e.email === email)) && !p.loginExcludedFor?.includes(email)
      ) ?? null,
    getAllPersonsByEmail: async (email: string) =>
      [...h.state.people.values()].filter((p) => p.primaryEmail === email || (p.emails ?? []).some((e: any) => e.email === email)),
    addEmail: vi.fn(async (personId: string, row: any) => {
      const p = h.state.people.get(personId)
      p.emails = [...(p.emails ?? []), row]
      if (row.loginExcluded) p.loginExcludedFor = [...(p.loginExcludedFor ?? []), row.email]
      return row
    }),
    addPhone: vi.fn(async () => undefined),
    searchByName: async (last: string, first?: string) => ({
      items: [...h.state.people.values()].filter(
        (p) => p.lastName.toLowerCase() === last && (!first || p.firstName.toLowerCase().startsWith(first))
      ),
    }),
    create: vi.fn(async (input: any) => {
      const p: any = { ...input, personId: `p-new-${h.state.people.size}`, primaryEmail: input.email ?? '' }
      if (input.email && input.emailLoginExcluded) p.loginExcludedFor = [input.email]
      h.state.people.set(p.personId, p)
      return p
    }),
  },
}))

vi.mock('@my/app/provider/dynamodb/repositories/privacy-repository', () => ({
  privacyRepository: { createPrivacySettings: vi.fn(async () => undefined) },
}))

const reg = vi.hoisted(() => ({ source: 'native' as string }))
vi.mock('@my/app/provider/schedule-sources/registry', () => ({
  getScheduleRegistry: vi.fn(async () => [
    { scheduleId: 'cyc', kind: 'cyc', name: 'CYC', source: { kind: reg.source } },
  ]),
}))

vi.mock('@/utils/dynamodb/locations', () => ({ getEcclesiaByName: async () => null }))

vi.mock('@/utils/email/speaker-invite-emails', () => ({
  sendInvitationEmail: vi.fn(async () => undefined),
  sendConfirmationEmail: vi.fn(async () => undefined),
  sendSwapRequestEmail: vi.fn(async () => undefined),
  sendSwapOutcomeEmail: vi.fn(async () => undefined),
  sendInviterNotice: vi.fn(async () => undefined),
  sendCancellationEmail: vi.fn(async () => undefined),
}))


import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import {
  __setClock,
  acceptInvite,
  cancelByInvitee,
  createInvite,
  requestSwap,
  type Actor,
} from '@/utils/speaker-invites/service'
import { getSlots } from '@/utils/speaker-invites/slots'
import type { InviteProgram } from '@my/app/provider/dynamodb/invite-program-types'


import {
  __setClock,
  acceptInvite,
  cancelByInvitee,
  createInvite,
  type Actor,
} from '@/utils/speaker-invites/service'
import { getSlots } from '@/utils/speaker-invites/slots'
import type { InviteProgram } from '@my/app/provider/dynamodb/invite-program-types'

const ECC = 'Test Ecclesia'
const CYC_SLOT = { scheduleType: 'cyc' as const, field: 'speaker' }
const NOW = new Date('2026-11-12T12:00:00.000Z')
const as = (personId: string, trust: Actor['trust'] = 'recognized'): Actor => ({ personId, trust })
const RB: Actor = { personId: 'p-rb', trust: 'authenticated' }

function person(id: string, first: string, last: string, email: string, facts: Record<string, any> = {}) {
  h.state.people.set(id, { personId: id, firstName: first, lastName: last, displayName: `${first} ${last}`, primaryEmail: email, ecclesia: ECC, ...facts })
}
function cycRow(date: string, data: Record<string, any> = {}) {
  h.state.rows.push({
    PK: 'SCHEDULE#test-ecclesia#cyc', SK: `DATE#${date}T00:00:00.000Z#0`, ecclesia: ECC, type: 'cyc', date, version: '1',
    data: { speaker: '', topic: 'Placeholder topic', DateTime: `${date}T23:30:00.000Z`, ServiceTimezone: 'America/Toronto', ...data },
  })
}
const program: InviteProgram = {
  programId: 'cyc-class', name: 'CYC class', phrase: 'lead a CYC class', who: 'anyone', where: 'region',
  link: { scheduleId: 'cyc', field: 'speaker' }, lengthMinutes: 75, active: true, order: 3,
}

beforeEach(() => {
  for (const m of [h.state.invites, h.state.bookings, h.state.swaps, h.state.overrides, h.state.people]) m.clear()
  h.state.rows = []
  h.state.commitGate = null
  vi.clearAllMocks()
  __setClock(() => NOW)
  person('p-rb', 'Rob', 'Recorder', 'rb@example.test')
  person('p-a', 'Alex', 'Speaker', 'alex@example.test', { gender: 'male', baptized: true })
})
afterEach(() => __setClock(null))

async function invite() {
  const created = await createInvite({
    ecclesia: ECC, type: 'cyc-class', program, slot: CYC_SLOT, inviter: RB, invitee: { personId: 'p-a' }, dates: [{ date: '2026-11-20' }],
  })
  if (!created.ok) throw new Error(created.code)
  return created.invite.inviteId
}

describe('native schedule: accept / cancel go through the cell store onto the row', () => {
  it('accept writes the speaker on the schedule row (name + personId + who/when), and NO overlay row', async () => {
    reg.source = 'native'
    cycRow('2026-11-20')
    const id = await invite()
    expect((await acceptInvite(id, '2026-11-20', as('p-a'))).ok).toBe(true)
    expect(h.state.overrides.size).toBe(0)
    const row = h.state.rows.find((r: any) => r.date === '2026-11-20')
    expect(row.data.speaker).toBe('Alex Speaker')
    expect(row.roleFieldRefs.speaker).toBe('p-a')
    expect(row.cellMeta.speaker).toMatchObject({ v: 1 })
    expect(row.cellMeta.speaker.byName).toContain('Alex Speaker')
    const [slot] = await getSlots(ECC, 'cyc-class', '2026-11-20', '2026-11-20', CYC_SLOT)
    expect(slot).toMatchObject({ state: 'FILLED', speakerName: 'Alex Speaker', speakerPersonId: 'p-a' })
  })

  it('cancelling clears the cell on the row', async () => {
    reg.source = 'native'
    cycRow('2026-11-20')
    const id = await invite()
    await acceptInvite(id, '2026-11-20', as('p-a'))
    expect((await cancelByInvitee(id, as('p-a'))).ok).toBe(true)
    const row = h.state.rows.find((r: any) => r.date === '2026-11-20')
    expect(row.data.speaker).toBeUndefined()
    expect(row.cellMeta.speaker.v).toBe(2)
    expect(h.state.overrides.size).toBe(0)
    expect(h.state.bookings.size).toBe(0)
  })
})

describe('sheet-backed schedule: still the overlay, now with cell versions', () => {
  it('accept writes the overlay (roleFields / roleFieldRefs / cellMeta)', async () => {
    reg.source = 'google-sheets'
    cycRow('2026-11-20')
    const id = await invite()
    expect((await acceptInvite(id, '2026-11-20', as('p-a'))).ok).toBe(true)
    const o = h.state.overrides.get(`SERVICE_OVERRIDE#${ECC}|cyc#2026-11-20`)
    expect(o).toMatchObject({ roleFields: { speaker: 'Alex Speaker' }, roleFieldRefs: { speaker: 'p-a' } })
    expect(o.cellMeta.speaker.v).toBe(1)
    expect(h.state.rows.find((r: any) => r.date === '2026-11-20').data.speaker).toBe('')
  })
})
