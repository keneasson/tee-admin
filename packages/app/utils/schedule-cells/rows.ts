/**
 * Which dates the schedule editor shows (docs/NATIVE_SCHEDULE_EDITOR.md §3 Rows).
 *
 *   sequential rows   every cadence date from 4 weeks back to N months ahead,
 *                     plus any stored entry inside that window (an extra meeting)
 *   booked ahead      every stored entry dated after the window, in date order
 *
 * Dates are YYYY-MM-DD strings compared as text (UTC calendar days). Pure.
 */

export const MONTHS_AHEAD_OPTIONS = [3, 6, 9, 12, 15, 18, 21, 24] as const
export const DEFAULT_MONTHS_AHEAD = 6
export const WEEKS_BACK = 4
export const FAR_FUTURE = '9999-12-31'

export function clampMonthsAhead(n: unknown): number {
  const v = Number(n)
  return (MONTHS_AHEAD_OPTIONS as readonly number[]).includes(v) ? v : DEFAULT_MONTHS_AHEAD
}

const DAY_MS = 86_400_000

export function toISO(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number): string {
  return toISO(new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS))
}

export function addMonths(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return toISO(d)
}

export function dayOfWeek(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay()
}

export interface GridWindow {
  /** First sequential date (4 weeks before today, or earlier when scrolled back). */
  from: string
  /** Last sequential date. Stored entries after it are "booked further ahead". */
  to: string
}

export function gridWindow(today: string, monthsAhead: number, extraWeeksBack = 0): GridWindow {
  return {
    from: addDays(today, -7 * (WEEKS_BACK + extraWeeksBack)),
    to: addMonths(today, clampMonthsAhead(monthsAhead)),
  }
}

/** The date the grid opens scrolled to: the next meeting on or after `today`. */
export function openingDate(today: string, dates: string[]): string | null {
  return dates.find((d) => d >= today) ?? null
}

export interface RowPlan {
  date: string
  section: 'sequential' | 'booked-ahead'
}

/**
 * @param expectedDow  weekday of the service (0 = Sunday), per season via `dowFor` when it varies
 * @param stored       dates that have anything stored (row, overlay, booking, cancellation)
 */
export function planRows(opts: {
  window: GridWindow
  dowFor: (date: string) => number
  stored: Iterable<string>
}): RowPlan[] {
  const { window: w, dowFor } = opts
  const dates = new Set<string>()
  for (let d = w.from, n = 0; d <= w.to && n < 400; d = addDays(d, 1), n++) {
    if (dayOfWeek(d) === dowFor(d)) dates.add(d)
  }
  const ahead: string[] = []
  for (const d of opts.stored) {
    if (d > w.to) ahead.push(d)
    else if (d >= w.from) dates.add(d)
  }
  const sequential = [...dates].sort().map((date): RowPlan => ({ date, section: 'sequential' }))
  const booked = [...new Set(ahead)].sort().map((date): RowPlan => ({ date, section: 'booked-ahead' }))
  return [...sequential, ...booked]
}
