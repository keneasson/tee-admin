import { NextRequest, NextResponse } from 'next/server'
import { auth } from '../../../../utils/auth'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { draftMemberRepository } from '@my/app/provider/dynamodb/repositories/draft-member-repository'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { invalidatePeopleCache } from '../cache'
import { personForSessionEmail } from '@/utils/session-person'
import { isSameEcclesia as sameEcclesia } from '@my/app/utils/ecclesia-name'
import { refuseClosedEcclesia } from '@/utils/ecclesia-assignment'

/**
 * POST /api/people/add — Create a new member (direct or draft)
 *
 * Permission logic:
 *   Admin/Owner → direct add (any ecclesia)
 *   Recorder/Rep + same ecclesia → direct add
 *   Otherwise → create draft (needs approval)
 */
export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const body = await request.json()
    const { firstName, lastName, ecclesia, role: requestedRole } = body
    // A person is keyed by personId, so email is optional: somebody with no
    // email of their own is added without one (no EMAIL# row, never mailed).
    const email: string = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const phone: string = typeof body.phone === 'string' ? body.phone.trim() : ''

    if (!firstName?.trim() || !lastName?.trim() || !ecclesia?.trim()) {
      return NextResponse.json(
        { error: 'firstName, lastName, and ecclesia are required' },
        { status: 400 }
      )
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Invalid email address' }, { status: 400 })
    }
    if (phone && phone.replace(/\D/g, '').length < 7) {
      return NextResponse.json({ error: 'Invalid phone number' }, { status: 400 })
    }

    const closed = await refuseClosedEcclesia(ecclesia)
    if (closed) return closed

    // Duplicate check (by email, when there is one)
    const existing = email ? await personRepository.getByEmail(email) : null
    if (existing) {
      return NextResponse.json(
        { error: 'A person with this email already exists' },
        { status: 409 }
      )
    }

    const viewerEmail = session.user.email
    const viewerRole = (session.user.role as string)?.toLowerCase()

    // Look up viewer's ecclesia
    let viewerPerson = await personForSessionEmail(viewerEmail)
    if (!viewerPerson) {
      const persons = await personRepository.getAllPersonsByEmail(viewerEmail)
      viewerPerson = persons[0] || null
    }
    const viewerEcclesia = viewerPerson?.ecclesia
    const viewerName = viewerPerson?.displayName || viewerEmail

    // Determine if direct add or draft
    const isAdminOrOwner = viewerRole === ROLES.ADMIN || viewerRole === ROLES.OWNER
    const isRecordingBrother = !!(session.user as any).isRecordingBrother
    const isRecorderOrRep = isRecordingBrother || viewerRole === ROLES.RECORDER || viewerRole === ROLES.REP
    const isSameEcclesia = sameEcclesia(viewerEcclesia, ecclesia)
    const canDirectAdd = isAdminOrOwner || (isRecorderOrRep && isSameEcclesia)

    // Determine role: use requested role if provided and valid, otherwise default based on ecclesia
    const ALLOWED_ROLES = ['member', 'guest', 'suspicious']
    const effectiveRole = requestedRole && ALLOWED_ROLES.includes(requestedRole)
      ? requestedRole
      : (ecclesia?.trim() ? 'member' : 'guest')
    const effectiveMemberStatus = effectiveRole === 'member' ? 'member' : 'visitor'

    if (canDirectAdd) {
      // Direct add — create real PersonRecord
      const person = await personRepository.create({
        email: email || undefined,
        allowNoEmail: true,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        ecclesia: ecclesia.trim(),
        memberStatus: effectiveMemberStatus,
        role: effectiveRole,
      })

      if (phone) {
        await personRepository.addPhone(person.personId, { type: 'mobile', number: phone, isPrimary: true })
      }

      invalidatePeopleCache()

      return NextResponse.json({
        success: true,
        mode: 'direct',
        member: {
          id: person.personId,
          email: person.primaryEmail,
          name: person.displayName,
          ecclesia: person.ecclesia,
        },
      })
    } else {
      // Create draft
      const draft = await draftMemberRepository.create({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email || undefined,
        phone: phone || undefined,
        ecclesia: ecclesia.trim(),
        createdBy: viewerEmail,
        createdByName: viewerName,
      })

      return NextResponse.json({
        success: true,
        mode: 'draft',
        draft: {
          draftId: draft.draftId,
          firstName: draft.firstName,
          lastName: draft.lastName,
          email: draft.email,
          ecclesia: draft.ecclesia,
          status: draft.status,
        },
      })
    }
  } catch (error) {
    console.error('Add member error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
