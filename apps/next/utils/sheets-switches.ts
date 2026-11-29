/**
 * Switches that keep a deployment off the live Google Sheets (staging, #351).
 * Both default ON, so production is unchanged when the vars are unset.
 *
 * - SCHEDULE_SHEETS_FALLBACK=off: when stored schedule/directory data is stale,
 *   serve what is stored instead of reading the live Sheet.
 * - SCHEDULE_SHEETS_SYNC=off: the sheet webhooks and the schedule-sources cron
 *   refuse to write into the tables.
 */
type Env = Record<string, string | undefined>

const isOff = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'off'

export function sheetsFallbackEnabled(env: Env = process.env): boolean {
  return !isOff(env.SCHEDULE_SHEETS_FALLBACK)
}

export function sheetsSyncEnabled(env: Env = process.env): boolean {
  return !isOff(env.SCHEDULE_SHEETS_SYNC)
}
