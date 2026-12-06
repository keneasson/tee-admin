import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * The Sunday announcements doc APIs (#376): the script's endpoint (key → only
 * its ecclesia) and the ecclesia setting (who may change it, key shown once,
 * a new key retires the old). DynamoDB is an in-memory table; the doc builder's
 * data gathering is stubbed. Placeholders only.
 */

const h = vi.hoisted(() => ({
  items: new Map<string, any>(),
  session: null as any,
  canEdit: true,
  built: [] as Array<{ ecclesia: string; sunday: string }>,
}))
const k = (pkey: string, skey: string) => `${pkey}|${skey}`

vi.mock('@aws-sdk/lib-dynamodb', () => {
  const cmd = (type: string) => vi.fn().mockImplementation((params) => ({ type, params }))
  return {
    DynamoDBDocumentClient: {
      from: vi.fn(() => ({
        send: vi.fn(async ({ type, params }: any) => {
          if (type === 'PutCommand') {
            h.items.set(k(params.Item.pkey, params.Item.skey), { ...params.Item })
            return {}
          }
          if (type === 'GetCommand') return { Item: h.items.get(k(params.Key.pkey, params.Key.skey)) }
          if (type === 'DeleteCommand') {
            h.items.delete(k(params.Key.pkey, params.Key.skey))
            return {}
          }
          return {}
        }),
      })),
    },
    QueryCommand: cmd('QueryCommand'),
    PutCommand: cmd('PutCommand'),
    GetCommand: cmd('GetCommand'),
    UpdateCommand: cmd('UpdateCommand'),
    DeleteCommand: cmd('DeleteCommand'),
    ScanCommand: cmd('ScanCommand'),
    BatchWriteCommand: cmd('BatchWriteCommand'),
  }
})
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: vi.fn() }))
vi.mock('@/utils/auth', () => ({ auth: async () => h.session }))
vi.mock('@/utils/ecclesia-permissions', () => ({ checkEcclesiaEditPermission: async () => h.canEdit }))
vi.mock('@/utils/dynamodb/locations', () => ({
  getEcclesiaByName: async (name: string) =>
    ['Home Test Ecclesia', 'Other Test Ecclesia'].includes(name) ? { name } : null,
}))
vi.mock('@/utils/announcements/sunday-doc-data', () => ({
  buildSundayDocFor: async (ecclesia: string, sunday: string) => {
    h.built.push({ ecclesia, sunday })
    return { title: `Announcements for ${ecclesia}`, sunday, paragraphs: [{ style: 'normal', text: ecclesia }] }
  },
}))

import { GET as scriptGET } from '@/app/api/announcements/sunday-doc/route'
import { GET as settingGET, PUT as settingPUT, POST as settingPOST } from '@/app/api/ecclesia/[name]/announcements-doc/route'
import { announcementsDocRepository, announcementsKeyPk } from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { hashAnnouncementsKey } from '@/utils/announcements/settings'

const params = (name: string) => ({ params: Promise.resolve({ name: encodeURIComponent(name) }) })
const req = (url: string, init: RequestInit = {}) => new Request(url, init) as any
const callScript = (key?: string, query = '') =>
  scriptGET(req(`https://x.test/api/announcements/sunday-doc${query}`, key ? { headers: { Authorization: `Bearer ${key}` } } : {}))

async function makeKey(ecclesia: string): Promise<string> {
  const res = await settingPOST(req('https://x.test', { method: 'POST' }), params(ecclesia))
  expect(res.status).toBe(200)
  return (await res.json()).key
}

beforeEach(() => {
  h.items.clear()
  h.built.length = 0
  h.canEdit = true
  h.session = { user: { email: 'rb@example.test', role: 'member' } }
})

