import { NextResponse } from 'next/server'
import { ROLES } from '@my/app/provider/auth/auth-roles'

/**
 * Denials never say who WOULD be allowed (owner, 2026-11-29): naming the role
 * or office that grants access tells an attacker exactly what to obtain.
 *
 *  - a signed-in member (or higher) without access → 403 "Permission denied."
 *  - a guest, a signed-out visitor, or an account with no directory record →
 *    404 "Not found", so the feature's existence isn't revealed either.
 */
const noStore = { 'Cache-Control': 'private, no-store' }

export const PERMISSION_DENIED = 'Permission denied.'

export const permissionDenied = () =>
  NextResponse.json({ error: PERMISSION_DENIED, code: 'FORBIDDEN' }, { status: 403, headers: noStore })

export const notFound = () =>
  NextResponse.json({ error: 'Not found', code: 'NOT_FOUND' }, { status: 404, headers: noStore })

const MEMBER_OR_HIGHER = new Set<string>([ROLES.MEMBER, ROLES.REP, ROLES.RECORDER, ROLES.ADMIN, ROLES.OWNER])

/** Members and up get a plain 403; everyone else a 404. */
export const isMemberOrHigher = (role: string | null | undefined): boolean => !!role && MEMBER_OR_HIGHER.has(role)

/**
 * Map a failed sign-in check onto the rule: signed out (401) → 404. A signed-in
 * reader who must confirm it's them (step-up) keeps that response: it names no
 * role and they need it to continue.
 */
export function hideFromSignedOut(response: NextResponse): NextResponse {
  return response.status === 401 ? notFound() : response
}
