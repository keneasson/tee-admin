/**
 * Read the words an author selected before tagging them (#390).
 *
 * Tagging LINKS the author's words; it never rewrites them. These readers only
 * work out what the words point at — a date range, a person's name and
 * ecclesia, an ecclesia to search for — so the tag's editor opens already filled
 * in. The words themselves are kept verbatim on the block (`Block.text`).
 *
 * Pure and I/O-free (unit-tested in plain node).
 */

// ---- Dates -------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
}

/** What a date phrase means, as wall-clock parts in the post's timezone. */
export interface ParsedDatePhrase {
  /** 'YYYY-MM-DD' */
  startDate: string
  /** 'YYYY-MM-DD' — only when the phrase spans more than one day. */
  endDate?: string
  /** 'HH:mm' (24h) */
  startTime?: string
  /** 'HH:mm' (24h) */
  endTime?: string
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** A year-less date means the next time that date comes round (today counts). */
function inferYear(m: number, d: number, today: Date): number {
  const y = today.getFullYear()
  const thisYear = Date.UTC(y, m - 1, d)
  const todayUtc = Date.UTC(y, today.getMonth(), today.getDate())
  return thisYear >= todayUtc ? y : y + 1
}

/** "7:30pm", "7 pm", "19:30", "noon" → 'HH:mm', or undefined. */
function parseClock(raw: string, fallbackMeridiem?: 'am' | 'pm'): string | undefined {
  const s = raw.trim().toLowerCase().replace(/\./g, '')
  if (s === 'noon') return '12:00'
  if (s === 'midnight') return '00:00'
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/)
  if (!m) return undefined
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  const mer = m[3] ? (m[3].startsWith('a') ? 'am' : 'pm') : fallbackMeridiem
  if (!m[3] && !m[2] && !fallbackMeridiem) return undefined // a bare "7" is not a time
  if (min > 59) return undefined
  if (mer) {
    if (h < 1 || h > 12) return undefined
    if (mer === 'pm' && h !== 12) h += 12
    if (mer === 'am' && h === 12) h = 0
  } else if (h > 23) {
    return undefined
  }
  return `${pad(h)}:${pad(min)}`
}

const CLOCK = String.raw`(?:noon|midnight|\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?|[ap])?)`
const DASH = String.raw`\s*(?:-|–|—|to|until|till|through|thru)\s*`

/** Find "7:30pm", or "7 – 9pm" / "10am to 4pm", anywhere in the phrase. */
function findTimes(s: string): { startTime?: string; endTime?: string } {
  const range = s.match(new RegExp(String.raw`\b(${CLOCK})${DASH}(${CLOCK})(?![\w:])`, 'i'))
  if (range) {
    const endMer = /p/i.test(range[2]) ? 'pm' : /a/i.test(range[2]) ? 'am' : undefined
    const end = parseClock(range[2])
    const start = parseClock(range[1], /[ap]/i.test(range[1]) ? undefined : endMer)
    if (start && end) return { startTime: start, endTime: end }
  }
  const single = s.match(new RegExp(String.raw`\b(${CLOCK})(?![\w:])`, 'gi')) ?? []
  for (const c of single) {
    // Only a clock with a colon, am/pm or noon counts — never a bare day number.
    if (!/[:apn]/i.test(c)) continue
    const t = parseClock(c)
    if (t) return { startTime: t }
  }
  return {}
}

/**
 * Read a date phrase as the author wrote it:
 *   "January 15 - 17, 2027"         → 15–17 Jan 2027, no times
 *   "Jan 30 – Feb 1, 2027"          → 30 Jan – 1 Feb 2027
 *   "Saturday, January 16, 2027 at 7:30pm"
 *   "March 3rd 10am – 4pm"          → next 3 March, 10:00–16:00
 *   "2027-01-15"
 * Returns null when no calendar date is found (then the words stay as written
 * and the author can set the date by hand).
 */
