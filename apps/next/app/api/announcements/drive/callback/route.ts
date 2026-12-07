import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { checkEcclesiaEditPermission } from '@/utils/ecclesia-permissions'
import { announcementsDocRepository } from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { exchangeCode, DriveDisconnectedError, CALLBACK_PATH } from '@/utils/announcements/drive'
import { CONNECT_COOKIE, sealToken, verifyState } from '@/utils/announcements/drive-secrets'
import { defaultFolderName } from '@/utils/announcements/settings'
import { makeSundayDoc, thisSunday } from '@/utils/announcements/run'

/**
 * GET /api/announcements/drive/callback — Google sends the person back here (#376).
 *
 * Finishes the connection only when: the state's signature is good and fresh,
 * this browser holds its nonce, the signed-in person is the one who started it,
 * and they can still edit that ecclesia. Then the permission is saved
 * (encrypted) and this Sunday's doc is made straight away, so the person sees
 * it work. Always ends back on the ecclesia page with a short outcome.
 */

export const dynamic = 'force-dynamic'

function back(origin: string, ecclesia: string | null, outcome: string) {
  const page = ecclesia ? `/directory/ecclesias/${encodeURIComponent(ecclesia)}` : '/'
  const res = NextResponse.redirect(`${origin}${page}?announcements=${outcome}#announcements-doc`)
  res.cookies.set(CONNECT_COOKIE, '', { path: CALLBACK_PATH, maxAge: 0 })
  return res
}

export async function GET(request: NextRequest) {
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
