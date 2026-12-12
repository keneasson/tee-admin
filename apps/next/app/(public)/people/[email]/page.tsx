'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useParams, useRouter } from 'next/navigation'
import { Section, Text, YStack, XStack, Heading, Card, Button, Separator, Spinner, Select, Adapt, Sheet, Input, View } from '@my/ui'
import { Wrapper } from '@my/app/provider/wrapper'
import { useHydrated } from '@my/app/hooks/use-hydrated'
import { ContactRequestButton } from '@my/ui/src/profile/contact-request-button'
import { ConnectButton } from '@my/ui/src/profile/connect-button'
import { SuggestEditButton } from '@my/ui/src/profile/suggest-edit-button'
import { PendingChangeNotice } from '@my/ui/src/profile/pending-change-notice'
import { VerifiedCheck } from '@my/ui/src/profile/verified-check'
import { displayableEmail } from '@my/app/utils/placeholder-email'
import { ArrowLeft, Phone, Mail, MapPin, Users, Lock, Edit3, Shield, Check, ChevronDown, ChevronUp, X, Save, Search, Plus, Trash2 } from '@tamagui/lucide-icons'
import type { ContactRequestType, ContactRequestReason, EditRequestField } from '@my/app/provider/dynamodb/types'
import type { ConfirmationProgress } from '@my/app/utils/contact-verification'
import { ManagedRegionsCard } from '@my/ui/src/admin/managed-regions-card'
import { getRegionOptions } from '@my/app/config/regions'
import { useFeatureFlag } from '@my/app/features/feature-flags/use-feature-flag'
import { FEATURE_FLAGS } from '@my/app/features/feature-flags/feature-flags'
import { SpeakerFactsCard, type SpeakerFacts } from '@my/app/features/profile/speaker-facts-card'
import { MemberSubscriptions } from '@/features/member-email-lists/member-subscriptions'

