import { google } from 'googleapis'

/**
 * Google Drive for the Sunday announcements doc (#376).
 *
 * tee-admin asks for `drive.file` only: it can see and change ONLY the files
 * and folders it creates itself, never the rest of the person's Drive. Plus
 * `openid email` so the card can say which Google account is connected.
 *
 * Uses the app's existing Google OAuth client (GOOGLE_CLIENT_ID/SECRET, the
 * one sign-in uses). The only Google-side setup is turning on the Drive API in
 * that client's project: see EXTERNAL_CHANGES.md.
 */

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file', 'openid', 'email']
/**
 * Google returns to the sign-in callback, which is already an accepted return
 * address on every site; the auth route passes Connect returns on to
 * `drive-callback.ts`. So no extra redirect URIs to register.
 */
export const CALLBACK_PATH = '/api/auth/callback/google'

const DOC_MIME = 'application/vnd.google-apps.document'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

/** Google refused the saved permission (revoked, expired, or the account changed): connect again. */
export class DriveDisconnectedError extends Error {
  constructor(message = 'Google Drive is no longer connected') {
    super(message)
    this.name = 'DriveDisconnectedError'
  }
}

function oauthClient(origin: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set')
  return new google.auth.OAuth2(clientId, clientSecret, `${origin.replace(/\/+$/, '')}${CALLBACK_PATH}`)
}

export function driveConsentUrl(origin: string, state: string): string {
  return oauthClient(origin).generateAuthUrl({
    access_type: 'offline', // a refresh token, so the Sunday job can run unattended
    prompt: 'consent', // always hand back a refresh token, even on a reconnect
    scope: DRIVE_SCOPES,
    include_granted_scopes: false,
    state,
  })
}

/** The refresh token and the Google account's address, from the callback's code. */
export async function exchangeCode(origin: string, code: string): Promise<{ refreshToken: string; googleEmail: string }> {
  const client = oauthClient(origin)
  const { tokens } = await client.getToken(code)
  if (!tokens.refresh_token) throw new Error('Google did not return a refresh token')
  if (!String(tokens.scope || '').includes('drive.file')) {
    // The person unticked the Drive box on Google's screen.
    throw new DriveDisconnectedError('Drive access was not allowed')
  }
  let googleEmail = ''
  if (tokens.id_token) {
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID })
    googleEmail = ticket.getPayload()?.email || ''
  }
  return { refreshToken: tokens.refresh_token, googleEmail }
}

/** Best effort: tell Google to forget the permission. */
export async function revokeToken(refreshToken: string): Promise<void> {
  try {
    const client = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET)
    await client.revokeToken(refreshToken)
  } catch (err) {
    console.warn('[announcements-drive] revoke failed (token deleted here anyway):', err instanceof Error ? err.message : err)
  }
}

function isAuthFailure(err: unknown): boolean {
  const e = err as any
  const text = `${e?.message || ''} ${e?.response?.data?.error || ''}`
  return /invalid_grant|unauthorized_client|invalid_client|insufficient.?permission|insufficientPermissions/i.test(text) ||
    e?.response?.status === 401 || e?.code === 401
}

/** Drive query string literal. */
const q = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

export interface DriveDocResult {
  docId: string
  docUrl: string
  folderId: string
  /** false = a doc with this title was already in the folder; it was left alone. */
  created: boolean
}

/**
 * Makes the doc in the folder, from HTML (Drive converts it to a Google Doc).
 * The folder is the saved one when it's still there; otherwise a new folder of
 * that name at the top of My Drive. A doc with the same title already in the
 * folder is left alone, so running twice never makes two.
 */
export async function createDocInDrive(
  refreshToken: string,
  doc: { title: string; html: string; folderId?: string; folderName: string }
): Promise<DriveDocResult> {
  const client = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET)
  client.setCredentials({ refresh_token: refreshToken })
  const drive = google.drive({ version: 'v3', auth: client })

  try {
    let folderId: string | undefined
    if (doc.folderId) {
      try {
        const f = await drive.files.get({ fileId: doc.folderId, fields: 'id, trashed' })
        if (f.data.id && !f.data.trashed) folderId = f.data.id
      } catch (err) {
        if (isAuthFailure(err)) throw err
        // Deleted, or not one tee-admin made: make a new one below.
      }
    }
    if (!folderId) {
      const made = await drive.files.create({
        requestBody: { name: doc.folderName, mimeType: FOLDER_MIME },
        fields: 'id',
      })
      folderId = made.data.id!
    }

    const existing = await drive.files.list({
      q: `name = ${q(doc.title)} and ${q(folderId)} in parents and mimeType = '${DOC_MIME}' and trashed = false`,
      fields: 'files(id)',
      pageSize: 1,
      spaces: 'drive',
    })
    const found = existing.data.files?.[0]?.id
    if (found) return { docId: found, docUrl: docUrl(found), folderId, created: false }

    const created = await drive.files.create({
      requestBody: { name: doc.title, mimeType: DOC_MIME, parents: [folderId] },
      media: { mimeType: 'text/html', body: doc.html },
      fields: 'id',
    })
    return { docId: created.data.id!, docUrl: docUrl(created.data.id!), folderId, created: true }
  } catch (err) {
    if (isAuthFailure(err)) throw new DriveDisconnectedError()
    throw err
  }
}

export const docUrl = (id: string) => `https://docs.google.com/document/d/${id}/edit`
export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`
