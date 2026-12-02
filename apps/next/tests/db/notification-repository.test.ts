import { describe, it, expect, vi, beforeEach } from 'vitest'

// An in-memory tee-admin table behind the DocumentClient.
const h = vi.hoisted(() => ({ items: new Map<string, any>() }))
const key = (pkey: string, skey: string) => `${pkey}|${skey}`

vi.mock('@aws-sdk/lib-dynamodb', () => {
  const cmd = (type: string) => vi.fn().mockImplementation((params) => ({ type, params }))
  return {
    DynamoDBDocumentClient: {
      from: vi.fn(() => ({
        send: vi.fn(async ({ type, params }: any) => {
          if (type === 'PutCommand') {
            h.items.set(key(params.Item.pkey, params.Item.skey), { ...params.Item })
            return {}
          }
          if (type === 'DeleteCommand') {
            h.items.delete(key(params.Key.pkey, params.Key.skey))
            return {}
          }
          if (type === 'QueryCommand') {
            const v = params.ExpressionAttributeValues
            const items = [...h.items.values()]
              .filter((i) => i.pkey === v[':pk'] && i.skey.startsWith(v[':skPrefix']))
              .sort((a, b) => a.skey.localeCompare(b.skey))
            if (params.ScanIndexForward === false) items.reverse()
            return { Items: items }
          }
          if (type === 'UpdateCommand') {
            const k = key(params.Key.pkey, params.Key.skey)
            const cur = h.items.get(k)
            if (!cur && params.ConditionExpression?.includes('attribute_exists')) {
              throw Object.assign(new Error('conditional'), { name: 'ConditionalCheckFailedException' })
            }
            const next = { ...(cur ?? params.Key) }
            for (const [nk, attr] of Object.entries(params.ExpressionAttributeNames as Record<string, string>)) {
              const vk = nk.replace('#attr', ':val')
              if (vk in params.ExpressionAttributeValues) next[attr] = params.ExpressionAttributeValues[vk]
            }
            h.items.set(k, next)
            return { Attributes: next }
          }
          return {}
        }),
      })),
    },
    QueryCommand: cmd('QueryCommand'),
    PutCommand: cmd('PutCommand'),
    GetCommand: cmd('GetCommand'),
    UpdateCommand: cmd('UpdateCommand'),
    DeleteCommand: cmd('DeleteCommand'),
    ScanCommand: cmd('ScanCommand'),
  }
})
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: vi.fn() }))

import { NotificationRepository, notificationPk } from '@my/app/provider/dynamodb/repositories/notification-repository'

const repo = new NotificationRepository()
const invite = (personId: string, sourceId: string) =>
  repo.createNotification({
    recipientPersonId: personId,
    type: 'speaker_invite',
    title: 'Invitation from Test Ecclesia',
    body: 'Test Ecclesia invites you to speak.',
    actionUrl: `/invite/${sourceId}`,
    sourceId,
    sourceType: 'speaker_invite',
  })

beforeEach(() => h.items.clear())

describe('notifications belong to the person', () => {
  it('is stored under the person, never an email address', async () => {
    const n = await invite('p-1', 'inv-1')
    expect(n.pkey).toBe(notificationPk('p-1'))
    expect(n.pkey).toBe('NOTIFICATIONS#p-1')
    expect(JSON.stringify([...h.items.values()])).not.toContain('@')
  })

  it("lists and counts only that person's notifications", async () => {
    await invite('p-1', 'inv-1')
    await invite('p-1', 'inv-2')
    await invite('p-2', 'inv-3')
    expect((await repo.getNotifications('p-1')).items).toHaveLength(2)
    expect(await repo.getUnreadCount('p-1')).toBe(2)
    expect(await repo.getUnreadCount('p-2')).toBe(1)
  })

  it('refuses a notification with no recipient person', async () => {
    await expect(repo.createNotification({ recipientPersonId: '', type: 'system', title: 't', body: 'b' })).rejects.toThrow()
  })

  it('marks read without ever creating a missing notification', async () => {
    const n = await invite('p-1', 'inv-1')
    await repo.markAsRead('p-1', n.notificationId)
    expect(await repo.getUnreadCount('p-1')).toBe(0)
    await repo.markAsRead('p-1', 'no-such-id')
    await repo.markAsRead('p-2', n.notificationId) // another person cannot reach it
    expect(h.items.size).toBe(1)
  })

  it('marks one source read and deletes one source, leaving the rest', async () => {
    await invite('p-1', 'inv-1')
    await invite('p-1', 'inv-2')
    expect(await repo.markSourceRead('p-1', 'speaker_invite', 'inv-1')).toBe(1)
    expect(await repo.getUnreadCount('p-1')).toBe(1)
    expect(await repo.deleteBySource('p-1', 'speaker_invite', 'inv-2')).toBe(1)
    const left = (await repo.getNotifications('p-1')).items
    expect(left.map((n) => n.sourceId)).toEqual(['inv-1'])
  })

  it('bulk-creates once per person', async () => {
    const created = await repo.createBulkNotifications(['p-1', 'p-1', '', 'p-2'], { type: 'system', title: 't', body: 'b' })
    expect(created).toBe(2)
  })
})
