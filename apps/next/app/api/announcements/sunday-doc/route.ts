import { NextResponse } from 'next/server'
import { announcementsDocRepository } from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { hashAnnouncementsKey, looksLikeAnnouncementsKey } from '@/utils/announcements/settings'
import { comingSunday, isIsoDate, isSunday } from '@/utils/announcements/sunday-doc'
import { buildSundayDocFor } from '@/utils/announcements/sunday-doc-data'

/**
 * GET /api/announcements/sunday-doc[?sunday=YYYY-MM-DD]
 * Authorization: Bearer {the ecclesia's announcements key}
 *
 * Called by the Apps Script in an editor's Google account (#376). The key
 * decides the ecclesia: the answer is ONLY that ecclesia's announcements and
 * folder. Without `sunday`, the coming Sunday in Toronto (today on a Sunday).
 *
 * 401 no key · 404 a key that isn't one (never says which part was wrong) ·
 * 400 a `sunday` that isn't a Sunday. Read-only.
 */

export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }

function torontoToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export async function GET(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  if (!match) {
    return NextResponse.json({ error: 'A key is required.' }, { status: 401, headers: noStore })
  }
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore })
  if (!looksLikeAnnouncementsKey(match[1])) return notFound()

  const settings = await announcementsDocRepository.ecclesiaForKeyHash(hashAnnouncementsKey(match[1]))
  if (!settings) return notFound()

  const asked = new URL(request.url).searchParams.get('sunday')
  if (asked !== null && !(isIsoDate(asked) && isSunday(asked))) {
    return NextResponse.json({ error: 'sunday must be a Sunday, as YYYY-MM-DD.' }, { status: 400, headers: noStore })
  }
  const sunday = asked ?? comingSunday(torontoToday())

  try {
    const doc = await buildSundayDocFor(settings.ecclesia, sunday)
    return NextResponse.json(
      {
        ecclesia: settings.ecclesia,
        title: doc.title,
        sunday: doc.sunday,
        folderName: settings.folderName,
        ...(settings.folderId ? { folderId: settings.folderId } : {}),
        paragraphs: doc.paragraphs,
      },
      { headers: noStore }
    )
  } catch (err) {
    console.error('[sunday-doc] could not build the announcements:', err)
    return NextResponse.json({ error: 'Could not build the announcements.' }, { status: 500, headers: noStore })
  }
}
