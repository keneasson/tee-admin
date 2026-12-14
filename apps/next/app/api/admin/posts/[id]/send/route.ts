import { NextRequest, NextResponse } from 'next/server'
import { auth } from '../../../../../../utils/auth'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { postRepository } from '@my/app/provider/dynamodb/repositories/post-repository'
import { checkFeatureFlagFromDB } from '@my/app/features/feature-flags/use-feature-flag-wrapper'
import { FEATURE_FLAGS } from '@my/app/features/feature-flags/feature-flags'
import { getTenantFromHeaders, resolveTenantFromEnv } from '@my/app/config/tenants'
import { getPostAnnouncementContent } from '../../../../../../utils/email/get-post-announcement-content'
import { emailSend } from '../../../../../../utils/email/email-send'
import { resolveSendList, SendListError } from '../../../../../../utils/mailing-lists/send-target'
import { isPostLive, isPostScheduled } from '@my/app/utils/post-lifecycle'
import { isSameEcclesia } from '@my/app/utils/ecclesia-name'

export const config = {
  maxDuration: 60,
}

/**
 * POST /api/admin/posts/[id]/send — the Consolidated CMS send bridge (epic #131 §4-D).
 *
 * Sends ANY `ready` Post as an announcement email to a chosen audience, through
 * the ONE occasion-agnostic path (`getPostAnnouncementContent` → `PostAnnouncement`
 * → `emailSend` reason `'post-announcement'`). Funeral / baptism / wedding /
 * double-baptism / general are all sendable with NO per-type code.
 *
 * Gate (same three-way as the other admin/posts routes): authenticated →
 * owner/admin → `CONSOLIDATED_CMS` flag ON, else 404 (dark until enabled).
 *
 * Safety:
 *   - TEST BY DEFAULT — `test` is `true` unless the body explicitly sends
 *     `test: false`. `emailSend` hard-routes test sends to the test list, and skips
 *     entirely when `EMAILS_ENABLED=false` (build/CI never send).
 *   - status MUST be 'ready' (422) — never sends a draft/archived post.
 *   - tenant isolation — the post's owning ecclesia must match the deployment's
 *     tenant (403 otherwise), closing the global-admin-only gap.
 *
 * Body: { test?: boolean (default true), listId?: mailing-list id (default: the
 *        newsletter list), note?: string }. `list` is the pre-R5 name of `listId`
 *        and is still read (an old list key is resolved to that owner's list).
 */

type AuthSession = NonNullable<Awaited<ReturnType<typeof auth>>>

async function authorize(): Promise<
  { ok: true; session: AuthSession } | { ok: false; res: NextResponse }
> {
  const session = await auth()
  if (!session?.user?.email) {
    return { ok: false, res: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  const role = (session.user as any).role
  if (role !== ROLES.OWNER && role !== ROLES.ADMIN) {
    return { ok: false, res: NextResponse.json({ error: 'Admin access required' }, { status: 403 }) }
  }
  const flagOn = await checkFeatureFlagFromDB(FEATURE_FLAGS.CONSOLIDATED_CMS, session as any)
  if (!flagOn) {
    return { ok: false, res: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  }
  return { ok: true, session }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await authorize()
  if (!gate.ok) return gate.res
  const { session } = gate

  try {
    const { id } = await params

    let body: {
      test?: boolean
      listId?: string
      /** Pre-R5 name of listId (also accepts an old list key). */
      list?: string
      note?: string
      /** Explicit opt-in to LIVE-sending a post that is not yet live. */
      allowDraft?: boolean
    } = {}
    try {
      body = await request.json()
    } catch {
      // Empty/absent body is fine — defaults apply (test send to newsletter list).
      body = {}
    }

    // TEST BY DEFAULT — only an explicit `test: false` opts into a live send.
    const isTest = body.test !== false

    // The live audience: a registry list (validated even for a test send, so a
    // test proves the choice). Test sends go to the test list inside emailSend.
    const tenant = getTenantFromHeaders(request.headers) || resolveTenantFromEnv()
    let audienceListId: string
    try {
      const target = await resolveSendList({
        reason: 'post-announcement',
        list: body.listId ?? body.list,
        tenant,
      })
      audienceListId = target.listId
    } catch (error) {
      if (error instanceof SendListError) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    const post = await postRepository.getPost(id)
    if (!post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 })
    }

    // A single announcement is ATOMIC and independently testable — it does not
    // depend on the newsletter's aggregation — so a draft is NOT hidden from
    // "send now". Being unfit for the newsletter and being unfit to email to one
    // test address are different questions; conflating them made the editor
    // untestable.
    //
    // Archived is still refused: it is retired content, not work in progress.
    if (post.status === 'archived') {
      return NextResponse.json(
        { error: 'Archived posts cannot be sent.' },
        { status: 422 }
      )
    }

    const live = isPostLive(post)

    // A TEST send of a draft is free — that is the point. A LIVE send of one
    // broadcasts unfinished content to the real list, so it needs a second,
    // deliberate key rather than the single `test: false`.
    if (!live && !isTest && body.allowDraft !== true) {
      return NextResponse.json(
        {
          error:
            `This post is not live (status: ${post.status}` +
            `${isPostScheduled(post) ? ', scheduled' : ''}). ` +
            'Send a test, or pass allowDraft:true to send it live anyway.',
          draft: true,
        },
        { status: 422 }
      )
    }

    // Tenant isolation — a deployment may only send its own tenant's posts.
    if (tenant.homeEcclesiaName && !isSameEcclesia(post.tenant, tenant.homeEcclesiaName)) {
      return NextResponse.json(
        { error: `This post belongs to ${post.tenant}, not ${tenant.homeEcclesiaName}.` },
        { status: 403 }
      )
    }

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : undefined

    // Two versions (#398): members read names, addresses and online links; the
    // rest of the list reads what the public website shows. A members-only post
    // has no public version, and non-members receive nothing.
    const [html, text, baseSubject] = await getPostAnnouncementContent(id, tenant, note, 'member')
    const publicContent = await getPostAnnouncementContent(id, tenant, note, 'public')
    // The warning the author asked for: a send of a not-yet-live post is
    // unmistakable in the inbox, so a test can never be mistaken for the real
    // announcement.
    const subject = live ? baseSubject : `[DRAFT] ${baseSubject}`

    const result = await emailSend({
      reason: 'post-announcement',
      emailHtml: html,
      emailText: text,
      test: isTest,
      listId: audienceListId,
      customSubject: subject,
      subReason: 'general',
      description: `Post announcement: ${subject} → ${isTest ? 'test list' : audienceListId}`,
      sentBy: session.user?.email ?? undefined,
      tenant,
      publicVersion: publicContent ? { html: publicContent[0], text: publicContent[1] } : null,
    })

    if (result instanceof Error) {
      return NextResponse.json({ error: result.message }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      test: isTest,
      audience: isTest ? (result.listId ?? 'test') : audienceListId,
      subject,
      campaignId: result.campaignId,
      sentCount: result.sends.length,
      skippedCount: result.skips.length,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('Error sending post announcement:', message)
    return NextResponse.json(
      { success: false, error: `Failed to send announcement: ${message}` },
      { status: 500 }
    )
  }
}
