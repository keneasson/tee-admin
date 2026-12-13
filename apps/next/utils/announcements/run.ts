import { announcementsDocRepository } from '@my/app/provider/dynamodb/repositories/announcements-doc-repository'
import { resolveTenantFromEnv, siteUrl } from '@my/app/config/tenants'
import { sendEmail } from '../email/sesClient'
import { comingSunday, isSunday, sundayDocHtml } from './sunday-doc'
import { buildSundayDocFor } from './sunday-doc-data'
import { createDocInDrive, DriveDisconnectedError } from './drive'
import { openToken } from './drive-secrets'
import { torontoHour, torontoToday } from './settings'

/**
 * Makes an ecclesia's Sunday announcements doc in its connected Google Drive
 * (#376): from the Sunday job at 6am, the "Make this Sunday's doc now" button,
 * and right after connecting.
 *
 * Never makes two: a doc with that title already in the folder is left alone.
 * When Google refuses the saved permission, the card says "Connect again" and
 * the person who connected is emailed once, so a missing doc is never silent.
 */

export interface RunResult {
  ecclesia: string
  sunday: string
  ok: boolean
  created?: boolean
  docUrl?: string
  error?: string
}

const RECONNECT = 'Google Drive is no longer connected. Press “Connect Google Drive” to connect it again.'

export async function makeSundayDoc(ecclesia: string, sunday: string): Promise<RunResult> {
  const settings = await announcementsDocRepository.getSettings(ecclesia)
  const at = new Date().toISOString()
  if (!settings?.drive) return { ecclesia, sunday, ok: false, error: 'Google Drive isn’t connected.' }

  const refreshToken = openToken(settings.drive.tokenSealed)
  try {
    if (!refreshToken) throw new DriveDisconnectedError('The saved permission can’t be opened')
    const doc = await buildSundayDocFor(ecclesia, sunday)
    const made = await createDocInDrive(refreshToken, {
      title: doc.title,
      html: sundayDocHtml(doc),
      folderId: settings.folderId,
      folderName: settings.folderName,
    })
    await announcementsDocRepository.recordRun(
      ecclesia,
      { at, sunday, ok: true, docUrl: made.docUrl, created: made.created },
      { folderId: made.folderId, needsReconnect: false }
    )
    return { ecclesia, sunday, ok: true, created: made.created, docUrl: made.docUrl }
  } catch (err) {
    if (err instanceof DriveDisconnectedError) {
      const firstTime = !settings.drive.needsReconnect
      await announcementsDocRepository.recordRun(ecclesia, { at, sunday, ok: false, error: RECONNECT }, { needsReconnect: true })
      if (firstTime) await tellReconnect(ecclesia, settings.drive.connectedBy).catch((e) => console.error('[announcements] reconnect notice failed:', e))
      return { ecclesia, sunday, ok: false, error: RECONNECT }
    }
    console.error(`[announcements] ${ecclesia} ${sunday} failed:`, err)
    const error = 'The doc couldn’t be made this time. Try “Make this Sunday’s doc now”, or it will try again next Sunday.'
    await announcementsDocRepository.recordRun(ecclesia, { at, sunday, ok: false, error }).catch(() => {})
    return { ecclesia, sunday, ok: false, error }
  }
}

async function tellReconnect(ecclesia: string, to: string) {
  const page = `${siteUrl()}/directory/ecclesias/${encodeURIComponent(ecclesia)}`
  const text = [
    `The Sunday announcements doc for ${ecclesia} couldn’t be made: Google Drive is no longer connected.`,
    '',
    'This happens when the permission is removed in your Google account, after a password change, or when it hasn’t been used for a long time.',
    '',
    `To fix it, open ${page} and press “Connect Google Drive”. This Sunday’s doc is made as soon as it’s connected.`,
  ].join('\n')
  const html = text
    .split('\n')
    .map((l) => (l ? `<p>${l.replace(page, `<a href="${page}">${page}</a>`)}</p>` : ''))
    .join('')
  await sendEmail({
    to,
    subject: `Sunday announcements: connect Google Drive again (${ecclesia})`,
    body: html,
    textBody: text,
    tenant: resolveTenantFromEnv(),
    emailTags: [{ Name: 'Reason', Value: 'announcements-drive-reconnect' }],
  })
}

/** The Sunday a doc made now is for: today on a Sunday, else the coming one (Toronto). */
export function thisSunday(now = new Date()): string {
  return comingSunday(torontoToday(now))
}

/**
 * The Sunday job. The scheduler calls at both 10:00 and 11:00 UTC on Sundays,
 * so one of them is 6am Toronto whether or not it's daylight time; only that
 * one does anything.
 */
export async function runSundayJob(now = new Date()): Promise<{ ran: boolean; reason?: string; results: RunResult[] }> {
  const today = torontoToday(now)
  if (!isSunday(today)) return { ran: false, reason: 'not Sunday in Toronto', results: [] }
  if (torontoHour(now) !== 6) return { ran: false, reason: 'not 6am in Toronto', results: [] }
  const connected = await announcementsDocRepository.listConnected()
  const results: RunResult[] = []
  for (const s of connected) results.push(await makeSundayDoc(s.ecclesia, today))
  return { ran: true, results }
}
