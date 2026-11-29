/**
 * `setScheduleCell` — the ONE function that writes a schedule cell
 * (docs/NATIVE_SCHEDULE_EDITOR.md §5). The grid's edits, paste, and speaker
 * invitations (accept / change / swap / cancel) all come through here, so a
 * schedule never has two copies of who is speaking.
 *
 *   native schedule        → the schedule row itself in `tee-schedules`
 *                            (`data[field]`; the only copy; no overlay written)
 *   google-sheets / env    → the roster overlay (`serviceOverrideRepository`,
 *                            `roleFields` / `roleFieldRefs`), which wins over the
 *                            sheet at read time. The sheet is never written to.
 *
 * Every write is conditional and records who and when (`cellMeta[field]`):
 *  - cell level: `expectedVersion` must be the cell's current version, else the
 *    result is a CONFLICT carrying what is there now ("Changed by {name}");
 *  - record level: the Put carries a version condition, so a race on the same
 *    record is re-read and re-checked, never overwritten.
 *
 * Server-only (DynamoDB). Pure rules live in `utils/schedule-cells`.
 */
import { PutCommand } from '@aws-sdk/lib-dynamodb'
import { docClient, tableNames } from '../dynamodb/config'
import { ScheduleRepository, schedulePartitionFor } from '../dynamodb/repositories/schedule-repository'
import {
  serviceOverrideRepository,
  type OverrideTransactPut,
} from '../dynamodb/repositories/service-override-repository'
import type { CellMeta, ScheduleRecord } from '../dynamodb/types'
import type { ServiceOccurrenceOverrideRecord } from '../dynamodb/service-override-types'
import {
  SCHEDULE_TYPE_CATALOGUE,
  SCHEDULE_TYPE_KEYS,
  fieldCellType,
  type CellType,
  type ScheduleTypeKey,
} from '../../config/schedule-fields'
import { getScheduleRegistry } from '../schedule-sources/registry'
import { applyOverrideToProgramItem, normalizeToISODate } from '../../utils/service-overrides/merge'
import {
  checkCell,
  fromStored,
  toStored,
  type CellValue,
} from '../../utils/schedule-cells/cell-types'

const scheduleRepository = new ScheduleRepository()

/** Where a schedule's cell edits are stored. */
export type StorageMode = 'native' | 'overlay'

export interface CellActor {
  personId: string
  name?: string
}

/** A cell as the grid sees it. */
export interface CellState {
  value: CellValue
  /** 0 = never written here. Send it back as `expectedVersion`. */
  version: number
  updatedByName?: string
  updatedAt?: string
}

export type SetCellResult =
  | { ok: true; cell: CellState }
  | { ok: false; code: 'INVALID' | 'NOT_FOUND'; message: string }
  | { ok: false; code: 'CONFLICT'; message: string; current: CellState }

const ISO = /^\d{4}-\d{2}-\d{2}$/
export const isISODay = (d: unknown): d is string => typeof d === 'string' && ISO.test(d)
export const isScheduleKind = (k: unknown): k is ScheduleTypeKey =>
  typeof k === 'string' && (SCHEDULE_TYPE_KEYS as string[]).includes(k)

/** Native only when the registry says so; sheet-backed and site-configured schedules use the overlay. */
export function storageModeOf(entry: { source: { kind: string } } | undefined): StorageMode {
  return entry?.source.kind === 'native' ? 'native' : 'overlay'
}

/** The ecclesia's schedule entry of this kind (ids are kinds this round), or undefined. */
export async function findScheduleEntry(ecclesia: string, scheduleId: string) {
  return (await getScheduleRegistry(ecclesia)).find((e) => e.scheduleId === scheduleId)
}

// ---------------------------------------------------------------------------
// Reading one date
// ---------------------------------------------------------------------------

export interface DateState {
  /** The synced / native schedule row for the date, if any. */
  record: ScheduleRecord | null
  /** The occurrence override (overlay) for the date, if any. */
  override: ServiceOccurrenceOverrideRecord | null
}

export async function loadDateState(ecclesia: string, kind: ScheduleTypeKey, date: string): Promise<DateState> {
  // Primary-key get first (a native row is always at index 0); fall back to the
  // ecclesia/date index for synced rows, whose sort key carries the sheet row index.
  let record = await scheduleRepository.getScheduleEvent(date, ecclesia, kind).catch(() => null)
  if (!record) {
    const page = await scheduleRepository.getSchedulesByEcclesiaAndDateRange({
      ecclesia,
      startDate: date,
      endDate: date,
    })
    record = page.items.find((r) => r.type === kind && normalizeToISODate(r.date) === date) ?? null
  }
  const override = await serviceOverrideRepository.getOne(ecclesia, kind, date)
  return { record, override }
}

