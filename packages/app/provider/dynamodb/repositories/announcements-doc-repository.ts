import { BaseRepository } from './base-repository'

/**
 * The Sunday announcements doc setting of ONE ecclesia (#376), and the lookup
 * from its key to that ecclesia. Base-table get/put/delete only.
 *
 *   ANNOUNCEMENTS_DOC#{ecclesia}   SETTINGS  → folder name / id, key hash, who made the key
 *   ANNOUNCEMENTS_KEY#{keyHash}    KEY       → the ecclesia the key belongs to
 *
 * Only a SHA-256 hash of the key is stored; the key itself is shown once, to
 * the person who made it, and lives in their Apps Script.
 */

export interface AnnouncementsDocSettings {
  pkey: string
  skey: string
  ecclesia: string
  /** The Drive folder (in the editor's My Drive) the doc goes in; created if missing. */
  folderName: string
  /** Optional: a specific folder, by id, used instead of the name. */
  folderId?: string
  keyHash?: string
  keyCreatedAt?: string
  keyCreatedBy?: string
  updatedBy?: string
  version?: number
  lastUpdated?: string
}

interface AnnouncementsKeyRecord {
  pkey: string
  skey: string
  ecclesia: string
  createdAt: string
  version?: number
  lastUpdated?: string
}

export const announcementsDocPk = (ecclesia: string) => `ANNOUNCEMENTS_DOC#${ecclesia}`
export const announcementsKeyPk = (keyHash: string) => `ANNOUNCEMENTS_KEY#${keyHash}`
const SETTINGS_SK = 'SETTINGS'
const KEY_SK = 'KEY'

class SettingsStore extends BaseRepository<AnnouncementsDocSettings> {
  constructor() {
    super('admin', false)
  }
  protected buildSheetPK(): string {
    throw new Error('not applicable')
  }
}

class KeyStore extends BaseRepository<AnnouncementsKeyRecord> {
  constructor() {
    super('admin', false)
  }
  protected buildSheetPK(): string {
    throw new Error('not applicable')
  }
}

export class AnnouncementsDocRepository {
  private settings = new SettingsStore()
  private keys = new KeyStore()

  async getSettings(ecclesia: string): Promise<AnnouncementsDocSettings | null> {
    return this.settings.get(announcementsDocPk(ecclesia), SETTINGS_SK)
  }

  /** Where the doc goes. Keeps the key as it is. */
  async saveFolder(
    ecclesia: string,
    folder: { folderName: string; folderId?: string },
    by: string
  ): Promise<AnnouncementsDocSettings> {
    const current = await this.getSettings(ecclesia)
    const next: AnnouncementsDocSettings = {
      ...(current ?? { pkey: announcementsDocPk(ecclesia), skey: SETTINGS_SK, ecclesia }),
      folderName: folder.folderName,
      updatedBy: by,
    }
    if (folder.folderId) next.folderId = folder.folderId
    else delete next.folderId
    await this.settings.put(next)
    return next
  }

  /**
   * A new key for the ecclesia; the old one stops working. The new lookup is
   * written before the setting points at it, and the old lookup is removed last,
   * so there is never a moment with no working key for a half-finished change.
   */
  async replaceKey(
    ecclesia: string,
    keyHash: string,
    by: string,
    defaultFolderName: string
  ): Promise<AnnouncementsDocSettings> {
    const current = await this.getSettings(ecclesia)
    const now = new Date().toISOString()
    await this.keys.put({ pkey: announcementsKeyPk(keyHash), skey: KEY_SK, ecclesia, createdAt: now })
    const next: AnnouncementsDocSettings = {
      ...(current ?? { pkey: announcementsDocPk(ecclesia), skey: SETTINGS_SK, ecclesia, folderName: defaultFolderName }),
      keyHash,
      keyCreatedAt: now,
      keyCreatedBy: by,
      updatedBy: by,
    }
    await this.settings.put(next)
    if (current?.keyHash && current.keyHash !== keyHash) {
      await this.keys.delete(announcementsKeyPk(current.keyHash), KEY_SK)
    }
    return next
  }

  /**
   * The ecclesia a key hash belongs to, or null. The setting must still name
   * this hash: a replaced key whose lookup was not cleaned up never works.
   */
  async ecclesiaForKeyHash(keyHash: string): Promise<AnnouncementsDocSettings | null> {
    const entry = await this.keys.get(announcementsKeyPk(keyHash), KEY_SK)
    if (!entry) return null
    const settings = await this.getSettings(entry.ecclesia)
    return settings?.keyHash === keyHash ? settings : null
  }
}

export const announcementsDocRepository = new AnnouncementsDocRepository()
