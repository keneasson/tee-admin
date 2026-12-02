import { v4 as uuidv4 } from 'uuid'
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { BaseRepository } from './base-repository'
import { docClient, tableNames } from '../config'
import { projectionWritesEnabled, refreshPersonProjections } from '../people-index/projections'
import { batchGetItems } from '../people-index/reader'
import { PATTERNS } from '../access-patterns'
import type { PersonCard } from '../people-index/keys'
import { confirmBrotherChanges } from '../../../utils/speaker-eligibility'
import type {
  ContactVoteRecord,
  PersonRecord,
  PersonEmailRecord,
  PersonAddressRecord,
  PersonPhoneRecord,
  PersonQueryResult,
  MemberStatus,
  PrivacyTier,
  AddressType,
  PhoneType,
} from '../types'

/** setSpeakerFacts refused an edit that would undo a recorded baptism. */
export class BaptismIsFinalError extends Error {
  constructor() {
    super('Baptism is recorded and cannot be undone.')
    this.name = 'BaptismIsFinalError'
  }
}

// Input types for creating/updating persons

export interface CreatePersonInput {
  // Optional: a record may be created with NO email (visiting speakers
  // harvested from the schedule have none). Emailless creation is only allowed
  // when memberStatus is 'visitor', or with allowNoEmail — see create().
  email?: string
  /** A real person named by an owner/admin whose email isn't known yet
   *  (e.g. another ecclesia's Recording Brother). */
  allowNoEmail?: boolean
  firstName: string
  lastName: string
  ecclesia: string
  memberStatus?: MemberStatus
  isInterEcclesiaRep?: boolean
  role?: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest' | 'deceased'
  provider?: 'google' | 'credentials'
  userId?: string
  // Provenance for machine-created records (e.g. schedule ingest).
  source?: 'schedule-import' | 'mailing-list-backfill' | 'speaker-invitation' | 'schedule-editor'
  sourceRef?: string
  /** The person who added this record (e.g. the speaker-invite inviter). */
  createdByPersonId?: string
  /**
   * The email is a shared household address someone else already signs in
   * with (#267): mark this person's EMAIL# row `loginExcluded`, so sign-in
   * still defaults to the existing holder and asks "Are you A or B?".
   */
  emailLoginExcluded?: boolean
  /** A made-up test person (#349): treated like any other person, except it is never emailed (reserved .invalid address). */
  isTestPersona?: boolean
  /** Recorded facts (§9b), set by whoever vouches (`*SetByPersonId`). Never inferred. */
  gender?: 'male' | 'female'
  genderSetByPersonId?: string
  baptized?: boolean
  baptismDate?: string
  baptizedSetByPersonId?: string
}

// OAuth profile from Google
export interface GoogleOAuthProfile {
  id: string              // Google user ID
  email: string
  name?: string
  given_name?: string
  family_name?: string
  picture?: string
}

// Registration data for credentials users
export interface CredentialsRegistrationData {
  email: string
  hashedPassword: string
  firstName: string
  lastName: string
  ecclesia: string
  role?: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest' | 'deceased'
}

// Person with auth fields for authentication
export interface PersonAuthData {
  personId: string
  email: string
  hashedPassword?: string
  emailVerified?: string
  role?: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest' | 'deceased'
  provider?: 'google' | 'credentials'
  firstName: string
  lastName: string
  displayName: string
  ecclesia: string
  memberStatus?: string
  isInterEcclesiaRep?: boolean
  isRecordingBrother?: boolean
}

export interface PersonWithDetails extends PersonRecord {
  emails: PersonEmailRecord[]
  phones: PersonPhoneRecord[]
  addresses: PersonAddressRecord[]
}

// Privacy-filtered profile for viewing
export interface PersonProfileView {
  personId: string
  displayName: string
  firstName?: string
  lastName?: string
  ecclesia?: string
  emails: Array<{ email: string; emailType: string }>
  phones: Array<{ number: string; type: string; isPrimary: boolean }>
  addresses: Array<{
    city?: string
    province?: string
    street1?: string
    street2?: string
    postalCode?: string
    country?: string
    type: string
    isPrimary: boolean
  }>
  canEdit: boolean
  canRequestContact: boolean
  privacyTier: PrivacyTier
}

/**
 * Repository for Person records - UUID-based identity
 * Uses 'tee-admin' table with lowercase keys (pkey, skey)
 */
/**
 * Pick the ONE person an address shared by several people resolves to (#267).
 *
 * Deterministic, never "whichever DynamoDB returned first":
 *   1. people whose EMAIL# row for this address is `loginExcluded` are dropped
 *      (they receive mail there; it does not sign them in) — unless that would
 *      drop everyone;
 *   2. ties break on personId, so the answer is the same on every request.
 *
 * Pure, so the rule is testable without DynamoDB.
 */
export function chooseSignInHolder(
  address: string,
  candidates: PersonRecord[],
  emailRows: Array<Pick<PersonEmailRecord, 'pkey' | 'email' | 'loginExcluded'>>
): PersonRecord | null {
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0]
  const lower = address.toLowerCase()
  const excluded = new Set(
    emailRows
      .filter((r) => r.loginExcluded && r.email?.toLowerCase() === lower)
      .map((r) => r.pkey.replace('PERSON#', ''))
  )
  const eligible = candidates.filter((c) => !excluded.has(c.personId))
  // A named person outranks a nameless orphan (pre-#130 duplicates share an
  // address with the real record) — never sign someone in as a blank profile.
  const named = (c: PersonRecord) => (c.firstName?.trim() ? 0 : 1)
  const pool = (eligible.length > 0 ? eligible : candidates)
    .slice()
    .sort((a, b) => named(a) - named(b) || a.personId.localeCompare(b.personId))
  if (pool.length > 1) {
    console.warn(
      `[getByEmail] a shared address resolves to ${pool.length} people with no sign-in holder marked; using the named person with the lowest personId`
    )
  }
  return pool[0]
}

/** Re-derives a person's projections (CARD, NAMETOK#, REP office refs). */
export type PersonProjectionSync = (personId: string) => Promise<unknown>

export class PersonRepository extends BaseRepository<PersonRecord> {
  /**
   * The ONE writer of every person projection (ADR-0006 §8). Every write this
   * repository makes to a PROFILE / EMAIL# / PHONE# item — through a named
   * method or the base put/update/delete — re-derives the person's
   * projections before returning, so a read after the write sees them.
   * `null` disables it (unit tests that script the client call-by-call).
   */
  private projectionSync: PersonProjectionSync | null = (personId) =>
    projectionWritesEnabled() ? refreshPersonProjections(personId) : Promise.resolve()

  constructor() {
    super('admin', false) // false = lowercase keys (pkey, skey)
  }

  setProjectionSync(sync: PersonProjectionSync | null) {
    this.projectionSync = sync
  }

  private async afterWrite(pk: string, sk: string): Promise<void> {
    if (!this.projectionSync || !pk?.startsWith('PERSON#')) return
    if (!(sk === 'PROFILE' || sk.startsWith('EMAIL#') || sk.startsWith('PHONE#'))) return
    try {
      await this.projectionSync(pk.slice('PERSON#'.length))
    } catch (error) {
      // The source write succeeded; a stale projection is repaired by the next
      // write or by scripts/rebuild-people-projections.ts. Never fail the write.
      console.error(`people-index: projection refresh failed for ${pk}`, error)
    }
  }

