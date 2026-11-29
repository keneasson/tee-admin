import { NextResponse } from 'next/server'
import { scheduleEditorContext } from '@/utils/schedule-editor/context'
import { acceptedBookingFor } from '@/utils/schedule-editor/release'
import { resolvePersonName } from '@/utils/schedule-editor/people'
import { cancelByInviter } from '@/utils/speaker-invites/service'
import { badRequest, noStore, readJson } from '@/utils/ecclesia-schedules/http'
import { isISODay, loadDateState, readCell, setScheduleCells, storageModeOf, type PasteCell } from '@my/app/provider/schedule-cells/store'
import { serviceOverrideRepository } from '@my/app/provider/dynamodb/repositories/service-override-repository'
import { sameCell, checkCell } from '@my/app/utils/schedule-cells/cell-types'
import { fieldCellType, type ScheduleTypeKey } from '@my/app/config/schedule-fields'
import type { CellsResponse, GridCell } from '@my/app/features/schedule-editor/types'

const MAX_CELLS = 500

/**
 * PATCH /api/schedules/[scheduleId]/cells[?ecclesia=X]
 *   body { cells: [{ date, field, value, expectedVersion, releaseBooking? }] }
 *     → { results: [{ date, field, result }] }   one result per cell, applied independently
 *   body { occurrence: { date, cancelled, note? } }   "No meeting this week"
 *     → { ok: true }
 *
 * Every write goes through `setScheduleCell` and is conditional on the cell's
 * version. A cell that has changed since the editor loaded it comes back as
 * CONFLICT with what is there now (nothing is overwritten). Typing over an
 * ACCEPTED speaker booking needs `releaseBooking: true`; the booking is then
 * cancelled the way the inviter's cancel does, which sends the existing email.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ scheduleId: string }> }) {
  const { scheduleId } = await params
  const ctx = await scheduleEditorContext(request, scheduleId)
  if (!ctx.ok) return ctx.response
  const body = await readJson(request)
  if (!body) return badRequest('Invalid JSON body')
  const kind = ctx.entry.kind as ScheduleTypeKey

  if (body.occurrence) {
    const { date, cancelled, note } = body.occurrence as { date?: string; cancelled?: boolean; note?: string }
    if (!isISODay(date) || typeof cancelled !== 'boolean') return badRequest('occurrence needs a date and cancelled true/false.')
    await serviceOverrideRepository.setCancelled({
      ecclesia: ctx.ecclesia,
      serviceType: kind,
      date,
      cancelled,
      note: typeof note === 'string' ? note.slice(0, 300) : undefined,
      by: ctx.person.personId,
    })
    return NextResponse.json({ ok: true }, { headers: noStore })
  }

  if (!Array.isArray(body.cells) || body.cells.length === 0 || body.cells.length > MAX_CELLS) {
    return badRequest(`Send between 1 and ${MAX_CELLS} cells.`)
  }
  const cells = body.cells as Array<PasteCell & { releaseBooking?: boolean }>
  const mode = storageModeOf(ctx.entry)
  const by = { personId: ctx.person.personId, name: ctx.byName }
  const blocked: CellsResponse['results'] = []
  const ready: PasteCell[] = []

  for (const c of cells) {
    const field = String(c.field)
    const type = fieldCellType(kind, field)
    const booking = isISODay(c.date) ? await acceptedBookingFor(ctx.ecclesia, kind, field, c.date) : null
    if (booking) {
      const next = checkCell(type, c.value)
      const state = await loadDateState(ctx.ecclesia, kind, c.date)
      const current = readCell(mode, kind, field, state)
      const changing = next.ok && !sameCell(type, current.value, next.value)
      if (changing) {
        if (!c.releaseBooking) {
          blocked.push({
            date: c.date,
            field,
            result: {
              ok: false,
              code: 'RELEASES_BOOKING',
              message: `This releases ${booking.name}'s accepted invitation. Continue?`,
              current: current as GridCell,
            },
          })
          continue
        }
        if (booking.inviteId) {
          const cancelled = await cancelByInviter(booking.inviteId, { personId: by.personId, trust: 'authenticated' })
          if (!cancelled.ok) {
            blocked.push({ date: c.date, field, result: { ok: false, code: 'INVALID', message: cancelled.message } })
            continue
          }
          // The cancel wrote the cell: carry on from its new version.
          const after = readCell(mode, kind, field, await loadDateState(ctx.ecclesia, kind, c.date))
          ready.push({ date: c.date, field, value: c.value, expectedVersion: after.version })
          continue
        }
      }
    }
    ready.push({ date: c.date, field, value: c.value, expectedVersion: c.expectedVersion })
  }

  // A typed or pasted person name with no pick behind it is matched to the
  // directory here: one exact match is linked, anything else is stored as typed
  // and shows "Not matched" until someone resolves it.
  for (const r of ready) {
    if (fieldCellType(kind, r.field) !== 'person') continue
    const v = r.value as { name?: string; personId?: string } | string | null
    const name = typeof v === 'string' ? v.trim() : v?.name?.trim()
    if (!name || (typeof v === 'object' && v?.personId)) continue
    const m = await resolvePersonName(name).catch(() => null)
    r.value = m?.status === 'matched' ? { name: m.displayName, personId: m.personId } : { name }
  }

  const written = await setScheduleCells({ ecclesia: ctx.ecclesia, scheduleId, by }, ready)
  const results: CellsResponse['results'] = [
    ...blocked,
    ...written.map((w) => ({
      date: w.date,
      field: w.field,
      result: (w.result.ok
        ? { ok: true as const, cell: w.result.cell as GridCell }
        : w.result.code === 'CONFLICT'
          ? { ...w.result, current: w.result.current as GridCell }
          : w.result) as CellsResponse['results'][number]['result'],
    })),
  ]
  return NextResponse.json({ results } satisfies CellsResponse, { headers: noStore })
}
