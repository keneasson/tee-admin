/**
 * On staging, test personas and the test ecclesia are ordinary data: they appear
 * in every list, count, search and picker like any real record. One test per
 * path. Placeholder data only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }))

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: vi.fn(() => ({ send: mockSend })) },
  DynamoDBDocument: { from: vi.fn(() => ({ send: mockSend, query: vi.fn(), put: vi.fn() })) },
  QueryCommand: vi.fn().mockImplementation((params) => ({ type: 'QueryCommand', params })),
  PutCommand: vi.fn().mockImplementation((params) => ({ type: 'PutCommand', params })),
  GetCommand: vi.fn().mockImplementation((params) => ({ type: 'GetCommand', params })),
  UpdateCommand: vi.fn().mockImplementation((params) => ({ type: 'UpdateCommand', params })),
  DeleteCommand: vi.fn().mockImplementation((params) => ({ type: 'DeleteCommand', params })),
  ScanCommand: vi.fn().mockImplementation((params) => ({ type: 'ScanCommand', params })),
  BatchWriteCommand: vi.fn().mockImplementation((params) => ({ type: 'BatchWriteCommand', params })),
  BatchGetCommand: vi.fn().mockImplementation((params) => ({ type: 'BatchGetCommand', params })),
  TransactWriteCommand: vi.fn(),
}))
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: vi.fn(), DynamoDB: vi.fn() }))

const ecc = vi.hoisted(() => ({ entries: [] as any[], items: [] as any[] }))
vi.mock('@my/app/provider/dynamodb/people-index', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  listEcclesiaDirectory: vi.fn(async () => ecc.entries),
  getEcclesiaItems: vi.fn(async () => ecc.items),
}))

import { PersonRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { derivePersonProjections } from '@my/app/provider/dynamodb/people-index/keys'
import { getAllEcclesia, getEcclesiaByCountry } from '../utils/dynamodb/locations'

const real = { personId: 'real-1', firstName: 'Real', lastName: 'Person', isRecordingBrother: true, isInterEcclesiaRep: true }
const test = { personId: 'test-1', firstName: 'Test', lastName: 'Owner', isTestPersona: true, isRecordingBrother: true, isInterEcclesiaRep: true }

let repo: PersonRepository
beforeEach(() => {
  vi.clearAllMocks()
  repo = new PersonRepository()
  repo.setProjectionSync(null)
})

describe('people: a test persona is projected like anyone else', () => {
  const base = { emails: [], phones: [], ecclesiaId: 'toronto-east' }
  it.each([
    ['real', real],
    ['test', test],
  ])('a %s person gets a card and name tokens', (_label, person) => {
    const items = derivePersonProjections({ ...base, profile: { pkey: `PERSON#${person.personId}`, skey: 'PROFILE', ...person } })
    expect(items.map((i) => i.skey)).toContain('CARD')
    expect(items.some((i) => i.skey.startsWith('NAMETOK#'))).toBe(true)
  })
})

describe('people: list queries on the repository include test personas', () => {
  const ids = (xs: any[]) => xs.map((p) => p.personId)
  it('listByEcclesia', async () => {
    mockSend.mockResolvedValueOnce({ Items: [real, test] })
    expect(ids((await repo.listByEcclesia('Any')).items)).toEqual(['real-1', 'test-1'])
  })
  it('searchByName', async () => {
    mockSend.mockResolvedValueOnce({ Items: [real, test] })
    expect(ids((await repo.searchByName('x')).items)).toEqual(['real-1', 'test-1'])
  })
  it('countByEcclesia counts everyone (no filter)', async () => {
    mockSend.mockResolvedValueOnce({ Count: 3 })
    await repo.countByEcclesia('Any')
    expect((mockSend.mock.calls[0][0] as any).params.FilterExpression).toBeUndefined()
  })
  it('listAll', async () => {
    vi.spyOn(repo as any, 'query').mockResolvedValue({ items: [{ personId: 'real-1' }, { personId: 'test-1' }] })
    vi.spyOn(repo as any, 'profilesInOrder').mockResolvedValue([real, test])
    expect(ids((await repo.listAll()).items)).toEqual(['real-1', 'test-1'])
  })
  it('listRecordingBrothers and listInterEcclesiaReps', async () => {
    vi.spyOn(repo as any, 'queryPattern').mockResolvedValue([{ personId: 'real-1' }, { personId: 'test-1' }])
    vi.spyOn(repo as any, 'profilesInOrder').mockResolvedValue([real, test])
    expect(ids(await repo.listRecordingBrothers())).toEqual(['real-1', 'test-1'])
    expect(ids(await repo.listInterEcclesiaReps())).toEqual(['real-1', 'test-1'])
  })
  it('a point lookup by email finds a test persona', async () => {
    mockSend.mockResolvedValueOnce({ Items: [{ ...test, primaryEmail: 'owner@test-personas.invalid', gsi1sk: 'PERSON' }] })
    const found = await repo.getByEmail('owner@test-personas.invalid')
    expect(found?.personId).toBe('test-1')
  })
  it('create() stores the flag on the PROFILE', async () => {
    mockSend.mockResolvedValue({})
    await repo.create({
      email: 'guest@test-personas.invalid',
      firstName: 'Test',
      lastName: 'Guest',
      ecclesia: '',
      memberStatus: 'visitor',
      isTestPersona: true,
    })
    const put = mockSend.mock.calls.map((c) => (c[0] as any).params).find((p) => p?.Item?.skey === 'PROFILE')
    expect(put.Item.isTestPersona).toBe(true)
  })
})

describe('ecclesias: the test ecclesia is listed like any other', () => {
  const entry = (name: string, id: string) => ({ ecclesiaId: id, name, country: 'CA', province: 'ON', city: 'Placeville', ecclesiaPkey: `ECCLESIA#${id}`, ecclesiaSkey: name })
  beforeEach(() => {
    ecc.entries = [entry('Real Ecclesia', 'real'), entry('Test Ecclesia (preview)', 'test-ecclesia-preview')]
    ecc.items = [
      { type: 'ECCLESIA', name: 'Real Ecclesia', ecclesiaId: 'real', country: 'CA', province: 'ON', city: 'Placeville' },
      { type: 'ECCLESIA', name: 'Test Ecclesia (preview)', ecclesiaId: 'test-ecclesia-preview', country: 'CA', province: 'ON', city: 'Placeville', isTest: true },
    ]
  })
  it('getAllEcclesia includes it', async () => {
    expect((await getAllEcclesia()).map((e) => e.name)).toEqual(['Real Ecclesia', 'Test Ecclesia (preview)'])
  })
  it('getEcclesiaByCountry includes it', async () => {
    expect((await getEcclesiaByCountry('CA')).map((e) => e.name)).toEqual(['Real Ecclesia', 'Test Ecclesia (preview)'])
  })
})
