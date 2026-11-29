'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table'
import { useTheme } from '@my/ui'
import { CellDisplay, ComingSoonBadge, InviteGhost } from '@my/ui/src/schedule-grid'
import { cellKey, type GridSlotProps, type GridRow, type GridCell, type GridColumn } from '@my/app/features/schedule-editor'
import { copyText, type CellValue, type PersonCell } from '@my/app/utils/schedule-cells/cell-types'
import { parseClipboard, planPaste, toClipboard } from '@my/app/utils/schedule-cells/paste'
import { openingDate } from '@my/app/utils/schedule-cells/rows'
import { CellEditor, type Move } from './cell-editors'

/**
 * The schedule grid (docs/NATIVE_SCHEDULE_EDITOR.md §3): TanStack Table (headless)
 * for the column / row model, our own markup and TEE colours for the rest. Web only;
 * mounted through the screen's `renderGrid` slot (ADR-0003).
 *
 * Keyboard like Sheets: arrows, Tab / Shift+Tab, Enter edits (Enter again saves and
 * moves down), Esc cancels, typing replaces, Delete clears, copy / paste a block
 * (also from Sheets or Excel), Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z or +Y redo.
 * Mouse: click selects (shift-click or drag extends), double-click edits, drag the
 * corner to fill down.
 */

interface Pos {
  row: number
  col: number
}
interface Range {
  r1: number
  c1: number
  r2: number
  c2: number
}

const rangeOf = (a: Pos, b: Pos): Range => ({
  r1: Math.min(a.row, b.row),
  r2: Math.max(a.row, b.row),
  c1: Math.min(a.col, b.col),
  c2: Math.max(a.col, b.col),
})

const DATE_W = 150
const CELL_W = 190

function fmtDate(date: string): { weekday: string; rest: string } {
  const d = new Date(`${date}T12:00:00Z`)
  return {
    weekday: d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }),
    rest: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
  }
}

