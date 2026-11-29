import { NextResponse } from 'next/server'
import { scheduleEditorContext } from '@/utils/schedule-editor/context'
import { loadGrid } from '@/utils/schedule-editor/grid'
import { noStore } from '@/utils/ecclesia-schedules/http'

/**
 * GET /api/schedules/[scheduleId]/grid[?ecclesia=X][&monthsAhead=3..24][&weeksBack=n]
 *   → GridResponse (docs/NATIVE_SCHEDULE_EDITOR.md §7): merged rows, columns,
 *     cell versions and invitation states.
 * Owner, or the Recording Brother / a Rep of the ecclesia. 403 for anyone else.
 */
export async function GET(request: Request, { params }: { params: Promise<{ scheduleId: string }> }) {
  const { scheduleId } = await params
  const ctx = await scheduleEditorContext(request, scheduleId)
  if (!ctx.ok) return ctx.response
  const q = new URL(request.url).searchParams
  const grid = await loadGrid({
    ecclesia: ctx.ecclesia,
    entry: ctx.entry,
    monthsAhead: Number(q.get('monthsAhead')) || undefined,
    weeksBackExtra: Number(q.get('weeksBack')) || 0,
  })
  return NextResponse.json(grid, { headers: noStore })
}
