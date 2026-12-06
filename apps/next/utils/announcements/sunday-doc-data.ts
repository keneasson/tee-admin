import { HOME_ECCLESIA } from '@my/app/config/home-ecclesia'
import { resolveServiceTime } from '@my/app/config/service-time-resolver'
import { resolveNoInPersonServicesMessage } from '@my/app/config/service-messages'
import { isSameEcclesia } from '@my/app/utils/ecclesia-name'
import { listNewsItems } from '@my/app/services/news-service'
import { extractEventDate } from '@my/app/services/event-service'
import type { Event } from '@my/app/types/events'
import type { ScheduleTypeKey } from '@my/app/config/schedule-fields'
import { get_upcoming_program } from '../get-upcoming-program'
import { getEcclesiaByName } from '../dynamodb/locations'
import { fetchNewsletterEvents } from '../email/newsletter-events'
import {
  buildSundayDoc,
  longDate,
  type SundayDoc,
  type SundayDocNotice,
  type SundayDocProgramItem,
  type SundayDocServiceTimes,
} from './sunday-doc'

/**
 * Gathers one ecclesia's week and builds its Sunday announcements doc (#376).
 *
 * Schedule: only the home ecclesia's schedule is synced into tee-admin today,
 * so another ecclesia's doc has no schedule sections (just the opening line and
 * its notices) until its schedule is added. Rows come from the same
 * `get_upcoming_program` the newsletter uses, overrides included.
 *
 * Notices: that ecclesia's active news, then the events the newsletter lists
 * that this ecclesia publishes — the editor trims what they don't read out.
 */

/** Whose schedule is synced into tee-admin. */
export function hasSyncedSchedule(ecclesia: string): boolean {
  return HOME_ECCLESIA.isHomeEcclesia(ecclesia)
}

const eventOwner = (e: Event) =>
  (e as any).ownerEcclesia || (typeof (e as any).hostingEcclesia === 'object' ? (e as any).hostingEcclesia?.name : (e as any).hostingEcclesia) || HOME_ECCLESIA.canonicalName

/**
 * A past date is left out: a recurring series (e.g. a weekly class) keeps the
 * date it STARTED, and "Wednesday, October 8, 2025" would read as a mistake.
 */
export function eventNotice(e: Event, today: string = new Date().toISOString().slice(0, 10)): SundayDocNotice {
  const where = (e as any).location?.name || (e as any).location?.placeName || ''
  let when = ''
  try {
    const date = extractEventDate(e).slice(0, 10)
    when = date >= today ? longDate(date) : ''
  } catch {
    when = ''
  }
  return { title: e.title, text: [when, where].filter(Boolean).join(', ') }
}

export async function gatherNotices(ecclesia: string): Promise<SundayDocNotice[]> {
  const [news, events] = await Promise.all([
    listNewsItems({ includeExpired: false }).catch((err) => {
      console.error('[sunday-doc] news failed (left out):', err)
      return []
    }),
    fetchNewsletterEvents(),
  ])
  const now = Date.now()
  const newsNotices = news
    .filter((n) => isSameEcclesia(n.ecclesiaId || HOME_ECCLESIA.canonicalName, ecclesia))
    .filter((n) => !n.publishedAt || new Date(n.publishedAt).getTime() <= now)
    .map((n) => ({ title: n.title, text: n.body }))
  const eventNotices = events.filter((e) => isSameEcclesia(eventOwner(e), ecclesia)).map((e) => eventNotice(e))
  return [...newsNotices, ...eventNotices]
}

function serviceTimesFor(scheduleConfig: Record<string, any> | undefined, sunday: string): SundayDocServiceTimes {
  const on = new Date(`${sunday}T12:00:00Z`)
  const one = (key: ScheduleTypeKey) => {
    const r = resolveServiceTime(scheduleConfig, key, on)
    return { label: r.name, displayTime: r.displayTime }
  }
  return { sundaySchool: one('sundaySchool'), memorial: one('memorial'), bibleClass: one('bibleClass') }
}

export async function buildSundayDocFor(ecclesia: string, sunday: string): Promise<SundayDoc> {
  const scheduled = hasSyncedSchedule(ecclesia)
  const [record, program, notices] = await Promise.all([
    getEcclesiaByName(ecclesia).catch(() => null),
    scheduled
      ? (get_upcoming_program(['memorial', 'sundaySchool', 'bibleClass']) as Promise<unknown>) as Promise<SundayDocProgramItem[]>
      : Promise.resolve(null),
    gatherNotices(ecclesia),
  ])
  return buildSundayDoc({
    sunday,
    program,
    serviceTimes: serviceTimesFor(record?.scheduleConfig, sunday),
    notices,
    noServiceMessage: resolveNoInPersonServicesMessage(),
  })
}
