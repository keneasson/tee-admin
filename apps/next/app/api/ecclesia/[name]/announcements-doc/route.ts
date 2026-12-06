import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { siteUrl } from '@my/app/config/tenants'
import { getEcclesiaByName } from '@/utils/dynamodb/locations'
import { checkEcclesiaEditPermission } from '@/utils/ecclesia-permissions'
import {
  announcementsDocRepository,
  type AnnouncementsDocSettings,
} from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import {
  cleanFolderName,
  defaultFolderName,
  folderIdFromLink,
  hashAnnouncementsKey,
  newAnnouncementsKey,
} from '@/utils/announcements/settings'
import { appsScriptSource } from '@/utils/announcements/apps-script'

/**
 * The Sunday announcements doc setting of one ecclesia (#376).
 *
 *   GET   → where the doc goes, whether a key exists, the script to paste
 *   PUT   { folderName, folderLink? } → where the doc goes
 *   POST  → a new key (shown ONCE, in the response); the old key stops working
 *
 * Who: anyone who can edit the ecclesia (owner/admin, or its RB / Rep).
 * Signed-out, guests → 404; other members → "Permission denied".
 */

type Params = { params: Promise<{ name: string }> }

const noStore = { 'Cache-Control': 'no-store' }
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore })
const denied = () => NextResponse.json({ error: 'Permission denied' }, { status: 403, headers: noStore })

async function gate(params: Params['params']): Promise<
  { ok: true; ecclesia: string; email: string } | { ok: false; res: NextResponse }
> {
  const session = await auth()
  const email = session?.user?.email
  const role = ((session?.user as any)?.role as string) || ROLES.GUEST
  if (!email || role === ROLES.GUEST || role === ROLES.DECEASED) return { ok: false, res: notFound() }

  const { name } = await params
  const record = await getEcclesiaByName(decodeURIComponent(name))
  if (!record) return { ok: false, res: notFound() }
  if (!(await checkEcclesiaEditPermission(email, role, record.name))) return { ok: false, res: denied() }
  return { ok: true, ecclesia: record.name, email }
}

function view(ecclesia: string, settings: AnnouncementsDocSettings | null, key?: string) {
  return {
    ecclesia,
    folderName: settings?.folderName ?? defaultFolderName(ecclesia),
    folderId: settings?.folderId ?? null,
    hasKey: Boolean(settings?.keyHash),
    keyCreatedAt: settings?.keyCreatedAt ?? null,
    script: appsScriptSource({ siteUrl: siteUrl(), ecclesia, ...(key ? { key } : {}) }),
    ...(key ? { key } : {}),
  }
}

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const g = await gate(params)
    if (!g.ok) return g.res
    const settings = await announcementsDocRepository.getSettings(g.ecclesia)
    return NextResponse.json(view(g.ecclesia, settings), { headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] GET failed:', err)
    return NextResponse.json({ error: 'Could not load the setting.' }, { status: 500, headers: noStore })
  }
}

export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const g = await gate(params)
    if (!g.ok) return g.res
    const body = await request.json().catch(() => ({}))
    const folderName = cleanFolderName(body?.folderName)
    if (!folderName) {
      return NextResponse.json({ error: 'Give the folder a name.' }, { status: 400, headers: noStore })
    }
    const link = typeof body?.folderLink === 'string' ? body.folderLink.trim() : ''
    const folderId = link ? folderIdFromLink(link) : null
    if (link && !folderId) {
      return NextResponse.json(
        { error: 'That doesn’t look like a Google Drive folder link.' },
        { status: 400, headers: noStore }
      )
    }
    const saved = await announcementsDocRepository.saveFolder(
      g.ecclesia,
      { folderName, ...(folderId ? { folderId } : {}) },
      g.email
    )
    return NextResponse.json(view(g.ecclesia, saved), { headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] PUT failed:', err)
    return NextResponse.json({ error: 'Could not save the setting.' }, { status: 500, headers: noStore })
  }
}

export async function POST(_request: NextRequest, { params }: Params) {
  try {
    const g = await gate(params)
    if (!g.ok) return g.res
    const key = newAnnouncementsKey()
    const saved = await announcementsDocRepository.replaceKey(
      g.ecclesia,
      hashAnnouncementsKey(key),
      g.email,
      defaultFolderName(g.ecclesia)
    )
    return NextResponse.json(view(g.ecclesia, saved, key), { headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] POST failed:', err)
    return NextResponse.json({ error: 'Could not make a key.' }, { status: 500, headers: noStore })
  }
}
