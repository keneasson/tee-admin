import { BaseRepository } from './base-repository'
import type {
  NotificationRecord,
  NotificationQueryResult,
  NotificationType,
  NotificationStatus,
} from '../types'

// Generate a unique notification ID (timestamp-random7 gives chronological order)
function generateNotificationId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
}

// TTL: 30 days in seconds
const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60

/**
 * A person's notifications live in their own partition, keyed by the PERSON,
 * never an email address (owner, 2026-12-01: "you are not your email
 * address"). Every address a person signs in with, on tee-admin or echadhub,
 * reads the same list. Kept out of the PERSON#{id} partition so the
 * people-index projection refresh, which reads that whole partition, never
 * pages through notifications.
 */
export const notificationPk = (personId: string) => `NOTIFICATIONS#${personId}`
const SK_PREFIX = 'NOTIFICATION#'

export interface NotificationInput {
  recipientPersonId: string
  type: NotificationType
  title: string
  body: string
  actionUrl?: string
  sourceId?: string
  sourceType?: string
  senderEmail?: string
}

/**
 * Repository for in-app notification records.
 * Uses 'tee-admin' table with lowercase keys (pkey, skey).
 * pkey: NOTIFICATIONS#{personId}, skey: NOTIFICATION#{notificationId}
 */
export class NotificationRepository extends BaseRepository<NotificationRecord> {
  constructor() {
    super('admin', false) // false = lowercase keys (pkey, skey)
  }

  protected buildSheetPK(_sheetId: string): string {
    throw new Error('buildSheetPK not applicable for NotificationRepository')
  }

  async createNotification(params: NotificationInput): Promise<NotificationRecord> {
    if (!params.recipientPersonId) throw new Error('A notification needs a recipient person.')
    const notificationId = generateNotificationId()
    const now = new Date().toISOString()
    const ttl = Math.floor(Date.now() / 1000) + THIRTY_DAYS_SECONDS

    const record = {
      pkey: notificationPk(params.recipientPersonId),
      skey: `${SK_PREFIX}${notificationId}`,
      notificationId,
      recipientPersonId: params.recipientPersonId,
      type: params.type,
      status: 'unread' as NotificationStatus,
      title: params.title,
      body: params.body,
      actionUrl: params.actionUrl,
      sourceId: params.sourceId,
      sourceType: params.sourceType,
      senderEmail: params.senderEmail,
      createdAt: now,
      ttl,
      lastUpdated: now,
      version: 0,
    }

    await this.put(record as any)
    return record as unknown as NotificationRecord
  }

  /** A person's notifications, newest first. */
  async getNotifications(personId: string, limit = 50): Promise<NotificationQueryResult> {
    const result = await this.query(
      'pkey = :pk AND begins_with(skey, :skPrefix)',
      { ':pk': notificationPk(personId), ':skPrefix': SK_PREFIX },
      { limit, scanIndexForward: false }
    )
    return {
      items: result.items as NotificationRecord[],
      lastEvaluatedKey: result.lastEvaluatedKey,
    }
  }

  async getUnreadCount(personId: string): Promise<number> {
    const result = await this.query(
      'pkey = :pk AND begins_with(skey, :skPrefix)',
      { ':pk': notificationPk(personId), ':skPrefix': SK_PREFIX }
    )
    return result.items.filter((n) => n.status === 'unread').length
  }

  /** Mark one of the person's notifications read. A missing one is left missing (never created). */
  async markAsRead(personId: string, notificationId: string): Promise<void> {
    try {
      await this.update(
        notificationPk(personId),
        `${SK_PREFIX}${notificationId}`,
        { status: 'read', readAt: new Date().toISOString() } as any,
        { conditionExpression: 'attribute_exists(pkey)' }
      )
    } catch (err: any) {
      if (err?.name !== 'ConditionalCheckFailedException') throw err
    }
  }

  async markAllAsRead(personId: string): Promise<number> {
    const result = await this.getNotifications(personId, 200)
    const unread = result.items.filter((n) => n.status === 'unread')
    const now = new Date().toISOString()
    await Promise.all(unread.map((n) => this.update(n.pkey, n.skey, { status: 'read', readAt: now } as any)))
    return unread.length
  }

  async deleteNotification(personId: string, notificationId: string): Promise<void> {
    await this.delete(notificationPk(personId), `${SK_PREFIX}${notificationId}`)
  }

  /** The person's notifications about one record (e.g. one invitation). */
  async findBySource(personId: string, sourceType: string, sourceId: string): Promise<NotificationRecord[]> {
    const result = await this.getNotifications(personId, 200)
    return result.items.filter((n) => n.sourceType === sourceType && n.sourceId === sourceId)
  }

  /** The record was acted on: its notifications stop counting as unread. */
  async markSourceRead(personId: string, sourceType: string, sourceId: string): Promise<number> {
    const now = new Date().toISOString()
    const unread = (await this.findBySource(personId, sourceType, sourceId)).filter((n) => n.status === 'unread')
    await Promise.all(unread.map((n) => this.update(n.pkey, n.skey, { status: 'read', readAt: now } as any)))
    return unread.length
  }

  /** The record is gone (e.g. a cancelled invitation): remove its notifications. */
  async deleteBySource(personId: string, sourceType: string, sourceId: string): Promise<number> {
    const found = await this.findBySource(personId, sourceType, sourceId)
    await Promise.all(found.map((n) => this.delete(n.pkey, n.skey)))
    return found.length
  }

  /** The same notification for several people. Duplicates are sent once; failures are logged. */
  async createBulkNotifications(
    recipientPersonIds: string[],
    template: Omit<NotificationInput, 'recipientPersonId'>
  ): Promise<number> {
    let created = 0
    for (const personId of new Set(recipientPersonIds.filter(Boolean))) {
      try {
        await this.createNotification({ recipientPersonId: personId, ...template })
        created++
      } catch (error) {
        console.error(`Failed to create notification for person ${personId}:`, error)
      }
    }
    return created
  }
}

// Export singleton instance
export const notificationRepository = new NotificationRepository()
