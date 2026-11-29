/**
 * setScheduleCell (docs/NATIVE_SCHEDULE_EDITOR.md §5, §3 conflicts): one function
 * for every cell write. In-memory fake of DynamoDB; made-up people only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockSend, db } = vi.hoisted(() => ({ mockSend: vi.fn(), db: new Map<string, any>() }))

vi.mock('@aws-sdk/lib-dynamodb', () => {
  const cmd = (type: string) => vi.fn().mockImplementation((params) => ({ type, params }))
  return {
    DynamoDBDocumentClient: { from: vi.fn(() => ({ send: mockSend })) },
    QueryCommand: cmd('QueryCommand'),
    PutCommand: cmd('PutCommand'),
    GetCommand: cmd('GetCommand'),
    UpdateCommand: cmd('UpdateCommand'),
    DeleteCommand: cmd('DeleteCommand'),
    ScanCommand: cmd('ScanCommand'),
    BatchWriteCommand: cmd('BatchWriteCommand'),
    BatchGetCommand: cmd('BatchGetCommand'),
    TransactWriteCommand: cmd('TransactWriteCommand'),
  }
})
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: vi.fn() }))

const registry = vi.hoisted(() => ({ entries: [] as any[] }))
vi.mock('@my/app/provider/schedule-sources/registry', () => ({
  getScheduleRegistry: vi.fn(async () => registry.entries),
}))

const ECC = 'Example Ecclesia'
const keyOf = (table: string, k: any) => `${table}|${k.pkey ?? k.PK}|${k.skey ?? k.SK}`

function condOk(existing: any, params: any): boolean {
  const c: string | undefined = params.ConditionExpression
  if (!c) return true
  if (c === 'attribute_not_exists(pkey)' || c === 'attribute_not_exists(PK)') return !existing
  if (c.startsWith('attribute_exists') && c.includes('attribute_not_exists(version)')) return !!existing && existing.version === undefined
  if (c === 'version = :overrideReadVersion') return existing?.version === params.ExpressionAttributeValues[':overrideReadVersion']
  if (c === 'version = :readVersion') return existing?.version === params.ExpressionAttributeValues[':readVersion']
  if (c === 'version = :cellReadVersion') return existing?.version === params.ExpressionAttributeValues[':cellReadVersion']
  throw new Error(`unhandled condition ${c}`)
}

beforeEach(() => {
  db.clear()
  registry.entries = []
  mockSend.mockReset()
  mockSend.mockImplementation(async (c: any) => {
    const p = c.params
    if (c.type === 'GetCommand') return { Item: db.get(keyOf(p.TableName, p.Key)) }
    if (c.type === 'QueryCommand') return { Items: [] }
    if (c.type === 'PutCommand') {
      const k = keyOf(p.TableName, p.Item)
      if (!condOk(db.get(k), p)) throw Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' })
      db.set(k, structuredClone(p.Item))
      return {}
    }
    return {}
  })
})

const me = { personId: 'p-rb', name: 'Rita Example' }
const other = { personId: 'p-rep', name: 'Rex Example' }

async function store() {
  return import('@my/app/provider/schedule-cells/store')
}
const overrideItems = () => [...db.entries()].filter(([k]) => k.startsWith('tee-admin|SERVICE_OVERRIDE#'))
const scheduleItems = () => [...db.entries()].filter(([k]) => k.startsWith('tee-schedules|'))

describe('native schedule: the row itself is the only copy (acceptance 3, 11)', () => {
  beforeEach(() => {
    registry.entries = [{ scheduleId: 'memorial', kind: 'memorial', name: 'Memorial', source: { kind: 'native' } }]
  })

  it('writes name + personId onto the row, creates it on first fill, and writes NO overlay', async () => {
    const { setScheduleCell } = await store()
    const res = await setScheduleCell({
      ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort',
      value: { name: 'Sam Sample', personId: 'p-1' }, expectedVersion: 0, by: me,
    })
    expect(res.ok).toBe(true)
    expect(overrideItems()).toHaveLength(0)
    const rows = scheduleItems()
    expect(rows).toHaveLength(1)
    const row = rows[0][1]
    expect(row.PK).toBe('SCHEDULE#example-ecclesia#memorial')
    expect(row.GSI1PK).toBe(`ECCLESIA#${ECC}`)
    expect(row.data.Exhort).toBe('Sam Sample')
    expect(row.roleFieldRefs.Exhort).toBe('p-1')
    expect(row.cellMeta.Exhort).toMatchObject({ v: 1, by: 'p-rb', byName: 'Rita Example' })
    if (res.ok) expect(res.cell.version).toBe(1)
  })

  it('a second cell on the same date updates the same row (one stored copy)', async () => {
    const { setScheduleCell } = await store()
    const a = { ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', by: me }
    await setScheduleCell({ ...a, field: 'Exhort', value: 'Sam Sample', expectedVersion: 0 })
    const r = await setScheduleCell({ ...a, field: 'Hymn-opening', value: '101', expectedVersion: 0 })
    expect(r.ok).toBe(true)
    expect(scheduleItems()).toHaveLength(1)
    expect(scheduleItems()[0][1].data['Hymn-opening']).toBe('101')
    expect(scheduleItems()[0][1].data.Exhort).toBe('Sam Sample')
  })

  it('clearing a cell removes it from the row', async () => {
    const { setScheduleCell } = await store()
    const a = { ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort', by: me }
    await setScheduleCell({ ...a, value: 'Sam Sample', expectedVersion: 0 })
    const r = await setScheduleCell({ ...a, value: null, expectedVersion: 1 })
    expect(r.ok).toBe(true)
    expect(scheduleItems()[0][1].data.Exhort).toBeUndefined()
    expect(scheduleItems()[0][1].cellMeta.Exhort.v).toBe(2)
  })
})

describe('google-sheets schedule: only the overlay is written; the sheet row is untouched (acceptance 10)', () => {
  beforeEach(() => {
    registry.entries = [{ scheduleId: 'memorial', kind: 'memorial', name: 'Memorial', source: { kind: 'google-sheets' } }]
  })

  it('writes roleFields / roleFieldRefs / cellMeta on the override and nothing in tee-schedules', async () => {
    const { setScheduleCell } = await store()
    const res = await setScheduleCell({
      ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort',
      value: { name: 'Sam Sample', personId: 'p-1' }, expectedVersion: 0, by: me,
    })
    expect(res.ok).toBe(true)
    expect(scheduleItems()).toHaveLength(0)
    const o = overrideItems()[0][1]
    expect(o.skey).toBe('memorial#2027-01-10')
    expect(o.roleFields.Exhort).toBe('Sam Sample')
    expect(o.roleFieldRefs.Exhort).toBe('p-1')
    expect(o.cellMeta.Exhort).toMatchObject({ v: 1, by: 'p-rb' })
  })

  it('wins over the sheet value at read time (merged read)', async () => {
    const { setScheduleCell, loadDateState, readCell } = await store()
    db.set('tee-schedules|SCHEDULE#example-ecclesia#memorial|DATE#2027-01-10T00:00:00.000Z#0', {
      PK: 'SCHEDULE#example-ecclesia#memorial', SK: 'DATE#2027-01-10T00:00:00.000Z#0', ecclesia: ECC,
      type: 'memorial', date: '2027-01-10', version: '1', data: { Exhort: 'Old Name', Lunch: 'Yes' },
    })
    await setScheduleCell({ ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort', value: 'New Name', expectedVersion: 0, by: me })
    const state = await loadDateState(ECC, 'memorial', '2027-01-10')
    expect(readCell('overlay', 'memorial', 'Exhort', state).value).toEqual({ name: 'New Name' })
    expect(scheduleItems()[0][1].data.Exhort).toBe('Old Name') // the sheet row is never written
  })

  it('clearing a cell the sheet fills keeps it blank (does not bring the sheet value back)', async () => {
    const { setScheduleCell, loadDateState, readCell } = await store()
    db.set('tee-schedules|SCHEDULE#example-ecclesia#memorial|DATE#2027-01-10T00:00:00.000Z#0', {
      PK: 'SCHEDULE#example-ecclesia#memorial', SK: 'DATE#2027-01-10T00:00:00.000Z#0', ecclesia: ECC,
      type: 'memorial', date: '2027-01-10', version: '1', data: { Exhort: 'Old Name' },
    })
    await setScheduleCell({ ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort', value: null, expectedVersion: 0, by: me })
    const state = await loadDateState(ECC, 'memorial', '2027-01-10')
    expect(readCell('overlay', 'memorial', 'Exhort', state).value).toBeNull()
  })
})

describe('conflicts (§3, acceptance 7)', () => {
  beforeEach(() => {
    registry.entries = [{ scheduleId: 'bibleClass', kind: 'bibleClass', name: 'Bible Class', source: { kind: 'native' } }]
  })

  it('the second save of a stale cell is refused with "Changed by {name}" and the other value; nothing is overwritten', async () => {
    const { setScheduleCell } = await store()
    const a = { ecclesia: ECC, scheduleId: 'bibleClass', date: '2027-02-03', field: 'Topic' }
    const first = await setScheduleCell({ ...a, value: 'Grace', expectedVersion: 0, by: me })
    expect(first.ok).toBe(true)
    // Browser 2 loaded the cell before that write (version 0).
    const second = await setScheduleCell({ ...a, value: 'Mercy', expectedVersion: 0, by: other })
    expect(second.ok).toBe(false)
    if (!second.ok && second.code === 'CONFLICT') {
      expect(second.message).toContain('Changed by Rita Example')
      expect(second.current.value).toBe('Grace')
      expect(second.current.version).toBe(1)
    } else throw new Error('expected a conflict')
    expect(scheduleItems()[0][1].data.Topic).toBe('Grace')
    // "Use mine": resend against the version the conflict reported.
    const mine = await setScheduleCell({ ...a, value: 'Mercy', expectedVersion: 1, by: other })
    expect(mine.ok).toBe(true)
    expect(scheduleItems()[0][1].data.Topic).toBe('Mercy')
  })

  it('a race on the same record (a different cell written in between) is retried, not lost', async () => {
    const { setScheduleCell } = await store()
    const a = { ecclesia: ECC, scheduleId: 'bibleClass', date: '2027-02-03', by: me }
    await setScheduleCell({ ...a, field: 'Topic', value: 'Grace', expectedVersion: 0 })
    let injected = false
    const base = mockSend.getMockImplementation()!
    mockSend.mockImplementation(async (c: any) => {
      // Just before our Put lands, another editor writes a different cell of the same row.
      if (c.type === 'PutCommand' && !injected) {
        injected = true
        const k = keyOf(c.params.TableName, c.params.Item)
        const cur = structuredClone(db.get(k))
        cur.data.Presider = 'Pat Example'
        cur.version = String(Number(cur.version) + 1)
        db.set(k, cur)
      }
      return base(c)
    })
    const r = await setScheduleCell({ ...a, field: 'Speaker', value: 'Sam Sample', expectedVersion: 0 })
    expect(r.ok).toBe(true)
    const row = scheduleItems()[0][1]
    expect(row.data.Presider).toBe('Pat Example')
    expect(row.data.Speaker).toBe('Sam Sample')
  })
})

describe('cell-type validation at the write (acceptance 5)', () => {
  beforeEach(() => {
    registry.entries = [{ scheduleId: 'memorial', kind: 'memorial', name: 'Memorial', source: { kind: 'native' } }]
  })
  const base = { ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', expectedVersion: 0, by: me }

  it.each([
    ['Hymn-opening', '12ab'],
    ['Hymn-opening', 'abc'],
    ['YouTube', 'ftp://example.com/x'],
    ['Reading1', 'hello'],
    ['Lunch', 'maybe'],
    ['Nope', 'x'],
  ])('rejects %s = %s and writes nothing', async (field, value) => {
    const { setScheduleCell } = await store()
    const r = await setScheduleCell({ ...base, field, value })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('INVALID')
    expect(scheduleItems()).toHaveLength(0)
  })

  it('accepts a hymn with one suffix letter, a link, a passage and a toggle', async () => {
    const { setScheduleCell } = await store()
    expect((await setScheduleCell({ ...base, field: 'Hymn-opening', value: '123a' })).ok).toBe(true)
    expect((await setScheduleCell({ ...base, field: 'YouTube', value: 'https://youtube.com/watch?v=x' })).ok).toBe(true)
    expect((await setScheduleCell({ ...base, field: 'Reading1', value: 'Rom 8:1-17' })).ok).toBe(true)
    expect((await setScheduleCell({ ...base, field: 'Lunch', value: true })).ok).toBe(true)
    expect(scheduleItems()[0][1].data).toMatchObject({ 'Hymn-opening': '123a', Reading1: 'Rom 8:1-17', Lunch: 'Yes' })
  })

  it('an ecclesia with no such schedule gets NOT_FOUND', async () => {
    registry.entries = []
    const { setScheduleCell } = await store()
    const r = await setScheduleCell({ ...base, field: 'Exhort', value: 'x' })
    expect(r).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })
})

describe('paste: per-cell results (acceptance 6)', () => {
  it('a 4x3 block fills 12 cells; a bad cell fails alone and is reported', async () => {
    registry.entries = [{ scheduleId: 'memorial', kind: 'memorial', name: 'Memorial', source: { kind: 'native' } }]
    const { setScheduleCells } = await store()
    const dates = ['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31']
    const cells = dates.flatMap((date, i) => [
      { date, field: 'Exhort', value: `Person ${i} Example`, expectedVersion: 0 },
      { date, field: 'Hymn-opening', value: i === 2 ? 'x!' : String(100 + i), expectedVersion: 0 },
      { date, field: 'Lunch', value: 'Yes', expectedVersion: 0 },
    ])
    const out = await setScheduleCells({ ecclesia: ECC, scheduleId: 'memorial', by: me }, cells)
    expect(out).toHaveLength(12)
    expect(out.filter((o) => o.result.ok)).toHaveLength(11)
    const bad = out.find((o) => !o.result.ok)!
    expect(bad).toMatchObject({ date: '2027-01-24', field: 'Hymn-opening' })
    expect(scheduleItems()).toHaveLength(4)
  })
})

describe('the narrow gate (acceptance 2)', () => {
  it('owner, or Recording Brother / Rep of the SAME ecclesia; nobody else, not even admins', async () => {
    const { canManageEcclesiaSchedules } = await import('@/utils/ecclesia-schedule-permissions')
    const rb = { ecclesia: ECC, isRecordingBrother: true } as any
    expect(canManageEcclesiaSchedules(rb, 'member', ECC)).toBe(true)
    expect(canManageEcclesiaSchedules(rb, 'member', 'Other Ecclesia')).toBe(false)
    expect(canManageEcclesiaSchedules({ ecclesia: ECC } as any, 'rep', ECC)).toBe(true)
    expect(canManageEcclesiaSchedules({ ecclesia: ECC } as any, 'admin', ECC)).toBe(false)
    expect(canManageEcclesiaSchedules(null, 'owner', 'Other Ecclesia')).toBe(true)
  })
})

describe('"No meeting this week" is conditional on the record version (review fix)', () => {
  const key = 'tee-admin|SERVICE_OVERRIDE#Example Ecclesia|memorial#2027-01-10'
  beforeEach(() => {
    registry.entries = [{ scheduleId: 'memorial', kind: 'memorial', name: 'Memorial', source: { kind: 'google-sheets' } }]
  })

  it('keeps the cell overlay and cell versions, and bumps the record version', async () => {
    const { setScheduleCell } = await store()
    await setScheduleCell({ ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort', value: 'Sam Sample', expectedVersion: 0, by: me })
    const before = db.get(key).version
    const { serviceOverrideRepository } = await import('@my/app/provider/dynamodb/repositories/service-override-repository')
    await serviceOverrideRepository.setCancelled({ ecclesia: ECC, serviceType: 'memorial', date: '2027-01-10', cancelled: true, note: 'Break', by: 'p-rb' })
    const o = db.get(key)
    expect(o).toMatchObject({ status: 'cancelled', message: 'Break', roleFields: { Exhort: 'Sam Sample' } })
    expect(o.cellMeta.Exhort.v).toBe(1)
    expect(o.version).toBe(before + 1)
  })

  it('a cell write that lands between its read and write is not wiped (it retries on fresh data)', async () => {
    const { setScheduleCell } = await store()
    await setScheduleCell({ ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort', value: 'Sam Sample', expectedVersion: 0, by: me })
    const base = mockSend.getMockImplementation()!
    let injected = false
    mockSend.mockImplementation(async (c: any) => {
      if (c.type === 'PutCommand' && !injected) {
        injected = true
        const cur = structuredClone(db.get(key))
        cur.roleFields.Preside = 'Pat Example'
        cur.version += 1
        db.set(key, cur)
      }
      return base(c)
    })
    const { serviceOverrideRepository } = await import('@my/app/provider/dynamodb/repositories/service-override-repository')
    await serviceOverrideRepository.setCancelled({ ecclesia: ECC, serviceType: 'memorial', date: '2027-01-10', cancelled: true, by: 'p-rb' })
    expect(db.get(key)).toMatchObject({ status: 'cancelled', roleFields: { Exhort: 'Sam Sample', Preside: 'Pat Example' } })
  })

  it('a cell write after the cancel keeps the cancelled status', async () => {
    const { setScheduleCell } = await store()
    const { serviceOverrideRepository } = await import('@my/app/provider/dynamodb/repositories/service-override-repository')
    await serviceOverrideRepository.setCancelled({ ecclesia: ECC, serviceType: 'memorial', date: '2027-01-10', cancelled: true, by: 'p-rb' })
    const r = await setScheduleCell({ ecclesia: ECC, scheduleId: 'memorial', date: '2027-01-10', field: 'Exhort', value: 'Sam Sample', expectedVersion: 0, by: me })
    expect(r.ok).toBe(true)
    expect(db.get(key).status).toBe('cancelled')
  })
})
