import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * The Drive side of the Sunday announcements doc (#376), with Google stubbed:
 * the folder is reused while it exists, a doc already there is never made
 * again, and a refused permission becomes "connect again".
 */

const g = vi.hoisted(() => ({
  folders: new Map<string, { trashed: boolean }>(),
  docs: [] as Array<{ id: string; name: string; parent: string; body: string }>,
  calls: [] as string[],
  failWith: null as any,
  scopes: { generated: [] as string[] },
}))

vi.mock('googleapis', () => {
  class OAuth2 {
    constructor(public id?: string, public secret?: string, public redirect?: string) {}
    setCredentials() {}
    generateAuthUrl(o: any) {
      g.scopes.generated = o.scope
      return `https://accounts.google.test/auth?redirect_uri=${encodeURIComponent(this.redirect || '')}&access_type=${o.access_type}`
    }
  }
  const files = {
    get: async ({ fileId }: any) => {
      if (g.failWith) throw g.failWith
      const f = g.folders.get(fileId)
      if (!f) throw Object.assign(new Error('File not found'), { code: 404 })
      return { data: { id: fileId, trashed: f.trashed } }
    },
    list: async ({ q }: any) => {
      if (g.failWith) throw g.failWith
      const name = /name = '(.*?)' and/.exec(q)![1].replace(/\\'/g, "'")
      const parent = /and '(.*?)' in parents/.exec(q)![1]
      return { data: { files: g.docs.filter((d) => d.name === name && d.parent === parent).map((d) => ({ id: d.id })) } }
    },
    create: async ({ requestBody, media }: any) => {
      if (g.failWith) throw g.failWith
      if (requestBody.mimeType === 'application/vnd.google-apps.folder') {
        const id = `folder${g.folders.size + 1}`
        g.folders.set(id, { trashed: false })
        g.calls.push(`folder:${requestBody.name}`)
        return { data: { id } }
      }
      const id = `doc${g.docs.length + 1}`
      g.docs.push({ id, name: requestBody.name, parent: requestBody.parents[0], body: media.body })
      g.calls.push(`doc:${requestBody.name}`)
      return { data: { id } }
    },
  }
  return { google: { auth: { OAuth2 }, drive: () => ({ files }) } }
})

import { createDocInDrive, driveConsentUrl, DriveDisconnectedError, DRIVE_SCOPES } from '@/utils/announcements/drive'

process.env.GOOGLE_CLIENT_ID = 'client-id-placeholder'
process.env.GOOGLE_CLIENT_SECRET = 'client-secret-placeholder'

const doc = (over: Partial<{ title: string; folderId: string; folderName: string }> = {}) => ({
  title: 'Announcements, Dec 13, 2026',
  html: '<p>x</p>',
  folderName: 'TEE announcements',
  ...over,
})

beforeEach(() => {
  g.folders.clear()
  g.docs.length = 0
  g.calls.length = 0
  g.failWith = null
})

describe('Drive', () => {
  it('asks only for the files tee-admin makes, offline, with this site’s callback', () => {
    const url = driveConsentUrl('https://site.example.test/', 'state')
    expect(DRIVE_SCOPES).toEqual(['https://www.googleapis.com/auth/drive.file', 'openid', 'email'])
    expect(g.scopes.generated).toEqual(DRIVE_SCOPES)
    expect(url).toContain(encodeURIComponent('https://site.example.test/api/announcements/drive/callback'))
    expect(url).toContain('access_type=offline')
  })

  it('first time: makes the folder, then the doc in it', async () => {
    const r = await createDocInDrive('t', doc())
    expect(r).toMatchObject({ folderId: 'folder1', created: true })
    expect(g.calls).toEqual(['folder:TEE announcements', 'doc:Announcements, Dec 13, 2026'])
  })

  it('reuses the folder, and leaves a doc that is already there alone', async () => {
    const first = await createDocInDrive('t', doc())
    const again = await createDocInDrive('t', doc({ folderId: first.folderId }))
    expect(again).toMatchObject({ folderId: first.folderId, created: false, docId: first.docId })
    expect(g.docs).toHaveLength(1)
  })

  it('a folder that was deleted or trashed: a new one', async () => {
    const first = await createDocInDrive('t', doc())
    g.folders.get(first.folderId)!.trashed = true
    const next = await createDocInDrive('t', doc({ folderId: first.folderId, title: 'Announcements, Dec 20, 2026' }))
    expect(next.folderId).not.toBe(first.folderId)
    expect((await createDocInDrive('t', doc({ folderId: 'gone', title: 'Announcements, Dec 27, 2026' }))).created).toBe(true)
  })

  it('a refused permission → DriveDisconnectedError; other failures pass through', async () => {
    g.failWith = Object.assign(new Error('invalid_grant'), { response: { status: 400, data: { error: 'invalid_grant' } } })
    await expect(createDocInDrive('t', doc())).rejects.toBeInstanceOf(DriveDisconnectedError)
    g.failWith = Object.assign(new Error('Backend Error'), { code: 500 })
    await expect(createDocInDrive('t', doc())).rejects.not.toBeInstanceOf(DriveDisconnectedError)
  })

  it('a title with a quote can’t break the search', async () => {
    await createDocInDrive('t', doc({ title: "Announcements, it's" }))
    expect((await createDocInDrive('t', doc({ title: "Announcements, it's", folderId: 'folder1' }))).created).toBe(false)
  })
})
