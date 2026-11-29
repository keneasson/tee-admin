/**
 * Pasting a block into the schedule grid (docs/NATIVE_SCHEDULE_EDITOR.md §3, §9.6).
 *
 * `parseClipboard` turns what Google Sheets / Excel / our own copy put on the
 * clipboard (tab-separated rows, quoted cells that may hold tabs and newlines)
 * into a matrix. `planPaste` lays that matrix over the grid starting at the
 * selected cell and says, per cell, what to write. Pure.
 */

/** Tab-separated clipboard text → rows of cells. Handles "quoted ""cells""" with tabs / newlines. */
export function parseClipboard(text: string): string[][] {
  const src = text.replace(/\r\n?/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      cell += c
      i++
      continue
    }
    if (c === '"' && cell === '') {
      inQuotes = true
      i++
    } else if (c === '\t') {
      row.push(cell)
      cell = ''
      i++
    } else if (c === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i++
    } else {
      cell += c
      i++
    }
  }
  // A trailing newline (every spreadsheet adds one) is not an extra empty row.
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/** Rows → tab-separated text, quoting cells that hold tabs, quotes or newlines. */
export function toClipboard(matrix: string[][]): string {
  return matrix
    .map((r) => r.map((c) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join('\t'))
    .join('\n')
}

export interface PasteTarget {
  /** Row key (the meeting date). */
  rowKey: string
  /** Column key (the catalogue field). */
  columnKey: string
  text: string
}

/**
 * Lay `matrix` over the grid from (`startRow`, `startCol`). Cells that fall off
 * the right or bottom edge are reported in `skipped`, never silently dropped.
 */
export function planPaste(
  matrix: string[][],
  start: { row: number; col: number },
  rowKeys: string[],
  columnKeys: string[]
): { targets: PasteTarget[]; skipped: number } {
  const targets: PasteTarget[] = []
  let skipped = 0
  matrix.forEach((r, ri) => {
    r.forEach((text, ci) => {
      const rowKey = rowKeys[start.row + ri]
      const columnKey = columnKeys[start.col + ci]
      if (rowKey === undefined || columnKey === undefined) skipped++
      else targets.push({ rowKey, columnKey, text })
    })
  })
  return { targets, skipped }
}
