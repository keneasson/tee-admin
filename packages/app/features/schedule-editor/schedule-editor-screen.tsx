import { useMemo, useState, type ReactNode } from 'react'
import { Button, ErrorState, LoadingState, PageHeader, Paragraph, Text, XStack, YStack, Input } from '@my/ui'
import { CellDisplay, ComingSoonBadge } from '@my/ui/src/schedule-grid'
import { MONTHS_AHEAD_OPTIONS } from '../../utils/schedule-cells/rows'
import { createScheduleEditorApi, type ScheduleEditorApi } from './api'
import { useScheduleEditor } from './use-schedule-editor'
import type { GridCell, GridColumn, GridRow } from './types'

/**
 * `/admin/schedules/[scheduleId]` (docs/NATIVE_SCHEDULE_EDITOR.md §3, §7): a
 * Recording Brother or Rep edits their schedule in a Sheets-like grid. The grid
 * is web-only, so it is a render slot (ADR-0003): the web app injects the
 * TanStack grid; with no slot (mobile) the screen shows a read-only list.
 */

export type Editor = ReturnType<typeof useScheduleEditor>

export interface GridSlotProps {
  editor: Editor
  api: ScheduleEditorApi
  /** The ecclesia being edited (the people picker's visitor form defaults to it). */
  ecclesia: string
  onInvite: (date: string, field: string, programId: string) => void
  onOpenInvitation: (inviteId: string) => void
}

export interface ScheduleEditorScreenProps {
  scheduleId: string
  /** Set only when the owner edits another ecclesia. */
  ecclesia?: string | null
  renderGrid?: (props: GridSlotProps) => ReactNode
  /** Remembered on the editor's device (the page reads / writes it). */
  initialMonthsAhead?: number
  onMonthsAheadChange?: (months: number) => void
  onInvite?: (date: string, field: string, programId: string) => void
  onOpenInvitation?: (inviteId: string) => void
}

export function ScheduleEditorScreen({
  scheduleId,
  ecclesia = null,
  renderGrid,
  initialMonthsAhead,
  onMonthsAheadChange,
  onInvite,
  onOpenInvitation,
}: ScheduleEditorScreenProps) {
  const api = useMemo(() => createScheduleEditorApi(scheduleId, ecclesia), [scheduleId, ecclesia])
  const editor = useScheduleEditor({ api, initialMonthsAhead, onMonthsAheadChange })
  const { grid, loading, loadError } = editor

  if (loadError) {
    return (
      <ErrorState
        title={loadError.status === 403 ? 'You can’t edit this schedule' : 'This schedule isn’t available'}
        message={
          loadError.status === 403
            ? 'Only the Recording Brother or a Rep of this ecclesia can edit its schedules.'
            : loadError.message
        }
      />
    )
  }
  if (!grid) return <LoadingState label="schedule" />

  return (
    <YStack gap="$3" flex={1} width="100%">
      <PageHeader title={`${grid.name} · ${grid.ecclesia}`} />
      <Toolbar editor={editor} />
      {editor.pendingRelease ? (
        <XStack gap="$3" padding="$3" backgroundColor="$yellow3" borderRadius="$3" alignItems="center" flexWrap="wrap" testID="release-confirm">
          <Text flex={1} color="$yellow11">
            {editor.pendingRelease.message}
          </Text>
          <Button variant="action" size="$3" onPress={() => void editor.confirmRelease()}>
            Continue
          </Button>
          <Button variant="outlined" size="$3" onPress={editor.cancelRelease}>
            Cancel
          </Button>
        </XStack>
      ) : null}
      {editor.errors.columns ? <Text color="$red10">{editor.errors.columns}</Text> : null}
      {loading ? <LoadingState label="schedule" inline /> : null}
      {renderGrid ? (
        renderGrid({
          editor,
          api,
          ecclesia: grid.ecclesia,
          onInvite: onInvite ?? (() => undefined),
          onOpenInvitation: onOpenInvitation ?? (() => undefined),
        })
      ) : (
        <ReadOnlyList rows={editor.rows} columns={editor.columns} />
      )}
    </YStack>
  )
}

