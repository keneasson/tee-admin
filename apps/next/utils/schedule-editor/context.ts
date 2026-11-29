import { NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { FEATURE_FLAGS } from '@my/app/features/feature-flags/feature-flags'
import { checkFeatureFlagFromDB } from '@my/app/features/feature-flags/use-feature-flag-wrapper'
import { findScheduleEntry, isScheduleKind } from '@my/app/provider/schedule-cells/store'
import type { RegistryEntry } from '@my/app/provider/schedule-sources/types'
import type { PersonRecord } from '@my/app/provider/dynamodb/types'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { getEcclesiaByName } from '../dynamodb/locations'
import { scheduleManagerContext, noStore } from '../ecclesia-schedules/http'

/**
 * The editor behind a schedule-editor API request: the narrow gate every
 * speaker invitation uses (owner, or Recording Brother / Rep of THIS ecclesia —
 * `scheduleManagerContext`), the feature flag, and the schedule's registry entry.
 * Checked on every read-for-edit and every write; the screen hiding buttons is
 * not the check.
 */
export async function scheduleEditorContext(
  request: Request,
  scheduleId: string
): Promise<
  | { ok: true; person: PersonRecord; role: string | null; ecclesia: string; entry: RegistryEntry; byName: string }
  | { ok: false; response: NextResponse }
> {
  const ctx = await scheduleManagerContext(request)
  if (!ctx.ok) return ctx
  const session = await auth().catch(() => null)
  if (!(await checkFeatureFlagFromDB(FEATURE_FLAGS.SCHEDULE_EDITOR, session as any))) {
    return { ok: false, response: NextResponse.json({ error: 'Not found.' }, { status: 404, headers: noStore }) }
  }
  if (!isScheduleKind(scheduleId)) {
    return { ok: false, response: NextResponse.json({ error: 'Unknown schedule.', code: 'NOT_FOUND' }, { status: 404, headers: noStore }) }
  }
  // One spelling of the ecclesia keys every row and override: a non-owner is bound to their
  // own ecclesia's stored name; the owner's `?ecclesia=` becomes the directory's name.
  const canonical =
    ctx.role === ROLES.OWNER
      ? ((await getEcclesiaByName(ctx.ecclesia).catch(() => null))?.name ?? ctx.ecclesia)
      : ctx.person.ecclesia || ctx.ecclesia
  ctx.ecclesia = canonical
  const entry = await findScheduleEntry(ctx.ecclesia, scheduleId)
  if (!entry) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'This ecclesia has no such schedule.', code: 'NOT_FOUND' }, { status: 404, headers: noStore }),
    }
  }
  const byName = (ctx.person.displayName || `${ctx.person.firstName ?? ''} ${ctx.person.lastName ?? ''}`).trim()
  return { ok: true, person: ctx.person, role: ctx.role, ecclesia: ctx.ecclesia, entry, byName }
}
