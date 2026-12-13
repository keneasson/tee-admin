import { NextRequest, NextResponse } from 'next/server'
import {
  announcementsDocRepository,
  type AnnouncementsDocSettings,
} from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { cleanFolderName, defaultFolderName } from '@/utils/announcements/settings'
import { folderUrl, revokeToken } from '@/utils/announcements/drive'
import { openToken } from '@/utils/announcements/drive-secrets'
import { makeSundayDoc, thisSunday } from '@/utils/announcements/run'
import { gateEcclesiaEdit, noStore } from '@/utils/announcements/gate'

/**
 * The Sunday announcements doc of one ecclesia (#376).
 *
 *   GET     → the folder, whether a Google Drive is connected (and whose), the last run
 *   PUT     { folderName } → the folder the docs go in
 *   POST    → make this Sunday's doc now
 *   DELETE  → disconnect Google Drive (and tell Google to forget the permission)
 *
 * Connecting is `GET ./connect` (a redirect to Google). The saved permission
 * itself never leaves the server.
 *
 * Who: anyone who can edit the ecclesia (owner/admin, or its RB / Rep).
 * Signed-out, guests → 404; other members → "Permission denied".
 */

type Params = { params: Promise<{ name: string }> }

function view(ecclesia: string, s: AnnouncementsDocSettings | null) {
  return {
    ecclesia,
    folderName: s?.folderName ?? defaultFolderName(ecclesia),
    folderUrl: s?.folderId ? folderUrl(s.folderId) : null,
    connected: Boolean(s?.drive),
    googleEmail: s?.drive?.googleEmail || null,
    connectedBy: s?.drive?.connectedBy || null,
    connectedAt: s?.drive?.connectedAt || null,
    needsReconnect: Boolean(s?.drive?.needsReconnect),
    lastRun: s?.lastRun ?? null,
    nextSunday: thisSunday(),
  }
}

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const g = await gateEcclesiaEdit(params)
    if (!g.ok) return g.res
    return NextResponse.json(view(g.ecclesia, await announcementsDocRepository.getSettings(g.ecclesia)), { headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] GET failed:', err)
    return NextResponse.json({ error: 'Could not load the setting.' }, { status: 500, headers: noStore })
  }
}

export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const g = await gateEcclesiaEdit(params)
    if (!g.ok) return g.res
    const body = await request.json().catch(() => ({}))
    const folderName = cleanFolderName(body?.folderName)
    if (!folderName) return NextResponse.json({ error: 'Give the folder a name.' }, { status: 400, headers: noStore })
    const saved = await announcementsDocRepository.saveFolderName(g.ecclesia, folderName, g.email, defaultFolderName(g.ecclesia))
    return NextResponse.json(view(g.ecclesia, saved), { headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] PUT failed:', err)
    return NextResponse.json({ error: 'Could not save the setting.' }, { status: 500, headers: noStore })
  }
}

export async function POST(_request: NextRequest, { params }: Params) {
  try {
    const g = await gateEcclesiaEdit(params)
    if (!g.ok) return g.res
    const result = await makeSundayDoc(g.ecclesia, thisSunday())
    const settings = await announcementsDocRepository.getSettings(g.ecclesia)
    return NextResponse.json({ ...view(g.ecclesia, settings), result }, { status: result.ok ? 200 : 409, headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] POST failed:', err)
    return NextResponse.json({ error: 'The doc couldn’t be made. Please try again.' }, { status: 500, headers: noStore })
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const g = await gateEcclesiaEdit(params)
    if (!g.ok) return g.res
    const was = await announcementsDocRepository.disconnect(g.ecclesia, g.email)
    const token = openToken(was?.tokenSealed)
    if (token) await revokeToken(token)
    return NextResponse.json(view(g.ecclesia, await announcementsDocRepository.getSettings(g.ecclesia)), { headers: noStore })
  } catch (err) {
    console.error('[announcements-doc] DELETE failed:', err)
    return NextResponse.json({ error: 'Could not disconnect. Please try again.' }, { status: 500, headers: noStore })
  }
}