/** The merged value, version and last editor of one cell. */
export function readCell(mode: StorageMode, kind: ScheduleTypeKey, field: string, state: DateState): CellState {
  const type = fieldCellType(kind, field)
  const data = { ...((state.record?.data ?? {}) as Record<string, any>) }
  let meta: CellMeta | undefined
  let ref: string | undefined
  if (mode === 'native') {
    meta = state.record?.cellMeta?.[field]
    ref = state.record?.roleFieldRefs?.[field]
  } else {
    meta = state.override?.cellMeta?.[field]
    const overlaid = state.override?.roleFields?.[field] !== undefined
    ref = overlaid ? state.override?.roleFieldRefs?.[field] : undefined
    if (state.override) applyOverrideToProgramItem(data, state.override)
  }
  return {
    value: fromStored(type, data[field], ref),
    version: meta?.v ?? 0,
    ...(meta?.byName ? { updatedByName: meta.byName } : {}),
    ...(meta?.at ? { updatedAt: meta.at } : {}),
  }
}

// ---------------------------------------------------------------------------
// Building the write
// ---------------------------------------------------------------------------

export interface CellChange {
  ecclesia: string
  kind: ScheduleTypeKey
  date: string
  field: string
  /** Already checked by `checkCell` (or null to clear). */
  value: CellValue
  by: CellActor
  /** Override the catalogue's cell type (a speaker program may link a field the catalogue doesn't type). */
  type?: CellType
}

/** A DynamoDB `Put` with its condition, usable on its own or inside a TransactWrite. */
export type CellPut = OverrideTransactPut