describe('the script endpoint', () => {
  it('no key → 401; a made-up or malformed key → 404', async () => {
    expect((await callScript()).status).toBe(401)
    expect((await callScript('sa_' + 'x'.repeat(43))).status).toBe(404)
    expect((await callScript('not-a-key')).status).toBe(404)
    expect(h.built).toHaveLength(0)
  })

  it('a key returns ONLY its own ecclesia, with its folder', async () => {
    const home = await makeKey('Home Test Ecclesia')
    const other = await makeKey('Other Test Ecclesia')
    await settingPUT(
      req('https://x.test', { method: 'PUT', body: JSON.stringify({ folderName: 'Other folder' }) }),
      params('Other Test Ecclesia')
    )

    const a = await (await callScript(home, '?sunday=2026-12-13')).json()
    expect(a).toMatchObject({ ecclesia: 'Home Test Ecclesia', sunday: '2026-12-13', folderName: 'Announcements' })
    expect(a.folderId).toBeUndefined()
    const b = await (await callScript(other, '?sunday=2026-12-13')).json()
    expect(b).toMatchObject({ ecclesia: 'Other Test Ecclesia', folderName: 'Other folder' })
    expect(h.built.map((x) => x.ecclesia)).toEqual(['Home Test Ecclesia', 'Other Test Ecclesia'])
  })

  it('a day that is not a Sunday → 400; no day → the coming Sunday', async () => {
    const key = await makeKey('Home Test Ecclesia')
    expect((await callScript(key, '?sunday=2026-12-14')).status).toBe(400)
    const res = await callScript(key)
    expect(res.status).toBe(200)
    const { sunday } = await res.json()
    expect(new Date(`${sunday}T12:00:00Z`).getUTCDay()).toBe(0)
  })

  it('a replaced key stops working; the new one works', async () => {
    const first = await makeKey('Home Test Ecclesia')
    const second = await makeKey('Home Test Ecclesia')
    expect((await callScript(first, '?sunday=2026-12-13')).status).toBe(404)
    expect((await callScript(second, '?sunday=2026-12-13')).status).toBe(200)
    expect(h.items.has(k(announcementsKeyPk(hashAnnouncementsKey(first)), 'KEY'))).toBe(false)
  })

  it('a leftover lookup for a replaced key never works', async () => {
    const first = await makeKey('Home Test Ecclesia')
    await makeKey('Home Test Ecclesia')
    // Simulate a half-finished replace that left the old lookup behind.
    h.items.set(k(announcementsKeyPk(hashAnnouncementsKey(first)), 'KEY'), {
      pkey: announcementsKeyPk(hashAnnouncementsKey(first)),
      skey: 'KEY',
      ecclesia: 'Home Test Ecclesia',
    })
    expect(await announcementsDocRepository.ecclesiaForKeyHash(hashAnnouncementsKey(first))).toBeNull()
  })
})

describe('the ecclesia setting', () => {
  it('signed out or guest → 404; a member who cannot edit → Permission denied', async () => {
    h.session = null
    expect((await settingGET(req('https://x.test'), params('Home Test Ecclesia'))).status).toBe(404)
    h.session = { user: { email: 'g@example.test', role: 'guest' } }
    expect((await settingGET(req('https://x.test'), params('Home Test Ecclesia'))).status).toBe(404)
    h.session = { user: { email: 'm@example.test', role: 'member' } }
    h.canEdit = false
    const res = await settingPOST(req('https://x.test', { method: 'POST' }), params('Home Test Ecclesia'))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Permission denied' })
    expect(h.items.size).toBe(0)
  })

  it('unknown ecclesia → 404', async () => {
    expect((await settingGET(req('https://x.test'), params('Nowhere'))).status).toBe(404)
  })

  it('the key is shown once (in the POST answer, filled into the script), never by GET; only its hash is stored', async () => {
    const res = await settingPOST(req('https://x.test', { method: 'POST' }), params('Home Test Ecclesia'))
    const body = await res.json()
    expect(body.key).toMatch(/^sa_/)
    expect(body.script).toContain(`'${body.key}'`)
    expect(body.hasKey).toBe(true)

    const later = await (await settingGET(req('https://x.test'), params('Home Test Ecclesia'))).json()
    expect(later.key).toBeUndefined()
    expect(later.script).not.toContain(body.key)
    expect(later.hasKey).toBe(true)
    expect(JSON.stringify([...h.items.values()])).not.toContain(body.key)
  })

  it('folder: name required; an optional link gives the id; clearing the link clears the id', async () => {
    const put = (b: object) =>
      settingPUT(req('https://x.test', { method: 'PUT', body: JSON.stringify(b) }), params('Home Test Ecclesia'))
    expect((await put({ folderName: '  ' })).status).toBe(400)
    expect((await put({ folderName: 'F', folderLink: 'not a link' })).status).toBe(400)
    const withLink = await (await put({ folderName: 'F', folderLink: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn' })).json()
    expect(withLink).toMatchObject({ folderName: 'F', folderId: '1AbCdEfGhIjKlMn' })
    const cleared = await (await put({ folderName: 'G', folderLink: '' })).json()
    expect(cleared).toMatchObject({ folderName: 'G', folderId: null })
  })

  it('saving the folder keeps the key working', async () => {
    const key = await makeKey('Home Test Ecclesia')
    await settingPUT(
      req('https://x.test', { method: 'PUT', body: JSON.stringify({ folderName: 'Renamed' }) }),
      params('Home Test Ecclesia')
    )
    const res = await callScript(key, '?sunday=2026-12-13')
    expect(res.status).toBe(200)
    expect((await res.json()).folderName).toBe('Renamed')
  })
})
