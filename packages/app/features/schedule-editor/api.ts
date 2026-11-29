import { callApi, scoped } from '../ecclesia-schedules/api'
import type { CellsResponse, CellWrite, GridResponse } from './types'
import type { ApiResult } from '../ecclesia-schedules/types'

/** The schedule editor's calls. `ecclesia` is set only when the owner edits another ecclesia. */
export function createScheduleEditorApi(scheduleId: string, ecclesia: string | null) {
  const base = `/api/schedules/${encodeURIComponent(scheduleId)}`
  return {
    loadGrid: (monthsAhead: number, weeksBack: number): Promise<ApiResult<GridResponse>> =>
      callApi<GridResponse>(scoped(`${base}/grid`, ecclesia, { monthsAhead: String(monthsAhead), weeksBack: String(weeksBack) })),
    writeCells: (cells: CellWrite[]): Promise<ApiResult<CellsResponse>> =>
      callApi<CellsResponse>(scoped(`${base}/cells`, ecclesia), { method: 'PATCH', body: { cells } }),
    setCancelled: (date: string, cancelled: boolean, note?: string): Promise<ApiResult<{ ok: true }>> =>
      callApi(scoped(`${base}/cells`, ecclesia), { method: 'PATCH', body: { occurrence: { date, cancelled, note } } }),
    saveColumns: (fields: Array<{ key: string; enabled: boolean }>): Promise<ApiResult<{ ok: true }>> =>
      callApi(scoped(`${base}/columns`, ecclesia), { method: 'PUT', body: { fields } }),
    searchPeople: (q: string) =>
      callApi<{ candidates: Array<{ personId: string; displayName: string; ecclesia?: string }> }>(
        scoped(`${base}/people`, ecclesia, { q })
      ),
    resolveName: (name: string) =>
      callApi<
        | { status: 'matched'; personId: string; displayName: string }
        | { status: 'ambiguous' | 'typo'; candidates?: Array<{ personId: string; displayName: string; ecclesia?: string }>; suggestions?: Array<{ personId: string; displayName: string; ecclesia?: string }> }
        | { status: 'none' }
      >(scoped(`${base}/people`, ecclesia), { method: 'POST', body: { action: 'resolve', name } }),
    addVisitor: (v: { firstName: string; lastName: string; ecclesia: string; email?: string }) =>
      callApi<{ personId: string; displayName: string }>(scoped(`${base}/people`, ecclesia), {
        method: 'POST',
        body: { action: 'visitor', ...v },
      }),
  }
}

export type ScheduleEditorApi = ReturnType<typeof createScheduleEditorApi>