function sheetValueOf(record: ScheduleRecord | null, field: string): string {
  const v = (record?.data as Record<string, any> | undefined)?.[field]
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * The Put that applies `change`. `state` is the date as just read; the Put's
 * condition fails if anyone wrote the same record since.
 */
export function buildCellPut(mode: StorageMode, state: DateState, change: CellChange): CellPut {
  const type = change.type ?? fieldCellType(change.kind, change.field)
  const stored = toStored(type, change.value)
  const meta = change.by.name ? { byName: change.by.name } : {}

  if (mode === 'overlay') {
    // A cleared cell on a sheet-backed row must stay blank: removing the overlay
    // key would bring the sheet's value back. A person's blank applies only
    // while the sheet still names them (the conditional blank speaker
    // invitations already use); other types blank unconditionally.
    const base = sheetValueOf(state.record, change.field)
    const clearsSheetValue = stored === null && base !== ''
    return serviceOverrideRepository.buildRoleFieldPut(state.override, {
      ecclesia: change.ecclesia,
      serviceType: change.kind,
      date: change.date,
      field: change.field,
      value: stored === null ? (clearsSheetValue ? '' : null) : stored.text,
      ...(stored?.ref ? { personId: stored.ref } : {}),
      ...(clearsSheetValue && type === 'person' ? { suppress: base } : {}),
      by: change.by.personId,
      meta,
    })
  }

  // native: the row itself.
  const now = new Date().toISOString()
  const existing = state.record
  const data = { ...((existing?.data ?? {}) as Record<string, any>) }
  const refs = { ...(existing?.roleFieldRefs ?? {}) }
  const cellMeta = { ...(existing?.cellMeta ?? {}) }
  if (stored === null) {
    delete data[change.field]
    delete refs[change.field]
  } else {
    data[change.field] = stored.text
    if (stored.ref) refs[change.field] = stored.ref
    else delete refs[change.field]
  }
  data.Date = data.Date || change.date
  data.Key = data.Key || change.kind
  cellMeta[change.field] = {
    v: (cellMeta[change.field]?.v ?? 0) + 1,
    by: change.by.personId,
    ...(change.by.name ? { byName: change.by.name } : {}),
    at: now,
  }
  const readVersion = existing ? existing.version : undefined
  const nextVersion = String((Number.parseInt(String(readVersion ?? '0'), 10) || 0) + 1)
  const item = {
    ...(existing ?? {
      PK: schedulePartitionFor(change.ecclesia, change.kind),
      SK: `DATE#${new Date(change.date).toISOString()}#0`,
      GSI1PK: `ECCLESIA#${change.ecclesia}`,
      GSI1SK: `${change.date}#${change.kind}#09:00`,
      ecclesia: change.ecclesia,
      type: change.kind,
      sheetType: change.kind,
      sheetId: `native-${change.ecclesia}`,
      date: change.date,
    }),
    data,
    cellMeta,
    ...(Object.keys(refs).length > 0 ? { roleFieldRefs: refs } : {}),
    lastUpdated: now,
    version: nextVersion,
  } as Record<string, any>
  if (Object.keys(refs).length === 0) delete item.roleFieldRefs

  const TableName = tableNames.schedules
  if (!existing) return { Put: { TableName, Item: item as any, ConditionExpression: 'attribute_not_exists(PK)' } }
  if (readVersion === undefined || readVersion === null) {
    return { Put: { TableName, Item: item as any, ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(version)' } }
  }
  return {
    Put: {
      TableName,
      Item: item as any,
      ConditionExpression: 'version = :cellReadVersion',
      ExpressionAttributeValues: { ':cellReadVersion': readVersion },
    },
  }
}

// ---------------------------------------------------------------------------
// setScheduleCell
// ---------------------------------------------------------------------------

const MAX_ATTEMPTS = 3

const isConditionFailure = (e: any) => e?.name === 'ConditionalCheckFailedException'

export interface SetCellInput {
  ecclesia: string
  scheduleId: string
  date: string
  field: string
  /** The grid's value: a string, boolean or object per the field's cell type. null clears. */
  value: unknown
  /** The cell's version when the editor loaded it (0 = never written). */
  expectedVersion: number
  by: CellActor
}

export interface SetCellDeps {
  /** Pre-resolved entry (paste resolves the registry once). */
  entry?: Awaited<ReturnType<typeof findScheduleEntry>>
}

export async function setScheduleCell(input: SetCellInput, deps: SetCellDeps = {}): Promise<SetCellResult> {
  const { ecclesia, scheduleId, date, field } = input
  if (!isScheduleKind(scheduleId)) return { ok: false, code: 'NOT_FOUND', message: 'No such schedule.' }
  if (!isISODay(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return { ok: false, code: 'INVALID', message: 'The date must be YYYY-MM-DD.' }
  }
  const def = SCHEDULE_TYPE_CATALOGUE[scheduleId].fields.find((f) => f.key === field)
  if (!def) return { ok: false, code: 'INVALID', message: 'No such field on this schedule.' }
  const checked = checkCell(def.type, input.value)
  if (!checked.ok) return { ok: false, code: 'INVALID', message: checked.message }

  const entry = deps.entry ?? (await findScheduleEntry(ecclesia, scheduleId))
  if (!entry) return { ok: false, code: 'NOT_FOUND', message: 'This ecclesia has no such schedule.' }
  const mode = storageModeOf(entry)
  const expected = Number.isInteger(input.expectedVersion) && input.expectedVersion >= 0 ? input.expectedVersion : 0

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const state = await loadDateState(ecclesia, scheduleId, date)
    const current = readCell(mode, scheduleId, field, state)
    if (current.version !== expected) {
      const who = current.updatedByName ? `Changed by ${current.updatedByName}` : 'Changed by someone else'
      return { ok: false, code: 'CONFLICT', message: `${who} just now.`, current }
    }
    const put = buildCellPut(mode, state, {
      ecclesia,
      kind: scheduleId,
      date,
      field,
      value: checked.value,
      by: input.by,
    })
    try {
      await docClient.send(new PutCommand(put.Put as any))
    } catch (e) {
      if (isConditionFailure(e)) continue // another write hit the record: re-read, re-check the cell
      throw e
    }
    const after = readCell(mode, scheduleId, field, applyPut(mode, put))
    return { ok: true, cell: { ...after, value: checked.value } }
  }
  return { ok: false, code: 'INVALID', message: 'That cell is being edited very busily. Try again.' }
}

/** The state a successful Put leaves behind (so the caller gets the new version without another read). */
function applyPut(mode: StorageMode, put: CellPut): DateState {
  const item = put.Put.Item as any
  return mode === 'native' ? { record: item, override: null } : { record: null, override: item }
}

export interface PasteCell {
  date: string
  field: string
  value: unknown
  expectedVersion: number
}

export type PasteResult = Array<PasteCell & { result: SetCellResult }>

/** Many cell writes (paste). Each is checked and applied independently and reported per cell. */
export async function setScheduleCells(
  base: { ecclesia: string; scheduleId: string; by: CellActor },
  cells: PasteCell[]
): Promise<PasteResult> {
  const entry = isScheduleKind(base.scheduleId) ? await findScheduleEntry(base.ecclesia, base.scheduleId) : undefined
  const out: PasteResult = []
  // Sequential on purpose: two cells of one date share a record, and each write
  // must see the version the previous one left.
  for (const c of cells) {
    out.push({ ...c, result: await setScheduleCell({ ...base, ...c }, { entry }) })
  }
  return out
}

