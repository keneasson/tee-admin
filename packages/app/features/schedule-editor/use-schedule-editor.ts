import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sameCell, type CellValue } from '../../utils/schedule-cells/cell-types'
import { clampMonthsAhead, DEFAULT_MONTHS_AHEAD } from '../../utils/schedule-cells/rows'
import type { ScheduleEditorApi } from './api'
import type { CellWrite, CellWriteResult, GridCell, GridColumn, GridResponse, GridRow } from './types'

/**
 * The schedule editor's state machine (docs/NATIVE_SCHEDULE_EDITOR.md §3):
 * loading, per-cell saving with a "Saved" tick, conflicts ("Changed by {name}"),
 * the "this releases an accepted invitation" question, undo / redo of your own
 * edits, added dates, "No meeting this week", and column choices. Shared: the
 * grid that draws it is a render slot (web today, native later).
 */

export const cellKey = (date: string, field: string) => `${date}#${field}`

export type CellStatus = 'saving' | 'saved' | 'error'

export interface CellConflict {
  message: string
  /** What is stored now (the other editor's value). */
  theirs: GridCell
  /** What this editor tried to save. */
  mine: unknown
}

export interface PendingRelease {
  message: string
  writes: Array<{ date: string; field: string; value: unknown }>
}

interface HistoryEntry {
  date: string
  field: string
  before: CellValue
  after: CellValue
}

export interface UseScheduleEditorOptions {
  api: ScheduleEditorApi
  initialMonthsAhead?: number
  onMonthsAheadChange?: (n: number) => void
}

const blankCell = (): GridCell => ({ value: null, version: 0 })

