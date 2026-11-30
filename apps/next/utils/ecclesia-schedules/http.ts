import { NextResponse } from 'next/server'
import type { PersonRecord } from '@my/app/provider/dynamodb/types'
import { requireAssurance } from '../auth-trust'
import { personForSessionEmail } from '../session-person'
import { canManageEcclesiaSchedules } from '../ecclesia-schedule-permissions'
import { withOfficeDesignations } from '../office-designations'
import { hideFromSignedOut, isMemberOrHigher, notFound, permissionDenied } from '../access-denied'

export const noStore = { 'Cache-Control': 'private, no-store' }

/** A signed-in member who isn't allowed: a plain 403 that names no role. */
export const forbidden = permissionDenied

export const badRequest = (error: string, code = 'INVALID_INPUT', extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, code, ...extra }, { status: 400, headers: noStore })

/**
 * The signed-in manager behind a schedule-registry request, and the ecclesia
 * they act for: their own, unless they are the owner and `?ecclesia=` names
 * another. Gated by `canManageEcclesiaSchedules` (owner, or RB / Rep of that
 * ecclesia) — every `/api/ecclesia-schedules` route goes through here.
 */
export async function scheduleManagerContext(request: Request): Promise<
  | { ok: true; person: PersonRecord; role: string | null; ecclesia: string; email: string }
  | { ok: false; response: NextResponse }
> {
  const gate = await requireAssurance('authenticated')
  if (!gate.ok) return { ok: false, response: hideFromSignedOut(gate.response) }
  const found = await personForSessionEmail(gate.ctx.email)
  // Denials name no role (access-denied.ts): no record or a guest → 404.
  if (!found) return { ok: false, response: notFound() }
  const person = await withOfficeDesignations(found)
  const sessionRole = (gate.ctx.session?.user as { role?: string } | undefined)?.role ?? null
  const role = person.role ?? sessionRole
  if (!isMemberOrHigher(role)) return { ok: false, response: notFound() }
  const ecclesia = new URL(request.url).searchParams.get('ecclesia')?.trim() || person.ecclesia || ''
  if (!canManageEcclesiaSchedules(person, role, ecclesia)) return { ok: false, response: forbidden() }
  return { ok: true, person, role, ecclesia, email: gate.ctx.email ?? "" }
}

export async function readJson(request: Request): Promise<Record<string, any> | null> {
  try {
    const body = await request.json()
    return body && typeof body === 'object' ? body : null
  } catch {
    return null
  }
}
