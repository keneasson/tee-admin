import { createHash, randomBytes } from 'crypto'
import { HOME_ECCLESIA } from '@my/app/config/home-ecclesia'

/** Keys look like `sa_` + 43 url-safe characters (32 random bytes). */
const KEY_PREFIX = 'sa_'

export function newAnnouncementsKey(): string {
  return `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`
}

export function hashAnnouncementsKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

/** A Bearer value that could be a key; anything else is refused before any lookup. */
export function looksLikeAnnouncementsKey(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^sa_[A-Za-z0-9_-]{43}$/.test(value)
}

/** Toronto East's docs go in "TEE announcements" (owner, 2026-12-06); others get a plain default. */
export function defaultFolderName(ecclesia: string): string {
  return HOME_ECCLESIA.isHomeEcclesia(ecclesia) ? 'TEE announcements' : 'Announcements'
}

/**
 * The folder id from a pasted Drive folder link (or a bare id).
 * `https://drive.google.com/drive/folders/{id}`, `…/drive/u/0/folders/{id}`,
 * `…/open?id={id}`. Null when nothing that looks like a folder id is there.
 */
export function folderIdFromLink(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  const fromPath = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(value)
  if (fromPath) return fromPath[1]
  const fromQuery = /[?&]id=([A-Za-z0-9_-]{10,})/.exec(value)
  if (fromQuery) return fromQuery[1]
  return /^[A-Za-z0-9_-]{10,}$/.test(value) ? value : null
}

/** A folder name Drive will take as one name (no line breaks, sensible length). */
export function cleanFolderName(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const value = input.replace(/[\r\n\t]+/g, ' ').trim()
  return value.length > 0 && value.length <= 100 ? value : null
}
