import { NextRequest, NextResponse } from 'next/server'
import { auth } from '../../../../utils/auth'
import { privacyRepository } from '@my/app/provider/dynamodb/repositories/privacy-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import { connectionRepository } from '@my/app/provider/dynamodb/repositories/connection-repository'
import { relationshipRepository } from '@my/app/provider/dynamodb/repositories/relationship-repository'
import { describeRelatives } from '../../../../utils/relationships'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import type { ContactRequestType } from '@my/app/provider/dynamodb/types'
import { getEcclesiaByName } from '../../../../utils/dynamodb/locations'
import { invalidatePeopleCache } from '../cache'
import {
  verificationProgress,
  progressLabel,
  canVote,
  type ConfirmationProgress,
} from '@my/app/utils/contact-verification'
import {
  isPlaceholderEmail,
  withoutPlaceholderEmails,
} from '@my/app/utils/placeholder-email'
import { resolvePersonParam } from '@my/app/utils/resolve-person-param'
import { personForSessionEmail } from '@/utils/session-person'
import { applyBaptismRule, hasSpeakerFacts, parseSpeakerFactsEdit } from '@my/app/utils/speaker-eligibility'
import { BaptismIsFinalError } from '@my/app/provider/dynamodb/repositories/person-repository'
import { isSameEcclesia as sameEcclesia } from '@my/app/utils/ecclesia-name'
import { refuseClosedEcclesia } from '@/utils/ecclesia-assignment'

interface MemberProfile {
  email: string
  personId?: string
  name?: string
  firstName?: string
  lastName?: string
  /** Editors only: the name they go by, '' when not set (#332). */
  preferredFirstName?: string
  preferredLastName?: string
  ecclesia?: string
  ecclesiaInfo?: {
    city: string
    province: string
    country: string
    venue?: string
    address?: string
  }
  isInterEcclesia?: boolean
  isPrivate?: boolean
  isDeceased?: boolean
  canEdit?: boolean
  /** Recorded facts (§9b), for editors only; null = not set. */
  gender?: 'male' | 'female' | null
  baptized?: boolean | null
  baptismDate?: string | null
  honorific?: 'Mr' | 'Miss' | 'Mrs' | null
  availableContactMethods?: ContactRequestType[]
  role?: string
  managedRegions?: string[]
  canSetRole?: boolean
  allowedRoles?: string[]
  emails?: Array<{
    email: string
    emailType: string
    emailId?: string
    verified?: boolean
  }>
  phones?: Array<{
    phoneId?: string
    type: string
    number: string
    isPrimary: boolean
    isHousehold: boolean
    verified?: boolean
    proposedBy?: string
    proposedAt?: string
    supersedesId?: string
    confirmation?: ConfirmationProgress
  }>
  addresses?: Array<{
    verified?: boolean
    proposedBy?: string
    proposedAt?: string
    supersedesId?: string
    confirmation?: ConfirmationProgress
    addressId?: string
    type: string
    label?: string
    street1: string
    street2?: string
    city: string
    province: string
    postalCode: string
    country: string
    isPrimary: boolean
    isHousehold: boolean
  }>
  family?: Array<{
    name?: string
    personId: string
    relationshipType: string
  }>
  privacy?: {
    showName: string
    showEmail: string
    showPhone: string
    showAddress: string
    showFamily: string
  }
  connectionStatus?: 'none' | 'pending_sent' | 'pending_received' | 'connected' | 'self'
  needsConnection?: boolean
  permissions: {
    canViewName: boolean
    canViewPhone: boolean
    canViewAddress: boolean
    canViewEmail: boolean
    canViewFamily: boolean
    canRequestContact: boolean
  }
}

/**
 * GET /api/people/[email] - Get a member's profile with privacy-aware data
 * Sources from PersonRecords (tee-admin PERSON# items)
 * Looks up by any email via GSI1, returns full profile with privacy filtering.
 */
