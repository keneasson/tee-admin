import { NextResponse } from 'next/server'
import { sessionPersonId } from '../../../../utils/notifications/session-person'
import { notificationRepository } from '@my/app/provider/dynamodb/repositories/notification-repository'

/**
 * POST /api/notifications/read-all - Mark all notifications as read
 */
export async function POST() {
  try {
    const personId = await sessionPersonId()

    if (!personId) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const count = await notificationRepository.markAllAsRead(personId)

    return NextResponse.json({ success: true, markedRead: count })
  } catch (error) {
    console.error('Mark all notifications read error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
