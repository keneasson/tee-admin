/**
 * Catalogue fields that name a person in the home ecclesia's built-in schedules
 * (docs/ECCLESIA_SCHEDULES.md §Registry). Pure, so the setup screen can use the
 * same list for its default "names a person" toggles without pulling in the
 * registry's database code. Declared once; `registry.ts` re-exports it.
 *
 * Reading1 / Reading2 hold the Bible PASSAGE, not a person; the persons are
 * Reader1 / Reader2 (docs/NATIVE_SCHEDULE_EDITOR.md §4).
 */
import type { ScheduleTypeKey } from '../../config/schedule-fields'

export const BUILT_IN_ROSTER_ROLES: Readonly<Partial<Record<ScheduleTypeKey, readonly string[]>>> = {
  memorial: ['Exhort', 'Preside', 'Reader1', 'Reader2'],
  bibleClass: ['Presider', 'Speaker'],
  cyc: ['speaker'],
}
