'use client'

import { useRouter } from 'next/navigation'
import { YStack, LoadingState } from '@my/ui'
import { useHydrated } from '@my/app/hooks/use-hydrated'
import { EcclesiaSchedulesScreen } from '@my/app/features/ecclesia-schedules'
import { useFeatureFlag } from '@my/app/features/feature-flags/use-feature-flag'
import { FEATURE_FLAGS } from '@my/app/features/feature-flags/feature-flags'

/**
 * Ecclesia schedules setup (docs/ECCLESIA_SCHEDULES.md §Screen). The (rep-plus)
 * layout gates the page; the API narrows it to the owner or the Recording
 * Brother / a Rep of the ecclesia (`canManageEcclesiaSchedules`).
 * "Edit schedule" (the schedule editor, #110) shows only while its flag is on.
 */
export default function Page() {
  const isHydrated = useHydrated()
  const router = useRouter()
  const editorOn = useFeatureFlag(FEATURE_FLAGS.SCHEDULE_EDITOR)
  if (!isHydrated) return <LoadingState label="schedules" />
  return (
    <YStack flex={1} padding="$4">
      <EcclesiaSchedulesScreen
        onOpenEditor={
          editorOn
            ? (scheduleId, ecclesia) =>
                router.push(`/admin/schedules/${scheduleId}${ecclesia ? `?ecclesia=${encodeURIComponent(ecclesia)}` : ''}`)
            : undefined
        }
      />
    </YStack>
  )
}
