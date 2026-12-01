import { NextRequest, NextResponse } from 'next/server'
import { sessionPersonId } from '../../../../utils/notifications/session-person'
import { notificationRepository } from '@my/app/provider/dynamodb/repositories/notification-repository'

/**
 * PATCH /api/notifications/[notificationId] - Mark notification as read
 */
export async function PATCH(
  _request: NextRequest,
  { params }: { params: Promise<{ notificationId: string }> }
) {
  try {
    const personId = await sessionPersonId()

    if (!personId) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const { notificationId } = await params

    await notificationRepository.markAsRead(personId, notificationId)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Mark notification read error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/notifications/[notificationId] - Delete a notification
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ notificationId: string }> }
) {
  try {
    const personId = await sessionPersonId()

    if (!personId) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const { notificationId } = await params

    await notificationRepository.deleteNotification(personId, notificationId)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Delete notification error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