export function useScheduleEditor({ api, initialMonthsAhead, onMonthsAheadChange }: UseScheduleEditorOptions) {
  const [grid, setGrid] = useState<GridResponse | null>(null)
  const [rows, setRows] = useState<GridRow[]>([])
  const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [monthsAhead, setMonthsAheadState] = useState(clampMonthsAhead(initialMonthsAhead ?? DEFAULT_MONTHS_AHEAD))
  const [weeksBack, setWeeksBack] = useState(0)
  const [status, setStatus] = useState<Record<string, CellStatus>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [conflicts, setConflicts] = useState<Record<string, CellConflict>>({})
  const [pendingRelease, setPendingRelease] = useState<PendingRelease | null>(null)
  const [undoStack, setUndoStack] = useState<HistoryEntry[][]>([])
  const [redoStack, setRedoStack] = useState<HistoryEntry[][]>([])
  const rowsRef = useRef<GridRow[]>([])
  rowsRef.current = rows
  const gridRef = useRef<GridResponse | null>(null)
  gridRef.current = grid

  const load = useCallback(async () => {
    setLoading(true)
    const res = await api.loadGrid(monthsAhead, weeksBack)
    setLoading(false)
    if (!res.ok) {
      setLoadError({ status: res.status, message: res.error.error || 'Could not load this schedule.' })
      return
    }
    setLoadError(null)
    setGrid(res.data)
    // Keep dates the editor added by hand that have nothing stored yet.
    const loaded = new Set(res.data.rows.map((r) => r.date))
    const added = rowsRef.current.filter((r) => !loaded.has(r.date) && r.state === 'coming-soon')
    setRows(mergeRows(res.data.rows, added, res.data))
  }, [api, monthsAhead, weeksBack])

  useEffect(() => {
    void load()
  }, [load])

  const setMonthsAhead = useCallback(
    (n: number) => {
      const v = clampMonthsAhead(n)
      setMonthsAheadState(v)
      onMonthsAheadChange?.(v)
    },
    [onMonthsAheadChange]
  )

  const columns: GridColumn[] = useMemo(() => (grid ? grid.columns.filter((c) => c.enabled) : []), [grid])

  const patchCell = useCallback((date: string, field: string, cell: Partial<GridCell> | GridCell) => {
    setRows((prev) =>
      prev.map((r) =>
        r.date !== date
          ? r
          : {
              ...r,
              state: r.state === 'coming-soon' ? 'filled' : r.state,
              cells: { ...r.cells, [field]: { ...(r.cells[field] ?? blankCell()), ...cell } },
            }
      )
    )
  }, [])

  const mark = (key: string, s: CellStatus | null) =>
    setStatus((prev) => {
      const next = { ...prev }
      if (s) next[key] = s
      else delete next[key]
      return next
    })

  /**
   * Save cells (typing, toggling, fill-down, paste). Each cell is written on its own;
   * the result of each is applied to that cell only.
   */
  const write = useCallback(
    async (writes: Array<{ date: string; field: string; value: unknown; releaseBooking?: boolean }>, opts: { history?: boolean } = {}) => {
      const history = opts.history !== false
      const todo: Array<CellWrite & { before: CellValue }> = []
      for (const w of writes) {
        const cell = rowsRef.current.find((r) => r.date === w.date)?.cells[w.field] ?? blankCell()
        const col = gridRef.current?.columns.find((c) => c.key === w.field)
        if (!col) continue
        const same = typeof w.value === 'string' ? false : sameCell(col.type, cell.value, w.value as CellValue)
        if (same && !w.releaseBooking) continue
        todo.push({ date: w.date, field: w.field, value: w.value, expectedVersion: cell.version, before: cell.value, ...(w.releaseBooking ? { releaseBooking: true } : {}) })
      }
      if (todo.length === 0) return
      for (const t of todo) {
        const k = cellKey(t.date, t.field)
        mark(k, 'saving')
        setErrors((e) => {
          const { [k]: _gone, ...rest } = e
          return rest
        })
        setConflicts((c) => {
          const { [k]: _gone, ...rest } = c
          return rest
        })
      }
      const res = await api.writeCells(todo.map(({ before: _b, ...w }) => w))
      if (!res.ok) {
        for (const t of todo) {
          const k = cellKey(t.date, t.field)
          mark(k, 'error')
          setErrors((e) => ({ ...e, [k]: res.error.error || 'Could not save. Try again.' }))
        }
        return
      }
      const done: HistoryEntry[] = []
      const release: PendingRelease = { message: '', writes: [] }
      for (const item of res.data.results) {
        const k = cellKey(item.date, item.field)
        const r: CellWriteResult = item.result
        const t = todo.find((x) => x.date === item.date && x.field === item.field)
        if (r.ok) {
          patchCell(item.date, item.field, r.cell)
          mark(k, 'saved')
          if (t) done.push({ date: item.date, field: item.field, before: t.before, after: r.cell.value })
          setTimeout(() => mark(k, null), 2500)
        } else if (r.code === 'CONFLICT') {
          patchCell(item.date, item.field, r.current)
          mark(k, null)
          setConflicts((c) => ({ ...c, [k]: { message: r.message, theirs: r.current, mine: t?.value } }))
        } else if (r.code === 'RELEASES_BOOKING') {
          mark(k, null)
          release.message = r.message
          release.writes.push({ date: item.date, field: item.field, value: t?.value })
        } else {
          mark(k, 'error')
          setErrors((e) => ({ ...e, [k]: r.message }))
        }
      }
      if (release.writes.length > 0) setPendingRelease(release)
      if (history && done.length > 0) {
        setUndoStack((s) => [...s.slice(-49), done])
        setRedoStack([])
      }
    },
    [api, patchCell]
  )

  const confirmRelease = useCallback(async () => {
    const p = pendingRelease
    setPendingRelease(null)
    if (p) await write(p.writes.map((w) => ({ ...w, releaseBooking: true })))
  }, [pendingRelease, write])
  const cancelRelease = useCallback(() => setPendingRelease(null), [])

  /** "Keep theirs" drops our edit; "Use mine" sends it again against their version. */
  const resolveConflict = useCallback(
    async (date: string, field: string, choice: 'keep' | 'mine') => {
      const k = cellKey(date, field)
      const c = conflicts[k]
      if (!c) return
      setConflicts((all) => {
        const { [k]: _gone, ...rest } = all
        return rest
      })
      if (choice === 'mine') await write([{ date, field, value: c.mine }])
    },
    [conflicts, write]
  )

  const undo = useCallback(async () => {
    const entry = undoStack[undoStack.length - 1]
    if (!entry) return
    setUndoStack((s) => s.slice(0, -1))
    setRedoStack((s) => [...s, entry])
    await write(entry.map((e) => ({ date: e.date, field: e.field, value: e.before })), { history: false })
  }, [undoStack, write])

  const redo = useCallback(async () => {
    const entry = redoStack[redoStack.length - 1]
    if (!entry) return
    setRedoStack((s) => s.slice(0, -1))
    setUndoStack((s) => [...s, entry])
    await write(entry.map((e) => ({ date: e.date, field: e.field, value: e.after })), { history: false })
  }, [redoStack, write])

  /** Add a date (an extra meeting, or a booking years ahead). Nothing is stored until a cell is filled. */
  const addDate = useCallback((date: string): string | null => {
    const g = gridRef.current
    if (!g) return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return 'Enter a date like 2027-03-14.'
    if (rowsRef.current.some((r) => r.date === date)) return null
    const row: GridRow = {
      date,
      section: date > g.window.to ? 'booked-ahead' : 'sequential',
      state: 'coming-soon',
      cells: Object.fromEntries(g.columns.map((c) => [c.key, blankCell()])),
    }
    setRows((prev) => mergeRows(prev, [row], g))
    return null
  }, [])

  const setCancelled = useCallback(
    async (date: string, cancelled: boolean, note?: string) => {
      const res = await api.setCancelled(date, cancelled, note)
      if (!res.ok) {
        setErrors((e) => ({ ...e, [cellKey(date, '*')]: res.error.error || 'Could not save.' }))
        return
      }
      setRows((prev) =>
        prev.map((r) =>
          r.date !== date
            ? r
            : cancelled
              ? { ...r, state: 'cancelled', ...(note?.trim() ? { cancelNote: note.trim() } : { cancelNote: undefined }) }
              : { ...r, state: Object.values(r.cells).some((c) => c.value !== null && c.value !== false) ? 'filled' : 'coming-soon', cancelNote: undefined }
        )
      )
    },
    [api]
  )

  const saveColumns = useCallback(
    async (next: Array<{ key: string; enabled: boolean }>) => {
      const g = gridRef.current
      if (!g) return
      const byKey = new Map(g.columns.map((c) => [c.key, c]))
      const ordered = next.map((n) => ({ ...byKey.get(n.key)!, enabled: n.enabled })).filter((c) => byKey.has(c.key))
      setGrid({ ...g, columns: ordered })
      const res = await api.saveColumns(next)
      if (!res.ok) setErrors((e) => ({ ...e, columns: res.error.error || 'Could not save the columns.' }))
    },
    [api]
  )

  const loadEarlier = useCallback(() => setWeeksBack((w) => w + 12), [])

  return {
    grid,
    rows,
    columns,
    loading,
    loadError,
    monthsAhead,
    setMonthsAhead,
    status,
    errors,
    conflicts,
    pendingRelease,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    write,
    undo,
    redo,
    confirmRelease,
    cancelRelease,
    resolveConflict,
    addDate,
    setCancelled,
    saveColumns,
    loadEarlier,
    reload: load,
  }
}

/** Rows by date; the booked-ahead section follows the sequential one. */
function mergeRows(base: GridRow[], extra: GridRow[], grid: GridResponse): GridRow[] {
  const byDate = new Map<string, GridRow>()
  for (const r of [...base, ...extra]) if (!byDate.has(r.date)) byDate.set(r.date, r)
  const all = [...byDate.values()].map((r) => ({ ...r, section: r.date > grid.window.to ? ('booked-ahead' as const) : ('sequential' as const) }))
  return all.sort((a, b) =>
    a.section === b.section ? a.date.localeCompare(b.date) : a.section === 'sequential' ? -1 : 1
  )
}