function Toolbar({ editor }: { editor: Editor }) {
  const [showOpen, setShowOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newDate, setNewDate] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  return (
    <YStack gap="$2">
      <XStack gap="$2" alignItems="center" flexWrap="wrap">
        <Button
          variant="outlined"
          size="$3"
          onPress={() => setShowOpen((o) => !o)}
          aria-expanded={showOpen}
          testID="show-menu"
        >
          {`Show: ${editor.monthsAhead} months ahead`}
        </Button>
        <Button variant="outlined" size="$3" onPress={() => setAdding((a) => !a)} testID="add-date">
          Add a date
        </Button>
        <Button variant="outlined" size="$3" disabled={!editor.canUndo} onPress={() => void editor.undo()} testID="undo">
          Undo
        </Button>
        <Button variant="outlined" size="$3" disabled={!editor.canRedo} onPress={() => void editor.redo()} testID="redo">
          Redo
        </Button>
        <Button variant="outlined" size="$3" onPress={editor.loadEarlier} testID="load-earlier">
          Earlier meetings
        </Button>
      </XStack>
      {showOpen ? (
        <XStack gap="$2" flexWrap="wrap" testID="show-options">
          {MONTHS_AHEAD_OPTIONS.map((m) => (
            <Button
              key={m}
              size="$2"
              variant={m === editor.monthsAhead ? 'action' : 'outlined'}
              onPress={() => {
                editor.setMonthsAhead(m)
                setShowOpen(false)
              }}
            >
              {`${m} months`}
            </Button>
          ))}
        </XStack>
      ) : null}
      {adding ? (
        <XStack gap="$2" alignItems="center" flexWrap="wrap">
          <Input
            value={newDate}
            onChangeText={(t) => {
              setNewDate(t)
              setDateError(null)
            }}
            placeholder="YYYY-MM-DD"
            width={180}
            testID="add-date-input"
          />
          <Button
            variant="action"
            size="$3"
            onPress={() => {
              const err = editor.addDate(newDate.trim())
              setDateError(err)
              if (!err) {
                setNewDate('')
                setAdding(false)
              }
            }}
          >
            Add
          </Button>
          {dateError ? <Text color="$red10">{dateError}</Text> : null}
        </XStack>
      ) : null}
    </YStack>
  )
}

/** Mobile for now (§7): the same rows, read-only. */
function ReadOnlyList({ rows, columns }: { rows: GridRow[]; columns: GridColumn[] }) {
  return (
    <YStack gap="$2">
      <Paragraph color="$colorSecondary">Editing is on the web for now. Here is the schedule as it stands.</Paragraph>
      {rows.map((row) => (
        <YStack key={row.date} gap="$1" padding="$3" borderWidth={1} borderColor="$borderColor" borderRadius="$3">
          <XStack gap="$2" alignItems="center">
            <Text fontWeight="700">{row.date}</Text>
            {row.state === 'coming-soon' ? <ComingSoonBadge /> : null}
            {row.state === 'cancelled' ? <Text color="$colorSecondary">{`No meeting${row.cancelNote ? `: ${row.cancelNote}` : ''}`}</Text> : null}
          </XStack>
          {row.state === 'filled'
            ? columns.map((c) => {
                const cell: GridCell | undefined = row.cells[c.key]
                if (!cell || cell.value === null) return null
                return (
                  <XStack key={c.key} gap="$2" alignItems="center">
                    <Text color="$colorSecondary" width={140}>
                      {c.label}
                    </Text>
                    <CellDisplay type={c.type} value={cell.value} />
                  </XStack>
                )
              })
            : null}
        </YStack>
      ))}
    </YStack>
  )
}
