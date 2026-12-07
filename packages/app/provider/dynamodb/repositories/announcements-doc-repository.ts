import { BaseRepository } from './base-repository'
import { ENTRIES, PATTERNS } from '../access-patterns'

/**
 * The Sunday announcements doc setting of ONE ecclesia (#376).
 *
 *   ANNOUNCEMENTS_DOC#{ecclesia} / SETTINGS
 *     → the folder, the connected Google Drive (refresh token ENCRYPTED by the
 *       caller, never stored in the clear), and how the last run went.
 *
 * While a Drive is connected the item also sits in the `announcementsDriveAll`
 * pattern, which is how the Sunday job finds every connected ecclesia without
 * a Scan. Disconnecting drops it from the pattern.
 */

export interface AnnouncementsDriveConnection {
  /** The Google account whose Drive holds the docs. */
  googleEmail: string
  /** The tee-admin person who pressed Connect. Told by email if it stops working. */
  connectedBy: string
  connectedAt: string
  /** The refresh token, sealed with `sealToken` (AES-256-GCM). */
  tokenSealed: string
  /** Google refused the permission on the last try: Connect again. */
  needsReconnect?: boolean
}

export interface AnnouncementsLastRun {
  at: string
  sunday: string
  ok: boolean
  /** The doc, when it was made (or was already there). */
  docUrl?: string
  created?: boolean
  /** Plain words, for the card. */
  error?: string
}

export interface AnnouncementsDocSettings {
  pkey: string
  skey: string
  ecclesia: string
  /** The Drive folder the docs go in; made at the top of My Drive the first time. */
  folderName: string
  /** The folder tee-admin made, once it has made one. */
  folderId?: string
  drive?: AnnouncementsDriveConnection
  lastRun?: AnnouncementsLastRun
  updatedBy?: string
  gsi4pk?: string
  gsi4sk?: string
  version?: number
  lastUpdated?: string
}

export const announcementsDocPk = (ecclesia: string) => `ANNOUNCEMENTS_DOC#${ecclesia}`
const SETTINGS_SK = 'SETTINGS'

class SettingsStore extends BaseRepository<AnnouncementsDocSettings> {
  constructor() {
    super('admin', false)
  }
  protected buildSheetPK(): string {
    throw new Error('not applicable')
  }
}

/** Drop the keys left by the first version (Apps Script + key) and the pattern entry. */
function base(item: AnnouncementsDocSettings): AnnouncementsDocSettings {
  const { gsi4pk: _a, gsi4sk: _b, ...rest } = item as AnnouncementsDocSettings & Record<string, unknown>
  delete (rest as Record<string, unknown>).keyHash
  delete (rest as Record<string, unknown>).keyCreatedAt
  delete (rest as Record<string, unknown>).keyCreatedBy
  return rest
}

/** With the pattern entry exactly when a Drive is connected. */
function withEntry(item: AnnouncementsDocSettings): AnnouncementsDocSettings {
  const clean = base(item)
  return clean.drive ? { ...clean, ...ENTRIES.announcementsDrive({ ecclesia: clean.ecclesia }) } : clean
}

export class AnnouncementsDocRepository {
  private store = new SettingsStore()

  async getSettings(ecclesia: string): Promise<AnnouncementsDocSettings | null> {
    return this.store.get(announcementsDocPk(ecclesia), SETTINGS_SK)
  }

  private async current(ecclesia: string, defaultFolderName: string): Promise<AnnouncementsDocSettings> {
    return (
      (await this.getSettings(ecclesia)) ?? {
        pkey: announcementsDocPk(ecclesia),
        skey: SETTINGS_SK,
        ecclesia,
        folderName: defaultFolderName,
      }
    )
  }

  /** A new folder name. A changed name means a new folder next time (the old one is left as it is). */
  async saveFolderName(ecclesia: string, folderName: string, by: string, defaultFolderName: string) {
    const cur = await this.current(ecclesia, defaultFolderName)
    const next: AnnouncementsDocSettings = { ...cur, folderName, updatedBy: by }
    if (cur.folderName !== folderName) delete next.folderId
    await this.store.put(withEntry(next))
    return next
  }

  /** Connect (or reconnect, replacing any earlier connection). */
  async connect(ecclesia: string, drive: AnnouncementsDriveConnection, defaultFolderName: string) {
    const cur = await this.current(ecclesia, defaultFolderName)
    // A different Google account can't see the folder the old one made.
    const sameAccount = cur.drive?.googleEmail && cur.drive.googleEmail === drive.googleEmail
    const next: AnnouncementsDocSettings = { ...cur, drive, updatedBy: drive.connectedBy }
    if (!sameAccount) delete next.folderId
    await this.store.put(withEntry(next))
    return next
  }

  /** Forget the connection. Returns what was there, so the caller can revoke it with Google. */
  async disconnect(ecclesia: string, by: string): Promise<AnnouncementsDriveConnection | null> {
    const cur = await this.getSettings(ecclesia)
    if (!cur?.drive) return null
    const next: AnnouncementsDocSettings = { ...cur, updatedBy: by }
    delete next.drive
    await this.store.put(withEntry(next))
    return cur.drive
  }

  async recordRun(ecclesia: string, run: AnnouncementsLastRun, changes: { folderId?: string; needsReconnect?: boolean } = {}) {
    const cur = await this.getSettings(ecclesia)
    if (!cur) return null
    const next: AnnouncementsDocSettings = { ...cur, lastRun: run }
    if (changes.folderId) next.folderId = changes.folderId
    if (next.drive && changes.needsReconnect !== undefined) {
      next.drive = { ...next.drive, needsReconnect: changes.needsReconnect }
      if (!changes.needsReconnect) delete next.drive.needsReconnect
    }
    await this.store.put(withEntry(next))
    return next
  }

  /** Every ecclesia with a Drive connected. */
  async listConnected(): Promise<AnnouncementsDocSettings[]> {
    return this.store.queryPattern(PATTERNS.announcementsDriveAll, undefined)
  }
}

export const announcementsDocRepository = new AnnouncementsDocRepository()