  async put(item: PersonRecord): Promise<void> {
    await super.put(item)
    await this.afterWrite(item.pkey, item.skey)
  }

  async update(
    pk: string,
    sk: string,
    updates: Partial<PersonRecord>,
    options?: Parameters<BaseRepository<PersonRecord>['update']>[3]
  ): Promise<PersonRecord> {
    const result = await super.update(pk, sk, updates, options)
    await this.afterWrite(pk, sk)
    return result
  }

  async delete(pk: string, sk: string): Promise<void> {
    await super.delete(pk, sk)
    await this.afterWrite(pk, sk)
  }

  protected buildSheetPK(_sheetId: string): string {
    // Not used for person records
    throw new Error('buildSheetPK not applicable for PersonRepository')
  }

  // ===== CORE PERSON OPERATIONS =====

  /**
   * Get person by UUID
   */
  async getById(personId: string): Promise<PersonRecord | null> {
    const pk = `PERSON#${personId}`
    return this.get(pk, 'PROFILE')
  }

  /**
   * Get person by email via GSI1 — resolves ANY of the person's addresses.
   *
   * A profile's PRIMARY email is the PROFILE item (gsi1sk = 'PERSON'); SECONDARY
   * emails are EMAIL# items (gsi1sk = 'PERSON#<uuid>'). Historically this only
   * matched the primary, so a lookup by a secondary returned null — which let the
   * verify-otp/add-email flows mint a duplicate "orphan" person for an address
   * that already belonged to someone. We now try the primary fast-path, then fall
   * back to resolving the address as a secondary.
   *
   * SHARED ADDRESSES (#267). A household address can be the primary of more
   * than one person (a couple with one inbox). This lookup is also the sign-in
   * lookup, so it must NEVER pick between them arbitrarily — DynamoDB returns
   * items with identical GSI keys in no guaranteed order, and an arbitrary pick
   * would sign one spouse in as the other. When several people hold the address
   * the choice is made by `chooseSignInHolder` (deterministic). Until the "who's
   * signing in?" chooser exists, the person who joined a shared address is
   * marked `loginExcluded` on their EMAIL# row: sends reach them there, but it
   * does not sign them in.
   */
  async getByEmail(email: string): Promise<PersonRecord | null> {
    const lower = email.toLowerCase()
    // Fast path: the address is a PRIMARY (on a PROFILE item).
    const primary = await this.query(
      'gsi1pk = :gsi1pk AND gsi1sk = :gsi1sk',
      { ':gsi1pk': PATTERNS.personByEmail.pk({ email: lower }), ':gsi1sk': 'PERSON' },
      { indexName: PATTERNS.personByEmail.index }
    )
    if (primary.items.length === 1) return primary.items[0]
    if (primary.items.length > 1) {
      return chooseSignInHolder(lower, primary.items, await this.getEmailsByEmail(lower))
    }

    // Fallback: the address is a SECONDARY (EMAIL# item) — resolve to its profile.
    const owners = await this.getAllPersonsByEmail(lower)
    if (owners.length > 1) {
      return chooseSignInHolder(lower, owners, await this.getEmailsByEmail(lower))
    }
    return owners[0] || null
  }

  /**
   * Find ALL PersonRecords that share a given email address.
   * Queries GSI1 with begins_with to catch both PROFILE (gsi1sk='PERSON')
   * and EMAIL# items (gsi1sk='PERSON#<uuid>'), then resolves to full PROFILE records.
   */
  async getAllPersonsByEmail(email: string): Promise<PersonRecord[]> {
    const result = await this.query(
      'gsi1pk = :gsi1pk AND begins_with(gsi1sk, :prefix)',
      { ':gsi1pk': PATTERNS.personByEmail.pk({ email }), ':prefix': 'PERSON' },
      { indexName: PATTERNS.personByEmail.index }
    )

    // Deduplicate: each item is either a PROFILE or an EMAIL# record.
    // Extract personId from each and load the full PROFILE record.
    const personIds = new Set<string>()
    const persons: PersonRecord[] = []

    for (const item of result.items) {
      // PROFILE items have pkey = PERSON#<uuid>, skey = PROFILE
      // EMAIL# items have pkey = PERSON#<uuid>, skey = EMAIL#<emailId>
      const pk = (item as any).pkey as string
      if (!pk?.startsWith('PERSON#')) continue
      const personId = pk.replace('PERSON#', '')
      if (personIds.has(personId)) continue
      personIds.add(personId)

      // If it's already a PROFILE record, use it directly
      if ((item as any).skey === 'PROFILE') {
        persons.push(item as unknown as PersonRecord)
      } else {
        // It's an EMAIL# record — load the PROFILE
        const profile = await this.getById(personId)
        if (profile) persons.push(profile)
      }
    }

    return persons
  }

  /**
   * List all persons by ecclesia via GSI2
   */
  async listByEcclesia(ecclesia: string, options?: {
    limit?: number
    lastEvaluatedKey?: Record<string, any>
  }): Promise<PersonQueryResult> {
    const result = await this.query(
      'gsi2pk = :gsi2pk',
      { ':gsi2pk': `ECCLESIA#${ecclesia}` },
      {
        indexName: PATTERNS.personsByEcclesiaName.index,
        limit: options?.limit,
        lastEvaluatedKey: options?.lastEvaluatedKey,
        scanIndexForward: true, // Sort by lastName#firstName
      }
    )
    return {
      items: result.items,
      lastEvaluatedKey: result.lastEvaluatedKey,
    }
  }

  /**
   * Search by name via GSI3
   */
  async searchByName(lastName: string, firstName?: string): Promise<PersonQueryResult> {
    let keyCondition = 'gsi3pk = :gsi3pk'
    const values: Record<string, any> = { ':gsi3pk': PATTERNS.personsByLastName.pk({ lastName }) }

    if (firstName) {
      keyCondition += ' AND begins_with(gsi3sk, :gsi3sk)'
      values[':gsi3sk'] = firstName.toLowerCase()
    }

    const result = await this.query(keyCondition, values, { indexName: PATTERNS.personsByLastName.index })
    return {
      items: result.items,
      lastEvaluatedKey: result.lastEvaluatedKey,
    }
  }

