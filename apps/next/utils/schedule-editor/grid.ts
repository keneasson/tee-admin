import { SCHEDULE_TYPE_CATALOGUE, mergeWithCatalogue, type ScheduleTypeKey } from '@my/app/config/schedule-fields'
import { resolveServiceTime } from '@my/app/config/service-time-resolver'
import { ScheduleRepository } from '@my/app/provider/dynamodb/repositories/schedule-repository'
import { serviceOverrideRepository } from '@my/app/provider/dynamodb/repositories/service-override-repository'
import { inviteProgramRepository } from '@my/app/provider/dynamodb/repositories/invite-program-repository'
import { speakerInviteRepository } from '@my/app/provider/dynamodb/repositories/speaker-invite-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { readCell, storageModeOf, type DateState } from '@my/app/provider/schedule-cells/store'
import { normalizeToISODate } from '@my/app/utils/service-overrides/merge'
import { FAR_FUTURE, clampMonthsAhead, gridWindow, planRows, toISO } from '@my/app/utils/schedule-cells/rows'
import type { RegistryEntry } from '@my/app/provider/schedule-sources/types'
import type { ScheduleRecord } from '@my/app/provider/dynamodb/types'
import type { GridCell, GridColumn, GridResponse, GridRow, InvitationCell } from '@my/app/features/schedule-editor/types'
import { getEcclesiaByName } from '../dynamodb/locations'

const scheduleRepository = new ScheduleRepository()

async function rowsFrom(ecclesia: string, kind: ScheduleTypeKey, from: string, to: string): Promise<ScheduleRecord[]> {
  const out: ScheduleRecord[] = []
  let lastEvaluatedKey: Record<string, any> | undefined
  do {
    const page = await scheduleRepository.getSchedulesByEcclesiaAndDateRange({
      ecclesia,
      startDate: from,
      endDate: to,
      lastEvaluatedKey,
    })
    out.push(...page.items.filter((r) => r.type === kind))
    lastEvaluatedKey = page.lastEvaluatedKey
  } while (lastEvaluatedKey)
  return out
}

/** A row "has something" when any field holds text (a bare Date/Key shell is still coming soon). */
function hasContent(record: ScheduleRecord | undefined, override: { roleFields?: object } | undefined): boolean {
  const data = (record?.data ?? {}) as Record<string, any>
  const filled = Object.entries(data).some(
    ([k, v]) => !['Date', 'Key', 'DateTime', 'ServiceTimezone'].includes(k) && typeof v === 'string' && v.trim() !== ''
  )
  return filled || Object.keys(override?.roleFields ?? {}).length > 0
}

export interface LoadGridInput {
  ecclesia: string
  entry: RegistryEntry
  monthsAhead?: number
  /** Extra weeks of past meetings (scrolling further back). */
  weeksBackExtra?: number
  today?: string
}

