import type { NextRequest } from 'next/server'
import { handlers } from '../../../../utils/auth'
import { handleDriveCallback, isDriveConnectCallback } from '../../../../utils/announcements/drive-callback'

/**
 * NextAuth, plus one hand-off: "Connect Google Drive" (#376) returns to
 * Google's sign-in callback, because that address is already accepted on
 * every site. A return whose `state` is this app's SIGNED Connect state goes
 * to the Drive code; everything else — every sign-in — is NextAuth's, as before.
 */

export async function GET(request: NextRequest) {
  if (request.nextUrl.pathname.endsWith('/callback/google') && isDriveConnectCallback(request)) {
    return handleDriveCallback(request)
  }
  return handlers.GET(request)
}

export const { POST } = handlers