/** The recorded facts (§9b) an editor sees on this form; null = not set. */
function speakerFactsOf(p: {
  gender?: 'male' | 'female' | null
  baptized?: boolean | null
  baptismDate?: string | null
  honorific?: 'Mr' | 'Miss' | 'Mrs' | null
}) {
  return { gender: p.gender ?? null, baptized: p.baptized ?? null, baptismDate: p.baptismDate ?? null, honorific: p.honorific ?? null }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ email: string }> }
) {
  try {
    const session = await auth()

    if (!session?.user?.email) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    // Require at least member role
    const callerRole = (session.user as any).role as string || ROLES.GUEST
    if (callerRole === ROLES.GUEST || callerRole === ROLES.DECEASED) {
      return NextResponse.json(
        { error: 'Member access required' },
        { status: 403 }
      )
    }

    const { email: paramValue } = await params
    const decodedParam = decodeURIComponent(paramValue).trim()
    const viewerEmail = session.user.email
    const viewerRole = (session.user as any).role as string || ROLES.GUEST
    const viewerIsRecordingBrother = !!(session.user as any).isRecordingBrother

    // personId, primary email, or secondary email — resolved by the SAME
    // function every action on this page uses, so the page and its buttons can
    // never disagree about who the page is about.
    const targetPerson = await resolvePersonParam(decodedParam)

    if (!targetPerson) {
      return NextResponse.json(
        { error: 'Member not found' },
        { status: 404 }
      )
    }

    // Look up viewer's ecclesia for privacy checks (try primary, then secondary email)
    let viewerPerson = await personForSessionEmail(viewerEmail)
    if (!viewerPerson) {
      const persons = await personRepository.getAllPersonsByEmail(viewerEmail)
      viewerPerson = persons[0] || null
    }

    // "Own profile" is a PERSON match, not an address match: a household shares
    // one inbox (#267), and matching on the address made each spouse the owner
    // of the other's profile — full PII and self-edit included.
    const isOwnProfile = viewerPerson
      ? viewerPerson.personId === targetPerson.personId
      : viewerEmail.toLowerCase() === targetPerson.primaryEmail.toLowerCase()
    const viewerEcclesia = viewerPerson?.ecclesia
    const targetEcclesia = targetPerson.ecclesia

    /**
     * Whether this viewer may edit this profile — computed HERE, before anything
     * reads it.
     *
     * It used to be assigned further down (in the owner/admin and recorder/rep
     * blocks) but READ higher up, where the contacts are mapped. At mapping time
     * it was therefore always `undefined`, so `emailId`, `phoneId` and
     * `addressId` were silently omitted from every response — and every control
     * that needs a record id to act on (set-as-login-email, Verify a pending
     * change) could never render, for anyone.
     *
     * The permission itself is unchanged; only the ordering is. The assignments
     * below now use this value rather than recomputing it, so the two can no
     * longer disagree.
     */
    const isRecorderOrRep =
      viewerIsRecordingBrother || viewerRole === ROLES.RECORDER || viewerRole === ROLES.REP
    const isSameEcclesiaAsViewer = Boolean(
      viewerEcclesia && targetEcclesia && sameEcclesia(viewerEcclesia, targetEcclesia)
    )
    const viewerCanEdit =
      viewerRole === ROLES.OWNER || viewerRole === ROLES.ADMIN
        ? !isOwnProfile
        : isRecorderOrRep && !isOwnProfile && isSameEcclesiaAsViewer

    // Get privacy-aware permissions
    const permissions = await privacyRepository.getVisibleFields(
      viewerEmail,
      targetPerson.primaryEmail,
      viewerEcclesia,
      targetEcclesia,
      viewerRole
    )

    const displayName = targetPerson.displayName
      || [targetPerson.firstName, targetPerson.lastName].filter(Boolean).join(' ')
      || targetPerson.primaryEmail

    // Check if fully private (no fields visible at all)
    const isFullyPrivate = !isOwnProfile &&
      !permissions.canViewName &&
      !permissions.canViewPhone &&
      !permissions.canViewAddress &&
      !permissions.canViewEmail &&
      !permissions.canViewFamily

    const isDeceased = targetPerson.role === ROLES.DECEASED

    // Build profile — name and ecclesia are directory-level public info,
    // not gated by privacy (they're already visible in listings and the URL)
    const profile: MemberProfile = {
      // The routing key — the page and its API calls are addressed by it, so it
      // stays. It is never RENDERED as a contact address: placeholders are
      // stripped from `profile.emails` below, which is what the Email section
      // displays.
      email: targetPerson.primaryEmail,
      // Not personal data: the page and Manage links are addressed by it.
      personId: targetPerson.personId,
      name: displayName,
      ecclesia: targetPerson.ecclesia,
      isPrivate: isFullyPrivate,
      isDeceased,
      permissions,
    }

    // Include inter-ecclesia flag
    const isInterEcclesia = !isOwnProfile && !!viewerEcclesia && !!targetEcclesia && !sameEcclesia(viewerEcclesia, targetEcclesia)
    if (isInterEcclesia) {
      profile.isInterEcclesia = true
    }

    // Fetch phones from PERSON# partition (single source of truth)
    const personPhones = await personRepository.getPhones(targetPerson.personId)
    const hasPhones = personPhones.length > 0

    // Determine available contact methods for contact request UI
    if (!isOwnProfile && permissions.canRequestContact) {
      const methods: ContactRequestType[] = []
      if (hasPhones) {
        methods.push('phone')
        methods.push('text')
      }
      methods.push('email')
      profile.availableContactMethods = methods
    }

    // Emails (privacy gated)
    if (permissions.canViewEmail) {
      const emailRecords = await personRepository.getEmails(targetPerson.personId)
      // A generated `…@family.local` key is plumbing, not a mailbox. Showing it
      // makes a record look broken and invites someone to email an address that
      // can never receive anything.
      profile.emails = withoutPlaceholderEmails(emailRecords).map(e => ({
        email: e.email,
        emailType: e.emailType,
        verified: e.verified,
        ...(viewerCanEdit ? { emailId: e.emailId } : {}),
      }))
    }

    /**
     * Confirmation progress for a PROPOSED value.
     *
     * Only fetched for unverified records — usually none, occasionally one — so
     * the common profile view costs nothing extra. It ships to everyone who can
     * see the contact, because the whole design is that a pending change is
     * VISIBLE rather than hidden: a reader deciding where to send something
     * needs to know the new address exists and how close it is to confirmed.
     */
    const progressFor = async (
      contactType: 'address' | 'phone',
      contactId: string | undefined,
      verified: boolean | undefined
    ): Promise<ConfirmationProgress | undefined> => {
      // `undefined` is a legacy row that predates verification, not a pending
      // change. Only an explicit `false` is something the community can confirm.
      if (verified !== false || !contactId) return undefined
      try {
        const votes = await personRepository.getContactVotes(
          targetPerson.personId,
          contactType,
          contactId
        )
        const tally = votes.map((v) => ({
          voterPersonId: v.voterPersonId,
          weight: v.weight,
          votedAt: v.votedAt,
        }))
        const p = verificationProgress(tally)
        const eligibility = viewerPerson
          ? canVote(
              {
                personId: viewerPerson.personId,
                role: viewerRole,
                ecclesia: viewerEcclesia,
                isRecordingBrother: viewerIsRecordingBrother,
              },
              targetPerson.personId,
              targetPerson.ecclesia,
              tally
            )
          : { allowed: false, reason: 'Sign in as a member of this ecclesia to confirm.' }
        return {
          weight: p.weight,
          threshold: p.threshold,
          remaining: p.remaining,
          label: progressLabel(p),
          hasVoted: viewerPerson ? p.voterIds.includes(viewerPerson.personId) : false,
          canConfirm: eligibility.allowed,
          ...(eligibility.reason ? { blockedReason: eligibility.reason } : {}),
        }
      } catch (err) {
        // The badge degrades to "unverified" without progress; losing a count
        // must never take the profile down with it.
        console.error('Failed to load confirmation progress:', err)
        return undefined
      }
    }

    // Phones (privacy gated)
    if (permissions.canViewPhone && personPhones.length > 0) {
      profile.phones = await Promise.all(
        personPhones.map(async p => ({
          type: p.type,
          number: p.number,
          isPrimary: p.isPrimary,
          isHousehold: p.isHousehold,
          verified: p.verified,
          proposedBy: p.proposedBy,
          proposedAt: p.proposedAt,
          supersedesId: p.supersedesId,
          phoneId: p.phoneId,
          confirmation: await progressFor('phone', p.phoneId, p.verified),
        }))
      )
    }

    // Addresses (privacy gated)
    if (permissions.canViewAddress) {
      const addressRecords = await personRepository.getAddresses(targetPerson.personId)
      profile.addresses = await Promise.all(
        addressRecords.map(async a => ({
        type: a.type,
        label: a.label,
        street1: a.street1,
        street2: a.street2,
        city: a.city,
        province: a.province,
        postalCode: a.postalCode,
        country: a.country,
        isPrimary: a.isPrimary,
        isHousehold: a.isHousehold,
        // Verification state goes to EVERYONE who can see the address, not just
        // editors: the whole point is that a member sees "update pending" before
        // driving to a house that may be wrong. Only the id — the handle needed
        // to act on it — stays editor-only.
        verified: a.verified,
        proposedBy: a.proposedBy,
        proposedAt: a.proposedAt,
        supersedesId: a.supersedesId,
        addressId: a.addressId,
        confirmation: await progressFor('address', a.addressId, a.verified),
        }))
      )
    }

    // Family members (privacy gated)
    if (permissions.canViewFamily) {
      // Keyed by personId; names come from the person records, never an email.
      const familyRecords = await relationshipRepository.getFamilyMembers(targetPerson.personId)
      profile.family = (await describeRelatives(familyRecords)).map((rel) => ({
        name: rel.name,
        personId: rel.personId,
        relationshipType: rel.relationshipType,
      }))
    }

    // Admin data for Owner/Admin viewers
    if (viewerRole === ROLES.OWNER || viewerRole === ROLES.ADMIN) {
      profile.firstName = targetPerson.firstName
      profile.lastName = targetPerson.lastName
      profile.canEdit = viewerCanEdit
      profile.preferredFirstName = targetPerson.preferredFirstName ?? ''
      profile.preferredLastName = targetPerson.preferredLastName ?? ''
      Object.assign(profile, speakerFactsOf(targetPerson))
      if (!isOwnProfile) {
        profile.personId = targetPerson.personId
      }

      profile.role = targetPerson.role || ROLES.GUEST
      profile.managedRegions = targetPerson.managedRegions
      profile.canSetRole = !isOwnProfile
      if (viewerRole === ROLES.OWNER) {
        profile.allowedRoles = [ROLES.OWNER, ROLES.ADMIN, ROLES.REP, ROLES.MEMBER, ROLES.GUEST, ROLES.DECEASED]
      } else {
        profile.allowedRoles = [ROLES.ADMIN, ROLES.REP, ROLES.MEMBER, ROLES.GUEST, ROLES.DECEASED]
      }
    }

    // Recorder/Rep/RB data — same-ecclesia members only
    const isRecorderOrRepRole = viewerIsRecordingBrother || viewerRole === ROLES.RECORDER || viewerRole === ROLES.REP
    if (isRecorderOrRepRole && !isOwnProfile) {
      const isSameEcclesia = viewerEcclesia && targetEcclesia && sameEcclesia(viewerEcclesia, targetEcclesia)
      if (isSameEcclesia) {
        profile.firstName = targetPerson.firstName
        profile.lastName = targetPerson.lastName
        profile.canEdit = viewerCanEdit
        profile.preferredFirstName = targetPerson.preferredFirstName ?? ''
        profile.preferredLastName = targetPerson.preferredLastName ?? ''
        Object.assign(profile, speakerFactsOf(targetPerson))
        profile.personId = targetPerson.personId
        profile.role = targetPerson.role || ROLES.GUEST
        profile.canSetRole = true
        profile.allowedRoles = [ROLES.REP, ROLES.MEMBER, ROLES.GUEST, ROLES.DECEASED]
      }
    }

    // Include raw privacy settings for admin/recorder/rep/RB viewers
    // so the detail page can show privacy indicator dots next to each section
    const isPrivilegedViewer = viewerRole === ROLES.OWNER || viewerRole === ROLES.ADMIN ||
      viewerIsRecordingBrother || viewerRole === ROLES.RECORDER || viewerRole === ROLES.REP
    if (isPrivilegedViewer && !isOwnProfile) {
      const isSameEcclesiaForPrivacy = viewerEcclesia && targetEcclesia && sameEcclesia(viewerEcclesia, targetEcclesia)
      // Owner/Admin see all; Recorder/Rep only see same-ecclesia
      if (viewerRole === ROLES.OWNER || viewerRole === ROLES.ADMIN || isSameEcclesiaForPrivacy) {
        const privacySettings = await privacyRepository.getPrivacySettings(targetPerson.primaryEmail)
        profile.privacy = {
          showName: privacySettings.showName || 'private',
          showEmail: privacySettings.showEmail || 'private',
          showPhone: privacySettings.showPhone || 'private',
          showAddress: privacySettings.showAddress || 'private',
          showFamily: privacySettings.showFamily || 'private',
        }
      }
    }

    // Connection status and needsConnection for Connect button
    if (isOwnProfile) {
      profile.connectionStatus = 'self'
      profile.needsConnection = false
    } else {
      const connStatus = await connectionRepository.getConnectionStatus(viewerEmail, targetPerson.primaryEmail)
      profile.connectionStatus = connStatus === 'blocked' ? 'none' : connStatus

      // needsConnection = true when Connect button should show
      if (connStatus === 'none') {
        const targetPrivacy = await privacyRepository.getPrivacySettings(targetPerson.primaryEmail)
        profile.needsConnection = targetPrivacy.allowConnectionRequests !== false
      } else {
        profile.needsConnection = false
      }
    }

    return NextResponse.json({
      success: true,
      profile,
    })
  } catch (error) {
    console.error('Get member profile error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * PATCH /api/people/[email] - Admin direct edit for name & ecclesia
 * Only Owner/Admin can use this endpoint.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ email: string }> }
) {
  try {
    const session = await auth()

    if (!session?.user?.email) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const viewerRole = (session.user as any).role as string || ROLES.GUEST
    const viewerIsRB = !!(session.user as any).isRecordingBrother
    const canEditRoles = [ROLES.OWNER, ROLES.ADMIN, ROLES.RECORDER, ROLES.REP]
    if (!canEditRoles.includes(viewerRole) && !viewerIsRB) {
      return NextResponse.json(
        { error: 'Insufficient permissions' },
        { status: 403 }
      )
    }

    const { email: paramValue } = await params
    const decodedParam = decodeURIComponent(paramValue).trim()
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(decodedParam)

    let targetPerson
    if (isUUID) {
      targetPerson = await personRepository.getById(decodedParam)
    } else {
      const decodedEmail = decodedParam.toLowerCase()
      targetPerson = await personRepository.getByEmail(decodedEmail)
      if (!targetPerson) {
        const persons = await personRepository.getAllPersonsByEmail(decodedEmail)
        targetPerson = persons[0] || null
      }
    }

    if (!targetPerson) {
      return NextResponse.json(
        { error: 'Member not found' },
        { status: 404 }
      )
    }

    // Don't allow editing own profile via this endpoint
    if (session.user.email.toLowerCase() === targetPerson.primaryEmail.toLowerCase()) {
      return NextResponse.json(
        { error: 'Use the profile page to edit your own profile' },
        { status: 400 }
      )
    }

    // Owner/Admin manage members of EVERY ecclesia — checked first, whatever
    // other designation (e.g. Recording Brother) they also hold. Only a
    // Recorder/Rep/RB without that role is limited to their own ecclesia.
    const isSystemAdmin = viewerRole === ROLES.OWNER || viewerRole === ROLES.ADMIN
    if (!isSystemAdmin && (viewerIsRB || viewerRole === ROLES.RECORDER || viewerRole === ROLES.REP)) {
      const viewerPerson = await personForSessionEmail(session.user.email)
      if (!viewerPerson || !sameEcclesia(viewerPerson.ecclesia, targetPerson.ecclesia)) {
        return NextResponse.json(
          { error: 'You can only edit members of your own ecclesia' },
          { status: 403 }
        )
      }
    }

    const body = await request.json()
    const { firstName, lastName, ecclesia, preferredFirstName, preferredLastName } = body as {
      firstName?: string
      lastName?: string
      ecclesia?: string
      preferredFirstName?: string
      preferredLastName?: string
    }

    // Build updates object with only provided fields
    const updates: Record<string, string> = {}
    if (firstName !== undefined) updates.firstName = firstName.trim()
    if (lastName !== undefined) updates.lastName = lastName.trim()
    if (ecclesia !== undefined) updates.ecclesia = ecclesia.trim()
    // '' clears a preferred name (= not set).
    if (preferredFirstName !== undefined) updates.preferredFirstName = String(preferredFirstName).trim()
    if (preferredLastName !== undefined) updates.preferredLastName = String(preferredLastName).trim()

    // Recorded facts (§9b): gender / baptized / baptismDate, null = Not set.
    // Same permission as the other fields on this form.
    const parsedFacts = parseSpeakerFactsEdit(body)
    if (!parsedFacts.ok) return NextResponse.json({ error: parsedFacts.error }, { status: 400 })
    let facts = parsedFacts.facts

    if (Object.keys(updates).length === 0 && !hasSpeakerFacts(facts)) {
      return NextResponse.json(
        { error: 'No fields to update' },
        { status: 400 }
      )
    }

    const closed = await refuseClosedEcclesia(updates.ecclesia, targetPerson.ecclesia)
    if (closed) return closed

    if (hasSpeakerFacts(facts)) {
      // Baptism is one-way (owner, 2026-12-01); a baptized Mr/Miss/Mrs becomes Brother/Sister.
      const ruled = applyBaptismRule(targetPerson, facts)
      if (!ruled.ok) return NextResponse.json({ error: ruled.error }, { status: 409 })
      facts = ruled.facts
      const editor = await personForSessionEmail(session.user.email)
      try {
        await personRepository.setSpeakerFacts(targetPerson.personId, facts, editor?.personId ?? session.user.email)
      } catch (err) {
        if (err instanceof BaptismIsFinalError) return NextResponse.json({ error: err.message }, { status: 409 })
        throw err
      }
    }
    // updatePerson auto-recalculates displayName, GSI2, GSI3 keys
    const updated =
      Object.keys(updates).length > 0
        ? await personRepository.updatePerson(targetPerson.personId, updates)
        : ((await personRepository.getById(targetPerson.personId)) ?? targetPerson)

    // Invalidate the people list cache so the change is visible immediately
    invalidatePeopleCache()

    return NextResponse.json({
      success: true,
      profile: {
        firstName: updated.firstName,
        lastName: updated.lastName,
        preferredFirstName: updated.preferredFirstName ?? '',
        preferredLastName: updated.preferredLastName ?? '',
        name: updated.displayName,
        ecclesia: updated.ecclesia,
        gender: updated.gender ?? null,
        baptized: updated.baptized ?? null,
        baptismDate: updated.baptismDate ?? null,
        honorific: updated.honorific ?? null,
      },
    })
  } catch (error) {
    console.error('Admin edit profile error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