interface MemberProfile {
  email: string
  personId?: string
  name?: string
  firstName?: string
  lastName?: string
  /** Editors only: the name they go by, '' when not set. */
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
  /** Recorded facts (§9b), editors only; null = not set. */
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
    addressId?: string
    verified?: boolean
    proposedBy?: string
    proposedAt?: string
    supersedesId?: string
    confirmation?: ConfirmationProgress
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

type VisibilityLevel = 'authenticated' | 'ecclesia_and_connections' | 'connections_only' | 'private'

function getPrivacyColor(level: string): string {
  switch (level) {
    case 'authenticated':
      return '#22c55e' // green
    case 'ecclesia_and_connections':
    case 'connections_only':
      return '#f59e0b' // amber
    case 'private':
    default:
      return '#ef4444' // red
  }
}

function getPrivacyLabel(level: string): string {
  switch (level) {
    case 'authenticated': return 'Public'
    case 'ecclesia_and_connections': return 'Members only'
    case 'connections_only': return 'Connections only'
    case 'private': return 'Private'
    default: return 'Private'
  }
}

/** Small colored dot + label showing the privacy level for a field */
function PrivacyIndicator({ level }: { level: string }) {
  return (
    <XStack gap="$1" alignItems="center" {...({ title: getPrivacyLabel(level) } as any)}>
      <View
        width={8}
        height={8}
        borderRadius={4}
        backgroundColor={getPrivacyColor(level)}
      />
      <Text fontSize={10} color="$gray10">{getPrivacyLabel(level)}</Text>
    </XStack>
  )
}

const FAMILY_RELATION_TYPES = ['spouse', 'parent', 'child', 'sibling', 'grandparent', 'grandchild', 'extended_family', 'household_member']

export default function MemberProfilePage() {
  const params = useParams()
  const router = useRouter()
  const { data: session, status } = useSession()
  const isHydrated = useHydrated()
  const multiTenantEnabled = useFeatureFlag(FEATURE_FLAGS.MULTI_TENANT_INIT)
  const [profile, setProfile] = useState<MemberProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [roleUpdating, setRoleUpdating] = useState(false)
  const [roleMessage, setRoleMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const [editFirstName, setEditFirstName] = useState('')
  const [editLastName, setEditLastName] = useState('')
  const [editPreferredFirstName, setEditPreferredFirstName] = useState('')
  const [editPreferredLastName, setEditPreferredLastName] = useState('')
  const [editEcclesia, setEditEcclesia] = useState('')
  const [saving, setSaving] = useState(false)
  const [editMessage, setEditMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [ecclesiaSuggestions, setEcclesiaSuggestions] = useState<Array<{ name: string; city: string; province: string }>>([])
  const [showEcclesiaDrop, setShowEcclesiaDrop] = useState(false)
  const [ecclesiaSearching, setEcclesiaSearching] = useState(false)
  const [myPhones, setMyPhones] = useState<Array<{ type: string; number: string }>>([])
  const ecclesiaTimeoutRef = useRef<ReturnType<typeof setTimeout>>()
  const ecclesiaContainerRef = useRef<HTMLDivElement>(null)

  // Inline add form state
  const [addingEmail, setAddingEmail] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [addingPhone, setAddingPhone] = useState(false)
  const [newPhoneType, setNewPhoneType] = useState('mobile')
  const [newPhoneNumber, setNewPhoneNumber] = useState('')
  const [addingAddress, setAddingAddress] = useState(false)
  const [newAddressType, setNewAddressType] = useState('home')
  const [newStreet1, setNewStreet1] = useState('')
  const [newStreet2, setNewStreet2] = useState('')
  const [newCity, setNewCity] = useState('')
  const [newProvince, setNewProvince] = useState('')
  const [newPostalCode, setNewPostalCode] = useState('')
  const [newCountry, setNewCountry] = useState('Canada')
  const [addingFamily, setAddingFamily] = useState(false)
  const [newFamilyEmail, setNewFamilyEmail] = useState('')
  const [newRelationType, setNewRelationType] = useState('spouse')
  const [contactSaving, setContactSaving] = useState(false)
  const [contactError, setContactError] = useState<string | null>(null)
  /**
   * The failure of a row-level action, tagged with the row it belongs to.
   *
   * `contactError` is only ever RENDERED inside the "add contact" forms, so a
   * failed Verify set it and showed nothing at all — the spinner stopped and the
   * row looked untouched, which is indistinguishable from success. Row actions
   * report here instead, and the row renders it.
   */
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // Correct an email in place (#190): pencil → fix → Save. One click for an
  // admin/RB fixing a typo — no verification round-trip, no add-then-promote.
  const [editingEmailId, setEditingEmailId] = useState<string | null>(null)
  const [editEmailValue, setEditEmailValue] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailMessage, setEmailMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const memberId = decodeURIComponent((params?.email as string) || '')
  const sessionEmail = session?.user?.email?.toLowerCase() || ''
  const isOwnProfile = sessionEmail !== '' && sessionEmail === profile?.email?.toLowerCase()

  const contactsUrl = `/api/people/${encodeURIComponent(memberId)}/contacts`

  const fetchProfile = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/people/${encodeURIComponent(memberId)}`, {
        // Refetched immediately after a write, so a cached copy would show the
        // pre-write state and make a successful verify look like a no-op.
        cache: 'no-store',
      })
      if (res.ok) {
        const data = await res.json()
        setProfile(data.profile)
      } else if (res.status === 404) {
        setError('Member not found')
      } else {
        setError('Failed to load profile')
      }
    } catch (err) {
      console.error('Error fetching profile:', err)
      setError('An error occurred')
    } finally {
      setLoading(false)
    }
  }, [memberId])

  useEffect(() => {
    if (status === 'authenticated') {
      fetchProfile()
    }
  }, [status, fetchProfile])

  // Fetch viewer's own phones for "Call Me" callback
  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/user/phones')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.success && Array.isArray(data.phones)) {
          setMyPhones(data.phones.map((p: { type: string; number: string }) => ({
            type: p.type,
            number: p.number,
          })))
        }
      })
      .catch(() => {/* ignore — phones are optional */})
  }, [status])

  const handleContactRequest = async (type: ContactRequestType, message?: string, reason?: ContactRequestReason) => {
    const res = await fetch('/api/contact-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientEmail: profile!.email,
        requestType: type,
        message,
        reason,
      }),
    })
    if (!res.ok) {
      const data = await res.json()
      throw new Error(data.error || 'Failed to send request')
    }
  }

  const handleSetRole = async (newRole: string) => {
    setRoleUpdating(true)
    setRoleMessage(null)
    try {
      const res = await fetch('/api/admin/set-role', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: profile!.email, newRole }),
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setRoleMessage({ type: 'success', text: `Role changed to ${newRole}` })
        // Update local profile state
        setProfile(prev => prev ? { ...prev, role: newRole } : null)
        setTimeout(() => setRoleMessage(null), 3000)
      } else {
        setRoleMessage({ type: 'error', text: data.error || 'Failed to update role' })
      }
    } catch (err) {
      setRoleMessage({ type: 'error', text: 'An error occurred' })
    } finally {
      setRoleUpdating(false)
    }
  }


  const handleEmailClick = (email: string) => {
    window.location.href = `mailto:${email}`
  }

  const handlePhoneClick = (number: string) => {
    window.location.href = `tel:${number.replace(/[^+\d]/g, '')}`
  }

  const handleAddressClick = (address: NonNullable<MemberProfile['addresses']>[0]) => {
    const query = encodeURIComponent(
      `${address.street1}, ${address.city}, ${address.province} ${address.postalCode}, ${address.country}`
    )
    window.open(`https://maps.google.com/?q=${query}`, '_blank')
  }

  const handleConnect = async () => {
    const res = await fetch('/api/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetEmail: profile!.email }),
    })
    if (!res.ok) {
      const data = await res.json()
      throw new Error(data.error || 'Failed to send connection request')
    }
  }

  const handleAcceptConnection = async () => {
    if (!profile) return
    const res = await fetch('/api/connections', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requesterEmail: profile!.email, action: 'accept' }),
    })
    if (!res.ok) {
      const data = await res.json()
      throw new Error(data.error || 'Failed to accept connection')
    }
    // Refresh profile to show updated data now that connection is active
    fetchProfile()
  }

  const handleDeclineConnection = async () => {
    const res = await fetch('/api/connections', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requesterEmail: profile!.email, action: 'decline' }),
    })
    if (!res.ok) {
      const data = await res.json()
      throw new Error(data.error || 'Failed to decline connection')
    }
  }

  const handleSuggestEdit = async (field: EditRequestField, currentValue: string | undefined, suggestedValue: string, message?: string) => {
    const res = await fetch('/api/edit-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetEmail: profile!.email,
        field,
        suggestedValue,
        currentValue,
        message,
      }),
    })
    if (!res.ok) {
      const data = await res.json()
      throw new Error(data.error || 'Failed to send edit suggestion')
    }
  }

  const startEditing = () => {
    if (!profile) return
    setEditFirstName(profile.firstName || '')
    setEditLastName(profile.lastName || '')
    setEditPreferredFirstName(profile.preferredFirstName || '')
    setEditPreferredLastName(profile.preferredLastName || '')
    setEditEcclesia(profile.ecclesia || '')
    setEditMessage(null)
    setEditing(true)
  }

  const cancelEditing = () => {
    setEditing(false)
    setEditMessage(null)
    setEcclesiaSuggestions([])
    setShowEcclesiaDrop(false)
  }

  const handleEcclesiaInput = (text: string) => {
    setEditEcclesia(text)
    if (ecclesiaTimeoutRef.current) clearTimeout(ecclesiaTimeoutRef.current)

    if (text.length < 3) {
      setEcclesiaSuggestions([])
      setShowEcclesiaDrop(false)
      return
    }

    ecclesiaTimeoutRef.current = setTimeout(async () => {
      setEcclesiaSearching(true)
      try {
        const res = await fetch(`/api/ecclesia/search?q=${encodeURIComponent(text)}&limit=5`)
        const data = await res.json()
        if (data.success && data.data) {
          setEcclesiaSuggestions(data.data)
          setShowEcclesiaDrop(true)
        }
      } catch {
        // ignore search errors
      } finally {
        setEcclesiaSearching(false)
      }
    }, 300)
  }

  const selectEcclesia = (name: string) => {
    setEditEcclesia(name)
    setShowEcclesiaDrop(false)
    setEcclesiaSuggestions([])
  }

  const saveEdit = async () => {
    setSaving(true)
    setEditMessage(null)
    try {
      const res = await fetch(`/api/people/${encodeURIComponent(memberId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: editFirstName,
          lastName: editLastName,
          preferredFirstName: editPreferredFirstName,
          preferredLastName: editPreferredLastName,
          ecclesia: editEcclesia,
        }),
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setProfile(prev => prev ? {
          ...prev,
          name: data.profile.name,
          firstName: data.profile.firstName,
          lastName: data.profile.lastName,
          preferredFirstName: data.profile.preferredFirstName,
          preferredLastName: data.profile.preferredLastName,
          ecclesia: data.profile.ecclesia,
        } : null)
        setEditing(false)
      } else {
        setEditMessage({ type: 'error', text: data.error || 'Failed to save' })
      }
    } catch {
      setEditMessage({ type: 'error', text: 'An error occurred' })
    } finally {
      setSaving(false)
    }
  }

  // ===== Admin contact CRUD helpers =====

  const addContact = async (body: Record<string, string>) => {
    setContactSaving(true)
    setContactError(null)
    try {
      const res = await fetch(contactsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        setContactError(data.error || 'Failed to add')
        return false
      }
      return true
    } catch {
      setContactError('An error occurred')
      return false
    } finally {
      setContactSaving(false)
    }
  }

  const deleteContact = async (queryParams: string) => {
    setDeletingId(queryParams)
    try {
      const res = await fetch(`${contactsUrl}?${queryParams}`, { method: 'DELETE' })
      if (res.ok) {
        fetchProfile()
      }
    } catch {
      // ignore
    } finally {
      setDeletingId(null)
    }
  }

  /**
   * Admin-attested email change for the member being viewed (#190):
   *   - { correctEmailId, newEmail } — fix an address; on the sign-in row the
   *     login moves and the wrong address is removed (never emailed).
   *   - { promoteEmailId } — make a verified secondary the sign-in email.
   */
  const changeMemberEmail = async (payload: { correctEmailId?: string; newEmail?: string; promoteEmailId?: string }) => {
    if (!profile?.personId) return
    setEmailBusy(true)
    setEmailMessage(null)
    try {
      const res = await fetch(`/api/admin/people/${encodeURIComponent(profile.personId)}/email-change`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.success) {
        const moved: string[] = Array.isArray(data.movedLists) ? data.movedLists : []
        const movedText = moved.length > 0 ? ` Their subscriptions moved with it (${moved.join(', ')}).` : ''
        setEmailMessage({ type: 'success', text: `Saved: ${data.newEmail}.${movedText}` })
        setEditingEmailId(null)
        setEditEmailValue('')
        // The page is keyed by the member's email; if the sign-in address moved,
        // follow it so the URL keeps resolving.
        if (payload.correctEmailId || payload.promoteEmailId) {
          const wasLogin = profile.emails?.find(
            (e) => e.emailId === (payload.correctEmailId || payload.promoteEmailId)
          )?.emailType === 'primary' || Boolean(payload.promoteEmailId)
          if (wasLogin && data.newEmail && data.newEmail !== memberId) {
            router.replace(`/people/${encodeURIComponent(data.newEmail)}`)
            return
          }
        }
        fetchProfile()
      } else {
        setEmailMessage({ type: 'error', text: data.error || 'Could not save that email address.' })
      }
    } catch {
      setEmailMessage({ type: 'error', text: 'Could not save that email address.' })
    } finally {
      setEmailBusy(false)
    }
  }

  const handleAddEmail = async () => {
    const ok = await addContact({ type: 'email', email: newEmail.trim() })
    if (ok) {
      setNewEmail('')
      setAddingEmail(false)
      fetchProfile()
    }
  }

  const handleAddPhone = async () => {
    const ok = await addContact({ type: 'phone', phoneType: newPhoneType, number: newPhoneNumber.trim() })
    if (ok) {
      setNewPhoneNumber('')
      setNewPhoneType('mobile')
      setAddingPhone(false)
      fetchProfile()
    }
  }

  /** Brother / Sister + baptism (§9b): same permission as the other fields on this form. */
  const saveSpeakerFacts = async (facts: SpeakerFacts): Promise<string | null> => {
    try {
      const res = await fetch(`/api/people/${encodeURIComponent(memberId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(facts),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return data.error || `Save failed (${res.status})`
      await fetchProfile()
      return null
    } catch {
      return 'Network error — please try again'
    }
  }

  /**
   * Confirm a proposed contact change. Gated server-side to owner / admin /
   * Recording Brother / Rep — the people who would actually know whether an
   * address is right.
   */
  const [verifyingId, setVerifyingId] = useState<string | null>(null)
  const verifyContact = async (type: 'address' | 'phone', id: string) => {
    setVerifyingId(id)
    setActionError(null)
    try {
      const res = await fetch(`/api/people/${encodeURIComponent(memberId)}/contacts`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // A verify must read the row it is about to promote, never a cached
        // copy of it, and the refresh afterwards must show what was written.
        cache: 'no-store',
        body: JSON.stringify({ type, id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        // The row is gone — already confirmed or deleted while this page sat
        // open. Refresh so the stale row disappears instead of leaving a
        // message next to something that no longer exists.
        if (data.stale) await fetchProfile()
        throw new Error(data.error || `Could not verify this change (${res.status})`)
      }
      await fetchProfile()
    } catch (err) {
      // Reported on the row itself — see `actionError`.
      setActionError({
        id,
        message: err instanceof Error ? err.message : 'Could not verify this change',
      })
    } finally {
      setVerifyingId(null)
    }
  }

  /**
   * "I can confirm this is correct" — an ordinary member vouching for a change
   * on somebody else's record.
   *
   * Separate from `verifyContact` on purpose. That one is an act of authority
   * and settles the matter; this one is one voice in a count, and two of them
   * (or one from a Recording Brother or Rep) reach the same place without the
   * member whose record it is ever having to click anything.
   */
  /**
   * CORRECT an unconfirmed proposal in place.
   *
   * There was no way to change a contact record at all — add and delete only —
   * so a mistyped or pasted-with-punctuation address was unfixable. Deleting
   * and re-adding is not equivalent: it loses what the proposal supersedes and
   * any confirmations already given.
   *
   * Offered only on an UNCONFIRMED value. A confirmed one is what the ecclesia
   * agreed to, so changing it is a new proposal others get to confirm —
   * silently rewriting it is exactly what this feature exists to prevent.
   */
  const [editingContactId, setEditingContactId] = useState<string | null>(null)
  const [editFields, setEditFields] = useState<Record<string, string>>({})
  const [editSaving, setEditSaving] = useState(false)

  const beginEditAddress = (a: NonNullable<MemberProfile['addresses']>[number]) => {
    setActionError(null)
    setEditingContactId(a.addressId!)
    setEditFields({
      type: a.type || 'home',
      street1: a.street1 || '',
      street2: a.street2 || '',
      city: a.city || '',
      province: a.province || '',
      postalCode: a.postalCode || '',
      country: a.country || 'Canada',
    })
  }

  const beginEditPhone = (p: NonNullable<MemberProfile['phones']>[number]) => {
    setActionError(null)
    setEditingContactId(p.phoneId!)
    setEditFields({ type: p.type || 'home', number: p.number || '' })
  }

  const saveContactEdit = async (contactType: 'address' | 'phone', id: string) => {
    setEditSaving(true)
    setActionError(null)
    try {
      const res = await fetch(`/api/people/${encodeURIComponent(memberId)}/contacts`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ action: 'edit', type: contactType, id, changes: editFields }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (data.stale) await fetchProfile()
        throw new Error(data.error || `Could not save this change (${res.status})`)
      }
      setEditingContactId(null)
      await fetchProfile()
    } catch (err) {
      setActionError({
        id,
        message: err instanceof Error ? err.message : 'Could not save this change',
      })
    } finally {
      setEditSaving(false)
    }
  }

  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const confirmContact = async (contactType: 'address' | 'phone', contactId: string) => {
    setConfirmingId(contactId)
    setActionError(null)
    try {
      const res = await fetch(
        `/api/people/${encodeURIComponent(memberId)}/contacts/confirm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contactType, contactId }),
        }
      )
      const data = await res.json().catch(() => ({}))
      // 409 carries a reason written for display ("You have already confirmed
      // this"), so it is shown as-is rather than flattened to a generic failure.
      if (!res.ok) throw new Error(data.error || 'Failed to record your confirmation')
      await fetchProfile()
    } catch (err) {
      setActionError({
        id: contactId,
        message: err instanceof Error ? err.message : 'Failed to record your confirmation',
      })
    } finally {
      setConfirmingId(null)
    }
  }

  const handleAddAddress = async () => {
    const ok = await addContact({
      type: 'address',
      addressType: newAddressType,
      street1: newStreet1,
      street2: newStreet2,
      city: newCity,
      province: newProvince,
      postalCode: newPostalCode,
      country: newCountry,
    })
    if (ok) {
      setNewStreet1('')
      setNewStreet2('')
      setNewCity('')
      setNewProvince('')
      setNewPostalCode('')
      setNewCountry('Canada')
      setNewAddressType('home')
      setAddingAddress(false)
      fetchProfile()
    }
  }

  /**
   * Progressive family add: SEARCH FIRST, create only if nobody matches.
   *
   * The old flow asked for an email address and nothing else, which meant you
   * could not add somebody you knew by name, could not tell whether they were
   * already in the directory, and — because an email can belong to a whole
   * household — linking by address could attach the wrong person entirely.
   */
  const [familyQuery, setFamilyQuery] = useState('')
  const [familyResults, setFamilyResults] = useState<
    Array<{ id: string; name: string; email: string; ecclesia?: string }>
  >([])
  const [familySearching, setFamilySearching] = useState(false)
  const [familyCreating, setFamilyCreating] = useState(false)
  const [newFamilyFirstName, setNewFamilyFirstName] = useState('')
  const [newFamilyLastName, setNewFamilyLastName] = useState('')
  const [newFamilySameAddress, setNewFamilySameAddress] = useState(true)
  // The person picked from the search. Picking only selects; nothing is saved
  // until the relationship is chosen and Add is pressed.
  const [familyPick, setFamilyPick] = useState<{ id: string; name: string; ecclesia?: string } | null>(null)

  // Debounced search over name / email / phone.
  useEffect(() => {
    const q = familyQuery.trim()
    if (q.length < 2) {
      setFamilyResults([])
      return
    }
    let cancelled = false
    // Previous results stay on screen until the new ones arrive, so the list
    // doesn't collapse and re-grow on every keystroke.
    const t = setTimeout(async () => {
      setFamilySearching(true)
      try {
        const res = await fetch(`/api/people?search=${encodeURIComponent(q)}`)
        const data = await res.json()
        if (cancelled) return
        const members = [...(data.members || []), ...(data.guests || [])]
        // Never offer to link somebody to themselves — compared by PERSON, not
        // address: a couple sharing one inbox are still two people.
        setFamilyResults(members.filter((m: { id: string }) => m.id !== profile?.personId).slice(0, 8))
      } catch {
        if (!cancelled) setFamilyResults([])
      } finally {
        if (!cancelled) setFamilySearching(false)
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [familyQuery, profile?.personId])

  const resetFamilyForm = () => {
    setFamilyQuery('')
    setFamilyResults([])
    setFamilyCreating(false)
    setNewFamilyFirstName('')
    setNewFamilyLastName('')
    setNewFamilySameAddress(true)
    setFamilyPick(null)
    setNewRelationType('spouse')
    setAddingFamily(false)
  }

  /** Link an existing directory member. */
  const linkExistingFamily = async (member: { id: string }) => {
    const ok = await addContact({
      type: 'relationship',
      // The picked PERSON, never their address (a household may share one).
      targetPersonId: member.id,
      relationshipType: newRelationType,
    })
    if (ok) {
      resetFamilyForm()
      fetchProfile()
    }
  }

  /**
   * Create somebody who is not in the directory yet. Only a first name is
   * required — everything else is optional, because insisting on an email is
   * exactly what stopped people being added at all.
   */
  const createAndLinkFamily = async () => {
    setContactSaving(true)
    setContactError(null)
    try {
      // MUST be the person-scoped endpoint. `/api/user/relationships` is the
      // signed-in user's OWN family and hardcodes `session.user.email` as the
      // source — posting there from a profile page linked the new person to
      // whoever was signed in rather than to the person being viewed.
      const res = await fetch(contactsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'relationship',
          firstName: newFamilyFirstName.trim(),
          lastName: newFamilyLastName.trim() || undefined,
          relationshipType: newRelationType,
          // Same address implies the shared household phone too — the normal
          // case for a couple, and why both were being entered twice by hand.
          sameAddress: newFamilySameAddress,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to add family member')
      resetFamilyForm()
      fetchProfile()
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Failed to add family member')
    } finally {
      setContactSaving(false)
    }
  }

  if (!isHydrated || status === 'loading' || loading) {
    return (
      <Wrapper>
        <Section gap={'$4'}>
          <YStack gap="$4" alignItems="center" padding="$6">
            <Spinner size="large" />
            <Text fontSize="$4" theme="alt2">Loading...</Text>
          </YStack>
        </Section>
      </Wrapper>
    )
  }

  if (status === 'unauthenticated') {
    return (
      <Wrapper>
        <Section gap={'$4'}>
          <YStack gap="$4" alignItems="center" padding="$6">
            <Text fontSize="$4">Please sign in to view member profiles.</Text>
          </YStack>
        </Section>
      </Wrapper>
    )
  }

  if (error) {
    return (
      <Wrapper>
        <Section gap={'$4'}>
          <YStack gap="$4">
            <Button icon={ArrowLeft} onPress={() => router.back()}>
              Back
            </Button>
            <Card padding="$4" backgroundColor="$red2">
              <Text fontSize="$4" color="$red10">{error}</Text>
            </Card>
          </YStack>
        </Section>
      </Wrapper>
    )
  }

  if (!profile) {
    return null
  }

  const { permissions } = profile
  const canEdit = profile.canEdit && !isOwnProfile

  // Limited profile: detailed contact info is private, but show what we know
  if (profile.isPrivate) {
    return (
      <Wrapper>
        <Section gap={'$4'}>
          <YStack gap="$4">
            <Button alignSelf="flex-start" icon={ArrowLeft} onPress={() => router.back()}>
              Back to Contact List
            </Button>

            {/* Header — show name and/or ecclesia */}
            <Card padding="$4" backgroundColor="$backgroundHover">
              <YStack gap="$2">
                <Heading size="$7">
                  {profile.name || profile.ecclesia || 'Member'}
                </Heading>
                {profile.name && profile.ecclesia ? (
                  <Text fontSize="$3" theme="alt2">{profile.ecclesia}</Text>
                ) : null}
              </YStack>
            </Card>

            <Text fontSize="$3" theme="alt2">
              Contact details are private. Use the buttons below to reach out or connect.
            </Text>

            {/* Contact actions — left-aligned */}
            <XStack gap="$2" flexWrap="wrap">
              {permissions.canRequestContact ? (
                <ContactRequestButton
                  recipientEmail={profile.email}
                  recipientName={profile.name}
                  allowedTypes={profile.availableContactMethods || ['email']}
                  onRequest={handleContactRequest}
                  requesterPhones={myPhones}
                />
              ) : null}
              <ConnectButton
                targetEmail={profile.email}
                targetName={profile.name}
                connectionStatus={profile.connectionStatus || 'none'}
                needsConnection={profile.needsConnection || false}
                onConnect={handleConnect}
                onAccept={handleAcceptConnection}
                onDecline={handleDeclineConnection}
              />
            </XStack>

            {/* Their email lists + Manage, even when their details are private to
                you: RBs, Reps and admins must still be able to add or remove
                them (EMAIL-LISTS). Renders nothing for anyone else. */}
            {!isOwnProfile && profile.personId ? <MemberSubscriptions personId={profile.personId} /> : null}
          </YStack>
        </Section>
      </Wrapper>
    )
  }

  return (
    <Wrapper>
      <Section gap={'$4'}>
        <YStack gap="$4">
          {/* Back button */}
          <Button alignSelf="flex-start" icon={ArrowLeft} onPress={() => router.back()}>
            Back to Contact List
          </Button>

          {/* Header */}
          <Card padding="$4" backgroundColor="$backgroundHover">
            {editing ? (
              <YStack gap="$3">
                <XStack gap="$2" alignItems="center">
                  <Edit3 size={20} />
                  <Text fontSize="$4" fontWeight="600">Edit Name & Ecclesia</Text>
                </XStack>
                <XStack gap="$3" flexWrap="wrap">
                  <YStack gap="$1" flex={1} minWidth={150}>
                    <Text fontSize="$2" fontWeight="600">First Name</Text>
                    <Input
                      value={editFirstName}
                      onChangeText={setEditFirstName}
                      placeholder="First name"
                      autoFocus
                    />
                  </YStack>
                  <YStack gap="$1" flex={1} minWidth={150}>
                    <Text fontSize="$2" fontWeight="600">Last Name</Text>
                    <Input
                      value={editLastName}
                      onChangeText={setEditLastName}
                      placeholder="Last name"
                    />
                  </YStack>
                </XStack>
                <YStack gap="$1">
                  <Text fontSize="$2" fontWeight="600">Preferred name (optional)</Text>
                  <Text fontSize="$2" theme="alt2">
                    The name he or she goes by, if different (for example "Ben" for "Benjamin").
                    Schedules can use either name. Leave a box empty to use the name above.
                  </Text>
                  <XStack gap="$3" flexWrap="wrap">
                    <Input
                      flex={1}
                      minWidth={150}
                      value={editPreferredFirstName}
                      onChangeText={setEditPreferredFirstName}
                      placeholder="Preferred first name"
                      aria-label="Preferred first name"
                    />
                    <Input
                      flex={1}
                      minWidth={150}
                      value={editPreferredLastName}
                      onChangeText={setEditPreferredLastName}
                      placeholder="Preferred last name"
                      aria-label="Preferred last name"
                    />
                  </XStack>
                </YStack>
                <YStack gap="$1" position="relative" ref={ecclesiaContainerRef as any}>
                  <Text fontSize="$2" fontWeight="600">Ecclesia</Text>
                  <XStack position="relative">
                    <Input
                      flex={1}
                      value={editEcclesia}
                      onChangeText={handleEcclesiaInput}
                      placeholder="Type ecclesia name..."
                      autoComplete="off"
                      onFocus={() => {
                        if (editEcclesia.length >= 3 && ecclesiaSuggestions.length > 0) {
                          setShowEcclesiaDrop(true)
                        }
                      }}
                      onBlur={() => {
                        setTimeout(() => setShowEcclesiaDrop(false), 200)
                      }}
                    />
                    <XStack position="absolute" right="$2" top={0} bottom={0} alignItems="center">
                      {ecclesiaSearching ? (
                        <Spinner size="small" />
                      ) : (
                        <Search size={16} color="$gray10" />
                      )}
                    </XStack>
                  </XStack>
                  {showEcclesiaDrop && ecclesiaSuggestions.length > 0 ? (
                    <YStack
                      position="absolute"
                      top="100%"
                      left={0}
                      right={0}
                      marginTop="$1"
                      backgroundColor="$background"
                      borderWidth={1}
                      borderColor="$borderColor"
                      borderRadius="$3"
                      maxHeight={200}
                      overflow="hidden"
                      zIndex={99999}
                      elevation={5}
                    >
                      {ecclesiaSuggestions.map((s) => (
                        <Button
                          key={`${s.name}-${s.city}`}
                          chromeless
                          justifyContent="flex-start"
                          paddingHorizontal="$3"
                          paddingVertical="$2"
                          borderRadius={0}
                          hoverStyle={{ backgroundColor: '$backgroundHover' }}
                          pressStyle={{ backgroundColor: '$backgroundHover' }}
                          onPress={() => selectEcclesia(s.name)}
                        >
                          <YStack alignItems="flex-start" gap="$0.5">
                            <Text fontSize="$3" fontWeight="600">{s.name}</Text>
                            <Text fontSize="$2" theme="alt2">{s.city}, {s.province}</Text>
                          </YStack>
                        </Button>
                      ))}
                    </YStack>
                  ) : null}
                </YStack>
                {editMessage ? (
                  <Text fontSize="$3" color={editMessage.type === 'success' ? '$green10' : '$red10'}>
                    {editMessage.text}
                  </Text>
                ) : null}
                <XStack gap="$2" justifyContent="flex-end">
                  <Button icon={X} onPress={cancelEditing} disabled={saving}>
                    Cancel
                  </Button>
                  <Button icon={Save} theme="blue" onPress={saveEdit} disabled={saving}>
                    {saving ? 'Saving...' : 'Save'}
                  </Button>
                </XStack>
              </YStack>
            ) : (
              <YStack gap="$3">
                {permissions.canViewName ? (
                  <>
                    <XStack gap="$2" alignItems="center" flexWrap="wrap">
                      <Heading size="$7">{profile.name || 'Unknown'}</Heading>
                      {profile.privacy?.showName ? (
                        <PrivacyIndicator level={profile.privacy.showName} />
                      ) : null}
                      {isOwnProfile ? (
                        <Card paddingHorizontal="$2" paddingVertical="$1" backgroundColor="$blue4">
                          <Text fontSize="$2" color="$blue10" fontWeight="600">Your Profile</Text>
                        </Card>
                      ) : profile.canEdit ? (
                        <Button
                          size="$2"
                          icon={Edit3}
                          chromeless
                          circular
                          onPress={startEditing}
                        />
                      ) : (
                        <SuggestEditButton
                          targetEmail={profile.email}
                          targetName={profile.name}
                          field="name"
                          currentValue={profile.name}
                          onRequest={(value, msg) => handleSuggestEdit('name', profile.name, value, msg)}
                          iconOnly
                        />
                      )}
                    </XStack>
                    {profile.preferredFirstName || profile.preferredLastName ? (
                      <Text fontSize="$3" theme="alt2">
                        {`Goes by ${[
                          profile.preferredFirstName || profile.firstName,
                          profile.preferredLastName || profile.lastName,
                        ]
                          .filter(Boolean)
                          .join(' ')}`}
                      </Text>
                    ) : null}
                    {profile.ecclesia ? (
                      <Text fontSize="$3" theme="alt2">{profile.ecclesia}</Text>
                    ) : null}
                    {profile.isDeceased ? (
                      <Text fontSize="$3" color="$gray10">This member has passed away.</Text>
                    ) : null}
                    {canEdit ? (
                      <SpeakerFactsCard
                        facts={{
                          gender: profile.gender ?? null,
                          baptized: profile.baptized ?? null,
                          baptismDate: profile.baptismDate ?? null,
                          honorific: profile.honorific ?? null,
                        }}
                        onSave={saveSpeakerFacts}
                        testID="person-speaker-facts"
                      />
                    ) : null}
                  </>
                ) : (
                  <XStack gap="$2" alignItems="center">
                    <Lock size={20} />
                    <Text fontSize="$4" theme="alt2">Name hidden</Text>
                  </XStack>
                )}

                {/* Action buttons — left-aligned */}
                <XStack gap="$2" flexWrap="wrap">
                  {isOwnProfile ? (
                    <Button
                      icon={Edit3}
                      onPress={() => router.push('/profile')}
                      theme="blue"
                    >
                      Edit Profile
                    </Button>
                  ) : null}
                  {!isOwnProfile && permissions.canRequestContact ? (
                    <ContactRequestButton
                      recipientEmail={profile.email}
                      recipientName={profile.name}
                      allowedTypes={profile.availableContactMethods || ['email']}
                      onRequest={handleContactRequest}
                      requesterPhones={myPhones}
                    />
                  ) : null}
                  {!isOwnProfile ? (
                    <ConnectButton
                      targetEmail={profile.email}
                      targetName={profile.name}
                      connectionStatus={profile.connectionStatus || 'none'}
                      needsConnection={profile.needsConnection || false}
                      onConnect={handleConnect}
                      onAccept={handleAcceptConnection}
                      onDecline={handleDeclineConnection}
                    />
                  ) : null}
                </XStack>
              </YStack>
            )}
          </Card>

          {/* Set Role - for Owner/Admin viewers */}
          {profile.canSetRole && profile.allowedRoles && !isOwnProfile ? (
            <Card padding="$4" backgroundColor="$backgroundHover">
              <XStack gap="$3" alignItems="center" flexWrap="wrap">
                <XStack gap="$2" alignItems="center">
                  <Shield size={20} />
                  <Text fontSize="$4" fontWeight="600">Role</Text>
                </XStack>
                <Select
                  value={profile.role || 'guest'}
                  onValueChange={handleSetRole}
                  disablePreventBodyScroll
                >
                  <Select.Trigger width={180} iconAfter={ChevronDown} disabled={roleUpdating}>
                    <Select.Value placeholder="Select role" />
                  </Select.Trigger>

                  <Adapt when="sm" platform="touch">
                    <Sheet
                      modal
                      dismissOnSnapToBottom
                      snapPoints={[30]}
                    >
                      <Sheet.Frame>
                        <Sheet.ScrollView>
                          <Adapt.Contents />
                        </Sheet.ScrollView>
                      </Sheet.Frame>
                      <Sheet.Overlay />
                    </Sheet>
                  </Adapt>

                  <Select.Content zIndex={200000}>
                    <Select.ScrollUpButton alignItems="center" justifyContent="center" height="$3">
                      <ChevronUp size={20} />
                    </Select.ScrollUpButton>
                    <Select.Viewport>
                      <Select.Group>
                        {profile.allowedRoles.map((role, index) => (
                          <Select.Item key={role} index={index} value={role}>
                            <Select.ItemText>{role.charAt(0).toUpperCase() + role.slice(1)}</Select.ItemText>
                            <Select.ItemIndicator marginLeft="auto">
                              <Check size={16} />
                            </Select.ItemIndicator>
                          </Select.Item>
                        ))}
                      </Select.Group>
                    </Select.Viewport>
                    <Select.ScrollDownButton alignItems="center" justifyContent="center" height="$3">
                      <ChevronDown size={20} />
                    </Select.ScrollDownButton>
                  </Select.Content>
                </Select>
                {roleUpdating ? <Spinner size="small" /> : null}
                {roleMessage ? (
                  <Text
                    fontSize="$3"
                    color={roleMessage.type === 'success' ? '$green10' : '$red10'}
                  >
                    {roleMessage.text}
                  </Text>
                ) : null}
              </XStack>
            </Card>
          ) : null}

          {/* Managed Regions — for Owner viewing an Admin (multi-tenant only) */}
          {multiTenantEnabled && profile.canSetRole && (profile.role === 'admin' || profile.role === 'owner') && !isOwnProfile ? (
            <ManagedRegionsCard
              person={{ managedRegions: profile.managedRegions, role: profile.role }}
              regionOptions={getRegionOptions()}
              canEdit={profile.allowedRoles?.includes('owner') || false}
              onSave={async (managedRegions) => {
                const res = await fetch(`/api/admin/people/${encodeURIComponent(profile.personId || '')}/managed-regions`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ managedRegions }),
                })
                if (!res.ok) {
                  const data = await res.json()
                  throw new Error(data.error || 'Failed to save')
                }
                setProfile((prev) => prev ? { ...prev, managedRegions } : null)
              }}
            />
          ) : null}

          {/* Email */}
          <Separator />
          {permissions.canViewEmail ? (
            <YStack gap="$3">
              <XStack gap="$2" alignItems="center">
                <Mail size={20} />
                <Text fontSize="$4" fontWeight="600">Email</Text>
                {profile.privacy?.showEmail ? (
                  <PrivacyIndicator level={profile.privacy.showEmail} />
                ) : null}
                {isOwnProfile ? (
                  <Button size="$2" icon={Edit3} chromeless circular onPress={() => router.push('/profile')} />
                ) : null}
                {canEdit ? (
                  <Button
                    size="$2"
                    icon={Plus}
                    chromeless
                    circular
                    onPress={() => { setAddingEmail(!addingEmail); setContactError(null) }}
                  />
                ) : null}
              </XStack>
              {profile.emails && profile.emails.length > 0 ? (
                profile.emails.map((emailEntry, index) => {
                  const isLogin = emailEntry.emailType === 'primary'
                  if (canEdit && emailEntry.emailId && editingEmailId === emailEntry.emailId) {
                    const trimmed = editEmailValue.trim()
                    return (
                      <Card key={index} padding="$3" backgroundColor="$backgroundHover">
                        <YStack gap="$2">
                          <Input
                            value={editEmailValue}
                            onChangeText={setEditEmailValue}
                            autoFocus
                            keyboardType="email-address"
                            autoCapitalize="none"
                            aria-label={`Correct ${emailEntry.email}`}
                            onSubmitEditing={() => {
                              if (trimmed.includes('@')) {
                                changeMemberEmail({ correctEmailId: emailEntry.emailId, newEmail: trimmed })
                              }
                            }}
                          />
                          <Text fontSize="$2" theme="alt2">
                            {isLogin
                              ? 'This is their sign-in email. Saving moves sign-in to the corrected address and removes the old one (it is not emailed).'
                              : 'Saving replaces this address.'}
                          </Text>
                          <XStack gap="$2" justifyContent="flex-end">
                            <Button
                              size="$3"
                              icon={X}
                              variant="outlined"
                              disabled={emailBusy}
                              onPress={() => { setEditingEmailId(null); setEmailMessage(null) }}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="$3"
                              icon={Save}
                              variant="action"
                              disabled={emailBusy || !trimmed.includes('@')}
                              onPress={() => changeMemberEmail({ correctEmailId: emailEntry.emailId, newEmail: trimmed })}
                            >
                              {emailBusy ? 'Saving…' : 'Save'}
                            </Button>
                          </XStack>
                        </YStack>
                      </Card>
                    )
                  }
                  return (
                  <XStack key={index} gap="$2" alignItems="center" flexWrap="wrap">
                    <Text
                      fontSize="$4"
                      color="$blue10"
                      textDecorationLine="underline"
                      cursor="pointer"
                      onPress={() => handleEmailClick(emailEntry.email)}
                    >
                      {emailEntry.email}
                    </Text>
                    <VerifiedCheck verified={emailEntry.verified} />
                    {isLogin && canEdit ? (
                      <Text fontSize="$2" theme="alt2">Sign-in</Text>
                    ) : null}
                    {canEdit && emailEntry.emailId ? (
                      <Button
                        size="$2"
                        icon={Edit3}
                        chromeless
                        circular
                        aria-label={`Correct ${emailEntry.email}`}
                        disabled={emailBusy}
                        onPress={() => {
                          setEditingEmailId(emailEntry.emailId!)
                          setEditEmailValue(emailEntry.email)
                          setEmailMessage(null)
                        }}
                      />
                    ) : null}
                    {canEdit && emailEntry.emailId && !isLogin && emailEntry.verified ? (
                      <Button
                        size="$2"
                        variant="outlined"
                        disabled={emailBusy}
                        onPress={() => changeMemberEmail({ promoteEmailId: emailEntry.emailId })}
                      >
                        Make sign-in email
                      </Button>
                    ) : null}
                    {canEdit && emailEntry.emailId ? (
                      // No trash on the sign-in row: deleting it would orphan the
                      // login. It is corrected with the pencil instead.
                      isLogin ? null : (
                        <Button
                          size="$2"
                          icon={Trash2}
                          chromeless
                          circular
                          disabled={deletingId === `type=email&id=${emailEntry.emailId}`}
                          onPress={() => deleteContact(`type=email&id=${emailEntry.emailId}`)}
                        />
                      )
                    ) : !isOwnProfile ? (
                      <SuggestEditButton
                        targetEmail={profile.email}
                        targetName={profile.name}
                        field="email"
                        currentValue={emailEntry.email}
                        onRequest={(value, msg) => handleSuggestEdit('email', emailEntry.email, value, msg)}
                        iconOnly
                      />
                    ) : null}
                  </XStack>
                  )
                })
              ) : displayableEmail(profile.email) ? (
                <Text
                  fontSize="$4"
                  color="$blue10"
                  textDecorationLine="underline"
                  cursor="pointer"
                  onPress={() => handleEmailClick(profile.email)}
                >
                  {profile.email}
                </Text>
              ) : (
                /* `profile.email` is the ROUTING KEY, and for somebody with no
                   mailbox of their own it is generated plumbing like
                   `pending-…@family.local`. Stripping placeholders from
                   `profile.emails` used to leave this fallback rendering the
                   very address that was just hidden — the list went empty, so
                   the placeholder appeared here instead. Nothing is ever
                   delivered to `family.local`; showing it makes the record look
                   broken and invites someone to write to it. */
                <Text fontSize="$3" theme="alt2">
                  No email address on file.
                </Text>
              )}
              {emailMessage ? (
                <Text fontSize="$3" color={emailMessage.type === 'success' ? '$green10' : '$red10'}>
                  {emailMessage.text}
                </Text>
              ) : null}
              {/* Add email form */}
              {addingEmail ? (
                <Card padding="$3" backgroundColor="$backgroundHover">
                  <YStack gap="$2">
                    <Input
                      placeholder="Email address"
                      value={newEmail}
                      onChangeText={setNewEmail}
                      autoFocus
                      keyboardType="email-address"
                      autoCapitalize="none"
                    />
                    {contactError ? <Text fontSize="$2" color="$red10">{contactError}</Text> : null}
                    <XStack gap="$2" justifyContent="flex-end">
                      <Button size="$3" icon={X} onPress={() => { setAddingEmail(false); setContactError(null) }} disabled={contactSaving}>
                        Cancel
                      </Button>
                      <Button size="$3" theme="blue" onPress={handleAddEmail} disabled={contactSaving || !newEmail.includes('@')}>
                        {contactSaving ? 'Adding...' : 'Add'}
                      </Button>
                    </XStack>
                  </YStack>
                </Card>
              ) : null}
            </YStack>
          ) : (
            <XStack gap="$2" alignItems="center">
              <Lock size={16} />
              <Mail size={16} color="$gray10" />
              <Text fontSize="$3" theme="alt2">Email hidden</Text>
            </XStack>
          )}

          {/* Lists they're on + Manage, for whoever may change them (EMAIL-LISTS),
              even when their address itself is hidden by their privacy setting. */}
          {profile.personId && !isOwnProfile ? <MemberSubscriptions personId={profile.personId} /> : null}

          {/* Phone Numbers */}
          <Separator />
          {permissions.canViewPhone ? (
            <YStack gap="$3">
              <XStack gap="$2" alignItems="center">
                <Phone size={20} />
                <Text fontSize="$4" fontWeight="600">Phone</Text>
                {profile.privacy?.showPhone ? (
                  <PrivacyIndicator level={profile.privacy.showPhone} />
                ) : null}
                {isOwnProfile ? (
                  <Button size="$2" icon={Edit3} chromeless circular onPress={() => router.push('/profile')} />
                ) : null}
                {canEdit ? (
                  <Button
                    size="$2"
                    icon={Plus}
                    chromeless
                    circular
                    onPress={() => { setAddingPhone(!addingPhone); setContactError(null) }}
                  />
                ) : null}
              </XStack>
              {profile.phones && profile.phones.length > 0 ? (
                profile.phones.map((phone, index) => (
                  <YStack
                    key={index}
                    gap="$2"
                    {...(phone.verified === false
                      ? {
                          padding: '$2',
                          borderRadius: '$3',
                          borderWidth: 1,
                          // `$warning` / `$backgroundHover`, not `$yellow6` /
                          // `$yellow2`: the TEE themes override light/dark with
                          // semantic tokens, so the yellow scale never resolved
                          // and the panel had no highlight at all.
                          borderColor: '$warning',
                          backgroundColor: '$backgroundHover',
                        }
                      : null)}
                  >
                  <XStack gap="$2" alignItems="center" flexWrap="wrap">
                    <Text
                      fontSize="$4"
                      color="$blue10"
                      textDecorationLine="underline"
                      cursor="pointer"
                      onPress={() => handlePhoneClick(phone.number)}
                    >
                      {phone.number}
                    </Text>
                    <Text fontSize="$2" theme="alt2">
                      {phone.type}
                      {phone.isPrimary ? ' • Primary' : ''}
                      {phone.isHousehold ? ' • Household' : ''}
                    </Text>
                    {/* One mark for confirmed data, everywhere. */}
                    <VerifiedCheck verified={phone.verified} />
                    {canEdit && phone.phoneId ? (
                      <Button
                        size="$2"
                        icon={Trash2}
                        chromeless
                        circular
                        disabled={deletingId === `type=phone&id=${phone.phoneId}`}
                        onPress={() => deleteContact(`type=phone&id=${phone.phoneId}`)}
                      />
                    ) : !isOwnProfile ? (
                      <SuggestEditButton
                        targetEmail={profile.email}
                        targetName={profile.name}
                        field="phone"
                        currentValue={phone.number}
                        onRequest={(value, msg) => handleSuggestEdit('phone', phone.number, value, msg)}
                        iconOnly
                      />
                    ) : null}
                    </XStack>
                    {/* Never hidden: whoever can see the number can see that a
                        different one has been reported. */}
                    {phone.verified === false && phone.phoneId ? (
                      <PendingChangeNotice
                        confirmation={phone.confirmation}
                        canVerify={canEdit}
                        busy={verifyingId === phone.phoneId || confirmingId === phone.phoneId}
                        error={actionError?.id === phone.phoneId ? actionError.message : null}
                        onVerify={() => verifyContact('phone', phone.phoneId!)}
                        onConfirm={() => confirmContact('phone', phone.phoneId!)}
                        onEdit={canEdit ? () => beginEditPhone(phone) : undefined}
                      />
                    ) : null}
                    {editingContactId && editingContactId === phone.phoneId ? (
                      <Card padding="$3" backgroundColor="$backgroundHover">
                        <YStack gap="$2">
                          <Input
                            placeholder="Phone number"
                            value={editFields.number ?? ''}
                            onChangeText={(t) => setEditFields((f) => ({ ...f, number: t }))}
                            autoFocus
                            keyboardType="phone-pad"
                          />
                          <XStack gap="$2" justifyContent="flex-end">
                            <Button
                              size="$3"
                              icon={X}
                              disabled={editSaving}
                              onPress={() => setEditingContactId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="$3"
                              theme="blue"
                              icon={Save}
                              disabled={editSaving || !(editFields.number ?? '').trim()}
                              onPress={() => saveContactEdit('phone', phone.phoneId!)}
                            >
                              {editSaving ? 'Saving…' : 'Save'}
                            </Button>
                          </XStack>
                        </YStack>
                      </Card>
                    ) : null}
                  </YStack>
                ))
              ) : (
                <Text fontSize="$3" theme="alt2">No phone numbers available.</Text>
              )}
              {/* Add phone form */}
              {addingPhone ? (
                <Card padding="$3" backgroundColor="$backgroundHover">
                  <YStack gap="$2">
                    <XStack gap="$2" flexWrap="wrap">
                      <Select
                        value={newPhoneType}
                        onValueChange={setNewPhoneType}
                        disablePreventBodyScroll
                      >
                        <Select.Trigger width={130} iconAfter={ChevronDown}>
                          <Select.Value placeholder="Type" />
                        </Select.Trigger>
                        <Select.Content zIndex={200000}>
                          <Select.Viewport>
                            <Select.Group>
                              {['mobile', 'home', 'work', 'other'].map((t, i) => (
                                <Select.Item key={t} index={i} value={t}>
                                  <Select.ItemText>{t.charAt(0).toUpperCase() + t.slice(1)}</Select.ItemText>
                                </Select.Item>
                              ))}
                            </Select.Group>
                          </Select.Viewport>
                        </Select.Content>
                      </Select>
                      <Input
                        flex={1}
                        minWidth={150}
                        placeholder="Phone number"
                        value={newPhoneNumber}
                        onChangeText={setNewPhoneNumber}
                        autoFocus
                        keyboardType="phone-pad"
                      />
                    </XStack>
                    {contactError ? <Text fontSize="$2" color="$red10">{contactError}</Text> : null}
                    <XStack gap="$2" justifyContent="flex-end">
                      <Button size="$3" icon={X} onPress={() => { setAddingPhone(false); setContactError(null) }} disabled={contactSaving}>
                        Cancel
                      </Button>
                      <Button size="$3" theme="blue" onPress={handleAddPhone} disabled={contactSaving || newPhoneNumber.trim().length < 7}>
                        {contactSaving ? 'Adding...' : 'Add'}
                      </Button>
                    </XStack>
                  </YStack>
                </Card>
              ) : null}
            </YStack>
          ) : (
            <Card padding="$3" backgroundColor="$backgroundHover">
              <XStack gap="$2" alignItems="center">
                <Lock size={16} />
                <Phone size={16} color="$gray10" />
              </XStack>
            </Card>
          )}

          {/* Addresses */}
          <Separator />
          {permissions.canViewAddress ? (
            <YStack gap="$3">
              <XStack gap="$2" alignItems="center">
                <MapPin size={20} />
                <Text fontSize="$4" fontWeight="600">Address</Text>
                {profile.privacy?.showAddress ? (
                  <PrivacyIndicator level={profile.privacy.showAddress} />
                ) : null}
                {isOwnProfile ? (
                  <Button size="$2" icon={Edit3} chromeless circular onPress={() => router.push('/profile')} />
                ) : null}
                {canEdit ? (
                  <Button
                    size="$2"
                    icon={Plus}
                    chromeless
                    circular
                    onPress={() => { setAddingAddress(!addingAddress); setContactError(null) }}
                  />
                ) : null}
              </XStack>
              {profile.addresses && profile.addresses.length > 0 ? (
                profile.addresses.map((address, index) => {
                  const fullAddress = [
                    address.street1,
                    address.street2,
                    `${address.city}, ${address.province} ${address.postalCode}`,
                  ].filter(Boolean).join('\n')

                  const isPending = address.verified === false

                  return (
                    <YStack
                      key={index}
                      gap="$1"
                      {...(isPending
                        ? {
                            padding: '$2',
                            borderRadius: '$3',
                            borderWidth: 1,
                            // As above: the yellow scale does not resolve in the
                            // TEE themes, so this panel had no highlight either.
                            borderColor: '$warning',
                            backgroundColor: '$backgroundHover',
                          }
                        : null)}
                    >
                      <XStack gap="$2" alignItems="center" flexWrap="wrap">
                        <Text fontSize="$3" fontWeight="500">
                          {address.label || address.type}
                          {address.isPrimary ? ' • Primary' : ''}
                        </Text>
                        <VerifiedCheck verified={address.verified} />
                        {/* EVERYONE who can see the address sees this — the whole
                            point is that a member knows to call before driving. */}
                        {canEdit && address.addressId ? (
                          <Button
                            size="$2"
                            icon={Trash2}
                            chromeless
                            circular
                            disabled={deletingId === `type=address&id=${address.addressId}`}
                            onPress={() => deleteContact(`type=address&id=${address.addressId}`)}
                          />
                        ) : !isOwnProfile ? (
                          <SuggestEditButton
                            targetEmail={profile.email}
                            targetName={profile.name}
                            field="address"
                            currentValue={fullAddress}
                            onRequest={(value, msg) => handleSuggestEdit('address', fullAddress, value, msg)}
                            iconOnly
                          />
                        ) : null}
                      </XStack>
                      {isPending && address.addressId ? (
                        <PendingChangeNotice
                          confirmation={address.confirmation}
                          canVerify={canEdit}
                          busy={
                            verifyingId === address.addressId ||
                            confirmingId === address.addressId
                          }
                          error={
                            actionError?.id === address.addressId ? actionError.message : null
                          }
                          onVerify={() => verifyContact('address', address.addressId!)}
                          onConfirm={() => confirmContact('address', address.addressId!)}
                          onEdit={canEdit ? () => beginEditAddress(address) : undefined}
                        />
                      ) : null}
                      {/* Correct the proposal in place — a typo or a pasted
                          comma was previously unfixable without deleting the
                          record and losing what it supersedes. */}
                      {editingContactId && editingContactId === address.addressId ? (
                        <Card padding="$3" backgroundColor="$backgroundHover">
                          <YStack gap="$2">
                            <Input
                              placeholder="Street address"
                              value={editFields.street1 ?? ''}
                              onChangeText={(t) => setEditFields((f) => ({ ...f, street1: t }))}
                              autoFocus
                            />
                            <Input
                              placeholder="Apartment, suite, unit (optional)"
                              value={editFields.street2 ?? ''}
                              onChangeText={(t) => setEditFields((f) => ({ ...f, street2: t }))}
                            />
                            <XStack gap="$2" flexWrap="wrap">
                              <Input
                                flex={1}
                                minWidth={120}
                                placeholder="City"
                                value={editFields.city ?? ''}
                                onChangeText={(t) => setEditFields((f) => ({ ...f, city: t }))}
                              />
                              <Input
                                width={80}
                                placeholder="Province"
                                value={editFields.province ?? ''}
                                onChangeText={(t) => setEditFields((f) => ({ ...f, province: t }))}
                              />
                              <Input
                                width={100}
                                placeholder="Postal code"
                                value={editFields.postalCode ?? ''}
                                onChangeText={(t) =>
                                  setEditFields((f) => ({ ...f, postalCode: t }))
                                }
                              />
                            </XStack>
                            <XStack gap="$2" justifyContent="flex-end">
                              <Button
                                size="$3"
                                icon={X}
                                disabled={editSaving}
                                onPress={() => setEditingContactId(null)}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="$3"
                                theme="blue"
                                icon={Save}
                                disabled={editSaving || !(editFields.street1 ?? '').trim()}
                                onPress={() => saveContactEdit('address', address.addressId!)}
                              >
                                {editSaving ? 'Saving…' : 'Save'}
                              </Button>
                            </XStack>
                          </YStack>
                        </Card>
                      ) : null}
                      <Text
                        fontSize="$3"
                        color="$blue10"
                        textDecorationLine="underline"
                        cursor="pointer"
                        onPress={() => handleAddressClick(address)}
                      >
                        {address.street1}
                        {address.street2 ? `, ${address.street2}` : ''}
                        {`, ${address.city}, ${address.province} ${address.postalCode}`}
                      </Text>
                    </YStack>
                  )
                })
              ) : (
                <Text fontSize="$3" theme="alt2">No addresses available.</Text>
              )}
              {/* Add address form */}
              {addingAddress ? (
                <Card padding="$3" backgroundColor="$backgroundHover">
                  <YStack gap="$2">
                    <Select
                      value={newAddressType}
                      onValueChange={setNewAddressType}
                      disablePreventBodyScroll
                    >
                      <Select.Trigger width={150} iconAfter={ChevronDown}>
                        <Select.Value placeholder="Type" />
                      </Select.Trigger>
                      <Select.Content zIndex={200000}>
                        <Select.Viewport>
                          <Select.Group>
                            {['home', 'work', 'mailing', 'other'].map((t, i) => (
                              <Select.Item key={t} index={i} value={t}>
                                <Select.ItemText>{t.charAt(0).toUpperCase() + t.slice(1)}</Select.ItemText>
                              </Select.Item>
                            ))}
                          </Select.Group>
                        </Select.Viewport>
                      </Select.Content>
                    </Select>
                    <Input
                      placeholder="Street address"
                      value={newStreet1}
                      onChangeText={setNewStreet1}
                      autoFocus
                    />
                    {/* Without this field a suite had to be crammed into the
                        street line, punctuation and all. The record and the API
                        both always had `street2`; only the form was missing it. */}
                    <Input
                      placeholder="Apartment, suite, unit (optional)"
                      value={newStreet2}
                      onChangeText={setNewStreet2}
                    />
                    <XStack gap="$2" flexWrap="wrap">
                      <Input flex={1} minWidth={120} placeholder="City" value={newCity} onChangeText={setNewCity} />
                      <Input width={80} placeholder="Province" value={newProvince} onChangeText={setNewProvince} />
                      <Input width={100} placeholder="Postal code" value={newPostalCode} onChangeText={setNewPostalCode} />
                    </XStack>
                    <Input placeholder="Country" value={newCountry} onChangeText={setNewCountry} />
                    {contactError ? <Text fontSize="$2" color="$red10">{contactError}</Text> : null}
                    <XStack gap="$2" justifyContent="flex-end">
                      <Button size="$3" icon={X} onPress={() => { setAddingAddress(false); setContactError(null) }} disabled={contactSaving}>
                        Cancel
                      </Button>
                      <Button
                        size="$3"
                        theme="blue"
                        onPress={handleAddAddress}
                        disabled={contactSaving || !newStreet1.trim() || !newCity.trim() || !newProvince.trim() || !newPostalCode.trim()}
                      >
                        {contactSaving ? 'Adding...' : 'Add'}
                      </Button>
                    </XStack>
                  </YStack>
                </Card>
              ) : null}
            </YStack>
          ) : (
            <Card padding="$3" backgroundColor="$backgroundHover">
              <XStack gap="$2" alignItems="center">
                <Lock size={16} />
                <MapPin size={16} color="$gray10" />
              </XStack>
            </Card>
          )}

          {/* Family Members */}
          <Separator />
          {permissions.canViewFamily ? (
            <YStack gap="$3">
              <XStack gap="$2" alignItems="center">
                <Users size={20} />
                <Text fontSize="$4" fontWeight="600">Family</Text>
                {profile.privacy?.showFamily ? (
                  <PrivacyIndicator level={profile.privacy.showFamily} />
                ) : null}
                {isOwnProfile ? (
                  <Button size="$2" icon={Edit3} chromeless circular onPress={() => router.push('/profile')} />
                ) : null}
                {canEdit ? (
                  <Button
                    size="$2"
                    icon={Plus}
                    chromeless
                    circular
                    onPress={() => { setAddingFamily(!addingFamily); setContactError(null) }}
                  />
                ) : null}
              </XStack>
              {profile.family && profile.family.length > 0 ? (
                profile.family.map((member, index) => (
                  <Card
                    key={`${member.personId}-${member.relationshipType}-${index}`}
                    padding="$3"
                    backgroundColor="$backgroundHover"
                    pressStyle={{ opacity: 0.8 }}
                    onPress={() => router.push(`/people/${encodeURIComponent(member.personId)}`)}
                    cursor="pointer"
                  >
                    <XStack justifyContent="space-between" alignItems="center">
                      <YStack>
                        <Text fontSize="$4" fontWeight="500">
                          {member.name || 'Family Member'}
                        </Text>
                        <Text fontSize="$2" theme="alt2" textTransform="capitalize">
                          {member.relationshipType.replace('_', ' ')}
                        </Text>
                      </YStack>
                      {canEdit ? (
                        <Button
                          size="$2"
                          icon={Trash2}
                          chromeless
                          circular
                          disabled={deletingId === `type=relationship&targetPersonId=${encodeURIComponent(member.personId)}&relationshipType=${member.relationshipType}`}
                          onPress={(e: any) => {
                            e.stopPropagation()
                            deleteContact(`type=relationship&targetPersonId=${encodeURIComponent(member.personId)}&relationshipType=${member.relationshipType}`)
                          }}
                        />
                      ) : null}
                    </XStack>
                  </Card>
                ))
              ) : (
                <Text fontSize="$3" theme="alt2">No family members listed.</Text>
              )}
              {/* Add family form */}
              {addingFamily ? (
                <Card padding="$3" backgroundColor="$backgroundHover">
                  <YStack gap="$2">
                    {/* 1. WHO — search by name, email or phone; create only once
                        the directory has been checked. Picking only selects. */}
                    {familyPick ? (
                      <XStack gap="$2" alignItems="center" justifyContent="space-between">
                        <Text fontSize="$4" fontWeight="500" flexShrink={1}>
                          {familyPick.name}
                          {familyPick.ecclesia ? ` · ${familyPick.ecclesia}` : ''}
                        </Text>
                        <Button size="$2" chromeless onPress={() => setFamilyPick(null)} disabled={contactSaving}>
                          Change
                        </Button>
                      </XStack>
                    ) : familyCreating ? null : (
                      <>
                        <Input
                          placeholder="Search by name, email or phone"
                          value={familyQuery}
                          onChangeText={setFamilyQuery}
                          autoFocus
                          autoCapitalize="none"
                        />
                        {/* Fixed height, so the list below never shifts. */}
                        <Text fontSize="$2" theme="alt2" height="$1">
                          {familySearching ? 'Searching…' : ''}
                        </Text>

                        {familyResults.length > 0 ? (
                          <YStack gap="$1">
                            {familyResults.map((m) => (
                              <Button
                                key={m.id}
                                size="$3"
                                justifyContent="flex-start"
                                onPress={() => setFamilyPick(m)}
                              >
                                {m.name}
                                {m.ecclesia ? ` · ${m.ecclesia}` : ''}
                              </Button>
                            ))}
                          </YStack>
                        ) : null}

                        {/* Only once a search has actually been made. */}
                        {familyQuery.trim().length >= 2 && !familySearching ? (
                          <Button
                            size="$3"
                            icon={Plus}
                            justifyContent="flex-start"
                            onPress={() => {
                              const parts = familyQuery.trim().split(/\s+/)
                              setNewFamilyFirstName(parts[0] || '')
                              setNewFamilyLastName(parts.slice(1).join(' '))
                              setFamilyCreating(true)
                            }}
                          >
                            {familyResults.length > 0
                              ? `None of these — add "${familyQuery.trim()}" as a new person`
                              : `Add "${familyQuery.trim()}" as a new person`}
                          </Button>
                        ) : null}
                      </>
                    )}

                    {/* CREATE — first name is the only requirement. */}
                    {familyCreating ? (
                      <YStack gap="$2">
                        <XStack gap="$2">
                          <YStack flex={1} gap="$1">
                            <Text fontSize="$2" theme="alt2">First name</Text>
                            <Input value={newFamilyFirstName} onChangeText={setNewFamilyFirstName} />
                          </YStack>
                          <YStack flex={1} gap="$1">
                            <Text fontSize="$2" theme="alt2">Last name (optional)</Text>
                            <Input value={newFamilyLastName} onChangeText={setNewFamilyLastName} />
                          </YStack>
                        </XStack>

                        <Button
                          size="$3"
                          justifyContent="flex-start"
                          icon={newFamilySameAddress ? Check : undefined}
                          theme={newFamilySameAddress ? 'green' : undefined}
                          onPress={() => setNewFamilySameAddress((v) => !v)}
                        >
                          Same address as {profile.name?.split(' ')[0] || 'this person'}
                        </Button>
                        <Text fontSize="$2" theme="alt2">
                          Copies the address and the household phone, so a couple is
                          not entered twice.
                        </Text>
                      </YStack>
                    ) : null}

                    {/* 2. HOW RELATED — tap buttons, not a dropdown: a dropdown
                        fights the phone keyboard and could drop the choice. */}
                    {familyPick || familyCreating ? (
                      <YStack gap="$1">
                        <Text fontSize="$2" theme="alt2">
                          {(familyPick?.name || newFamilyFirstName.trim() || 'They').split(' ')[0]} is {profile.name?.split(' ')[0] || 'this person'}'s…
                        </Text>
                        <XStack gap="$2" flexWrap="wrap">
                          {FAMILY_RELATION_TYPES.map((t) => (
                            <Button
                              key={t}
                              size="$2"
                              theme={newRelationType === t ? 'blue' : undefined}
                              icon={newRelationType === t ? Check : undefined}
                              onPress={() => setNewRelationType(t)}
                              disabled={contactSaving}
                            >
                              {t.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                            </Button>
                          ))}
                        </XStack>
                      </YStack>
                    ) : null}

                    {contactError ? <Text fontSize="$2" color="$red10">{contactError}</Text> : null}
                    <XStack gap="$2" justifyContent="flex-end">
                      <Button
                        size="$3"
                        icon={X}
                        onPress={() => { resetFamilyForm(); setContactError(null) }}
                        disabled={contactSaving}
                      >
                        Cancel
                      </Button>
                      {familyPick ? (
                        <Button
                          size="$3"
                          theme="blue"
                          onPress={() => linkExistingFamily(familyPick)}
                          disabled={contactSaving}
                        >
                          {contactSaving ? 'Adding…' : 'Add'}
                        </Button>
                      ) : null}
                      {familyCreating ? (
                        <Button
                          size="$3"
                          theme="blue"
                          onPress={createAndLinkFamily}
                          disabled={contactSaving || !newFamilyFirstName.trim()}
                        >
                          {contactSaving ? 'Adding…' : 'Add person'}
                        </Button>
                      ) : null}
                    </XStack>
                  </YStack>
                </Card>
              ) : null}
            </YStack>
          ) : (
            <Card padding="$3" backgroundColor="$backgroundHover">
              <XStack gap="$2" alignItems="center">
                <Lock size={16} />
                <Users size={16} color="$gray10" />
              </XStack>
            </Card>
          )}
        </YStack>
      </Section>
    </Wrapper>
  )
}
