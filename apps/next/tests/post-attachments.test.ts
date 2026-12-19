import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import {
  emailImageUrl,
  formatFileSize,
  layoutItems,
  pageImageUrl,
  placedAttachmentIds,
  unplacedAttachments,
} from '@my/app/utils/post-attachments'
import { redactPost } from '@my/app/utils/redact-post'
import { normalizePost } from '@my/app/utils/normalize-post'
import { ANONYMOUS_VIEWER, type Viewer } from '@my/app/utils/viewer-pii'
import { resizeImageToJpeg } from '../utils/image-resize'
import type { DocumentAttachment } from '@my/app/types/events'
import type { Block, FlyerBlock, Post, TextBlock } from '@my/app/types/post'

const att = (id: string, extra: Partial<DocumentAttachment> = {}): DocumentAttachment =>
  ({
    id,
    documentType: 'upload',
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    fileUrl: `https://example.com/${id}.jpg`,
    fileSize: 2048,
    mimeType: 'image/jpeg',
    uploadedAt: new Date(0),
    uploadedBy: 'u',
    ...extra,
  }) as DocumentAttachment

const flyer = (id: string, docId: string, layout?: FlyerBlock['layout']): FlyerBlock => ({
  id,
  kind: 'flyer',
  document: att(docId),
  ...(layout ? { layout } : {}),
})
const text = (id: string, body: string): TextBlock => ({ id, kind: 'text', body, containsPii: false })

const basePost = (over: Partial<Post>): Post => ({
  id: 'p',
  tenant: 'Toronto East',
  authorId: 'a',
  title: 'T',
  occasion: ['general'],
  visibility: 'public',
  sharingScope: 'own',
  lifecycle: {},
  blocks: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  status: 'published',
  ...over,
})

describe('placed vs unplaced attachments', () => {
  it('an attachment is placed only when a flyer block carries its document id', () => {
    const post = basePost({
      attachments: [att('a1'), att('a2')],
      blocks: [flyer('f1', 'a1', 'none')],
    })
    expect([...placedAttachmentIds(post.blocks)]).toEqual(['a1'])
    expect(unplacedAttachments(post).map((a) => a.id)).toEqual(['a2'])
  })

  it('uses the resized copies for display and falls back to the original', () => {
    expect(pageImageUrl(att('x', { previewUrl: 'https://e/p.jpg' }))).toBe('https://e/p.jpg')
    expect(pageImageUrl(att('x'))).toBe('https://example.com/x.jpg')
    expect(emailImageUrl(att('x', { emailUrl: 'https://e/m.jpg', previewUrl: 'https://e/p.jpg' }))).toBe(
      'https://e/m.jpg'
    )
    expect(emailImageUrl(att('x', { previewUrl: 'https://e/p.jpg' }))).toBe('https://e/p.jpg')
  })

  it('formats sizes', () => {
    expect(formatFileSize(2048)).toBe('2 KB')
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB')
    expect(formatFileSize(0)).toBe('')
  })
})

describe('layoutItems — wrapping pairs an image with the prose after it', () => {
  it('pairs left/right images with the next text block only', () => {
    const blocks: Block[] = [flyer('f', 'a', 'left'), text('t1', 'beside'), text('t2', 'after')]
    const items = layoutItems(blocks)
    expect(items.map((i) => i.type)).toEqual(['wrapped', 'single'])
    expect(items[0]).toMatchObject({ type: 'wrapped', side: 'left' })
  })

  it('leaves no-wrap, legacy (no layout) and text-less images as singles', () => {
    expect(layoutItems([flyer('f', 'a', 'none'), text('t', 'x')]).map((i) => i.type)).toEqual(['single', 'single'])
    expect(layoutItems([flyer('f', 'a'), text('t', 'x')]).map((i) => i.type)).toEqual(['single', 'single'])
    expect(layoutItems([flyer('f', 'a', 'right')]).map((i) => i.type)).toEqual(['single'])
  })
})

describe('redactPost — attachments follow the PII gate', () => {
  const member: Viewer = { assurance: 'authenticated', role: 'member', tenant: 'Toronto East', email: 'm@x.z' }
  const withFiles = (occasion: Post['occasion']) =>
    basePost({
      occasion,
      attachments: [att('a1'), att('a2')],
      blocks: [flyer('f1', 'a1', 'none'), flyer('legacy', 'other')],
    })

  it('PII-bearing occasion: anonymous loses the list and the inline copy, and is told', () => {
    const r = redactPost(withFiles(['funeral']), ANONYMOUS_VIEWER)!
    expect(r.attachments).toBeUndefined()
    expect(r.blocks.map((b) => b.id)).toEqual(['legacy']) // legacy flyers keep today's behaviour
    expect(r.withheld).toContain('members-content')
  })

  it('PII-bearing occasion: a member still sees everything', () => {
    const r = redactPost(withFiles(['funeral']), member)!
    expect(r.attachments).toHaveLength(2)
    expect(r.blocks).toHaveLength(2)
  })

  it('a non-PII occasion is public for everyone', () => {
    const r = redactPost(withFiles(['general']), ANONYMOUS_VIEWER)!
    expect(r.attachments).toHaveLength(2)
  })
})

describe('normalizePost — attachments', () => {
  it('drops nulls inside attachments and removes a non-array value', () => {
    const post = basePost({ attachments: [att('a1', { description: null as any })] })
    const out = normalizePost(post)
    expect(out.attachments![0]).not.toHaveProperty('description')
    expect(normalizePost(basePost({ attachments: null as any }))).not.toHaveProperty('attachments')
  })
})

describe('resizeImageToJpeg', () => {
  const make = (w: number, type: 'png' | 'jpeg' = 'png') =>
    sharp({ create: { width: w, height: 100, channels: 3, background: '#336699' } })[type]().toBuffer()

  it('makes a narrower JPEG of a wide image', async () => {
    const out = await resizeImageToJpeg(await make(2000), 'image/png', 600)
    expect(out).not.toBeNull()
    const meta = await sharp(out!).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(600)
  })

  it('does not enlarge, and skips gif/svg/pdf and garbage (fail soft)', async () => {
    expect(await resizeImageToJpeg(await make(400), 'image/png', 600)).toBeNull()
    expect(await resizeImageToJpeg(await make(2000), 'image/gif', 600)).toBeNull()
    expect(await resizeImageToJpeg(Buffer.from('not an image'), 'image/jpeg', 600)).toBeNull()
  })
})
