'use client'

import { use } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { YStack, LoadingState, ErrorState } from '@my/ui'
import { useHydrated } from '@my/app/hooks/use-hydrated'
import { ScheduleEditorScreen } from '@my/app/features/schedule-editor'
import { useFeatureFlag } from '@my/app/features/feature-flags/use-feature-flag'
import { FEATURE_FLAGS } from '@my/app/features/feature-flags/feature-flags'
import { WebScheduleGrid } from '@/features/schedule-editor/web-grid'
import { readMonthsAhead, writeMonthsAhead } from '@/features/schedule-editor/remembered-choice'

/**
 * Schedule editor (#110, docs/NATIVE_SCHEDULE_EDITOR.md). A mount point: the
 * screen is in packages/app, the grid (web only) is injected as a slot.
 * The API re-checks the gate on every call; this only hides the page.
 */
export default function Page({ params }: { params: Promise<{ scheduleId: string }> }) {
  const { scheduleId } = use(params)
  const isHydrated = useHydrated()
  const router = useRouter()
  const search = useSearchParams()
  const enabled = useFeatureFlag(FEATURE_FLAGS.SCHEDULE_EDITOR)
  if (!isHydrated) return <LoadingState label="schedule" />
  if (!enabled) return <ErrorState title="Not available" message="The schedule editor is not turned on for you yet." />
  return (
    <YStack flex={1} padding="$4">
      <ScheduleEditorScreen
        scheduleId={scheduleId}
        ecclesia={search?.get('ecclesia')}
        initialMonthsAhead={readMonthsAhead()}
        onMonthsAheadChange={writeMonthsAhead}
        renderGrid={(props) => <WebScheduleGrid {...props} />}
        onInvite={(date, field, programId) =>
          router.push(`/admin/speaker-invites/new?type=${encodeURIComponent(programId)}&date=${encodeURIComponent(date)}`)
        }
        onOpenInvitation={() => router.push('/admin/speaker-invites')}
      />
    </YStack>
  )
}
