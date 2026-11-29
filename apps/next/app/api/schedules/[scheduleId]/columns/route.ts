import { NextResponse } from 'next/server'
import { SCHEDULE_TYPE_CATALOGUE, mergeWithCatalogue, type ScheduleTypeKey } from '@my/app/config/schedule-fields'
import { scheduleEditorContext } from '@/utils/schedule-editor/context'
import { badRequest, noStore, readJson } from '@/utils/ecclesia-schedules/http'
import { getEcclesiaByName, updateEcclesiaScheduleKind } from '@/utils/dynamodb/locations'

/**
 * PUT /api/schedules/[scheduleId]/columns[?ecclesia=X]
 *   body { fields: [{ key, enabled }] }  — in the order the columns should appear
 *
 * Show / hide / reorder from the grid's header menu. It writes the ecclesia's
 * existing per-ecclesia field selection (`scheduleConfig`, labels untouched),
 * the same store the ecclesia settings use. Same gate as the grid.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ scheduleId: string }> }) {
  const { scheduleId } = await params
  const ctx = await scheduleEditorContext(request, scheduleId)
  if (!ctx.ok) return ctx.response
  const body = await readJson(request)
  const fields = body?.fields
  const kind = ctx.entry.kind as ScheduleTypeKey
  const known = new Set(SCHEDULE_TYPE_CATALOGUE[kind].fields.map((f) => f.key))
  if (
    !Array.isArray(fields) ||
    fields.some((f) => typeof f?.key !== 'string' || !known.has(f.key) || typeof f.enabled !== 'boolean') ||
    new Set(fields.map((f: any) => f.key)).size !== fields.length
  ) {
    return badRequest('Send each field once, as { key, enabled }.')
  }
  const ecclesia = await getEcclesiaByName(ctx.ecclesia)
  if (!ecclesia) return NextResponse.json({ error: 'Ecclesia not found.', code: 'NOT_FOUND' }, { status: 404, headers: noStore })

  // Only this kind is written, and only if nobody changed it since we read it.
  const previous = (ecclesia.scheduleConfig as Record<string, any> | undefined)?.[kind]
  const current = mergeWithCatalogue(ecclesia.scheduleConfig, { keepSavedOrder: true })[kind]
  const labels = new Map(current.fields.map((f) => [f.key, f.label]))
  const picked = new Set<string>(fields.map((f: any) => f.key))
  const next = {
    ...current,
    fields: [
      ...fields.map((f: any) => ({ key: f.key as string, label: labels.get(f.key) ?? f.key, enabled: f.enabled as boolean })),
      ...current.fields.filter((f) => !picked.has(f.key)),
    ],
  }
  const saved = await updateEcclesiaScheduleKind(ctx.ecclesia, kind, next, previous)
  if (!saved) {
    return NextResponse.json(
      { error: 'Someone else just changed these columns. Reload the schedule and try again.', code: 'CONFLICT' },
      { status: 409, headers: noStore }
    )
  }
  return NextResponse.json({ ok: true }, { headers: noStore })
}
