'use client'

import { YStack, XStack, Text } from 'tamagui'
import { CellDisplay, ComingSoonBadge, InviteGhost } from './cell-display'
import type { CellType } from '@my/app/config/schedule-fields'
import type { CellValue } from '@my/app/utils/schedule-cells/cell-types'

/**
 * Every schedule-editor cell type, in each state it can show, for
 * /brand/components (docs/NATIVE_SCHEDULE_EDITOR.md §7, brand-consistency rule).
 */
const SAMPLES: Array<{ label: string; type: CellType; value: CellValue; accepted?: boolean; invitedNames?: string[] }> = [
  { label: 'Person, matched', type: 'person', value: { name: 'Sam Sample', personId: 'p-1' } },
  { label: 'Person, accepted invitation', type: 'person', value: { name: 'Sam Sample', personId: 'p-1' }, accepted: true },
  { label: 'Person, not matched', type: 'person', value: { name: 'Sam Sampel' } },
  { label: 'Person, invited (not accepted)', type: 'person', value: null, invitedNames: ['Ivy Example', 'Ray Example'] },
  { label: 'Place, ecclesia', type: 'place', value: { text: 'Example Ecclesia', ecclesiaId: 'e-1' } },
  { label: 'Place, address', type: 'place', value: { text: '12 Sample Road, Exampleton' } },
  { label: 'Text', type: 'text', value: 'Bring a dish to share' },
  { label: 'Passage', type: 'passage', value: 'Rom 8:1-17' },
  { label: 'Hymn', type: 'hymn', value: '123a' },
  { label: 'Yes / no', type: 'yesno', value: true },
  { label: 'Link', type: 'link', value: 'https://www.youtube.com/watch?v=example' },
  { label: 'Meeting connection', type: 'meeting', value: { url: 'https://zoom.us/j/123456789', meetingId: '123 456 789' } },
]

export function ScheduleGridShowcase() {
  return (
    <YStack gap="$3">
      {SAMPLES.map((s) => (
        <XStack key={s.label} alignItems="center" gap="$4" minHeight={36}>
          <Text width={220} fontSize="$2" color="$gray10">
            {s.label}
          </Text>
          <CellDisplay type={s.type} value={s.value} accepted={s.accepted} invitedNames={s.invitedNames} />
        </XStack>
      ))}
      <XStack alignItems="center" gap="$4" minHeight={36}>
        <Text width={220} fontSize="$2" color="$gray10">
          Empty cell with an invitation program
        </Text>
        <InviteGhost />
      </XStack>
      <XStack alignItems="center" gap="$4" minHeight={36}>
        <Text width={220} fontSize="$2" color="$gray10">
          Date with nothing entered
        </Text>
        <ComingSoonBadge />
      </XStack>
    </YStack>
  )
}
