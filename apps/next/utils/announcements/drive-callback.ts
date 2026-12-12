import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { checkEcclesiaEditPermission } from '@/utils/ecclesia-permissions'
import { announcementsDocRepository } from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { exchangeCode, DriveDisconnectedError, CALLBACK_PATH } from './drive'
import { CONNECT_COOKIE, sealToken, verifyState } from './drive-secrets'
import { defaultFolderName } from './settings'
import { makeSundayDoc, thisSunday } from './run'

/**
 * Google sends the person back here after Connect (#376).
 *
 * The return address is the sign-in callback, `/api/auth/callback/google`,
 * which Google already accepts on every site tee-admin runs on, so connecting
 * needs no extra setup in Google Cloud. That route hands a request here ONLY
 * when its `state` carries this app's signed Connect state (see
 * `isDriveConnectCallback`); every sign-in goes to NextAuth exactly as before.
 *
 * Finishes the connection only when: the state's signature is good and fresh,
 * this browser holds its nonce, the signed-in person is the one who started it,
 * and they can still edit that ecclesia. Then the permission is saved
 * (encrypted) and this Sunday's doc is made straight away, so the person sees
 * it work. Always ends back on the ecclesia page with a short outcome.
 */

function back(origin: string, ecclesia: string | null, outcome: string) {
  const page = ecclesia ? `/directory/ecclesias/${encodeURIComponent(ecclesia)}` : '/'
  const res = NextResponse.redirect(`${origin}${page}?announcements=${outcome}#announcements-doc`)
  res.cookies.set(CONNECT_COOKIE, '', { path: CALLBACK_PATH, maxAge: 0 })
  return res
}

/** Is this sign-in callback really a Drive Connect return? Only a validly signed, unexpired state says yes. */
export function isDriveConnectCallback(request: NextRequest): boolean {
  return verifyState(request.nextUrl.searchParams.get('state')) !== null
}

export async function handleDriveCallback(request: NextRequest) {
  const origin = request.nextUrl.origin
  const sp = request.nextUrl.searchParams
  const state = verifyState(sp.get('state'))
  if (!state) return back(origin, null, 'expired')
  const nonce = request.cookies.get(CONNECT_COOKIE)?.value
  if (!nonce || nonce !== state.nonce) return back(origin, state.ecclesia, 'expired')
  if (sp.get('error')) return back(origin, state.ecclesia, 'cancelled')

  const session = await auth()
  const email = session?.user?.email
  const role = ((session?.user as any)?.role as string) || ROLES.GUEST
  if (!email || email.toLowerCase() !== state.email.toLowerCase()) return back(origin, state.ecclesia, 'expired')
  if (!(await checkEcclesiaEditPermission(email, role, state.ecclesia))) return back(origin, state.ecclesia, 'denied')

  const code = sp.get('code')
  if (!code) return back(origin, state.ecclesia, 'failed')
  try {
    const { refreshToken, googleEmail } = await exchangeCode(origin, code)
    await announcementsDocRepository.connect(
      state.ecclesia,
      { googleEmail, connectedBy: email, connectedAt: new Date().toISOString(), tokenSealed: sealToken(refreshToken) },
      defaultFolderName(state.ecclesia)
    )
  } catch (err) {
    console.error('[announcements-drive] connect failed:', err)
    return back(origin, state.ecclesia, err instanceof DriveDisconnectedError ? 'no-drive' : 'failed')
  }

  const first = await makeSundayDoc(state.ecclesia, thisSunday()).catch(() => null)
  return back(origin, state.ecclesia, first?.ok ? 'connected' : 'connected-no-doc')
}
