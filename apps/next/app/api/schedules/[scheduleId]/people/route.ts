import { NextResponse } from 'next/server'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { searchPeopleByNamePrefix } from '@my/app/provider/dynamodb/people-index/reader'
import { createVisitorPerson } from '@my/app/provider/dynamodb/repositories/visitor-person'
import { scheduleEditorContext } from '@/utils/schedule-editor/context'
import { resolvePersonName } from '@/utils/schedule-editor/people'
import { badRequest, noStore, readJson } from '@/utils/ecclesia-schedules/http'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * People for the schedule editor's person cells (same gate as the grid).
 *
 *   GET  ?q=…                              → { candidates: [{ personId, displayName, ecclesia? }] }
 *   POST { action: 'resolve', name }       → NameResolution (matched / ambiguous / typo / none)
 *   POST { action: 'visitor', firstName, lastName, ecclesia, email? }
 *                                          → { personId, displayName }   (a visiting brother's record,
 *                                            created by the one `createVisitorPerson` path)
 */
export async function GET(request: Request, { params }: { params: Promise<{ scheduleId: string }> }) {
  const { scheduleId } = await params
  const ctx = await scheduleEditorContext(request, scheduleId)
  if (!ctx.ok) return ctx.response
  const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, 80)
  if (q.length < 2) return NextResponse.json({ candidates: [] }, { headers: noStore })
  const found = (await searchPeopleByNamePrefix(q, 15)).filter((m) => m.role !== ROLES.SUSPICIOUS && m.role !== ROLES.DECEASED)
  return NextResponse.json(
    { candidates: found.map((m) => ({ personId: m.personId, displayName: m.displayName, ...(m.ecclesia ? { ecclesia: m.ecclesia } : {}) })) },
    { headers: noStore }
  )
}

export async function POST(request: Request, { params }: { params: Promise<{ scheduleId: string }> }) {
  const { scheduleId } = await params
  const ctx = await scheduleEditorContext(request, scheduleId)
  if (!ctx.ok) return ctx.response
  const body = await readJson(request)
  if (!body) return badRequest('Invalid JSON body')

  if (body.action === 'resolve') {
    if (typeof body.name !== 'string') return badRequest('name is required.')
    return NextResponse.json(await resolvePersonName(body.name), { headers: noStore })
  }
  if (body.action === 'visitor') {
    const firstName = String(body.firstName ?? '').trim()
    const lastName = String(body.lastName ?? '').trim()
    const ecclesia = String(body.ecclesia ?? '').trim()
    const email = body.email ? String(body.email).trim().toLowerCase() : undefined
    if (!firstName || !lastName || !ecclesia) return badRequest('First name, last name and ecclesia are required.')
    if (email && !EMAIL_RE.test(email)) return badRequest('That email address does not look right.')
    const person = await createVisitorPerson({
      firstName,
      lastName,
      ecclesia,
      ...(email ? { email } : {}),
      source: 'schedule-editor',
      sourceRef: `${ctx.ecclesia}:${scheduleId}`,
      createdByPersonId: ctx.person.personId,
    })
    return NextResponse.json({ personId: person.personId, displayName: `${firstName} ${lastName}` }, { headers: noStore })
  }
  return badRequest('Unknown action.')
}
