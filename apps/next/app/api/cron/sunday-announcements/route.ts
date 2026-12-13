import { NextRequest, NextResponse } from 'next/server'
import { runSundayJob } from '@/utils/announcements/run'

/**
 * Sunday 6am job for the announcements doc (#376).
 *
 * Called by the EventBridge scheduler at 10:00 and 11:00 UTC on Sundays: one
 * of those is 6am in Toronto (daylight time or not), and only that call makes
 * docs. Each connected ecclesia gets its doc in its own Drive; a doc that's
 * already there is left alone, so a repeated call is harmless.
 *
 * Bearer-authenticated with EMAIL_SENDER_SECRET, like the other cron endpoints.
 */

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // Hobby plan maximum

async function run(request: NextRequest) {
  const secret = process.env.EMAIL_SENDER_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const out = await runSundayJob()
    if (out.ran) {
      const failed = out.results.filter((r) => !r.ok)
      console.log(`[announcements] Sunday job: ${out.results.length} ecclesia(s), ${failed.length} failed`)
    }
    return NextResponse.json({
      ran: out.ran,
      reason: out.reason,
      results: out.results.map((r) => ({ ecclesia: r.ecclesia, sunday: r.sunday, ok: r.ok, created: r.created })),
    })
  } catch (err) {
    console.error('[announcements] Sunday job failed:', err)
    return NextResponse.json({ error: 'Sunday job failed' }, { status: 500 })
  }
}

export const GET = run
export const POST = run
