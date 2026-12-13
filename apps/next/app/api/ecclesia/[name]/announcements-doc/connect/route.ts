import { NextRequest, NextResponse } from 'next/server'
import { driveConsentUrl, CALLBACK_PATH } from '@/utils/announcements/drive'
import { CONNECT_COOKIE, newConnectState, signState } from '@/utils/announcements/drive-secrets'
import { gateEcclesiaEdit } from '@/utils/announcements/gate'

/**
 * GET /api/ecclesia/{name}/announcements-doc/connect → Google's permission screen (#376).
 *
 * The state is signed and names the ecclesia and the person; a matching nonce
 * is set as a cookie on this browser, so the callback only finishes a
 * connection started here, by the same person.
 */

type Params = { params: Promise<{ name: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  const g = await gateEcclesiaEdit(params)
  if (!g.ok) return g.res
  const state = newConnectState(g.ecclesia, g.email)
  const res = NextResponse.redirect(driveConsentUrl(request.nextUrl.origin, signState(state)))
  res.cookies.set(CONNECT_COOKIE, state.nonce, {
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    sameSite: 'lax', // sent on Google's top-level redirect back
    path: CALLBACK_PATH,
    maxAge: 10 * 60,
  })
  return res
}
