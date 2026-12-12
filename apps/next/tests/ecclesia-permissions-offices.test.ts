import { vi, describe, it, expect, beforeEach } from 'vitest'

/**
 * RB and Rep are offices of an ecclesia. Holding one counts the same as the
 * older stored RB mark, for that ecclesia only. Placeholder data only.
 */
const h = vi.hoisted(() => ({ person: null as any, offices: [] as any[] }))
vi.mock('@/utils/session-person', () => ({ personForSessionEmail: vi.fn(async () => h.person) }))
vi.mock('../utils/session-person', () => ({ personForSessionEmail: vi.fn(async () => h.person) }))
vi.mock('@my/app/provider/dynamodb/repositories/office-repository', async (orig) => ({
  ...(await orig<any>()),
  officeRepository: { listOfficesHeldBy: vi.fn(async () => h.offices) },
}))
vi.mock('../utils/dynamodb/locations', () => ({
  getEcclesiaByName: vi.fn(async (n: string) => ({ name: n, ecclesiaId: n.toLowerCase().replace(/\s+/g, '-') })),
  getAllEcclesia: vi.fn(async () => []),
}))
vi.mock('@/utils/dynamodb/locations', () => ({
  getEcclesiaByName: vi.fn(async (n: string) => ({ name: n, ecclesiaId: n.toLowerCase().replace(/\s+/g, '-') })),
  getAllEcclesia: vi.fn(async () => []),
}))

import { checkEcclesiaEditPermission, listManageableEcclesias } from '../utils/ecclesia-permissions'
import { OFFICE_ROLES } from '@my/app/provider/dynamodb/repositories/office-repository'

beforeEach(() => {
  h.person = { personId: 'p1', primaryEmail: 'rb@example.org', ecclesia: 'Example East' }
  h.offices = []
})

describe('ECCLESIA offices grant RB / Rep rights on their own ecclesia', () => {
  it('no office and no stored mark → no edit', async () => {
    expect(await checkEcclesiaEditPermission('rb@example.org', 'member', 'Example East')).toBe(false)
  })

  it('stored RB mark still counts', async () => {
    h.person.isRecordingBrother = true
    expect(await checkEcclesiaEditPermission('rb@example.org', 'member', 'Example East')).toBe(true)
  })

  it('holding the RB or Rep office of their own ecclesia → edit it; never another ecclesia', async () => {
    for (const kind of [OFFICE_ROLES.RECORDING_BROTHER, OFFICE_ROLES.REP]) {
      h.offices = [{ kind, ecclesiaId: 'example-east' }]
      expect(await checkEcclesiaEditPermission('rb@example.org', 'member', 'Example East')).toBe(true)
      expect(await checkEcclesiaEditPermission('rb@example.org', 'member', 'Example North')).toBe(false)
      expect(await listManageableEcclesias('rb@example.org', 'member')).toEqual({ all: false, ecclesias: new Set(['Example East']) })
    }
  })

  it('an office held at ANOTHER ecclesia grants nothing at home', async () => {
    h.offices = [{ kind: OFFICE_ROLES.RECORDING_BROTHER, ecclesiaId: 'example-north' }]
    expect(await checkEcclesiaEditPermission('rb@example.org', 'member', 'Example East')).toBe(false)
    expect(await checkEcclesiaEditPermission('rb@example.org', 'member', 'Example North')).toBe(false)
  })
})