export function WebScheduleGrid({ editor, api, ecclesia, onInvite, onOpenInvitation }: GridSlotProps) {
  const theme = useTheme()
  const c = (name: string, fallback: string) => ((theme as any)[name]?.get?.() as string | undefined) ?? fallback
  const bg = c('background', '#fff')
  const border = c('borderColor', '#ddd')
  const muted = c('colorSecondary', '#666')

  const { rows, columns, grid, status, errors, conflicts } = editor
  const today = grid?.today ?? ''
  const firstBooked = rows.findIndex((r) => r.section === 'booked-ahead')

  const data = rows
  const colDefs = useMemo<ColumnDef<GridRow>[]>(
    () => [
      { id: '__date', header: 'Date', accessorFn: (r) => r.date },
      ...columns.map(
        (col): ColumnDef<GridRow> => ({
          id: col.key,
          header: col.label,
          accessorFn: (r) => r.cells[col.key]?.value ?? null,
        })
      ),
    ],
    [columns]
  )
  const table = useReactTable({ data, columns: colDefs, getCoreRowModel: getCoreRowModel(), getRowId: (r) => r.date })
  const tableRows = table.getRowModel().rows

  const [active, setActive] = useState<Pos>({ row: 0, col: 0 })
  const [anchor, setAnchor] = useState<Pos>({ row: 0, col: 0 })
  const [editing, setEditing] = useState<{ pos: Pos; initial?: string } | null>(null)
  const [dragging, setDragging] = useState<'select' | 'fill' | null>(null)
  const [fillTo, setFillTo] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [noMeetingFor, setNoMeetingFor] = useState<string | null>(null)
  const [noMeetingNote, setNoMeetingNote] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const range = rangeOf(anchor, active)

  const colAt = (i: number): GridColumn | undefined => columns[i]
  const rowAt = (i: number): GridRow | undefined => rows[i]
  const cellAt = (r: number, cIdx: number): GridCell | undefined => {
    const row = rowAt(r)
    const col = colAt(cIdx)
    return row && col ? row.cells[col.key] : undefined
  }

  const focusBox = () => box.current?.focus({ preventScroll: true })

  // Open scrolled to the coming Sunday (or the next meeting).
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || rows.length === 0 || !box.current) return
    opened.current = true
    const target = openingDate(today, rows.filter((r) => r.section === 'sequential').map((r) => r.date))
    if (!target) return
    const el = box.current.querySelector<HTMLElement>(`[data-date="${target}"]`)
    if (el) box.current.scrollTop = Math.max(el.offsetTop - 56, 0)
    const idx = rows.findIndex((r) => r.date === target)
    if (idx >= 0) {
      setActive({ row: idx, col: 0 })
      setAnchor({ row: idx, col: 0 })
    }
  }, [rows, today])

  const select = useCallback(
    (pos: Pos, extend = false) => {
      const row = Math.min(Math.max(pos.row, 0), Math.max(rows.length - 1, 0))
      const col = Math.min(Math.max(pos.col, 0), Math.max(columns.length - 1, 0))
      setActive({ row, col })
      if (!extend) setAnchor({ row, col })
      requestAnimationFrame(() =>
        box.current
          ?.querySelector<HTMLElement>(`[data-r="${row}"][data-c="${col}"]`)
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      )
    },
    [rows.length, columns.length]
  )

  const valueText = (colIdx: number, cell: GridCell | undefined): string => {
    const col = colAt(colIdx)
    return col ? copyText(col.type, (cell?.value ?? null) as CellValue) : ''
  }

  const writeValue = (r: number, cIdx: number, value: unknown) => {
    const row = rowAt(r)
    const col = colAt(cIdx)
    if (!row || !col) return Promise.resolve()
    return editor.write([{ date: row.date, field: col.key, value }])
  }

  const clearRange = () => {
    const writes: Array<{ date: string; field: string; value: unknown }> = []
    for (let r = range.r1; r <= range.r2; r++)
      for (let cc = range.c1; cc <= range.c2; cc++) {
        const row = rowAt(r)
        const col = colAt(cc)
        if (row && col && row.state !== 'cancelled') writes.push({ date: row.date, field: col.key, value: null })
      }
    void editor.write(writes)
  }

  const beginEdit = (pos: Pos, initial?: string) => {
    const row = rowAt(pos.row)
    const col = colAt(pos.col)
    if (!row || !col || row.state === 'cancelled') return
    if (col.type === 'yesno') {
      const cur = row.cells[col.key]?.value === true
      void writeValue(pos.row, pos.col, !cur)
      return
    }
    setEditing({ pos, initial })
  }

  const onEditorCommit = (pos: Pos, value: CellValue, move: Move) => {
    setEditing(null)
    const cell = cellAt(pos.row, pos.col)
    const col = colAt(pos.col)
    const unchanged = col ? JSON.stringify(cell?.value ?? null) === JSON.stringify(value ?? null) : true
    if (!unchanged) void writeValue(pos.row, pos.col, value)
    if (move === 'down') select({ row: pos.row + 1, col: pos.col })
    else if (move === 'right') select(pos.col + 1 < columns.length ? { row: pos.row, col: pos.col + 1 } : { row: pos.row + 1, col: 0 })
    else if (move === 'left') select(pos.col > 0 ? { row: pos.row, col: pos.col - 1 } : { row: pos.row - 1, col: columns.length - 1 })
    requestAnimationFrame(focusBox)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    const k = e.key
    if (mod && k.toLowerCase() === 'z') {
      e.preventDefault()
      return void (e.shiftKey ? editor.redo() : editor.undo())
    }
    if (mod && k.toLowerCase() === 'y') {
      e.preventDefault()
      return void editor.redo()
    }
    if (mod) return // copy / cut / paste come through the clipboard events
    const extend = e.shiftKey
    const step = (dr: number, dc: number) => {
      e.preventDefault()
      select({ row: active.row + dr, col: active.col + dc }, extend)
    }
    if (k === 'ArrowDown') return step(1, 0)
    if (k === 'ArrowUp') return step(-1, 0)
    if (k === 'ArrowRight') return step(0, 1)
    if (k === 'ArrowLeft') return step(0, -1)
    if (k === 'Tab') {
      e.preventDefault()
      if (e.shiftKey) return select(active.col > 0 ? { row: active.row, col: active.col - 1 } : { row: active.row - 1, col: columns.length - 1 })
      return select(active.col + 1 < columns.length ? { row: active.row, col: active.col + 1 } : { row: active.row + 1, col: 0 })
    }
    if (k === 'Enter' || k === 'F2') {
      e.preventDefault()
      return beginEdit(active)
    }
    if (k === 'Escape') {
      setAnchor(active)
      return
    }
    if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault()
      return clearRange()
    }
    if (k === ' ' && colAt(active.col)?.type === 'yesno') {
      e.preventDefault()
      return beginEdit(active)
    }
    if (k.length === 1 && !e.altKey) {
      e.preventDefault()
      beginEdit(active, k)
    }
  }

  // ---- clipboard -----------------------------------------------------------
  const rangeMatrix = (): string[][] => {
    const m: string[][] = []
    for (let r = range.r1; r <= range.r2; r++) {
      const line: string[] = []
      for (let cc = range.c1; cc <= range.c2; cc++) line.push(valueText(cc, cellAt(r, cc)))
      m.push(line)
    }
    return m
  }
  const onCopy = (e: React.ClipboardEvent) => {
    if (editing) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', toClipboard(rangeMatrix()))
  }
  const onCut = (e: React.ClipboardEvent) => {
    onCopy(e)
    if (!editing) clearRange()
  }
  const onPaste = async (e: React.ClipboardEvent) => {
    if (editing) return
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    e.preventDefault()
    const matrix = parseClipboard(text)
    const plan = planPaste(
      matrix,
      { row: range.r1, col: range.c1 },
      rows.map((r) => r.date),
      columns.map((cc) => cc.key)
    )
    const writes = plan.targets
      .filter((t) => rows.find((r) => r.date === t.rowKey)?.state !== 'cancelled')
      .map((t) => {
        const type = columns.find((cc) => cc.key === t.columnKey)!.type
        const value: unknown = type === 'person' ? ({ name: t.text } as PersonCell) : type === 'place' ? { text: t.text } : t.text
        return { date: t.rowKey, field: t.columnKey, value }
      })
    setNote(`Pasting ${writes.length} cell${writes.length === 1 ? '' : 's'}…`)
    await editor.write(writes)
    setNote(
      `Pasted ${writes.length} cell${writes.length === 1 ? '' : 's'}.` +
        (plan.skipped > 0 ? ` ${plan.skipped} did not fit in the grid and were left out.` : '') +
        ' Check any cell marked in red or amber.'
    )
  }

  // ---- mouse: select, drag-select, fill ------------------------------------
  useEffect(() => {
    if (!dragging) return
    const up = () => {
      if (dragging === 'fill' && fillTo !== null && fillTo > range.r2) {
        const n = range.r2 - range.r1 + 1
        const writes: Array<{ date: string; field: string; value: unknown }> = []
        for (let r = range.r2 + 1; r <= fillTo; r++) {
          const target = rowAt(r)
          if (!target || target.state === 'cancelled') continue
          const srcRow = rowAt(range.r1 + ((r - range.r1) % n))!
          for (let cc = range.c1; cc <= range.c2; cc++) {
            const col = colAt(cc)!
            writes.push({ date: target.date, field: col.key, value: srcRow.cells[col.key]?.value ?? null })
          }
        }
        void editor.write(writes)
        setActive({ row: fillTo, col: range.c2 })
        setAnchor({ row: range.r1, col: range.c1 })
      }
      setDragging(null)
      setFillTo(null)
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [dragging, fillTo])

  const inRange = (r: number, cc: number) => r >= range.r1 && r <= range.r2 && cc >= range.c1 && cc <= range.c2
  const filling = (r: number) => dragging === 'fill' && fillTo !== null && r > range.r2 && r <= fillTo

  const th: CSSProperties = {
    position: 'sticky',
    top: 0,
    zIndex: 3,
    background: c('backgroundHover', '#f3f4f6'),
    borderBottom: `2px solid ${border}`,
    borderRight: `1px solid ${border}`,
    padding: '8px 10px',
    textAlign: 'left',
    fontWeight: 700,
    fontSize: 13,
    minWidth: CELL_W,
    whiteSpace: 'nowrap',
  }

  return (
    <div style={{ width: '100%', minWidth: 0 }}>
      <style>{`
        .sg-cell .sg-ghost{opacity:0}
        .sg-cell:hover .sg-ghost,.sg-cell[data-active="true"] .sg-ghost{opacity:1}
        .sg-scroll{scroll-padding-left:${DATE_W}px;scroll-padding-top:44px}
      `}</style>
      {note ? (
        <div role="status" style={{ padding: '6px 10px', fontSize: 13, color: muted }}>
          {note}
        </div>
      ) : null}
      <div
        ref={box}
        className="sg-scroll"
        tabIndex={0}
        role="grid"
        aria-label={`${grid?.name ?? 'Schedule'} grid`}
        aria-rowcount={rows.length}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onCut={onCut}
        onPaste={onPaste}
        style={{
          overflow: 'auto',
          maxHeight: '72vh',
          border: `1px solid ${border}`,
          borderRadius: 8,
          background: bg,
          outline: 'none',
          maxWidth: '100%',
        }}
      >
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: 'max-content', minWidth: '100%' }}>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) =>
                  h.id === '__date' ? (
                    <th key={h.id} style={{ ...th, left: 0, zIndex: 5, minWidth: DATE_W, width: DATE_W }}>
                      <button type="button" onClick={() => setColumnsOpen((o) => !o)} aria-expanded={columnsOpen} style={{ all: 'unset', cursor: 'pointer' }}>
                        Date · Columns ▾
                      </button>
                      {columnsOpen ? <ColumnsMenu editor={editor} onClose={() => setColumnsOpen(false)} border={border} bg={bg} /> : null}
                    </th>
                  ) : (
                    <th key={h.id} style={th} scope="col">
                      {flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  )
                )}
              </tr>
            ))}
          </thead>
          <tbody>
            {tableRows.map((tr, r) => {
              const row = tr.original
              const past = row.date < today
              const soon = row.state === 'coming-soon'
              const cancelled = row.state === 'cancelled'
              const booked = row.section === 'booked-ahead'
              const sepTop = r === firstBooked ? `4px solid ${c('yellow8', '#d9a400')}` : booked ? `2px solid ${c('yellow8', '#d9a400')}` : undefined
              const rowBg = booked ? c('yellow2', '#fffbe6') : soon ? c('gray2', '#f6f6f6') : bg
              const d = fmtDate(row.date)
              return (
                <tr key={tr.id} data-date={row.date} style={{ opacity: past ? 0.6 : 1 }}>
                  <th
                    scope="row"
                    style={{
                      position: 'sticky',
                      left: 0,
                      zIndex: 2,
                      background: rowBg,
                      borderRight: `1px solid ${border}`,
                      borderBottom: `1px solid ${border}`,
                      borderTop: sepTop,
                      padding: '6px 10px',
                      textAlign: 'left',
                      fontWeight: 600,
                      width: DATE_W,
                      minWidth: DATE_W,
                      verticalAlign: 'top',
                    }}
                  >
                    {r === firstBooked ? (
                      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: c('yellow11', '#8a6a00'), marginBottom: 2 }}>
                        Booked further ahead
                      </div>
                    ) : null}
                    <div>{`${d.weekday} ${d.rest}`}</div>
                    {soon ? <ComingSoonBadge /> : null}
                    <div style={{ marginTop: 2 }}>
                      {noMeetingFor === row.date ? (
                        <span style={{ display: 'grid', gap: 4 }}>
                          <input
                            aria-label="Note (optional)"
                            placeholder="Christmas break"
                            value={noMeetingNote}
                            onChange={(e) => setNoMeetingNote(e.target.value)}
                            onKeyDown={(e) => {
                              e.stopPropagation()
                              if (e.key === 'Enter') {
                                void editor.setCancelled(row.date, true, noMeetingNote)
                                setNoMeetingFor(null)
                              }
                              if (e.key === 'Escape') setNoMeetingFor(null)
                            }}
                            style={{ width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: 12 }}
                            autoFocus
                          />
                          <button
                            type="button"
                            style={{ fontSize: 12 }}
                            onClick={() => {
                              void editor.setCancelled(row.date, true, noMeetingNote)
                              setNoMeetingFor(null)
                            }}
                          >
                            No meeting
                          </button>
                        </span>
                      ) : cancelled ? (
                        <button type="button" style={{ fontSize: 12 }} onClick={() => void editor.setCancelled(row.date, false)}>
                          Meeting is on
                        </button>
                      ) : (
                        <button
                          type="button"
                          style={{ all: 'unset', cursor: 'pointer', fontSize: 12, color: muted, textDecoration: 'underline' }}
                          onClick={() => {
                            setNoMeetingNote('')
                            setNoMeetingFor(row.date)
                          }}
                        >
                          No meeting this week
                        </button>
                      )}
                    </div>
                  </th>
                  {cancelled ? (
                    <td colSpan={columns.length} style={{ borderBottom: `1px solid ${border}`, borderTop: sepTop, padding: '10px 12px', background: rowBg, color: muted }}>
                      No meeting this week{row.cancelNote ? ` · ${row.cancelNote}` : ''}
                    </td>
                  ) : (
                    columns.map((col, cc) => {
                      const cell = row.cells[col.key] ?? { value: null, version: 0 }
                      const k = cellKey(row.date, col.key)
                      const isActive = active.row === r && active.col === cc
                      const selected = inRange(r, cc)
                      const isEditing = editing?.pos.row === r && editing.pos.col === cc
                      const conflict = conflicts[k]
                      const inv = cell.invitation
                      const inviteField = grid?.inviteFields[col.key]
                      const unmatched = col.type === 'person' && cell.value !== null && !(cell.value as PersonCell).personId
                      return (
                        <td
                          key={col.key}
                          className="sg-cell"
                          data-r={r}
                          data-c={cc}
                          data-active={isActive}
                          role="gridcell"
                          aria-selected={selected}
                          onMouseDown={(e) => {
                            if ((e.target as HTMLElement).closest('[data-fill]')) return
                            if (isEditing) return
                            select({ row: r, col: cc }, e.shiftKey)
                            setDragging('select')
                            focusBox()
                          }}
                          onMouseEnter={() => {
                            if (dragging === 'select') select({ row: r, col: cc }, true)
                            if (dragging === 'fill') setFillTo(Math.max(r, range.r2))
                          }}
                          onDoubleClick={() => beginEdit({ row: r, col: cc })}
                          style={{
                            position: 'relative',
                            minWidth: CELL_W,
                            maxWidth: 320,
                            padding: '6px 8px',
                            verticalAlign: 'top',
                            background: filling(r) && cc >= range.c1 && cc <= range.c2 ? c('blue3', '#dbeafe') : selected ? c('blue2', '#eff6ff') : rowBg,
                            borderBottom: `1px solid ${border}`,
                            borderRight: `1px solid ${border}`,
                            borderTop: sepTop,
                            outline: isActive ? `2px solid ${c('blue9', '#2563eb')}` : undefined,
                            outlineOffset: -2,
                            cursor: 'cell',
                          }}
                        >
                          {isEditing ? (
                            <CellEditor
                              type={col.type}
                              value={cell.value as CellValue}
                              initialText={editing?.initial}
                              api={api}
                              ecclesia={ecclesia}
                              onCommit={(v, m) => onEditorCommit(editing!.pos, v, m)}
                              onCancel={() => {
                                setEditing(null)
                                requestAnimationFrame(focusBox)
                              }}
                            />
                          ) : (
                            <div
                              onClick={() => {
                                if (inv?.state === 'invited' && cell.value === null && inv.invites[0]) onOpenInvitation(inv.invites[0].inviteId)
                                else if (inv?.state === 'accepted' && inv.inviteId && isActive) onOpenInvitation(inv.inviteId)
                                else if (unmatched && isActive) beginEdit({ row: r, col: cc })
                                else if (col.type === 'yesno' && isActive) beginEdit({ row: r, col: cc })
                              }}
                              style={{ minHeight: 24 }}
                            >
                              {cell.value === null && inv?.state === 'invited' ? (
                                <CellDisplay type={col.type} value={null} invitedNames={inv.invites.map((i) => i.name)} />
                              ) : cell.value === null && !soon && inviteField && !inv ? (
                                <span
                                  className="sg-ghost"
                                  role="button"
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onInvite(row.date, col.key, inviteField.programId)
                                  }}
                                  style={{ cursor: 'pointer' }}
                                >
                                  <InviteGhost />
                                </span>
                              ) : cell.value === null && soon && inviteField ? (
                                <span className="sg-ghost" role="button" tabIndex={-1} onClick={(e) => { e.stopPropagation(); onInvite(row.date, col.key, inviteField.programId) }} style={{ cursor: 'pointer' }}>
                                  <InviteGhost />
                                </span>
                              ) : (
                                <CellDisplay type={col.type} value={cell.value as CellValue} accepted={inv?.state === 'accepted'} />
                              )}
                            </div>
                          )}
                          {status[k] === 'saving' ? <Tick text="Saving…" color={muted} /> : null}
                          {status[k] === 'saved' ? <Tick text="Saved ✓" color={c('green10', '#15803d')} /> : null}
                          {errors[k] ? (
                            <div role="alert" style={{ fontSize: 12, color: c('red10', '#b91c1c') }}>
                              {errors[k]}
                            </div>
                          ) : null}
                          {conflict ? (
                            <div role="alert" style={{ fontSize: 12, marginTop: 4, padding: 6, border: `1px solid ${c('yellow8', '#d9a400')}`, borderRadius: 4, background: c('yellow3', '#fff4c2') }}>
                              <div>{`${conflict.message} Their value: ${copyText(col.type, (conflict.theirs.value as CellValue) ?? null) || '(blank)'}`}</div>
                              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                                <button type="button" onClick={() => void editor.resolveConflict(row.date, col.key, 'keep')}>
                                  Keep theirs
                                </button>
                                <button type="button" onClick={() => void editor.resolveConflict(row.date, col.key, 'mine')}>
                                  Use mine
                                </button>
                              </div>
                            </div>
                          ) : null}
                          {isActive && !isEditing && !conflict ? (
                            <span
                              data-fill
                              aria-hidden
                              onMouseDown={(e) => {
                                e.stopPropagation()
                                e.preventDefault()
                                setDragging('fill')
                                setFillTo(range.r2)
                              }}
                              style={{ position: 'absolute', right: -1, bottom: -1, width: 9, height: 9, background: c('blue9', '#2563eb'), border: `1px solid ${bg}`, cursor: 'crosshair', zIndex: 4 }}
                            />
                          ) : null}
                        </td>
                      )
                    })
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Tick({ text, color }: { text: string; color: string }) {
  return (
    <div role="status" style={{ fontSize: 11, color }}>
      {text}
    </div>
  )
}

/** Show / hide / reorder columns (the ecclesia's saved field selection). */
function ColumnsMenu({ editor, onClose, border, bg }: { editor: GridSlotProps['editor']; onClose: () => void; border: string; bg: string }) {
  const all = editor.grid?.columns ?? []
  const [dragKey, setDragKey] = useState<string | null>(null)
  const save = (next: typeof all) => void editor.saveColumns(next.map((c) => ({ key: c.key, enabled: c.enabled })))
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= all.length) return
    const next = [...all]
    ;[next[i], next[j]] = [next[j], next[i]]
    save(next)
  }
  return (
    <div
      role="dialog"
      aria-label="Columns"
      style={{ position: 'absolute', top: '100%', left: 0, zIndex: 40, width: 280, maxHeight: 360, overflow: 'auto', background: bg, border: `1px solid ${border}`, borderRadius: 6, boxShadow: '0 6px 20px rgba(0,0,0,.18)', padding: 8, fontWeight: 400 }}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      {all.map((col, i) => (
        <div
          key={col.key}
          draggable
          onDragStart={() => setDragKey(col.key)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (!dragKey || dragKey === col.key) return
            const from = all.findIndex((c) => c.key === dragKey)
            const next = [...all]
            const [m] = next.splice(from, 1)
            next.splice(i, 0, m)
            setDragKey(null)
            save(next)
          }}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 2px' }}
        >
          <span aria-hidden style={{ cursor: 'grab' }}>⋮⋮</span>
          <label style={{ flex: 1, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={col.enabled} onChange={(e) => save(all.map((c) => (c.key === col.key ? { ...c, enabled: e.target.checked } : c)))} />
            {col.label}
          </label>
          <button type="button" aria-label={`Move ${col.label} left`} onClick={() => move(i, -1)}>↑</button>
          <button type="button" aria-label={`Move ${col.label} right`} onClick={() => move(i, 1)}>↓</button>
        </div>
      ))}
      <button type="button" onClick={onClose} style={{ marginTop: 6 }}>Done</button>
    </div>
  )
}