export function parseDatePhrase(input: string, today: Date = new Date()): ParsedDatePhrase | null {
  const s = (input ?? '').replace(/\s+/g, ' ').trim()
  if (!s) return null
  const times = findTimes(s)

  // ISO 'YYYY-MM-DD' (optionally a second one for a range).
  const iso = [...s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)]
  if (iso.length > 0) {
    const [a, b] = iso
    const [y1, m1, d1] = [Number(a[1]), Number(a[2]), Number(a[3])]
    if (!validDay(y1, m1, d1)) return null
    const out: ParsedDatePhrase = { startDate: ymd(y1, m1, d1), ...times }
    if (b && validDay(Number(b[1]), Number(b[2]), Number(b[3]))) {
      const end = ymd(Number(b[1]), Number(b[2]), Number(b[3]))
      if (end > out.startDate) out.endDate = end
    }
    return out
  }

  const MON = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`
  const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th)?`
  const YEAR = String.raw`(?:,?\s*(\d{4}))?`

  // "Jan 30 – Feb 1, 2027"
  const cross = s.match(new RegExp(String.raw`\b${MON}\s+${DAY}${YEAR}${DASH}${MON}\s+${DAY}${YEAR}`, 'i'))
  if (cross) {
    const m1 = MONTHS[cross[1].toLowerCase()]
    const d1 = Number(cross[2])
    const m2 = MONTHS[cross[4].toLowerCase()]
    const d2 = Number(cross[5])
    const y2 = cross[6] ? Number(cross[6]) : cross[3] ? Number(cross[3]) : inferYear(m2, d2, today)
    // A range that crosses New Year ("Dec 30 – Jan 2, 2027") starts the year before.
    const y1 = cross[3] ? Number(cross[3]) : m1 > m2 ? y2 - 1 : y2
    if (!validDay(y1, m1, d1) || !validDay(y2, m2, d2)) return null
    const startDate = ymd(y1, m1, d1)
    const endDate = ymd(y2, m2, d2)
    return endDate > startDate ? { startDate, endDate, ...times } : { startDate, ...times }
  }

  // "January 15 - 17, 2027"
  const within = s.match(new RegExp(String.raw`\b${MON}\s+${DAY}${DASH}${DAY}${YEAR}`, 'i'))
  if (within) {
    const m = MONTHS[within[1].toLowerCase()]
    const d1 = Number(within[2])
    const d2 = Number(within[3])
    const y = within[4] ? Number(within[4]) : inferYear(m, d1, today)
    if (!validDay(y, m, d1) || !validDay(y, m, d2) || d2 <= d1) return null
    return { startDate: ymd(y, m, d1), endDate: ymd(y, m, d2), ...times }
  }

  // "January 16, 2027" / "Saturday January 16th"
  const one = s.match(new RegExp(String.raw`\b${MON}\s+${DAY}(?!\d|:)${YEAR}`, 'i'))
  if (one) {
    const m = MONTHS[one[1].toLowerCase()]
    const d = Number(one[2])
    const y = one[3] ? Number(one[3]) : inferYear(m, d, today)
    if (!validDay(y, m, d)) return null
    return { startDate: ymd(y, m, d), ...times }
  }

  // "16 January 2027"
  const dayFirst = s.match(new RegExp(String.raw`\b${DAY}\s+${MON}${YEAR}`, 'i'))
  if (dayFirst) {
    const d = Number(dayFirst[1])
    const m = MONTHS[dayFirst[2].toLowerCase()]
    const y = dayFirst[3] ? Number(dayFirst[3]) : inferYear(m, d, today)
    if (!validDay(y, m, d)) return null
    return { startDate: ymd(y, m, d), ...times }
  }

  return null
}

// ---- People ------------------------------------------------------------------

const TITLE_WORDS: Record<string, string | undefined> = {
  bro: 'Brother',
  brother: 'Brother',
  sis: 'Sister',
  sister: 'Sister',
  mr: undefined,
  mrs: undefined,
  ms: undefined,
  miss: undefined,
  dr: undefined,
}

/** What a selected person phrase says: the name, any honorific, any ecclesia. */
export interface ParsedPersonPhrase {
  firstName: string
  lastName?: string
  /** 'Brother' / 'Sister' when the phrase said so. */
  title?: string
  /** The ecclesia the phrase names, e.g. "(Cambridge Ecclesia)" → "Cambridge". */
  ecclesia?: string
}

