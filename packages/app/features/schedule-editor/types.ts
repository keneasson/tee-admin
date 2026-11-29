/**
 * The wire contract of the schedule editor (docs/NATIVE_SCHEDULE_EDITOR.md §7),
 * declared once: the API (apps/next) and the screen both import it.
 */
import type { CellType, ScheduleTypeKey } from '../../config/schedule-fields'
import type { CellValue } from '../../utils/schedule-cells/cell-types'

export interface GridColumn {
  key: string
  label: string
  type: CellType
  /** Hidden in this ecclesia's saved selection; still listed so the header menu can show it. */
  enabled: boolean
}

export type InvitationCell =
  | { state: 'invited'; programId: string; programName: string; invites: Array<{ inviteId: string; name: string }> }
  | { state: 'accepted'; programId: string; programName: string; inviteId?: string; name?: string }

export interface GridCell {
  value: CellValue
  /** Send back as `expectedVersion` when saving this cell. */
  version: number
  updatedByName?: string
  updatedAt?: string
  invitation?: InvitationCell
}

export interface GridRow {
  date: string
  section: 'sequential' | 'booked-ahead'
  /** 'coming-soon' = nothing entered yet (greyed, not stored). */
  state: 'filled' | 'coming-soon' | 'cancelled'
  cancelNote?: string
  cells: Record<string, GridCell>
}

export interface GridResponse {
  ecclesia: string
  scheduleId: ScheduleTypeKey
  name: string
  /** Where edits go: the row itself, or the overlay that wins over the sheet. */
  storage: 'native' | 'overlay'
  today: string
  monthsAhead: number
  window: { from: string; to: string }
  columns: GridColumn[]
  rows: GridRow[]
  /** The linked invitation program per field, so an empty cell can offer "Invite…". */
  inviteFields: Record<string, { programId: string; programName: string }>
}

export interface CellWrite {
  date: string
  field: string
  value: unknown
  expectedVersion: number
  releaseBooking?: boolean
}

export type CellWriteResult =
  | { ok: true; cell: GridCell }
  | { ok: false; code: 'INVALID' | 'NOT_FOUND'; message: string }
  | { ok: false; code: 'CONFLICT'; message: string; current: GridCell }
  /** Typing over an accepted speaker: ask first, then resend with `releaseBooking: true`. */
  | { ok: false; code: 'RELEASES_BOOKING'; message: string; current: GridCell }

export interface CellsResponse {
  results: Array<{ date: string; field: string; result: CellWriteResult }>
}
