import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * The Sunday announcements doc with a connected Google Drive (#376): who may
 * see and change the setting, connecting (signed state + browser nonce + same
 * person), the permission stored encrypted, making the doc (never twice),
 * Google refusing (card + ONE email), disconnecting, and the Sunday 6am job.
 * DynamoDB is an in-memory table; Google and SES are stubbed. Placeholders only.
 */

const h = vi.hoisted(() => ({
  items: new Map<string, any>(),
  session: null as any,
  canEdit: true,
  built: [] as Array<{ ecclesia: string; sunday: string }>,
  driveDocs: new Map<string, string>(), // `${folderId}|${title}` → docId
  driveFail: null as null | 'disconnected' | 'error',
  revoked: [] as string[],
  emails: [] as Array<{ to: string; subject: string }>,
  exchanged: { refreshToken: 'refresh-token-placeholder', googleEmail: 'drive-owner@example.test' },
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
          if (type === 'QueryCommand') {
            const pk = params.ExpressionAttributeValues[':apPk']
            const attr = params.IndexName ? `${params.IndexName}pk` : 'pkey'
            return { Items: [...h.items.values()].filter((i) => i[attr] === pk) }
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
// Real requests/responses: redirects, cookies and nextUrl are part of what's tested.
vi.mock('next/server', async () => await vi.importActual('next/server'))
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: vi.fn() }))
vi.mock('@/utils/auth', () => ({
  auth: async () => h.session,
  handlers: { GET: async () => new Response('nextauth sign-in'), POST: async () => new Response('nextauth') },
}))
vi.mock('@/utils/ecclesia-permissions', () => ({ checkEcclesiaEditPermission: async () => h.canEdit }))
vi.mock('@/utils/dynamodb/locations', () => ({
  getEcclesiaByName: async (name: string) =>
    ['Home Test Ecclesia', 'Other Test Ecclesia'].includes(name) ? { name } : null,
}))
vi.mock('@/utils/announcements/sunday-doc-data', () => ({
  buildSundayDocFor: async (ecclesia: string, sunday: string) => {
    h.built.push({ ecclesia, sunday })
    return { title: `Announcements for ${ecclesia} ${sunday}`, sunday, paragraphs: [{ style: 'normal', text: ecclesia }] }
  },
}))
vi.mock('@/utils/email/sesClient', () => ({
  sendEmail: async (e: any) => {
    h.emails.push({ to: e.to, subject: e.subject })
  },
}))
vi.mock('@/utils/announcements/drive', async () => {
  class DriveDisconnectedError extends Error {}
  return {
    CALLBACK_PATH: '/api/auth/callback/google',
    DriveDisconnectedError,
    driveConsentUrl: (origin: string, state: string) =>
      `https://accounts.google.test/o/oauth2/auth?redirect_uri=${encodeURIComponent(origin + '/api/auth/callback/google')}&state=${encodeURIComponent(state)}`,
    exchangeCode: async () => ({ ...h.exchanged }),
    revokeToken: async (t: string) => {
      h.revoked.push(t)
    },
    folderUrl: (id: string) => `https://drive.test/folders/${id}`,
    createDocInDrive: async (token: string, doc: { title: string; folderId?: string; folderName: string }) => {
      if (token !== h.exchanged.refreshToken) throw new DriveDisconnectedError()
      if (h.driveFail === 'disconnected') throw new DriveDisconnectedError()
      if (h.driveFail === 'error') throw new Error('drive is down')
      const folderId = doc.folderId || `folder-${doc.folderName}`
      const key = `${folderId}|${doc.title}`
      const existing = h.driveDocs.get(key)
      if (existing) return { docId: existing, docUrl: `https://docs.test/${existing}`, folderId, created: false }
      const id = `doc${h.driveDocs.size + 1}`
      h.driveDocs.set(key, id)
      return { docId: id, docUrl: `https://docs.test/${id}`, folderId, created: true }
    },
  }
})

import { GET as settingGET, PUT as settingPUT, POST as settingPOST, DELETE as settingDELETE } from '@/app/api/ecclesia/[name]/announcements-doc/route'
import { GET as connectGET } from '@/app/api/ecclesia/[name]/announcements-doc/connect/route'
import { GET as callbackGET } from '@/app/api/auth/[...nextauth]/route'
import { GET as cronGET } from '@/app/api/cron/sunday-announcements/route'
import { announcementsDocRepository, announcementsDocPk } from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { runSundayJob } from '@/utils/announcements/run'
import { openToken, sealToken, signState, verifyState, newConnectState, CONNECT_COOKIE } from '@/utils/announcements/drive-secrets'
import { NextRequest } from 'next/server'

process.env.AUTH_SECRET = 'test-auth-secret-placeholder'
process.env.EMAIL_SENDER_SECRET = 'cron-secret-placeholder'

const HOME = 'Home Test Ecclesia'
const ORIGIN = 'https://site.example.test'
const params = (name: string) => ({ params: Promise.resolve({ name: encodeURIComponent(name) }) })
const req = (url: string, init: RequestInit & { cookie?: string } = {}) => {
  const headers = new Headers(init.headers)
  if (init.cookie) headers.set('cookie', init.cookie)
  return new NextRequest(url, { ...init, headers } as any)
}
const settingsItem = (e = HOME) => h.items.get(k(announcementsDocPk(e), 'SETTINGS'))

/** The whole Connect round trip; returns the final redirect. */
async function connect(ecclesia = HOME) {
  const start = await connectGET(req(`${ORIGIN}/api/ecclesia/x/announcements-doc/connect`), params(ecclesia))
  expect(start.status).toBe(307)
  const google = new URL(start.headers.get('location')!)
  const state = google.searchParams.get('state')!
  const nonce = start.cookies.get(CONNECT_COOKIE)!.value
  return callbackGET(req(`${ORIGIN}/api/auth/callback/google?code=abc&state=${encodeURIComponent(state)}`, { cookie: `${CONNECT_COOKIE}=${nonce}` }))
}
const outcome = (res: Response) => new URL(res.headers.get('location')!).searchParams.get('announcements')

beforeEach(() => {
  h.items.clear()
  h.built.length = 0
  h.driveDocs.clear()
  h.revoked.length = 0
  h.emails.length = 0
  h.driveFail = null
  h.canEdit = true
  h.session = { user: { email: 'rb@example.test', role: 'member' } }
})

describe('who may see and change it', () => {
  it('signed out or guest → 404; a member who can’t edit → "Permission denied"', async () => {
    h.session = null
    expect((await settingGET(req(ORIGIN), params(HOME))).status).toBe(404)
    expect((await connectGET(req(ORIGIN), params(HOME))).status).toBe(404)
    h.session = { user: { email: 'guest@example.test', role: 'guest' } }
    expect((await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME))).status).toBe(404)
    h.session = { user: { email: 'member@example.test', role: 'member' } }
    h.canEdit = false
    for (const res of [
      await settingGET(req(ORIGIN), params(HOME)),
      await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME)),
      await settingDELETE(req(ORIGIN, { method: 'DELETE' }), params(HOME)),
      await connectGET(req(ORIGIN), params(HOME)),
    ]) {
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Permission denied' })
    }
  })

  it('an unknown ecclesia → 404', async () => {
    expect((await settingGET(req(ORIGIN), params('Nowhere'))).status).toBe(404)
  })
})