/** "Cambridge Ecclesia" / "the Cambridge ecclesia" → "Cambridge". */
export function ecclesiaHintFrom(raw: string): string | undefined {
  const s = raw
    .replace(/\b(the|of|from)\b/gi, ' ')
    .replace(/\b(christadelphian|christadelphians|ecclesia|ecclesial|hall|church)\b/gi, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return s || undefined
}

/**
 * Read "Bro. Shawn Moynihan (Cambridge Ecclesia)":
 *   → { title: 'Brother', firstName: 'Shawn', lastName: 'Moynihan', ecclesia: 'Cambridge' }
 * Also "Sister Jane Doe of Cambridge", "Shawn Moynihan, Cambridge Ecclesia".
 */
export function parsePersonPhrase(input: string): ParsedPersonPhrase {
  let s = (input ?? '').replace(/\s+/g, ' ').trim()
  let ecclesia: string | undefined

  const paren = s.match(/\(([^)]*)\)/)
  if (paren) {
    ecclesia = ecclesiaHintFrom(paren[1])
    s = s.replace(paren[0], ' ')
  }
  if (!ecclesia) {
    // "…, Cambridge Ecclesia" / "… - Cambridge" / "… of Cambridge" / "… from Cambridge".
    const tail = s.match(/^(.*?)(?:\s*,\s*|\s+[-–—]\s+|\s+(?:of|from)\s+)(.+)$/i)
    if (tail) {
      const before = tail[1].trim()
      const hint = ecclesiaHintFrom(tail[2])
      // Never eat the surname: what is left must still be a name.
      const nameWords = before.split(' ').filter((w) => !(w.toLowerCase().replace(/[.,]/g, '') in TITLE_WORDS))
      if (hint && nameWords.length >= 1) {
        ecclesia = hint
        s = before
      }
    }
  }

  const words = s.replace(/[,;]+$/g, '').split(' ').filter(Boolean)
  let title: string | undefined
  while (words.length > 0) {
    const key = words[0].toLowerCase().replace(/[.,]/g, '')
    if (!(key in TITLE_WORDS)) break
    title = title ?? TITLE_WORDS[key]
    words.shift()
  }
  const [firstName = '', ...rest] = words
  const out: ParsedPersonPhrase = { firstName }
  if (rest.length > 0) out.lastName = rest.join(' ')
  if (title) out.title = title
  if (ecclesia) out.ecclesia = ecclesia
  return out
}

/** The name to search the Person Directory with: "Shawn Moynihan". */
export function personSearchName(p: ParsedPersonPhrase): string {
  return [p.firstName, p.lastName].filter(Boolean).join(' ')
}

/**
 * Order directory matches so the ones in the phrase's ecclesia come first.
 * Nothing is dropped and nothing is picked — the author chooses.
 */
export function rankByEcclesia<T extends { ecclesia?: string }>(results: T[], ecclesia?: string): T[] {
  if (!ecclesia) return results
  const hint = ecclesia.toLowerCase()
  const score = (r: T) => (r.ecclesia?.toLowerCase().includes(hint) ? 0 : 1)
  return [...results].sort((a, b) => score(a) - score(b))
}

// ---- Ecclesias ---------------------------------------------------------------

/** Words that describe a group or a place but never name an ecclesia. */
const NOT_A_NAME = new Set([
  'the', 'a', 'an', 'of', 'in', 'at', 'and', 'for', 'to', 'by', 'is', 'are',
  'ecclesia', 'ecclesias', 'ecclesial', 'ecclesia’s', "ecclesia's", 'christadelphian', 'christadelphians',
  'hall', 'church', 'cyc', 'youth', 'group', 'sunday', 'school', 'bible', 'class',
  'hosting', 'hosted', 'host', 'hosts', 'challenge', 'community', 'centre', 'center',
])

/**
 * The directory searches to try, best first, for a selected phrase:
 *   "The Cambridge Ecclesia's CYC" → ["The Cambridge Ecclesia's CYC", "Cambridge"]
 *   "Cambridge CYC"               → ["Cambridge CYC", "Cambridge"]
 * The author still picks; this only gets the right ecclesia onto the list.
 */
export function ecclesiaSearchQueries(input: string): string[] {
  const full = (input ?? '').replace(/\s+/g, ' ').trim()
  if (!full) return []
  const words = full
    .replace(/['’]s\b/gi, '')
    .split(/[\s,()/-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !NOT_A_NAME.has(w.toLowerCase()))
  const queries = [full]
  if (words.length > 0) queries.push(words.join(' '))
  for (const w of words) queries.push(w)
  return [...new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))]
}
