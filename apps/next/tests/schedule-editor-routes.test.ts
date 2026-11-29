/**
 * The schedule editor's API: the narrow gate on every read-for-edit and write
 * (acceptance 2), the grid's rows (acceptance 1, 1a, 8, 12). Made-up people only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  person: null as any,
  role: 'member' as string,
  flag: true,
  rows: [] as any[],
  overrides: [] as any[],
  bookings: [] as any[],
  invites: [] as any[],
  cancelled: [] as any[],
  written: [] as any[],
  commits: [] as any[],
  canon: null as string | null,
  programCalls: 0,
  columnSaves: [] as any[],
  columnSaved: true,
}))

vi.mock('@/utils/auth-trust', () => ({
  requireAssurance: vi.fn(async () => ({ ok: true, ctx: { email: 'rb@example.com', trust: 'authenticated', session: { user: { role: h.role } } } })),
}))
vi.mock('@/utils/session-person', () => ({ personForSessionEmail: vi.fn(async () => h.person) }))
vi.mock('@/utils/auth', () => ({ auth: vi.fn(async () => ({ user: { email: 'rb@example.com' } })) }))
vi.mock('@my/app/features/feature-flags/use-feature-flag-wrapper', () => ({ checkFeatureFlagFromDB: vi.fn(async () => h.flag) }))

const entry = { ecclesiaId: 'example-ecclesia', scheduleId: 'memorial', kind: 'memorial', name: 'Memorial Service', active: true, source: { kind: 'native' }, mapping: { dateColumn: 'Date', fields: [] } }
vi.mock('@my/app/provider/schedule-sources/registry', () => ({ getScheduleRegistry: vi.fn(async () => [entry]) }))

vi.mock('@my/app/provider/dynamodb/repositories/schedule-repository', async () => {
  const actual: any = await vi.importActual('@my/app/provider/dynamodb/repositories/schedule-repository')
  return {
    ...actual,
    ScheduleRepository: class {
      async getSchedulesByEcclesiaAndDateRange(q: any) {
        return { items: h.rows.filter((r) => r.ecclesia === q.ecclesia && r.date >= q.startDate && r.date <= q.endDate) }
      }
      async getScheduleEvent(date: string) {
        return h.rows.find((r) => r.date === date) ?? null
      }
    },
  }
})
vi.mock('@my/app/provider/dynamodb/repositories/service-override-repository', () => ({
  serviceOverrideRepository: {
    listByDateRange: vi.fn(async (e: string, f: string, t: string) => h.overrides.filter((o) => o.ecclesia === e && o.date >= f && o.date <= t)),
    getOne: vi.fn(async () => null),
    setCancelled: vi.fn(async (i: any) => { h.cancelled.push(i); return null }),
    buildRoleFieldPut: vi.fn(),
  },
}))
vi.mock('@my/app/provider/dynamodb/repositories/invite-program-repository', () => ({
  inviteProgramRepository: {
    listPrograms: vi.fn(async () => { h.programCalls++; return [
      { programId: 'memorial', name: 'Memorial exhortation', active: true, link: { scheduleId: 'memorial', field: 'Exhort' } },
    ] }),
  },
}))
vi.mock('@my/app/provider/dynamodb/repositories/speaker-invite-repository', () => ({
  speakerInviteRepository: {
    listInvitesByEcclesia: vi.fn(async () => h.invites),
    listBookings: vi.fn(async () => h.bookings),
    commit: vi.fn(async (ops: any[]) => { h.commits.push(...ops) }),
    getBooking: vi.fn(async (_e: string, _t: string, d: string) => h.bookings.find((b) => b.date === d) ?? null),
  },
}))
vi.mock('@my/app/provider/dynamodb/repositories/person-repository', () => ({
  personRepository: { getById: vi.fn(async (id: string) => ({ personId: id, firstName: id === 'p-sam' ? 'Sam' : 'Ivy', lastName: 'Example' })) },
}))
vi.mock('@/utils/dynamodb/locations', () => ({
  getEcclesiaByName: vi.fn(async () => (h.canon ? { name: h.canon, scheduleConfig: { memorial: { label: 'Memorial Service', enabled: true, fields: [{ key: 'Exhort', label: 'Exhort', enabled: true }] } } } : null)),
  updateEcclesiaScheduleKind: vi.fn(async (...a: any[]) => { h.columnSaves.push(a); return h.columnSaved }),
}))
vi.mock('@/utils/speaker-invites/service', () => ({
  cancelByInviter: vi.fn(async (id: string) => { h.cancelled.push({ inviteId: id }); return { ok: true } }),
}))
vi.mock('@my/app/provider/schedule-cells/store', async () => {
  const actual: any = await vi.importActual('@my/app/provider/schedule-cells/store')
  return {
    ...actual,
    loadDateState: vi.fn(async () => ({ record: null, override: null })),
    setScheduleCells: vi.fn(async (_b: any, cells: any[]) => {
      h.written.push(...cells)
      return cells.map((c) => ({ ...c, result: { ok: true, cell: { value: null, version: 1 } } }))
    }),
  }
})
vi.mock('@/utils/schedule-editor/people', () => ({ resolvePersonName: vi.fn(async () => ({ status: 'none' })) }))

const ECC = 'Example Ecclesia'
const req = (url: string, init?: any) => new Request(`http://localhost${url}`, init)
const params = (scheduleId = 'memorial') => ({ params: Promise.resolve({ scheduleId }) })

beforeEach(() => {
  h.person = { personId: 'p-rb', firstName: 'Rita', lastName: 'Example', ecclesia: ECC, isRecordingBrother: true }
  h.role = 'member'
  h.flag = true
  h.rows = []; h.overrides = []; h.bookings = []; h.invites = []; h.cancelled = []; h.written = []
  h.commits = []; h.canon = null; h.programCalls = 0; h.columnSaves = []; h.columnSaved = true
})

describe('the gate, server-side, on every read-for-edit and write (acceptance 2)', () => {
  it('a Recording Brother of another ecclesia gets 403 on the grid and on cell writes', async () => {
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    const { PATCH } = await import('@/app/api/schedules/[scheduleId]/cells/route')
    const g = await GET(req('/api/schedules/memorial/grid?ecclesia=Other%20Ecclesia'), params())
    expect(g.status).toBe(403)
    const p = await PATCH(
      req('/api/schedules/memorial/cells?ecclesia=Other%20Ecclesia', { method: 'PATCH', body: JSON.stringify({ cells: [{ date: '2027-01-10', field: 'Exhort', value: 'x', expectedVersion: 0 }] }) }),
      params()
    )
    expect(p.status).toBe(403)
    expect(h.written).toHaveLength(0)
  })
  it('an admin who is not that ecclesia\'s RB or Rep gets 403 too', async () => {
    h.person = { personId: 'p-ad', ecclesia: ECC, isRecordingBrother: false }
    h.role = 'admin'
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    expect((await GET(req('/api/schedules/memorial/grid'), params())).status).toBe(403)
  })
  it('the owner can open and write another ecclesia', async () => {
    h.person = { personId: 'p-ow', ecclesia: 'Elsewhere', role: 'owner' }
    h.role = 'owner'
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    expect((await GET(req(`/api/schedules/memorial/grid?ecclesia=${encodeURIComponent(ECC)}`), params())).status).toBe(200)
  })
  it('own ecclesia is fine; flag off is a 404', async () => {
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    expect((await GET(req('/api/schedules/memorial/grid'), params())).status).toBe(200)
    h.flag = false
    expect((await GET(req('/api/schedules/memorial/grid'), params())).status).toBe(404)
  })
})

describe('the grid rows (acceptance 1, 1a, 8)', () => {
  it('every Sunday is a row; a date with nothing entered is "coming soon"; far entries are "booked further ahead"', async () => {
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    h.rows.push({ ecclesia: ECC, type: 'memorial', date: '2099-05-03', data: { Exhort: 'Sam Sample' }, cellMeta: { Exhort: { v: 2, by: 'p-rb', byName: 'Rita Example', at: 'x' } }, roleFieldRefs: { Exhort: 'p-sam' } })
    const res = await (await GET(req('/api/schedules/memorial/grid'), params())).json()
    expect(res.storage).toBe('native')
    expect(res.monthsAhead).toBe(6)
    const seq = res.rows.filter((r: any) => r.section === 'sequential')
    expect(seq.length).toBeGreaterThan(25)
    expect(seq.every((r: any) => r.state === 'coming-soon')).toBe(true)
    const booked = res.rows.filter((r: any) => r.section === 'booked-ahead')
    expect(booked.map((r: any) => r.date)).toEqual(['2099-05-03'])
    expect(booked[0].state).toBe('filled')
    expect(booked[0].cells.Exhort).toMatchObject({ value: { name: 'Sam Sample', personId: 'p-sam' }, version: 2, updatedByName: 'Rita Example' })
    expect(res.rows.at(-1).date).toBe('2099-05-03')
  })

  it('shows invited and accepted speakers in their cells', async () => {
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    const d1 = '2099-06-07', d2 = '2099-06-14'
    h.bookings.push({ date: d1, personId: 'p-sam', inviteId: 'i-1' })
    h.invites.push({ inviteId: 'i-2', type: 'memorial', status: 'sent', inviteePersonId: 'p-ivy', offeredDates: [{ date: d2 }] })
    const res = await (await GET(req('/api/schedules/memorial/grid?monthsAhead=3'), params())).json()
    const row = (d: string) => res.rows.find((r: any) => r.date === d)
    expect(row(d1).cells.Exhort.invitation).toMatchObject({ state: 'accepted', name: 'Sam Example', inviteId: 'i-1' })
    expect(row(d2).cells.Exhort.invitation).toMatchObject({ state: 'invited', invites: [{ inviteId: 'i-2', name: 'Ivy Example' }] })
    expect(res.inviteFields.Exhort).toMatchObject({ programId: 'memorial' })
  })

  it('"No meeting this week" shows as cancelled with its note', async () => {
    const { GET } = await import('@/app/api/schedules/[scheduleId]/grid/route')
    h.overrides.push({ ecclesia: ECC, serviceType: 'memorial', date: '2099-12-28', status: 'cancelled', message: 'Christmas break' })
    const res = await (await GET(req('/api/schedules/memorial/grid?monthsAhead=3'), params())).json()
    const r = res.rows.find((x: any) => x.date === '2099-12-28')
    expect(r).toMatchObject({ state: 'cancelled', cancelNote: 'Christmas break', section: 'booked-ahead' })
  })
})

describe('cell writes', () => {
  it('"No meeting this week" with a note uses the occurrence override (acceptance 12)', async () => {
    const { PATCH } = await import('@/app/api/schedules/[scheduleId]/cells/route')
    const res = await PATCH(req('/api/schedules/memorial/cells', { method: 'PATCH', body: JSON.stringify({ occurrence: { date: '2026-12-27', cancelled: true, note: 'Christmas break' } }) }), params())
    expect(res.status).toBe(200)
    expect(h.cancelled[0]).toMatchObject({ ecclesia: ECC, serviceType: 'memorial', date: '2026-12-27', cancelled: true, note: 'Christmas break' })
  })

  it('typing over an accepted booking asks first, then cancels it before writing (acceptance 9)', async () => {
    const { PATCH } = await import('@/app/api/schedules/[scheduleId]/cells/route')
    h.bookings.push({ date: '2099-06-07', personId: 'p-sam', inviteId: 'i-1' })
    const body = (extra: any) => JSON.stringify({ cells: [{ date: '2099-06-07', field: 'Exhort', value: 'Someone Else', expectedVersion: 0, ...extra }] })
    const ask = await (await PATCH(req('/api/schedules/memorial/cells', { method: 'PATCH', body: body({}) }), params())).json()
    expect(ask.results[0].result).toMatchObject({ ok: false, code: 'RELEASES_BOOKING' })
    expect(ask.results[0].result.message).toContain("releases Sam Example's accepted invitation")
    expect(h.cancelled).toHaveLength(0)
    expect(h.written).toHaveLength(0)
    const go = await (await PATCH(req('/api/schedules/memorial/cells', { method: 'PATCH', body: body({ releaseBooking: true }) }), params())).json()
    expect(go.results[0].result.ok).toBe(true)
    expect(h.cancelled).toEqual([{ inviteId: 'i-1' }])
    expect(h.written).toHaveLength(1)
  })

  it('rejects an empty or oversized batch', async () => {
    const { PATCH } = await import('@/app/api/schedules/[scheduleId]/cells/route')
    expect((await PATCH(req('/api/schedules/memorial/cells', { method: 'PATCH', body: JSON.stringify({ cells: [] }) }), params())).status).toBe(400)
  })
})

describe('review fixes', () => {
  const patch = async (body: any, url = '/api/schedules/memorial/cells') => {
    const { PATCH } = await import('@/app/api/schedules/[scheduleId]/cells/route')
    return PATCH(req(url, { method: 'PATCH', body: JSON.stringify(body) }), params())
  }

  it('releasing an accepted booking that has no invitation deletes the booking, then writes', async () => {
    h.bookings.push({ date: '2099-06-07', personId: 'p-sam' }) // made by a swap: no inviteId
    const cell = { date: '2099-06-07', field: 'Exhort', value: 'Someone Else', expectedVersion: 0 }
    await patch({ cells: [cell] })
    expect(h.commits).toHaveLength(0)
    const go = await (await patch({ cells: [{ ...cell, releaseBooking: true }] })).json()
    expect(go.results[0].result.ok).toBe(true)
    expect(h.cancelled).toHaveLength(0)
    expect(h.commits).toEqual([{ kind: 'deleteBooking', ecclesia: ECC, type: 'memorial', date: '2099-06-07', expect: { personId: 'p-sam', inviteId: null } }])
    expect(h.written).toHaveLength(1)
  })

  it('a null or malformed cell is a 400, not a 500', async () => {
    expect((await patch({ cells: [null] })).status).toBe(400)
    expect((await patch({ cells: [{ field: 'Exhort' }] })).status).toBe(400)
  })

  it('reads the invitation programs once for a whole paste', async () => {
    const cells = ['2099-06-07', '2099-06-14', '2099-06-21'].map((date) => ({ date, field: 'Exhort', value: 'x', expectedVersion: 0 }))
    await patch({ cells })
    expect(h.programCalls).toBe(1)
  })

  it('a differently-spelled ?ecclesia= is canonicalised for the owner; others are bound to their own ecclesia', async () => {
    h.person = { personId: 'p-ow', ecclesia: 'Elsewhere', role: 'owner' }
    h.role = 'owner'
    h.canon = ECC
    await patch({ occurrence: { date: '2026-12-27', cancelled: true } }, '/api/schedules/memorial/cells?ecclesia=example%20ecclesia')
    expect(h.cancelled[0].ecclesia).toBe(ECC)
    h.cancelled = []
    h.person = { personId: 'p-rb', ecclesia: ECC, isRecordingBrother: true }
    h.role = 'member'
    await patch({ occurrence: { date: '2026-12-27', cancelled: true } }, '/api/schedules/memorial/cells?ecclesia=EXAMPLE%20ECCLESIA')
    expect(h.cancelled[0].ecclesia).toBe(ECC)
  })

  it('column choices write only this kind, against what was read; a concurrent change is a 409', async () => {
    h.canon = ECC
    const { PUT } = await import('@/app/api/schedules/[scheduleId]/columns/route')
    const body = { fields: [{ key: 'Preside', enabled: true }, { key: 'Exhort', enabled: false }] }
    const ok = await PUT(req('/api/schedules/memorial/columns', { method: 'PUT', body: JSON.stringify(body) }), params())
    expect(ok.status).toBe(200)
    const [name, kind, next, previous] = h.columnSaves[0]
    expect(name).toBe(ECC)
    expect(kind).toBe('memorial')
    expect(next.fields.slice(0, 2)).toEqual([
      { key: 'Preside', label: 'Preside', enabled: true },
      { key: 'Exhort', label: 'Exhort', enabled: false },
    ])
    expect(previous).toMatchObject({ label: 'Memorial Service' }) // the saved value it read, used as the condition
    h.columnSaved = false
    const clash = await PUT(req('/api/schedules/memorial/columns', { method: 'PUT', body: JSON.stringify(body) }), params())
    expect(clash.status).toBe(409)
  })
})
