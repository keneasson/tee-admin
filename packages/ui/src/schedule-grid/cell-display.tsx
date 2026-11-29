import { XStack, Text } from 'tamagui'
import { Check, Link as LinkIcon, Video } from '@tamagui/lucide-icons'
import type { CellType } from '@my/app/config/schedule-fields'
import {
  displayCell,
  type CellValue,
  type MeetingCell,
  type PersonCell,
  type PlaceCell,
} from '@my/app/utils/schedule-cells/cell-types'

/**
 * How each schedule-editor cell type is SHOWN (docs/NATIVE_SCHEDULE_EDITOR.md §4).
 * Shared by the web grid and the read-only list; every cell type has an entry
 * on /brand/components.
 *
 *   person   chip with the name; amber "Not matched" when nothing links it to a
 *            person; a small ✓ when an accepted speaker invitation holds it
 *   hymn     "Hymn 123"        yes/no  ✓ or blank       link  icon + host
 *   meeting  "Join on Zoom"    place   ecclesia / address       text  as written
 */

export interface CellDisplayProps {
  type: CellType
  value: CellValue
  /** An accepted speaker invitation holds this cell (a ✓ on the chip). */
  accepted?: boolean
  /** Shown instead of the value for a pending invitation: "Invited: {name}". */
  invitedNames?: string[]
}

export function PersonChip({ name, matched, accepted }: { name: string; matched: boolean; accepted?: boolean }) {
  return (
    <XStack
      alignItems="center"
      gap="$1.5"
      paddingHorizontal="$2"
      paddingVertical="$1"
      borderRadius="$10"
      backgroundColor={matched ? '$blue3' : '$yellow4'}
      borderWidth={1}
      borderColor={matched ? '$blue6' : '$yellow8'}
      maxWidth="100%"
    >
      <Text fontSize="$2" color={matched ? '$blue11' : '$yellow11'} numberOfLines={1}>
        {name}
      </Text>
      {accepted ? <Check size={12} color="$green10" aria-label="Accepted" /> : null}
      {matched ? null : (
        <Text fontSize="$1" color="$yellow11" fontWeight="600">
          Not matched
        </Text>
      )}
    </XStack>
  )
}

export function InvitedChip({ names }: { names: string[] }) {
  return (
    <XStack
      paddingHorizontal="$2"
      paddingVertical="$1"
      borderRadius="$10"
      backgroundColor="$gray3"
      borderWidth={1}
      borderColor="$gray6"
      maxWidth="100%"
    >
      <Text fontSize="$2" color="$gray11" numberOfLines={1}>
        {`Invited: ${names.join(', ')}`}
      </Text>
    </XStack>
  )
}

/** The faint prompt on an empty cell that a speaker invitation can fill. */
export function InviteGhost() {
  return (
    <Text fontSize="$2" color="$gray9" fontStyle="italic">
      Invite…
    </Text>
  )
}

export function ComingSoonBadge() {
  return (
    <Text fontSize="$1" color="$gray10" backgroundColor="$gray3" paddingHorizontal="$2" borderRadius="$2">
      Coming soon
    </Text>
  )
}

export function CellDisplay({ type, value, accepted, invitedNames }: CellDisplayProps) {
  if (invitedNames && invitedNames.length > 0 && (value === null || value === undefined)) {
    return <InvitedChip names={invitedNames} />
  }
  if (value === null || value === undefined) return null
  switch (type) {
    case 'person': {
      const v = value as PersonCell
      return <PersonChip name={v.name} matched={!!v.personId} accepted={accepted} />
    }
    case 'place': {
      const v = value as PlaceCell
      return (
        <Text fontSize="$3" numberOfLines={2}>
          {v.text}
        </Text>
      )
    }
    case 'yesno':
      return value === true ? <Check size={16} color="$green10" aria-label="Yes" /> : null
    case 'link':
      return (
        <XStack alignItems="center" gap="$1.5">
          <LinkIcon size={14} color="$blue10" />
          <Text fontSize="$3" color="$blue10">
            {displayCell('link', value)}
          </Text>
        </XStack>
      )
    case 'meeting':
      return (
        <XStack alignItems="center" gap="$1.5">
          <Video size={14} color="$blue10" />
          <Text fontSize="$3" color="$blue10">
            {displayCell('meeting', value as MeetingCell)}
          </Text>
        </XStack>
      )
    case 'hymn':
      return <Text fontSize="$3">{displayCell('hymn', value)}</Text>
    default:
      return (
        <Text fontSize="$3" numberOfLines={2}>
          {displayCell(type, value)}
        </Text>
      )
  }
}