export async function loadGrid(input: LoadGridInput): Promise<GridResponse> {
  const { ecclesia, entry } = input
  const kind = entry.kind
  const today = input.today ?? toISO(new Date())
  const monthsAhead = clampMonthsAhead(input.monthsAhead)
  const win = gridWindow(today, monthsAhead, Math.max(0, Math.floor(input.weeksBackExtra ?? 0)))
  const mode = storageModeOf(entry)

  const [records, overrides, ecclesiaData, programs] = await Promise.all([
    rowsFrom(ecclesia, kind, win.from, FAR_FUTURE),
    serviceOverrideRepository.listByDateRange(ecclesia, win.from, FAR_FUTURE),
    getEcclesiaByName(ecclesia).catch(() => null),
    inviteProgramRepository.listPrograms(ecclesia).catch(() => []),
  ])
  const overrideByDate = new Map(overrides.filter((o) => o.serviceType === kind).map((o) => [o.date, o]))
  const recordByDate = new Map<string, ScheduleRecord>()
  for (const r of records) {
    const d = normalizeToISODate(r.date)
    if (d && !recordByDate.has(d)) recordByDate.set(d, r)
  }

  // Invitation states, per linked program.
  const linked = programs.filter((p) => p.active && p.link?.scheduleId === kind)
  const inviteFields: GridResponse['inviteFields'] = {}
  const invitationAt = new Map<string, InvitationCell>() // `${date}#${field}`
  const bookingDates = new Set<string>()
  if (linked.length > 0) {
    const allInvites = await speakerInviteRepository.listInvitesByEcclesia(ecclesia).catch(() => [])
    const names = new Map<string, string>()
    const nameOf = async (personId: string) => {
      if (!names.has(personId)) {
        const p = await personRepository.getById(personId).catch(() => null)
        names.set(personId, p ? `${p.firstName} ${p.lastName}`.trim() : '')
      }
      return names.get(personId) ?? ''
    }
    for (const program of linked) {
      const field = program.link!.field
      inviteFields[field] = { programId: program.programId, programName: program.name }
      const bookings = await speakerInviteRepository.listBookings(ecclesia, program.programId, win.from, FAR_FUTURE)
      for (const b of bookings) {
        bookingDates.add(b.date)
        invitationAt.set(`${b.date}#${field}`, {
          state: 'accepted',
          programId: program.programId,
          programName: program.name,
          ...(b.inviteId ? { inviteId: b.inviteId } : {}),
          name: await nameOf(b.personId),
        })
      }
      for (const inv of allInvites.filter((i) => i.type === program.programId && i.status === 'sent')) {
        for (const od of inv.offeredDates) {
          if (od.date < win.from) continue
          const key = `${od.date}#${field}`
          if (invitationAt.get(key)?.state === 'accepted') continue
          const prev = invitationAt.get(key)
          const entryNow = { inviteId: inv.inviteId, name: await nameOf(inv.inviteePersonId) }
          invitationAt.set(key, {
            state: 'invited',
            programId: program.programId,
            programName: program.name,
            invites: [...(prev && prev.state === 'invited' ? prev.invites : []), entryNow],
          })
        }
      }
    }
  }

  // Which dates have anything stored (they become rows even off the cadence).
  const stored = new Set<string>()
  for (const [d, r] of recordByDate) if (hasContent(r, undefined)) stored.add(d)
  for (const [d, o] of overrideByDate) if (hasContent(undefined, o) || o.status) stored.add(d)
  for (const d of bookingDates) stored.add(d)
  for (const k of invitationAt.keys()) stored.add(k.split('#')[0])

  const config = mergeWithCatalogue(ecclesiaData?.scheduleConfig, { keepSavedOrder: true })[kind]
  const plan = planRows({
    window: win,
    dowFor: (d) => resolveServiceTime(ecclesiaData?.scheduleConfig, kind, new Date(`${d}T12:00:00Z`)).expectedDayOfWeek,
    stored,
  })

  const columns: GridColumn[] = config.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: SCHEDULE_TYPE_CATALOGUE[kind].fields.find((d) => d.key === f.key)!.type,
    enabled: f.enabled,
  }))

  const rows: GridRow[] = plan.map(({ date, section }) => {
    const state: DateState = { record: recordByDate.get(date) ?? null, override: overrideByDate.get(date) ?? null }
    const cells: Record<string, GridCell> = {}
    for (const col of columns) {
      const cell = readCell(mode, kind, col.key, state)
      const invitation = invitationAt.get(`${date}#${col.key}`)
      cells[col.key] = { ...cell, ...(invitation ? { invitation } : {}) }
    }
    const cancelled = state.override?.status === 'cancelled'
    const filled = hasContent(state.record ?? undefined, state.override ?? undefined) || bookingDates.has(date)
    return {
      date,
      section,
      state: cancelled ? 'cancelled' : filled ? 'filled' : 'coming-soon',
      ...(cancelled && state.override?.message ? { cancelNote: state.override.message } : {}),
      cells,
    }
  })

  return {
    ecclesia,
    scheduleId: kind,
    name: entry.name,
    storage: mode,
    today,
    monthsAhead,
    window: win,
    columns,
    rows,
    inviteFields,
  }
}

