const KEY = 'schedule-editor:months-ahead'

/** The "Show" choice is remembered on the editor's device. Storage can be missing or blocked. */
export function readMonthsAhead(): number | undefined {
  try {
    const n = Number(window.localStorage.getItem(KEY))
    return n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

export function writeMonthsAhead(months: number): void {
  try {
    window.localStorage.setItem(KEY, String(months))
  } catch {
    /* not remembered; the default applies next time */
  }
}
