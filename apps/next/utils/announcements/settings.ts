import { HOME_ECCLESIA } from '@my/app/config/home-ecclesia'

/** Toronto East's docs go in "TEE announcements" (owner, 2026-12-06); others get a plain default. */
export function defaultFolderName(ecclesia: string): string {
  return HOME_ECCLESIA.isHomeEcclesia(ecclesia) ? 'TEE announcements' : 'Announcements'
}

/** A folder name Drive will take as one name (no line breaks, sensible length). */
export function cleanFolderName(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const value = input.replace(/[\r\n\t]+/g, ' ').trim()
  return value.length > 0 && value.length <= 100 ? value : null
}

/** Today's date in Toronto, YYYY-MM-DD. */
export function torontoToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** The hour (0–23) in Toronto. */
export function torontoHour(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', hour: '2-digit', hourCycle: 'h23' }).format(now)
  )
}