  /**
   * Create a new person with UUID
   */
  async create(input: CreatePersonInput): Promise<PersonRecord> {
    const personId = uuidv4()
    const displayName = `${input.firstName} ${input.lastName}`.trim()
    const now = new Date().toISOString()
    const email = input.email?.trim().toLowerCase() || undefined
    const memberStatus = input.memberStatus || 'member'

    // Emailless records are only allowed for visitors (e.g. visiting speakers
    // harvested from the schedule). This keeps anything fake OUT of the EMAIL#
    // GSI space and SES — the record gets a NOEMAIL#{personId} GSI1 sentinel
    // and NO EMAIL# item, so getByEmail() can never surface it.
    if (!email && memberStatus !== 'visitor' && !input.allowNoEmail) {
      throw new Error(
        'PersonRepository.create requires an email unless memberStatus is "visitor" or allowNoEmail is set'
      )
    }

    const record: PersonRecord = {
      pkey: `PERSON#${personId}`,
      skey: 'PROFILE',
      gsi1pk: email ? `EMAIL#${email}` : `NOEMAIL#${personId}`,
      gsi1sk: 'PERSON',
      gsi2pk: `ECCLESIA#${input.ecclesia}`,
      gsi2sk: `${input.lastName.toLowerCase()}#${input.firstName.toLowerCase()}#${personId}`,
      gsi3pk: `NAME#${input.lastName.toLowerCase()}`,
      gsi3sk: `${input.firstName.toLowerCase()}#${personId}`,
      personId,
      primaryEmail: email ?? '',
      firstName: input.firstName,
      lastName: input.lastName,
      displayName,
      ecclesia: input.ecclesia,
      memberStatus,
      isInterEcclesiaRep: input.isInterEcclesiaRep,
      role: input.role,
      provider: input.provider,
      userId: input.userId,
      source: input.source,
      sourceRef: input.sourceRef,
      ...(input.isTestPersona ? { isTestPersona: true } : {}),
      ...(input.createdByPersonId ? { createdByPersonId: input.createdByPersonId } : {}),
      ...(input.gender
        ? { gender: input.gender, genderSetAt: now, ...(input.genderSetByPersonId ? { genderSetByPersonId: input.genderSetByPersonId } : {}) }
        : {}),
      ...(typeof input.baptized === 'boolean'
        ? {
            baptized: input.baptized,
            baptizedSetAt: now,
            ...(input.baptismDate ? { baptismDate: input.baptismDate } : {}),
            ...(input.baptizedSetByPersonId ? { baptizedSetByPersonId: input.baptizedSetByPersonId } : {}),
          }
        : {}),
      createdAt: now,
      lastUpdated: now,
      version: 0,
    }

    await this.put(record)

    // Only create a primary EMAIL# item when there is a real email. Emailless
    // visitor records intentionally have none (keeps SES / the email GSI clean).
    if (email) {
      await this.addEmail(personId, {
        email,
        emailType: 'primary',
        order: 0,
        verified: true,
        sesSubscribed: false,
        sesStatus: 'active',
        ...(input.emailLoginExcluded ? { loginExcluded: true } : {}),
      })
    }

    return record
  }

