import { NextResponse } from 'next/server'
import { sessionPersonId } from '../../../../utils/notifications/session-person'
import { notificationRepository } from '@my/app/provider/dynamodb/repositories/notification-repository'

/**
 * GET /api/notifications/count - Lightweight unread count for polling
 */
export async function GET() {
  try {
    const personId = await sessionPersonId()

    if (!personId) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const unreadCount = await notificationRepository.getUnreadCount(personId)

    return NextResponse.json({ unreadCount })
  } catch (error) {
    console.error('Get notification count error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