describe('connecting Google Drive', () => {
  it('sends the person to Google with this site’s callback and a signed state', async () => {
    const res = await connectGET(req(`${ORIGIN}/x`), params(HOME))
    const url = new URL(res.headers.get('location')!)
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`)
    const state = verifyState(url.searchParams.get('state'))
    expect(state).toMatchObject({ ecclesia: HOME, email: 'rb@example.test' })
    expect(res.cookies.get(CONNECT_COOKIE)?.value).toBe(state!.nonce)
  })

  it('connects, stores the permission ENCRYPTED, and makes this Sunday’s doc straight away', async () => {
    const res = await connect()
    expect(outcome(res)).toBe('connected')
    const item = settingsItem()
    expect(item.drive).toMatchObject({ googleEmail: 'drive-owner@example.test', connectedBy: 'rb@example.test' })
    expect(JSON.stringify(item)).not.toContain('refresh-token-placeholder')
    expect(openToken(item.drive.tokenSealed)).toBe('refresh-token-placeholder')
    expect(item.gsi4pk).toBe('ANNOUNCEMENTS_DRIVE')
    expect(item.folderId).toBe('folder-Announcements')
    expect(h.built).toHaveLength(1)

    const view = await (await settingGET(req(ORIGIN), params(HOME))).json()
    expect(view).toMatchObject({ connected: true, googleEmail: 'drive-owner@example.test', needsReconnect: false })
    expect(JSON.stringify(view)).not.toContain('tokenSealed')
    expect(view.lastRun).toMatchObject({ ok: true, created: true })
  })

  it('refuses a forged, expired, other-browser or other-person callback', async () => {
    const good = newConnectState(HOME, 'rb@example.test')
    const cb = (state: string, cookie?: string) =>
      callbackGET(req(`${ORIGIN}/api/auth/callback/google?code=abc&state=${encodeURIComponent(state)}`, cookie ? { cookie } : {}))

    // A forged or expired state isn't a Connect return at all: sign-in gets it, and nothing is saved.
    expect(await (await cb('forged.state', `${CONNECT_COOKIE}=${good.nonce}`)).text()).toBe('nextauth sign-in')
    expect(await (await cb(signState({ ...good, exp: Date.now() - 1 }), `${CONNECT_COOKIE}=${good.nonce}`)).text()).toBe('nextauth sign-in')
    expect(outcome(await cb(signState(good)))).toBe('expired') // no cookie: another browser
    h.session = { user: { email: 'someone-else@example.test', role: 'member' } }
    expect(outcome(await cb(signState(good), `${CONNECT_COOKIE}=${good.nonce}`))).toBe('expired')
    h.session = { user: { email: 'rb@example.test', role: 'member' } }
    h.canEdit = false
    expect(outcome(await cb(signState(good), `${CONNECT_COOKIE}=${good.nonce}`))).toBe('denied')
    expect(settingsItem()).toBeUndefined()
  })

  it('an ordinary Google sign-in still goes to sign-in, untouched', async () => {
    const res = await callbackGET(req(`${ORIGIN}/api/auth/callback/google?code=abc&state=nextauth-own-state`))
    expect(await res.text()).toBe('nextauth sign-in')
    const forged = await callbackGET(req(`${ORIGIN}/api/auth/callback/google?code=abc&state=${encodeURIComponent('e30.bad-signature')}`))
    expect(await forged.text()).toBe('nextauth sign-in')
    expect(settingsItem()).toBeUndefined()
  })

  it('cancelled on Google’s screen → nothing saved', async () => {
    const s = newConnectState(HOME, 'rb@example.test')
    const res = await callbackGET(
      req(`${ORIGIN}/api/auth/callback/google?error=access_denied&state=${encodeURIComponent(signState(s))}`, { cookie: `${CONNECT_COOKIE}=${s.nonce}` })
    )
    expect(outcome(res)).toBe('cancelled')
    expect(settingsItem()).toBeUndefined()
  })
})

describe('making the doc', () => {
  it('"Make this Sunday’s doc now" never makes two', async () => {
    await connect()
    const again = await (await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME))).json()
    expect(again.result).toMatchObject({ ok: true, created: false })
    expect(h.driveDocs.size).toBe(1)
  })

  it('not connected → says so, makes nothing', async () => {
    const res = await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME))
    expect(res.status).toBe(409)
    expect((await res.json()).result.ok).toBe(false)
    expect(h.built).toHaveLength(0)
  })

  it('Google refuses → the card says connect again, and ONE email goes to whoever connected', async () => {
    await connect()
    h.driveFail = 'disconnected'
    await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME))
    await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME))
    const view = await (await settingGET(req(ORIGIN), params(HOME))).json()
    expect(view.needsReconnect).toBe(true)
    expect(view.lastRun.ok).toBe(false)
    expect(h.emails).toEqual([{ to: 'rb@example.test', subject: expect.stringContaining('connect Google Drive again') }])

    // Connecting again clears it.
    h.driveFail = null
    await connect()
    expect((await (await settingGET(req(ORIGIN), params(HOME))).json()).needsReconnect).toBe(false)
  })

  it('a renamed folder means a new folder next time', async () => {
    await connect()
    await settingPUT(req(ORIGIN, { method: 'PUT', body: JSON.stringify({ folderName: 'Renamed' }) }), params(HOME))
    expect(settingsItem().folderId).toBeUndefined()
    await settingPOST(req(ORIGIN, { method: 'POST' }), params(HOME))
    expect(settingsItem().folderId).toBe('folder-Renamed')
  })
})

describe('disconnecting', () => {
  it('forgets the permission, tells Google, and the Sunday job skips it', async () => {
    await connect()
    const res = await settingDELETE(req(ORIGIN, { method: 'DELETE' }), params(HOME))
    expect((await res.json()).connected).toBe(false)
    expect(h.revoked).toEqual(['refresh-token-placeholder'])
    expect(settingsItem().drive).toBeUndefined()
    expect(settingsItem().gsi4pk).toBeUndefined()
    expect(await announcementsDocRepository.listConnected()).toEqual([])
  })
})

describe('the Sunday job', () => {
  it('needs the cron secret', async () => {
    expect((await cronGET(req(`${ORIGIN}/api/cron/sunday-announcements`))).status).toBe(401)
    const ok = await cronGET(req(`${ORIGIN}/api/cron/sunday-announcements`, { headers: { authorization: 'Bearer cron-secret-placeholder' } }))
    expect(ok.status).toBe(200)
  })

  it('only at 6am Toronto on a Sunday, for every connected ecclesia, each in its own Drive', async () => {
    await connect(HOME)
    await connect('Other Test Ecclesia')
    h.built.length = 0

    expect((await runSundayJob(new Date('2026-12-13T10:00:00Z'))).ran).toBe(false) // 5am EST
    expect((await runSundayJob(new Date('2026-12-14T11:00:00Z'))).ran).toBe(false) // Monday
    const out = await runSundayJob(new Date('2026-12-13T11:00:00Z')) // 6am EST
    expect(out.ran).toBe(true)
    expect(out.results.map((r) => [r.ecclesia, r.sunday, r.ok])).toEqual([
      [HOME, '2026-12-13', true],
      ['Other Test Ecclesia', '2026-12-13', true],
    ])
    // Summer: 10:00 UTC is 6am.
    expect((await runSundayJob(new Date('2026-07-05T10:00:00Z'))).ran).toBe(true)
  })
})

describe('secrets', () => {
  it('a sealed token opens only untouched and under the same secret', () => {
    const sealed = sealToken('abc')
    expect(sealed).not.toContain('abc')
    expect(openToken(sealed)).toBe('abc')
    expect(openToken(sealed.slice(0, -2) + 'xx')).toBeNull()
    expect(openToken(sealed, { AUTH_SECRET: 'another-secret' })).toBeNull()
    expect(openToken(undefined)).toBeNull()
  })
})