  /**
   * "Confirm: baptized brother" (§9b): sets ONLY the facts that are unset
   * (gender → 'male', baptized → true), never overwrites, and records who and
   * when. The write is conditioned on each fact still being unset, so a
   * concurrent edit can't be overwritten either.
   */
  async confirmBaptizedBrother(
    personId: string,
    byPersonId: string
  ): Promise<{ ok: true; person: PersonRecord } | { ok: false; reason: 'not_found' | 'conflict' }> {
    const person = await this.getById(personId)
    if (!person) return { ok: false, reason: 'not_found' }
    const changes = confirmBrotherChanges(person)
    if (changes === 'conflict') return { ok: false, reason: 'conflict' }
    if (changes === 'nothing') return { ok: true, person }
    const now = new Date().toISOString()
    const sets: string[] = []
    const conds: string[] = []
    const values: Record<string, unknown> = { ':now': now, ':by': byPersonId, ':null': 'NULL' }
    const names: Record<string, string> = {}
    if (changes.gender) {
      names['#g'] = 'gender'
      sets.push('#g = :male', 'genderSetByPersonId = :by', 'genderSetAt = :now')
      conds.push('(attribute_not_exists(#g) OR attribute_type(#g, :null))')
      values[':male'] = 'male'
    }
    if (changes.baptized) {
      names['#b'] = 'baptized'
      sets.push('#b = :yes', 'baptizedSetByPersonId = :by', 'baptizedSetAt = :now')
      conds.push('(attribute_not_exists(#b) OR attribute_type(#b, :null))')
      values[':yes'] = true
    }
    try {
      await docClient.send(
        new UpdateCommand({
          TableName: tableNames.admin,
          Key: { pkey: `PERSON#${personId}`, skey: 'PROFILE' },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: `attribute_exists(pkey) AND ${conds.join(' AND ')}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        })
      )
    } catch (error: any) {
      if (error?.name === 'ConditionalCheckFailedException') return { ok: false, reason: 'conflict' }
      throw error
    }
    return {
      ok: true,
      person: {
        ...person,
        ...(changes.gender ? { gender: 'male' as const, genderSetByPersonId: byPersonId, genderSetAt: now } : {}),
        ...(changes.baptized ? { baptized: true, baptizedSetByPersonId: byPersonId, baptizedSetAt: now } : {}),
      },
    }
  }

  /**
   * Edit the recorded facts (§9b) from a profile or the admin person form.
   * Each provided key is set, or cleared ("Not set") when null; untouched keys
   * stay as they are. Records who and when for each fact changed.
   */
  async setSpeakerFacts(
    personId: string,
    facts: {
      gender?: 'male' | 'female' | null
      baptized?: boolean | null
      baptismDate?: string | null
      honorific?: 'Mr' | 'Miss' | 'Mrs' | null
    },
    byPersonId: string
  ): Promise<void> {
    const now = new Date().toISOString()
    const sets: string[] = []
    const removes: string[] = []
    const values: Record<string, unknown> = {}
    const names: Record<string, string> = {}
    const field = (key: 'gender' | 'baptized' | 'baptismDate' | 'honorific', value: unknown) => {
      names[`#${key}`] = key
      if (value === null) removes.push(`#${key}`)
      else {
        sets.push(`#${key} = :${key}`)
        values[`:${key}`] = value
      }
    }
    if (facts.gender !== undefined) {
      field('gender', facts.gender)
      sets.push('genderSetByPersonId = :by', 'genderSetAt = :now')
    }
    if (facts.baptized !== undefined) field('baptized', facts.baptized)
    if (facts.baptismDate !== undefined) field('baptismDate', facts.baptismDate)
    if (facts.honorific !== undefined) field('honorific', facts.honorific)
    if (facts.baptized !== undefined || facts.baptismDate !== undefined || facts.honorific !== undefined) {
      sets.push('baptizedSetByPersonId = :by', 'baptizedSetAt = :now')
    }
    if (sets.length === 0) return
    values[':by'] = byPersonId
    values[':now'] = now
    // Baptism is one-way: an edit that unrecords it or sets Mr/Miss/Mrs only
    // applies to someone not (yet) recorded as baptized. Checked atomically.
    const undoesBaptism = (facts.baptized !== undefined && facts.baptized !== true) || !!facts.honorific
    let condition = 'attribute_exists(pkey)'
    if (undoesBaptism) {
      names['#bap'] = 'baptized'
      values[':bapTrue'] = true
      condition += ' AND (attribute_not_exists(#bap) OR #bap <> :bapTrue)'
    }
    try {
      await docClient.send(
        new UpdateCommand({
          TableName: tableNames.admin,
          Key: { pkey: `PERSON#${personId}`, skey: 'PROFILE' },
          UpdateExpression: `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`,
          ConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        })
      )
    } catch (err: any) {
      if (undoesBaptism && err?.name === 'ConditionalCheckFailedException') throw new BaptismIsFinalError()
      throw err
    }
  }

  /**
   * Update a person
   */
  async updatePerson(
    personId: string,
    updates: Partial<Omit<PersonRecord, 'pkey' | 'skey' | 'personId' | 'createdAt'>>
  ): Promise<PersonRecord> {
    const pk = `PERSON#${personId}`

    // If name or ecclesia changed, update GSI keys
    if (updates.firstName || updates.lastName || updates.ecclesia) {
      const current = await this.getById(personId)
      if (!current) throw new Error(`Person ${personId} not found`)

      const firstName = updates.firstName || current.firstName || ''
      const lastName = updates.lastName || current.lastName || ''
      const ecclesia = updates.ecclesia || current.ecclesia

      updates.displayName = `${firstName} ${lastName}`.trim()
      updates.gsi2pk = `ECCLESIA#${ecclesia}`
      updates.gsi2sk = `${lastName.toLowerCase()}#${firstName.toLowerCase()}#${personId}`
      updates.gsi3pk = `NAME#${lastName.toLowerCase()}`
      updates.gsi3sk = `${firstName.toLowerCase()}#${personId}`
    }

    return this.update(pk, 'PROFILE', updates)
  }

  // ===== EMAIL OPERATIONS =====

  async getEmails(personId: string): Promise<PersonEmailRecord[]> {
    const pk = `PERSON#${personId}`
    const result = await this.query(
      'pkey = :pk AND begins_with(skey, :skPrefix)',
      { ':pk': pk, ':skPrefix': 'EMAIL#' }
    )
    return result.items as unknown as PersonEmailRecord[]
  }

  /**
   * Remove a specific email record from a person
   */
  async removeEmail(personId: string, emailId: string): Promise<void> {
    await this.delete(`PERSON#${personId}`, `EMAIL#${emailId}`)
  }

  /**
   * Find all EMAIL# records across all people for a specific email address.
   * Queries GSI1 and filters for EMAIL# skey items (not PROFILE items).
   */
  async getEmailsByEmail(email: string): Promise<PersonEmailRecord[]> {
    const result = await this.query(
      'gsi1pk = :gsi1pk AND begins_with(gsi1sk, :prefix)',
      { ':gsi1pk': PATTERNS.personByEmail.pk({ email }), ':prefix': 'PERSON' },
      { indexName: PATTERNS.personByEmail.index }
    )

    // Filter to only EMAIL# records (not PROFILE records which have skey='PROFILE')
    return result.items.filter(
      (item: any) => item.skey?.startsWith('EMAIL#')
    ) as unknown as PersonEmailRecord[]
  }

  async addEmail(personId: string, email: Omit<PersonEmailRecord, 'pkey' | 'skey' | 'emailId' | 'lastUpdated' | 'version' | 'gsi1pk' | 'gsi1sk'>): Promise<PersonEmailRecord> {
    const emailId = uuidv4()
    const record: PersonEmailRecord = {
      pkey: `PERSON#${personId}`,
      skey: `EMAIL#${emailId}`,
      gsi1pk: `EMAIL#${email.email.toLowerCase()}`,
      gsi1sk: `PERSON#${personId}`,
      emailId,
      ...email,
      email: email.email.toLowerCase(),
      lastUpdated: new Date().toISOString(),
      version: 0,
    }
    await this.put(record as unknown as PersonRecord)
    return record
  }

  /**
   * Fetch a single EMAIL# row by its id (for existence / primary guards).
   */
  async getEmailById(personId: string, emailId: string): Promise<PersonEmailRecord | null> {
    const pk = `PERSON#${personId}`
    const sk = `EMAIL#${emailId}`
    return this.get(pk, sk) as unknown as Promise<PersonEmailRecord | null>
  }

  /**
   * Set the display `order` on each EMAIL# row to match the given id sequence.
   * This is DISPLAY ordering only ("set as preferred" moves an address to the
   * front) — it MUST NOT touch PROFILE.primaryEmail or any EMAIL# gsi1pk, since
   * changing which address is preferred for display is not an identity transfer.
   */
  async setEmailOrder(personId: string, orderedEmailIds: string[]): Promise<void> {
    const pk = `PERSON#${personId}`
    for (let i = 0; i < orderedEmailIds.length; i++) {
      await this.update(
        pk,
        `EMAIL#${orderedEmailIds[i]}`,
        { order: i } as unknown as Partial<PersonRecord>
      )
    }
  }

  /**
   * Mark the EMAIL# row matching a given address as verified. Unlike
   * `markEmailVerified` (which only flips the `emailType==='primary'` row and the
   * PROFILE.emailVerified stamp), this works for SECONDARY addresses too, so a
   * verification link for an added address lands on the right row. Idempotent:
   * a no-op if the address isn't on the person.
   */
  async markEmailVerifiedByAddress(personId: string, email: string): Promise<void> {
    const target = email.toLowerCase()
    const emails = await this.getEmails(personId)
    const match = emails.find(e => e.email.toLowerCase() === target)
    if (!match) return
    await this.update(
      match.pkey,
      match.skey,
      { verified: true } as unknown as Partial<PersonRecord>
    )
  }

  /**
   * Record an SES delivery outcome (hard bounce / complaint) on EVERY EMAIL# row
   * holding this address — across people, because a shared household address
   * that bounces is dead for all of them. Returns how many rows were updated.
   * Only `sesStatus` changes: the address stays on the person for history, and
   * nothing about login or which address is primary moves.
   */
  async markEmailSesStatusByAddress(
    email: string,
    sesStatus: PersonEmailRecord['sesStatus']
  ): Promise<number> {
    const rows = await this.getEmailsByEmail(email)
    for (const row of rows) {
      if (row.sesStatus === sesStatus) continue
      await this.update(row.pkey, row.skey, { sesStatus } as unknown as Partial<PersonRecord>)
    }
    return rows.filter((r) => r.sesStatus !== sesStatus).length
  }

  /**
   * Change a person's LOGIN email (identity transfer). Re-points the single
   * source of login truth — `PROFILE.primaryEmail` and its `gsi1pk` lookup index
   * — to `newEmail`. The former primary stays an ordinary secondary address:
   * choosing a different primary is a preference (a test address, an
   * out-of-office switch, a new provider), so the old one keeps working until
   * the person deletes it. The new address is marked verified
   * and labelled `primary`.
   *
   * The caller MUST have already proven the operator controls the account (fresh
   * step-up) AND that `newEmail` is deliverable (the confirmation code) — this
   * method only performs the transfer.
   *
   * DynamoDB has no cross-item transaction here, so writes are ordered so the
   * PROFILE flip (the commit point that actually moves login) happens LAST, after
   * the new row exists and the old is demoted. A mid-way failure leaves login on
   * the old address (safe) and is idempotent on retry.
   *
   * `replace: true` is a CORRECTION (the old address was wrong, e.g. a typo):
   * the old row is removed instead of kept as a secondary — a typo
   * has nothing to recover and every send to it bounces. Removal happens AFTER
   * the PROFILE commit, so a mid-way failure still leaves a working login.
   *
   * The new row inherits the old primary's `sesSubscribed` — this method moves
   * an address, it does not opt anyone in or out.
   */
  async changePrimaryEmail(
    personId: string,
    newEmailRaw: string,
    opts?: { replace?: boolean }
  ): Promise<{ newEmailId: string; oldEmail: string | null }> {
    const newEmail = (newEmailRaw || '').trim().toLowerCase()
    if (!newEmail) throw new Error('changePrimaryEmail: newEmail is required')

    const person = await this.getById(personId)
    if (!person) throw new Error(`Person ${personId} not found`)
    const oldEmail = person.primaryEmail ? person.primaryEmail.toLowerCase() : null

    const emails = await this.getEmails(personId)
    const nowIso = new Date().toISOString()

    const oldPrimaryRow = emails.find((e) => e.emailType === 'primary')
    const sesSubscribed = oldPrimaryRow?.sesSubscribed ?? false

    // 1) Ensure the NEW email exists as a verified, primary-labelled EMAIL# row.
    let newRow = emails.find((e) => e.email.toLowerCase() === newEmail)
    if (newRow) {
      await this.update(
        `PERSON#${personId}`,
        `EMAIL#${newRow.emailId}`,
        { emailType: 'primary', verified: true } as unknown as Partial<PersonRecord>
      )
    } else {
      newRow = await this.addEmail(personId, {
        email: newEmail,
        emailType: 'primary',
        order: 0,
        verified: true,
        sesSubscribed,
        sesStatus: 'active',
      })
    }

    // 2) Demote any OTHER row currently labelled primary, or holding the old
    //    PROFILE primary → an ordinary secondary (skipped for a correction:
    //    those rows are removed after the commit).
    const isOldPrimary = (row: PersonEmailRecord) =>
      row.emailType === 'primary' || (!!oldEmail && row.email.toLowerCase() === oldEmail)
    for (const row of emails) {
      if (row.emailId === newRow.emailId) continue
      if (isOldPrimary(row) && !opts?.replace) {
        await this.update(
          `PERSON#${personId}`,
          `EMAIL#${row.emailId}`,
          { emailType: 'secondary' } as unknown as Partial<PersonRecord>
        )
      }
    }

    // 2b) The old primary may exist ONLY on the PROFILE (no EMAIL# row). Keep it
    //     as a secondary so the address is not lost with the move.
    if (
      !opts?.replace &&
      oldEmail &&
      oldEmail !== newEmail &&
      !emails.some((e) => e.email.toLowerCase() === oldEmail)
    ) {
      await this.addEmail(personId, {
        email: oldEmail,
        emailType: 'secondary',
        order: emails.length + 1,
        verified: !!person.emailVerified,
        sesSubscribed: false,
        sesStatus: 'active',
      })
    }

    // 3) COMMIT: move the login handle + lookup index to the new address.
    await this.update(`PERSON#${personId}`, 'PROFILE', {
      primaryEmail: newEmail,
      gsi1pk: `EMAIL#${newEmail}`,
      emailVerified: nowIso,
    })

    // 4) Correction only: drop the wrong address now that login has moved.
    if (opts?.replace) {
      for (const row of emails) {
        if (row.emailId === newRow.emailId) continue
        if (row.emailType === 'primary' || (oldEmail && row.email.toLowerCase() === oldEmail)) {
          await this.removeEmail(personId, row.emailId)
        }
      }
    }

    return { newEmailId: newRow.emailId, oldEmail }
  }

  /**
   * Correct a NON-login address in place (e.g. a typo in a secondary). Rewrites
   * the row's address and its lookup index; the corrected address is unverified
   * until proven. Refuses the login row — that moves via changePrimaryEmail.
   */
  async correctSecondaryEmail(personId: string, emailId: string, newEmailRaw: string): Promise<void> {
    const newEmail = (newEmailRaw || '').trim().toLowerCase()
    if (!newEmail) throw new Error('correctSecondaryEmail: newEmail is required')
    const row = await this.getEmailById(personId, emailId)
    if (!row) throw new Error(`Email ${emailId} not found on ${personId}`)
    if (row.emailType === 'primary') throw new Error('correctSecondaryEmail: use changePrimaryEmail for the login row')
    await this.update(`PERSON#${personId}`, `EMAIL#${emailId}`, {
      email: newEmail,
      gsi1pk: `EMAIL#${newEmail}`,
      verified: false,
    } as unknown as Partial<PersonRecord>)
  }

  // ===== PHONE OPERATIONS =====

  async getPhone(personId: string, phoneId: string): Promise<PersonPhoneRecord | null> {
    const pk = `PERSON#${personId}`
    const sk = `PHONE#${phoneId}`
    return this.get(pk, sk) as unknown as Promise<PersonPhoneRecord | null>
  }

  async getPhones(personId: string): Promise<PersonPhoneRecord[]> {
    const pk = `PERSON#${personId}`
    const result = await this.query(
      'pkey = :pk AND begins_with(skey, :skPrefix)',
      { ':pk': pk, ':skPrefix': 'PHONE#' }
    )
    return (result.items as unknown as PersonPhoneRecord[]).sort((a, b) => a.order - b.order)
  }

  async addPhone(personId: string, phone: {
    type: PhoneType
    number: string
    isPrimary?: boolean
    isHousehold?: boolean
    order?: number
  }): Promise<PersonPhoneRecord> {
    const phoneId = uuidv4()
    const phones = await this.getPhones(personId)
    const order = phone.order ?? phones.length

    const record: PersonPhoneRecord = {
      pkey: `PERSON#${personId}`,
      skey: `PHONE#${phoneId}`,
      phoneId,
      type: phone.type,
      number: phone.number,
      isPrimary: phone.isPrimary ?? phones.length === 0,
      isHousehold: phone.isHousehold ?? false,
      order,
      lastUpdated: new Date().toISOString(),
      version: 0,
    }
    await this.put(record as unknown as PersonRecord)
    return record
  }

  async updatePhone(personId: string, phoneId: string, updates: Partial<Omit<PersonPhoneRecord, 'pkey' | 'skey' | 'phoneId'>>): Promise<PersonPhoneRecord> {
    const pk = `PERSON#${personId}`
    const sk = `PHONE#${phoneId}`
    return this.update(pk, sk, updates) as unknown as Promise<PersonPhoneRecord>
  }

  async deletePhone(personId: string, phoneId: string): Promise<void> {
    await this.delete(`PERSON#${personId}`, `PHONE#${phoneId}`)
  }

  async replaceAllPhones(personId: string, phones: Array<{
    phoneId?: string; type: PhoneType; number: string; order: number
  }>): Promise<void> {
    const existing = await this.getPhones(personId)
    for (const phone of existing) {
      await this.deletePhone(personId, phone.phoneId)
    }
    for (const phone of phones) {
      await this.addPhone(personId, {
        type: phone.type,
        number: phone.number,
        isPrimary: phone.order === 0,
        order: phone.order,
      })
    }
  }

  // ===== ADDRESS OPERATIONS =====

  async getAddress(personId: string, addressId: string): Promise<PersonAddressRecord | null> {
    const pk = `PERSON#${personId}`
    const sk = `ADDRESS#${addressId}`
    return this.get(pk, sk) as unknown as Promise<PersonAddressRecord | null>
  }

  async getAddresses(personId: string): Promise<PersonAddressRecord[]> {
    const pk = `PERSON#${personId}`
    const result = await this.query(
      'pkey = :pk AND begins_with(skey, :skPrefix)',
      { ':pk': pk, ':skPrefix': 'ADDRESS#' }
    )
    return result.items as unknown as PersonAddressRecord[]
  }

  async addAddress(personId: string, address: {
    type: AddressType
    street1: string
    street2?: string
    city: string
    province: string
    postalCode: string
    country?: string
    isPrimary?: boolean
    isHousehold?: boolean
    label?: string
    householdId?: string
  }): Promise<PersonAddressRecord> {
    const addressId = uuidv4()
    const addresses = await this.getAddresses(personId)

    const record: PersonAddressRecord = {
      pkey: `PERSON#${personId}`,
      skey: `ADDRESS#${addressId}`,
      addressId,
      type: address.type,
      street1: address.street1,
      street2: address.street2,
      city: address.city,
      province: address.province,
      postalCode: address.postalCode,
      country: address.country || 'Canada',
      isPrimary: address.isPrimary ?? addresses.length === 0,
      isHousehold: address.isHousehold ?? false,
      label: address.label,
      householdId: address.householdId,
      lastUpdated: new Date().toISOString(),
      version: 0,
    }
    await this.put(record as unknown as PersonRecord)
    return record
  }

  async updateAddress(
    personId: string,
    addressId: string,
    updates: Partial<Omit<PersonAddressRecord, 'pkey' | 'skey' | 'addressId'>>,
    removeAttributes?: string[]
  ): Promise<PersonAddressRecord> {
    const pk = `PERSON#${personId}`
    const sk = `ADDRESS#${addressId}`
    return this.update(pk, sk, updates, { removeAttributes }) as unknown as Promise<PersonAddressRecord>
  }

  async deleteAddress(personId: string, addressId: string): Promise<void> {
    await this.delete(`PERSON#${personId}`, `ADDRESS#${addressId}`)
  }

  // ===== CONFIRMATION VOTES ===================================================

  /** Every confirmation recorded against one proposed contact value. */
  async getContactVotes(
    subjectPersonId: string,
    contactType: string,
    contactId: string
  ): Promise<ContactVoteRecord[]> {
    const result = await this.query(
      'pkey = :pk AND begins_with(skey, :sk)',
      {
        ':pk': `PERSON#${subjectPersonId}`,
        ':sk': `CONTACT_VOTE#${contactType}#${contactId}#`,
      }
    )
    return result.items as unknown as ContactVoteRecord[]
  }

  /**
   * Record one confirmation. The voter is part of the sort key, so a second
   * vote from the same person overwrites the first rather than counting twice —
   * double-voting is impossible by construction, not by checking.
   */
  async addContactVote(
    subjectPersonId: string,
    vote: Omit<ContactVoteRecord, 'pkey' | 'skey' | 'lastUpdated' | 'version'>
  ): Promise<ContactVoteRecord> {
    const record = {
      pkey: `PERSON#${subjectPersonId}`,
      skey: `CONTACT_VOTE#${vote.contactType}#${vote.contactId}#${vote.voterPersonId}`,
      ...vote,
      lastUpdated: new Date().toISOString(),
      version: 0,
    } as unknown as ContactVoteRecord
    await this.put(record as unknown as PersonRecord)
    return record
  }

  /**
   * Discard the votes for one contact value.
   *
   * Called once a change is verified and the superseded record removed: votes
   * about a value nobody can see any more are noise, and leaving them would let
   * a recycled id inherit somebody else's confirmations.
   */
  async clearContactVotes(
    subjectPersonId: string,
    contactType: string,
    contactId: string
  ): Promise<void> {
    const votes = await this.getContactVotes(subjectPersonId, contactType, contactId)
    for (const v of votes) {
      await this.delete(v.pkey, v.skey)
    }
  }

  // ===== PROPOSE / VERIFY =====================================================
  //
  // Addresses and phones had no verification concept, so an edit silently
  // overwrote the record and nothing indicated a change had been made. A change
  // is now PROPOSED alongside the value it replaces — both stay visible, and the
  // old one keeps being the primary — until somebody entitled to confirm it
  // does. Nobody should drive to an address that has not been confirmed.

  /**
   * Propose a replacement address. The existing record is left untouched and
   * keeps `isPrimary`; the proposal is stored unverified and points at what it
   * would replace.
   */
  async proposeAddress(
    personId: string,
    address: Parameters<PersonRepository['addAddress']>[1],
    proposedBy: string,
    supersedesId?: string
  ): Promise<PersonAddressRecord> {
    const record = await this.addAddress(personId, {
      ...address,
      // Never primary while unconfirmed — the known-good value stays in charge.
      isPrimary: false,
    })
    return this.updateAddress(personId, record.addressId, {
      verified: false,
      proposedBy,
      proposedAt: new Date().toISOString(),
      supersedesId,
    })
  }

  /**
   * Confirm a proposed address. It becomes the primary, and the record it
   * replaced is removed — the proposal has been checked by someone entitled to
   * check it, so keeping the stale value would be the confusing outcome.
   */
  async verifyAddress(
    personId: string,
    addressId: string,
    verifiedBy: string
  ): Promise<PersonAddressRecord> {
    const addresses = await this.getAddresses(personId)
    const proposal = addresses.find((a) => a.addressId === addressId)
    if (!proposal) throw new Error(`Address ${addressId} not found`)

    const confirmed = await this.updateAddress(
      personId,
      addressId,
      {
        verified: true,
        verifiedBy,
        verifiedAt: new Date().toISOString(),
        isPrimary: true,
      },
      // Explicit: `supersedesId: undefined` in `updates` is dropped, so the
      // confirmed address went on pointing at the row it had just deleted.
      ['supersedesId']
    )

    if (proposal.supersedesId) {
      // Best-effort: the confirmation is what matters, and a leftover old
      // record is visibly stale rather than dangerous.
      try {
        await this.deleteAddress(personId, proposal.supersedesId)
      } catch (err) {
        console.error('Failed to remove superseded address:', err)
      }
    }
    return confirmed
  }

  /** Propose a replacement phone number. Same contract as {@link proposeAddress}. */
  async proposePhone(
    personId: string,
    phone: Parameters<PersonRepository['addPhone']>[1],
    proposedBy: string,
    supersedesId?: string
  ): Promise<PersonPhoneRecord> {
    const record = await this.addPhone(personId, { ...phone, isPrimary: false })
    return this.update(`PERSON#${personId}`, `PHONE#${record.phoneId}`, {
      verified: false,
      proposedBy,
      proposedAt: new Date().toISOString(),
      supersedesId,
    } as unknown as Partial<PersonRecord>) as unknown as PersonPhoneRecord
  }

  /** Confirm a proposed phone number. Same contract as {@link verifyAddress}. */
  async verifyPhone(
    personId: string,
    phoneId: string,
    verifiedBy: string
  ): Promise<PersonPhoneRecord> {
    const phones = await this.getPhones(personId)
    const proposal = phones.find((ph) => ph.phoneId === phoneId)
    if (!proposal) throw new Error(`Phone ${phoneId} not found`)

    const confirmed = (await this.update(
      `PERSON#${personId}`,
      `PHONE#${phoneId}`,
      {
        verified: true,
        verifiedBy,
        verifiedAt: new Date().toISOString(),
        isPrimary: true,
      } as unknown as Partial<PersonRecord>,
      { removeAttributes: ['supersedesId'] }
    )) as unknown as PersonPhoneRecord

    if (proposal.supersedesId) {
      try {
        await this.deletePhone(personId, proposal.supersedesId)
      } catch (err) {
        console.error('Failed to remove superseded phone:', err)
      }
    }
    return confirmed
  }

  // ===== PRIVACY & PROFILE VIEW =====

  /**
   * Determine privacy tier based on viewer relationship
   */
  getPrivacyTier(
    viewerPersonId: string | null,
    targetPersonId: string,
    viewerEcclesia: string | null,
    targetEcclesia: string,
    isConnected: boolean
  ): PrivacyTier {
    if (!viewerPersonId) return 'private'
    if (viewerPersonId === targetPersonId) return 'self'
    if (isConnected) return 'connected'
    if (viewerEcclesia && viewerEcclesia === targetEcclesia) return 'same_ecclesia'
    return 'authenticated'
  }

  /**
   * Get profile with privacy filtering applied
   */
  async getProfileWithPrivacy(
    personId: string,
    viewerPersonId: string | null,
    viewerEcclesia: string | null,
    isConnected: boolean = false
  ): Promise<PersonProfileView | null> {
    const person = await this.getById(personId)
    if (!person) return null

    const privacyTier = this.getPrivacyTier(
      viewerPersonId,
      personId,
      viewerEcclesia,
      person.ecclesia,
      isConnected
    )

    const [emails, phones, addresses] = await Promise.all([
      this.getEmails(personId),
      this.getPhones(personId),
      this.getAddresses(personId),
    ])

    // Apply privacy filtering based on tier
    const view: PersonProfileView = {
      personId: person.personId,
      displayName: person.displayName,
      canEdit: privacyTier === 'self',
      canRequestContact: privacyTier !== 'self' && privacyTier !== 'private',
      privacyTier,
      emails: [],
      phones: [],
      addresses: [],
    }

    // Self sees everything
    if (privacyTier === 'self') {
      view.firstName = person.firstName
      view.lastName = person.lastName
      view.ecclesia = person.ecclesia
      view.emails = emails.map(e => ({ email: e.email, emailType: e.emailType }))
      view.phones = phones.map(p => ({ number: p.number, type: p.type, isPrimary: p.isPrimary }))
      view.addresses = addresses.map(a => ({
        street1: a.street1,
        street2: a.street2,
        city: a.city,
        province: a.province,
        postalCode: a.postalCode,
        country: a.country,
        type: a.type,
        isPrimary: a.isPrimary,
      }))
      return view
    }

    // Connected users see full details
    if (privacyTier === 'connected') {
      view.firstName = person.firstName
      view.lastName = person.lastName
      view.ecclesia = person.ecclesia
      view.emails = emails.map(e => ({ email: e.email, emailType: e.emailType }))
      view.phones = phones.map(p => ({ number: p.number, type: p.type, isPrimary: p.isPrimary }))
      view.addresses = addresses.map(a => ({
        street1: a.street1,
        street2: a.street2,
        city: a.city,
        province: a.province,
        postalCode: a.postalCode,
        country: a.country,
        type: a.type,
        isPrimary: a.isPrimary,
      }))
      return view
    }

    // Same ecclesia sees limited details
    if (privacyTier === 'same_ecclesia') {
      view.firstName = person.firstName
      view.lastName = person.lastName
      view.ecclesia = person.ecclesia
      view.emails = emails.filter(e => e.emailType === 'primary').map(e => ({ email: e.email, emailType: e.emailType }))
      view.phones = phones.filter(p => p.isPrimary).map(p => ({ number: p.number, type: p.type, isPrimary: p.isPrimary }))
      view.addresses = addresses.filter(a => a.isPrimary).map(a => ({
        city: a.city,
        province: a.province,
        type: a.type,
        isPrimary: a.isPrimary,
      }))
      return view
    }

    // Authenticated but not connected - name only
    if (privacyTier === 'authenticated') {
      view.firstName = person.firstName
      view.lastName = person.lastName
      return view
    }

    // Private - display name only
    return view
  }

  /**
   * Get full person with all related records
   */
  async getPersonWithDetails(personId: string): Promise<PersonWithDetails | null> {
    const person = await this.getById(personId)
    if (!person) return null

    const [emails, phones, addresses] = await Promise.all([
      this.getEmails(personId),
      this.getPhones(personId),
      this.getAddresses(personId),
    ])

    return {
      ...person,
      emails,
      phones,
      addresses,
    }
  }

  /**
   * Count members in a specific ecclesia using GSI2 with Select: 'COUNT'.
   * Reads only index metadata — no item data is transferred.
   */
  async countByEcclesia(ecclesia: string): Promise<number> {
    let count = 0
    let lastKey: Record<string, any> | undefined

    do {
      const command = new QueryCommand({
        TableName: tableNames.admin,
        IndexName: PATTERNS.personsByEcclesiaName.index,
        KeyConditionExpression: 'gsi2pk = :gsi2pk',
        ExpressionAttributeValues: { ':gsi2pk': PATTERNS.personsByEcclesiaName.pk({ ecclesia }) },
        Select: 'COUNT',
        ExclusiveStartKey: lastKey,
      })

      const result = await docClient.send(command)
      count += result.Count || 0
      lastKey = result.LastEvaluatedKey
    } while (lastKey)

    return count
  }

  /**
   * Everyone, one page at a time: a page of person CARDs (gsi4 `PEOPLE#ALL`,
   * sorted by name), then their PROFILEs by BatchGet. Pass `lastEvaluatedKey`
   * back to get the next page.
   */
  async listAll(options?: {
    limit?: number
    lastEvaluatedKey?: Record<string, any>
  }): Promise<PersonQueryResult> {
    const page = await this.query(
      `${PATTERNS.peopleCards.pkAttr} = :pk`,
      { ':pk': PATTERNS.peopleCards.pk() },
      {
        indexName: PATTERNS.peopleCards.index,
        limit: options?.limit,
        lastEvaluatedKey: options?.lastEvaluatedKey,
      }
    )
    const cards = page.items as unknown as PersonCard[]
    return {
      items: await this.profilesInOrder(cards.map((c) => c.personId)),
      lastEvaluatedKey: page.lastEvaluatedKey,
    }
  }

  /** Everyone currently designated Recording Brother (one per ecclesia). */
  async listRecordingBrothers(): Promise<PersonRecord[]> {
    return this.listFlagged('isRecordingBrother')
  }

  /**
   * List all inter-ecclesia representatives
   * These are the contacts who receive inter-ecclesia emails for their ecclesia
   */
  async listInterEcclesiaReps(): Promise<PersonRecord[]> {
    return this.listFlagged('isInterEcclesiaRep')
  }

  /** The person CARDs of everyone holding a role (e.g. the owners). */
  async listCardsByRole(role: string): Promise<PersonCard[]> {
    return (await this.queryPattern(PATTERNS.peopleCards, undefined, {
      filterExpression: '#role = :role',
      expressionAttributeNames: { '#role': 'role' },
      expressionAttributeValues: { ':role': role },
    })) as unknown as PersonCard[]
  }

  /** People whose CARD carries a designation flag, as full PROFILEs. */
  private async listFlagged(flag: 'isRecordingBrother' | 'isInterEcclesiaRep'): Promise<PersonRecord[]> {
    const cards = (await this.queryPattern(PATTERNS.peopleCards, undefined, {
      filterExpression: '#flag = :on',
      expressionAttributeNames: { '#flag': flag },
      expressionAttributeValues: { ':on': true },
    })) as unknown as PersonCard[]
    // The PROFILE is the source; the card only finds the candidates.
    return (await this.profilesInOrder(cards.map((c) => c.personId))).filter((p) => p[flag] === true)
  }

  /** PROFILE items for these ids, in the given order (missing ones dropped). */
  private async profilesInOrder(personIds: string[]): Promise<PersonRecord[]> {
    if (personIds.length === 0) return []
    const items = await batchGetItems<PersonRecord>(
      personIds.map((id) => ({ pkey: `PERSON#${id}`, skey: 'PROFILE' }))
    )
    const byId = new Map(items.map((p) => [p.personId, p]))
    return personIds.map((id) => byId.get(id)).filter((p): p is PersonRecord => !!p)
  }

  /**
   * Set inter-ecclesia rep status for a person
   */
  async setInterEcclesiaRep(personId: string, isRep: boolean): Promise<PersonRecord> {
    return this.updatePerson(personId, { isInterEcclesiaRep: isRep })
  }

  // ===== AUTH INTEGRATION METHODS =====

  /**
   * Get person for authentication (includes auth fields)
   * Uses GSI1 for O(1) email lookup - replaces scan-based getUserFromDynamoDB
   */
  async getByEmailForAuth(email: string): Promise<PersonAuthData | null> {
    // getByEmail now resolves secondary addresses itself (primary fast-path, then
    // EMAIL#-item fallback) — no need for a separate secondary lookup here.
    const person = await this.getByEmail(email)
    if (!person) return null

    return {
      personId: person.personId,
      email: person.primaryEmail,
      hashedPassword: person.hashedPassword,
      emailVerified: person.emailVerified,
      role: person.role,
      provider: person.provider,
      firstName: person.firstName,
      lastName: person.lastName,
      displayName: person.displayName,
      ecclesia: person.ecclesia,
      memberStatus: person.memberStatus,
      isInterEcclesiaRep: person.isInterEcclesiaRep,
      isRecordingBrother: person.isRecordingBrother,
    }
  }

  /**
   * Create person from Google OAuth profile
   * Used when a new Google user signs in for the first time
   */
  async createFromOAuth(profile: GoogleOAuthProfile, options?: {
    ecclesia?: string
    role?: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest' | 'deceased'
  }): Promise<PersonRecord> {
    // Parse name from profile
    const firstName = profile.given_name || profile.name?.split(' ')[0] || ''
    const lastName = profile.family_name || profile.name?.split(' ').slice(1).join(' ') || ''

    const personId = uuidv4()
    const displayName = profile.name || `${firstName} ${lastName}`.trim()
    const now = new Date().toISOString()

    const record: PersonRecord = {
      pkey: `PERSON#${personId}`,
      skey: 'PROFILE',
      gsi1pk: `EMAIL#${profile.email.toLowerCase()}`,
      gsi1sk: 'PERSON',
      gsi2pk: `ECCLESIA#${options?.ecclesia || 'Unknown'}`,
      gsi2sk: `${lastName.toLowerCase()}#${firstName.toLowerCase()}#${personId}`,
      gsi3pk: `NAME#${lastName.toLowerCase()}`,
      gsi3sk: `${firstName.toLowerCase()}#${personId}`,
      personId,
      primaryEmail: profile.email.toLowerCase(),
      firstName,
      lastName,
      displayName,
      ecclesia: options?.ecclesia || 'Unknown',
      memberStatus: 'visitor',
      role: options?.role || 'guest',
      provider: 'google',
      googleId: profile.id,
      image: profile.picture,
      emailVerified: now, // OAuth emails are pre-verified by Google
      createdAt: now,
      lastUpdated: now,
      version: 0,
    }

    await this.put(record)

    // Also create the primary email record
    await this.addEmail(personId, {
      email: profile.email.toLowerCase(),
      emailType: 'primary',
      order: 0,
      verified: true,
      sesSubscribed: false,
      sesStatus: 'active',
    })

    return record
  }

  /**
   * Create person from credentials registration
   * Used when a new user registers with email/password
   */
  async createFromCredentials(data: CredentialsRegistrationData): Promise<PersonRecord> {
    const personId = uuidv4()
    const displayName = `${data.firstName} ${data.lastName}`.trim()
    const now = new Date().toISOString()

    const record: PersonRecord = {
      pkey: `PERSON#${personId}`,
      skey: 'PROFILE',
      gsi1pk: `EMAIL#${data.email.toLowerCase()}`,
      gsi1sk: 'PERSON',
      gsi2pk: `ECCLESIA#${data.ecclesia}`,
      gsi2sk: `${data.lastName.toLowerCase()}#${data.firstName.toLowerCase()}#${personId}`,
      gsi3pk: `NAME#${data.lastName.toLowerCase()}`,
      gsi3sk: `${data.firstName.toLowerCase()}#${personId}`,
      personId,
      primaryEmail: data.email.toLowerCase(),
      firstName: data.firstName,
      lastName: data.lastName,
      displayName,
      ecclesia: data.ecclesia,
      memberStatus: 'member',
      role: data.role || 'member',
      provider: 'credentials',
      hashedPassword: data.hashedPassword,
      // emailVerified is null until user verifies
      createdAt: now,
      lastUpdated: now,
      version: 0,
    }

    await this.put(record)

    // Also create the primary email record (unverified)
    await this.addEmail(personId, {
      email: data.email.toLowerCase(),
      emailType: 'primary',
      order: 0,
      verified: false, // Will be verified via token
      sesSubscribed: false,
      sesStatus: 'active',
    })

    return record
  }

  /**
   * Link a legacy USER# record to a PersonRecord
   * Used during migration to maintain backwards compatibility
   */
  async linkLegacyUser(personId: string, userId: string): Promise<PersonRecord> {
    return this.updatePerson(personId, { userId })
  }

  /**
   * Update password for credentials user
   */
  async updatePassword(personId: string, hashedPassword: string): Promise<PersonRecord> {
    return this.updatePerson(personId, { hashedPassword })
  }

  /**
   * Mark email as verified
   */
  async markEmailVerified(personId: string): Promise<PersonRecord> {
    const now = new Date().toISOString()

    // Update person record
    const person = await this.updatePerson(personId, { emailVerified: now })

    // Also update the primary email record
    const emails = await this.getEmails(personId)
    const primaryEmail = emails.find(e => e.emailType === 'primary')
    if (primaryEmail) {
      // Cast to any since we're updating PersonEmailRecord, not PersonRecord
      await this.update(
        primaryEmail.pkey,
        primaryEmail.skey,
        { verified: true } as unknown as Partial<PersonRecord>
      )
    }

    return person
  }

  /**
   * Check if email is already registered (any provider)
   * Used during registration to prevent duplicates
   */
  async emailExists(email: string): Promise<boolean> {
    const person = await this.getByEmail(email)
    return person !== null
  }

  /**
   * Verify credentials (email + password)
   * Returns PersonAuthData if valid, null otherwise
   * Note: Requires bcrypt/argon2 password verification in the calling code
   */
  async getCredentialsForVerification(email: string): Promise<{
    personId: string
    hashedPassword: string | undefined
    emailVerified: string | undefined
    role: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest' | 'deceased' | undefined
    displayName: string
  } | null> {
    const person = await this.getByEmail(email)
    if (!person) return null
    if (person.provider !== 'credentials') return null

    return {
      personId: person.personId,
      hashedPassword: person.hashedPassword,
      emailVerified: person.emailVerified,
      role: person.role,
      displayName: person.displayName,
    }
  }

  /**
   * Update OAuth profile (picture, name changes from Google)
   */
  async updateFromOAuth(personId: string, profile: GoogleOAuthProfile): Promise<PersonRecord> {
    const updates: Partial<PersonRecord> = {
      googleId: profile.id,
    }

    if (profile.picture) {
      updates.image = profile.picture
    }

    // Only update name if it changed
    if (profile.given_name || profile.family_name) {
      const person = await this.getById(personId)
      if (person) {
        const newFirstName = profile.given_name || person.firstName
        const newLastName = profile.family_name || person.lastName
        if (newFirstName !== person.firstName || newLastName !== person.lastName) {
          updates.firstName = newFirstName
          updates.lastName = newLastName
          updates.displayName = `${newFirstName} ${newLastName}`.trim()
        }
      }
    }

    return this.updatePerson(personId, updates)
  }
}

// Export singleton instance
export const personRepository = new PersonRepository()
