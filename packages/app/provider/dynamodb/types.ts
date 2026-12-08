import type {
  BibleClassType,
  CycType,
  MemorialServiceType,
  ProgramTypeKeys,
  ProgramTypes,
  SundaySchoolType,
} from '@my/app/types'

/** Who last wrote a schedule cell, and its version (bumped by every write). */
export interface CellMeta {
  v: number
  by: string
  byName?: string
  at: string
}

// Base record interface
export interface BaseRecord {
  lastUpdated: string
  version: number
}

// Contact information structure
export interface ContactInfo {
  phone?: string
  address?: string
  emergencyContact?: string
  notes?: string
}

// ===== TABLE 1: tee-admin (EXISTING - Enhanced) =====

// Directory Record - Added to existing tee-admin table
export interface DirectoryRecord extends BaseRecord {
  PK: string // 'USER#{email}' - matches existing user pattern
  SK: string // 'DIRECTORY#{sheetId}' - new record type
  GSI1PK: string // 'ECCLESIA#{ecclesia}' - for ecclesia member queries
  GSI1SK: string // '{lastName}#{firstName}' - for name-based sorting
  email: string // Unique identifier linking to user profiles
  firstName: string
  lastName: string
  ecclesia: string // Name of the specific Christadelphian Church
  contactInfo: ContactInfo
  sheetId: string // Which sheet this directory record came from
}

// Member data combined from profile and directory
export interface MemberData {
  email: string
  firstName: string
  lastName: string
  ecclesia: string
  role?: string // From profile record
  contactInfo?: ContactInfo // From directory record
  profileExists: boolean
  directoryExists: boolean
}

// ===== TABLE 2: tee-schedules (NEW) =====

// Unified Schedule/Event Record - All time-based data
export interface ScheduleRecord extends BaseRecord {
  PK: string // 'SCHEDULE#{date}' OR 'EVENT#{eventId}'
  SK: string // '{ecclesia}#{type}#{time}' OR 'DETAILS'
  GSI1PK?: string // 'ECCLESIA#{ecclesia}' - Optional for backward compatibility
  GSI1SK?: string // '{date}#{type}#{time}' - for ecclesia + date range queries
  GSI2PK?: string // 'TYPE#{type}' OR 'DATE#{date}' - Optional for backward compatibility
  GSI2SK?: string // '{date}#{time}' OR '{type}'

  // Common fields
  ecclesia: string
  date: string // ISO 8601 format (YYYY-MM-DD) - used for queries and sorting
  type: 'memorial' | 'sundaySchool' | 'bibleClass' | 'cyc' | 'event'

  // Timezone-aware datetime fields (Phase 2: Timezone Support)
  dateTime?: string       // Full ISO datetime in UTC: "2026-02-01T16:00:00.000Z" (11am Toronto = 4pm UTC)
  sourceTimezone?: string // IANA timezone: "America/Toronto" - the timezone where the event occurs
  
  // Schedule-specific fields (for memorial, sundaySchool, etc.)
  data?: MemorialServiceType | SundaySchoolType | BibleClassType | CycType // Changed from scheduleData for consistency
  sheetId?: string // Source sheet for schedule data
  // Schedule editor (docs/NATIVE_SCHEDULE_EDITOR.md §5, §8). Only on NATIVE rows
  // edited in TEE Admin: the person / ecclesia id behind a cell, and who changed
  // each cell last (its `v` is the cell's version for conflict checks).
  roleFieldRefs?: Record<string, string>
  cellMeta?: Record<string, CellMeta>
  sheetType?: 'memorial' | 'bibleClass' | 'sundaySchool' | 'cyc' // For schedule records
  
  // Event-specific fields (for standalone events)
  eventId?: string
  title?: string
  time?: string
  description?: string
  details?: string // JSON string for complex Event data - changed from Record for Events
  
  // Enhanced fields for Events
  status?: string // EventStatus as string
  published?: boolean
  featured?: boolean
  createdBy?: string
  createdAt?: string // ISO string
  updatedAt?: string // ISO string
  publishDate?: string // ISO string
  hostingEcclesia?: string // Name of hosting ecclesia for Events
  
  // Search and metadata fields
  searchableContent?: string // Flattened text content for search
  tags?: string[] // Event tags for categorization
}

// Event data structure for new events
export interface EventData {
  title: string
  time: string
  description: string
  details: Record<string, string | string[]>
}

// Enhanced Event data structure for comprehensive events
export interface EventRecord extends BaseRecord {
  // DynamoDB keys
  PK: string // 'EVENT#{eventId}'
  SK: string // 'DETAILS'
  GSI1PK: string // 'ECCLESIA#{hostingEcclesiaName}' for filtering by ecclesia
  GSI1SK: string // '{date}#{type}#{time}' for date range queries
  GSI2PK: string // 'TYPE#{eventType}' or 'DATE#{date}' for type/date filtering  
  GSI2SK: string // '{date}#{time}' or '{type}' 
  
  // Basic event metadata for queries and filtering
  eventId: string
  title: string
  type: string // EventType as string for DynamoDB storage
  status: string // EventStatus as string
  published: boolean
  featured?: boolean
  date: string // Primary event date in ISO format
  time?: string // Event time (HH:MM)
  
  // Hosting organization for GSI queries
  hostingEcclesia?: string // Name of hosting ecclesia
  ecclesia: string // For compatibility with existing GSI patterns
  
  // Creator and timestamps
  createdBy: string
  createdAt: string // ISO string
  updatedAt: string // ISO string
  publishDate?: string // ISO string
  
  // Rich event data stored as JSON objects
  eventData: string // Serialized Event object (all the complex nested data)
  
  // Search and metadata fields (for future Elasticsearch integration)
  searchableContent?: string // Flattened text content for search
  tags?: string[] // Event tags for categorization
  
  // Legacy compatibility fields
  description?: string
  details?: Record<string, string | string[]>
}

// Sync Status Table - Track webhook processing and sync state
export interface SyncStatusRecord extends BaseRecord {
  PK: string // 'SYNC_STATUS#{sheetId}'
  SK: string // 'STATUS'
  sheetId: string
  sheetType: 'schedule' | 'directory' | 'events'
  lastSyncedAt: string
  lastWebhookAt: string
  syncVersion: string // Checksum or version of the sheet data
  syncStatus: 'pending' | 'in_progress' | 'completed' | 'failed'
  errorMessage?: string
}

// User Preferences Record - Store user timezone and display preferences
export interface UserPreferencesRecord extends BaseRecord {
  PK: string // 'USER#{email}'
  SK: string // 'PREFERENCES'
  email: string
  timezone?: string           // IANA timezone: "America/Vancouver"
  useAutoTimezone?: boolean   // Detect from browser
  dateFormat?: 'long' | 'short' // "Sunday, February 1, 2026" vs "Feb 1, 2026"
  timeFormat?: '12h' | '24h'   // "7:30 PM" vs "19:30"
}

// Query result types
export type ScheduleQueryResult = {
  items: ScheduleRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export type DirectoryQueryResult = {
  items: DirectoryRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export type EventQueryResult = {
  items: EventRecord[]
  lastEvaluatedKey?: Record<string, any>
}

// Migration and batch operation types
export interface MigrationResult {
  totalSheets: number
  successfulSheets: number
  failedSheets: number
  results: SheetMigrationResult[]
  errors: string[]
}

export interface SheetMigrationResult {
  sheetId: string
  sheetType: 'schedule' | 'directory' | 'events' | 'unknown'
  recordsProcessed: number
  recordsSuccessful: number
  recordsFailed: number
  errors: string[]
  executionTime: number
}

// Batch operation types
export interface BatchWriteResult {
  successful: number
  failed: number
  errors: string[]
  unprocessedItems?: Record<string, any>[]
}

// Query parameters for common access patterns
export interface EcclesiaDateRangeQuery {
  ecclesia: string
  startDate: string
  endDate: string
  limit?: number
  lastEvaluatedKey?: Record<string, any>
}

export interface DateRangeQuery {
  startDate: string
  endDate: string
  limit?: number
  lastEvaluatedKey?: Record<string, any>
}

// Type guards
export function isScheduleRecord(record: any): record is ScheduleRecord {
  return record && record.PK && record.PK.startsWith('SCHEDULE#')
}

export function isDirectoryRecord(record: any): record is DirectoryRecord {
  return record && record.PK && record.PK.startsWith('DIRECTORY#')
}

export function isEventRecord(record: any): record is EventRecord {
  return record && record.PK && record.PK.startsWith('EVENT#')
}

export function isSyncStatusRecord(record: any): record is SyncStatusRecord {
  return record && record.PK && record.PK.startsWith('SYNC_STATUS#')
}

// ===== FAMILY/COMMUNITY CONTACT SYSTEM =====

// Visibility levels for privacy controls
export type VisibilityLevel =
  | 'authenticated'           // Anyone logged in can see
  | 'ecclesia_and_connections' // Same ecclesia OR people I've connected with
  | 'connections_only'        // Only people I've explicitly connected with
  | 'private'                 // Hidden - only "request callback" available

// Relationship types for family connections
export type RelationshipType =
  | 'spouse'
  | 'parent'
  | 'child'
  | 'sibling'
  | 'grandparent'
  | 'grandchild'
  | 'extended_family'
  | 'household_member'

// Relationship Records (bidirectional family links), keyed by PERSON, never by
// email: an email can change or be shared by a household, a personId cannot.
// pkey: PERSON#{sourcePersonId}, skey: REL#{targetPersonId}#{type}
// Both directions are written together (the inverse carries the inverse type).
export interface RelationshipRecord {
  pkey: string    // 'PERSON#{sourcePersonId}'
  skey: string    // 'REL#{targetPersonId}#{type}'
  type: 'RELATIONSHIP'
  sourcePersonId: string
  targetPersonId: string
  relationshipType: RelationshipType
  status: 'active' | 'pending' | 'removed'
  createdAt: string
  lastUpdated: string
  version: number
}

// Address types
export type AddressType = 'home' | 'residence' | 'work' | 'mailing' | 'other'

// Address Records (multiple per user)
export interface AddressRecord extends BaseRecord {
  PK: string      // 'USER#{email}'
  SK: string      // 'ADDRESS#{addressId}'
  addressId: string
  type: AddressType
  isPrimary: boolean
  label?: string
  street1: string
  street2?: string
  city: string
  province: string
  postalCode: string
  country: string
  isHousehold: boolean  // Shared with family
  householdId?: string
}

// Phone types
export type PhoneType = 'mobile' | 'home' | 'work' | 'other'

// Phone Records (personal vs household)
export interface PhoneRecord extends BaseRecord {
  PK: string      // 'USER#{email}'
  SK: string      // 'PHONE#{phoneId}'
  phoneId: string
  type: PhoneType
  number: string  // 10 digits only
  isPrimary: boolean
  isHousehold: boolean
  order: number   // For sorting/ordering
}

// Email Record (additional emails beyond primary login)
export interface EmailRecord extends BaseRecord {
  PK: string      // 'USER#{primaryEmail}'
  SK: string      // 'EMAIL#{emailId}'
  emailId: string
  email: string
  verified: boolean
  verificationToken?: string
  verificationTokenExpiry?: string
  verificationSentAt?: string
  subscribed?: boolean  // SES subscription status
  order: number   // For sorting/ordering
  isPrimary?: boolean  // True if this is the login email
}

// Privacy Settings Record
export interface PrivacySettingsRecord extends BaseRecord {
  PK: string      // 'USER#{email}'
  SK: string      // 'PRIVACY_SETTINGS'

  // Visibility controls (per field)
  showName: VisibilityLevel       // Usually 'authenticated' or 'ecclesia_and_connections'
  showPhone: VisibilityLevel
  showAddress: VisibilityLevel
  showEmail: VisibilityLevel
  showFamily: VisibilityLevel     // Who can see family relationships

  // Contact preferences
  allowContactRequests: boolean   // Allow "call me back" requests
  allowConnectionRequests: boolean // Allow "connect" requests from other members
  preferredContactMethod: 'email' | 'phone' | 'either'
}

// Connection status
export type ConnectionStatus = 'active' | 'pending' | 'blocked'

// Connection Records (for "connections_only" visibility)
// Note: Connections are one-way (I can share MY info with you)
// Different from Relationships which are bidirectional family links
export interface ConnectionRecord extends BaseRecord {
  PK: string      // 'USER#{email}'
  SK: string      // 'CONNECTION#{targetEmail}'
  targetEmail: string
  status: ConnectionStatus
  createdAt: string
  initiatedBy?: string      // email of who sent the connection request
  connectionToken?: string  // OTP token value for email accept/decline
}

// Contact request types
export type ContactRequestType = 'phone' | 'email' | 'text'
export type ContactRequestStatus = 'pending' | 'viewed' | 'responded' | 'declined'
export type ContactRequestReason = 'personal' | 'ecclesial'

// Contact Request Records
export interface ContactRequestRecord extends BaseRecord {
  PK: string      // 'USER#{recipientEmail}'
  SK: string      // 'CONTACT_REQUEST#{requestId}'
  requestId: string
  requesterEmail: string
  recipientEmail: string
  requestType: ContactRequestType
  reason?: ContactRequestReason
  message?: string
  status: ContactRequestStatus
  createdAt: string
}

// Edit request field types
export type EditRequestField = 'email' | 'phone' | 'address' | 'name'
export type EditRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired'

// Edit Request Records - For suggesting edits to someone else's profile
export interface EditRequestRecord extends BaseRecord {
  PK: string      // 'USER#{targetEmail}' - the person whose data would change
  SK: string      // 'EDIT_REQUEST#{requestId}'
  requestId: string
  requesterEmail: string    // Who suggested the edit
  requesterName?: string    // Name of requester for email
  targetEmail: string       // Whose profile is being edited
  field: EditRequestField   // Which field is being changed
  currentValue?: string     // Current value (for reference)
  suggestedValue: string    // The proposed new value
  message?: string          // Optional note from requester
  status: EditRequestStatus
  approvalToken?: string    // Token for email-based approval
  tokenExpiry?: string      // When the approval token expires
  createdAt: string
  respondedAt?: string      // When owner approved/rejected
}

// Query result types for new record types
export type AddressQueryResult = {
  items: AddressRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export type PhoneQueryResult = {
  items: PhoneRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export type ConnectionQueryResult = {
  items: ConnectionRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export type ContactRequestQueryResult = {
  items: ContactRequestRecord[]
  lastEvaluatedKey?: Record<string, any>
}

// Type guards for new record types
export function isRelationshipRecord(record: any): record is RelationshipRecord {
  return !!record && record.pkey?.startsWith('PERSON#') && record.skey?.startsWith('REL#')
}

export function isAddressRecord(record: any): record is AddressRecord {
  return record && record.PK && record.SK && record.SK.startsWith('ADDRESS#')
}

export function isPhoneRecord(record: any): record is PhoneRecord {
  return record && record.PK && record.SK && record.SK.startsWith('PHONE#')
}

export function isPrivacySettingsRecord(record: any): record is PrivacySettingsRecord {
  return record && record.PK && record.SK === 'PRIVACY_SETTINGS'
}

export function isConnectionRecord(record: any): record is ConnectionRecord {
  return record && record.PK && record.SK && record.SK.startsWith('CONNECTION#')
}

export function isContactRequestRecord(record: any): record is ContactRequestRecord {
  return record && record.PK && record.SK && record.SK.startsWith('CONTACT_REQUEST#')
}

// ===== UNIFIED PEOPLE SYSTEM =====
// UUID-based person identity replacing email-based USER# records

// Member status in the ecclesia
export type MemberStatus = 'member' | 'visitor' | 'friend' | 'former' | 'draft'

// Person Record - Core identity with UUID
// PK: PERSON#{personId}, SK: PROFILE
export interface PersonRecord extends BaseRecord {
  pkey: string           // PERSON#{personId}
  skey: string           // PROFILE
  gsi1pk: string         // EMAIL#{primaryEmail} - for email lookups
  gsi1sk: string         // PERSON
  gsi2pk: string         // ECCLESIA#{ecclesia} - for directory browsing
  gsi2sk: string         // {lastName}#{firstName}#{personId} - for name sorting
  gsi3pk: string         // NAME#{lastName} - for name search
  gsi3sk: string         // {firstName}#{personId}

  personId: string       // UUID - stable identity
  primaryEmail: string
  firstName: string
  lastName: string
  displayName: string    // "{firstName} {lastName}"
  ecclesia: string
  memberStatus: MemberStatus

  // The name the person goes by when it differs from the legal name (e.g. a
  // schedule writes "Ben" for "Benjamin"). Either half may be set alone; ''
  // means not set. Used by the schedule-name matcher; displayName is unchanged.
  preferredFirstName?: string
  preferredLastName?: string

  // Inter-ecclesia communications
  isInterEcclesiaRep?: boolean  // Flag: receives inter-ecclesia emails for their ecclesia
  isRecordingBrother?: boolean  // Flag: primary contact (Recording Brother) for their ecclesia — CANONICAL source of truth

  // Recording Brother email preference (only when isRecordingBrother === true)
  rbEmailPreference?: 'personal' | 'ecclesia'  // Which email to use for inter-ecclesia
  rbEcclesiaEmail?: string                      // Ecclesia-specific RB email (only when preference is 'ecclesia')

  // Made-up test person for preview-build sign-in (#349). Lives only in the
  // staging database and behaves like any other person; the send guard never
  // emails its reserved .invalid address, and test sign-in refuses to sign in
  // as anyone who is not flagged. Seeded only by scripts/seed-test-personas.ts.
  isTestPersona?: boolean

  // Auth fields (unified from USER# records)
  userId?: string        // Links to existing USER#{email} auth record (for backwards compat)
  role?: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest' | 'deceased'
  provider?: 'google' | 'credentials'

  // Credentials auth (when provider === 'credentials')
  hashedPassword?: string
  emailVerified?: string  // ISO timestamp when email was verified

  // OAuth fields (when provider === 'google')
  googleId?: string       // Google user ID for account linking
  image?: string          // Profile picture URL from OAuth provider

  // Regional admin (only meaningful when role === 'admin')
  adminRegion?: string              // @deprecated — use managedRegions instead
  managedRegions?: string[]         // Regions this admin oversees (e.g., ['canada_east', 'caribbean'])

  // Provenance — set when a record is auto-created from an external source
  // rather than by a person (e.g. a visiting speaker harvested from the
  // memorial schedule). Lets an admin trace/undo machine-created records.
  source?: 'schedule-import' | 'mailing-list-backfill' | 'speaker-invitation' | 'schedule-editor'
  sourceRef?: string                // Free-form ref to the origin, e.g. "visiting-speakers:{sheetId}"
  createdByPersonId?: string        // The person who added this record (e.g. the speaker-invite inviter)

  // Recorded facts (docs/SPEAKER_INVITATIONS.md §9b). Unset (absent or null) =
  // unknown. NEVER inferred from names, role, roster history or anything else.
  // `baptized` is independent of `role` by design; it is read only by the
  // speaker picker (`isInvitableSpeaker`).
  gender?: 'male' | 'female' | null
  genderSetByPersonId?: string
  genderSetAt?: string
  baptized?: boolean | null
  baptismDate?: string | null       // YYYY-MM-DD, optional
  baptizedSetByPersonId?: string
  baptizedSetAt?: string
  honorific?: 'Mr' | 'Miss' | 'Mrs' | null  // only meaningful when baptized === false; audited with the baptized fields

  createdAt: string
}

// Person Email Record - Multiple emails per person
// PK: PERSON#{personId}, SK: EMAIL#{emailId}
export interface PersonEmailRecord extends BaseRecord {
  pkey: string           // PERSON#{personId}
  skey: string           // EMAIL#{emailId}
  gsi1pk: string         // EMAIL#{email} - for lookups by any email
  gsi1sk: string         // PERSON#{personId}

  emailId: string
  email: string
  emailType: 'primary' | 'secondary' | 'archived'
  order: number
  verified: boolean

  /**
   * Shared household address (#267): this person RECEIVES mail here (it may be
   * their primary/send address) but the address does not SIGN THEM IN — when an
   * address is held by several people, sign-in resolves to the holder whose row
   * is not excluded (see `chooseSignInHolder`). Stop-gap until the
   * "who's signing in?" chooser exists.
   */
  loginExcluded?: boolean

  // SES integration
  sesSubscribed: boolean
  sesStatus: 'active' | 'bounced' | 'complained' | 'unsubscribed'
  // `sesTopicPreferences` is retired (R5): list subscriptions live only in the
  // mailing-list registry (ListSubscriptionRecord). Old rows may still carry
  // the attribute until scripts/retire-ses-topic-fields.ts removes it.
  sesLastSynced?: string
}

// Person Address Record - Using personId instead of email
// PK: PERSON#{personId}, SK: ADDRESS#{addressId}
export interface PersonAddressRecord extends BaseRecord {
  pkey: string           // PERSON#{personId}
  skey: string           // ADDRESS#{addressId}
  addressId: string
  type: AddressType
  isPrimary: boolean
  label?: string
  street1: string
  street2?: string
  city: string
  province: string
  postalCode: string
  country: string
  isHousehold: boolean
  householdId?: string

  /**
   * Confirmation state. Absent or false ⇒ the value is PROPOSED but not yet
   * confirmed, and every viewer sees it flagged as such alongside the value it
   * would replace — so nobody drives to an address that may be wrong.
   *
   * Addresses and phones previously had no verification concept at all (only
   * emails did), so an edit overwrote the record silently and nothing anywhere
   * indicated a change had been made.
   */
  verified?: boolean
  /** Who proposed this value, and when — so "update pending" can say by whom. */
  proposedBy?: string
  proposedAt?: string
  /** Who confirmed it (Recording Brother, Rep, or admin), and when. */
  verifiedBy?: string
  verifiedAt?: string
  /**
   * The record this value would replace. Kept as a pointer rather than
   * overwriting, so both values stay visible until the change is confirmed.
   */
  supersedesId?: string
}

// Person Phone Record - Using personId instead of email
// PK: PERSON#{personId}, SK: PHONE#{phoneId}
export interface PersonPhoneRecord extends BaseRecord {
  pkey: string           // PERSON#{personId}
  skey: string           // PHONE#{phoneId}
  phoneId: string
  type: PhoneType
  number: string
  isPrimary: boolean
  isHousehold: boolean
  order: number

  /**
   * Confirmation state. Absent or false ⇒ the value is PROPOSED but not yet
   * confirmed, and every viewer sees it flagged as such alongside the value it
   * would replace — so nobody drives to an address that may be wrong.
   *
   * Addresses and phones previously had no verification concept at all (only
   * emails did), so an edit overwrote the record silently and nothing anywhere
   * indicated a change had been made.
   */
  verified?: boolean
  /** Who proposed this value, and when — so "update pending" can say by whom. */
  proposedBy?: string
  proposedAt?: string
  /** Who confirmed it (Recording Brother, Rep, or admin), and when. */
  verifiedBy?: string
  verifiedAt?: string
  /**
   * The record this value would replace. Kept as a pointer rather than
   * overwriting, so both values stay visible until the change is confirmed.
   */
  supersedesId?: string
}

/**
 * One person's confirmation that a proposed contact change is correct.
 *
 * Stored under the SUBJECT so every vote on a person's pending change is one
 * query — the progress badge is read on every profile view, so it must not cost
 * a scan. The voter is part of the key, which is also what makes voting twice
 * impossible rather than merely discouraged.
 */
export interface ContactVoteRecord extends BaseRecord {
  pkey: string           // PERSON#{subjectPersonId}
  skey: string           // CONTACT_VOTE#{contactType}#{contactId}#{voterPersonId}
  contactType: 'address' | 'phone' | 'email'
  contactId: string
  voterPersonId: string
  voterEmail: string
  voterEcclesia?: string
  voterRole?: string
  /** Weight AT THE TIME OF VOTING — see `contact-verification.ts`. */
  weight: number
  votedAt: string
}

// Privacy tiers for viewing data
export type PrivacyTier = 'self' | 'connected' | 'same_ecclesia' | 'authenticated' | 'private'

// Query result types for Person records
export type PersonQueryResult = {
  items: PersonRecord[]
  lastEvaluatedKey?: Record<string, any>
}

// ===== FEATURE FLAG SYSTEM =====

export interface FeatureFlagRecord extends BaseRecord {
  pkey: string           // FEATURE_FLAG#{flagName}
  skey: string           // CONFIG
  flagName: string
  description: string
  visibleTo: 'off' | 'owner' | 'admin' | 'everyone'
  users: string[]        // emails that can see this feature regardless of role
  createdAt: string
}

export function isFeatureFlagRecord(record: any): record is FeatureFlagRecord {
  return record && record.pkey && record.pkey.startsWith('FEATURE_FLAG#') && record.skey === 'CONFIG'
}

// Type guards for Person records
export function isPersonRecord(record: any): record is PersonRecord {
  return record && record.pkey && record.pkey.startsWith('PERSON#') && record.skey === 'PROFILE'
}

export function isPersonEmailRecord(record: any): record is PersonEmailRecord {
  return record && record.pkey && record.pkey.startsWith('PERSON#') && record.skey?.startsWith('EMAIL#')
}

export function isPersonAddressRecord(record: any): record is PersonAddressRecord {
  return record && record.pkey && record.pkey.startsWith('PERSON#') && record.skey?.startsWith('ADDRESS#')
}

export function isPersonPhoneRecord(record: any): record is PersonPhoneRecord {
  return record && record.pkey && record.pkey.startsWith('PERSON#') && record.skey?.startsWith('PHONE#')
}

// ===== TOKEN SYSTEM =====
// Unified token management for email verification, password reset, and invitations

export type TokenType = 'email_verification' | 'password_reset' | 'invitation' | 'otp' | 'email_change'

// Token Record - Stored under person, indexed by token value via GSI4
// PK: PERSON#{personId}, SK: TOKEN#{tokenType}#{tokenId}
// GSI4: gsi4pk = TOKEN#{tokenValue}, gsi4sk = {expiresAt}#{tokenType}
export interface TokenRecord extends BaseRecord {
  pkey: string           // PERSON#{personId}
  skey: string           // TOKEN#{tokenType}#{tokenId}
  gsi4pk: string         // TOKEN#{tokenValue} - for O(1) token lookup
  gsi4sk: string         // {expiresAt}#{tokenType} - for expiry queries
  gsi1pk?: string        // OTP only: OTP#{email} - newest live code by address
  gsi1sk?: string        // OTP only: {createdAt}

  tokenId: string        // UUID
  tokenValue: string     // The actual token string (for verification)
  tokenType: TokenType
  email: string          // Email associated with this token
  personId: string       // Person this token belongs to

  expiresAt: string      // ISO 8601 timestamp
  usedAt?: string        // When the token was consumed (null if unused)
  createdAt: string

  // Invitation-specific fields
  invitedBy?: string     // PersonId of who created the invitation
  invitedRole?: 'owner' | 'admin' | 'recorder' | 'rep' | 'member' | 'guest'

  // OTP-specific fields
  otpCode?: string       // 6-digit numeric code for manual entry
  attempts?: number      // Number of verification attempts made
  maxAttempts?: number   // Maximum allowed attempts (default 5)

  // Email-change-specific: the NEW address this code authorizes moving login to.
  newEmail?: string
}

export type TokenQueryResult = {
  items: TokenRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export function isTokenRecord(record: any): record is TokenRecord {
  return record && record.pkey && record.pkey.startsWith('PERSON#') && record.skey?.startsWith('TOKEN#')
}

// ===== DRAFT MEMBER SYSTEM =====
// Draft members require approval before becoming real PersonRecords

export type DraftStatus = 'pending' | 'approved' | 'rejected'

// Draft Member Record - Stored in tee-admin table
// PK: DRAFT#{ecclesia}, SK: MEMBER#{draftId}
// GSI1: DRAFT_STATUS#pending, {ecclesia}#{createdAt}
export interface DraftMemberRecord extends BaseRecord {
  pkey: string           // DRAFT#{ecclesia}
  skey: string           // MEMBER#{draftId}
  gsi1pk: string         // DRAFT_STATUS#pending (or approved/rejected)
  gsi1sk: string         // {ecclesia}#{createdAt}

  draftId: string
  firstName: string
  lastName: string
  email: string          // '' when the person has no email of their own
  phone?: string
  ecclesia: string
  status: DraftStatus
  createdBy: string      // email of submitter
  createdByName: string
  reviewedBy?: string    // email of reviewer
  reviewedAt?: string    // ISO timestamp
  reviewNote?: string
  createdAt: string
}

export function isDraftMemberRecord(record: any): record is DraftMemberRecord {
  return record && record.pkey && record.pkey.startsWith('DRAFT#') && record.skey?.startsWith('MEMBER#')
}

// ===== RB NOMINATION SYSTEM =====
// Recording Brother nominations require two seconds to confirm

export type RBNominationStatus = 'open' | 'confirmed' | 'accepted' | 'withdrawn'

export interface RBNominationSecond {
  email: string
  name: string
  at: string // ISO timestamp
}

// RB Nomination Record - Stored in tee-admin table
// PK: RB_NOM#{ecclesia}, SK: NOMINATION#{nominationId}
export interface RBNominationRecord extends BaseRecord {
  pkey: string           // RB_NOM#{ecclesia}
  skey: string           // NOMINATION#{nominationId}

  nominationId: string
  ecclesia: string
  nomineeEmail: string
  nomineeName: string
  nominatedBy: string    // email of nominator
  nominatedByName: string
  seconds: RBNominationSecond[]
  secondsNeeded: number  // default 2
  status: RBNominationStatus
  emailPreference?: 'personal' | 'ecclesia'  // Which email to use for inter-ecclesia
  rbEcclesiaEmail?: string                    // Ecclesia-specific RB email (only when preference is 'ecclesia')
  directSet?: boolean                         // True when set directly by admin (bypasses nomination)
  confirmationSentAt?: string                 // ISO timestamp when confirmation email was last sent
  createdAt: string
}

export function isRBNominationRecord(record: any): record is RBNominationRecord {
  return record && record.pkey && record.pkey.startsWith('RB_NOM#') && record.skey?.startsWith('NOMINATION#')
}

// ===== ECCLESIA SUBSCRIPTION SYSTEM =====
// Allows ecclesias to subscribe to each other's events for cross-ecclesia feeds

export type NotificationPreference = 'all' | 'major' | 'none'

// Subscription Record - Stored in tee-admin table
// PK: SUBSCRIPTION#{subscriberEcclesia}, SK: {publisherEcclesia}
export interface SubscriptionRecord extends BaseRecord {
  pkey: string              // SUBSCRIPTION#{subscriberEcclesia}
  skey: string              // {publisherEcclesia}
  subscriberEcclesia: string
  publisherEcclesia: string
  subscribedBy: string      // email of person who created subscription
  notificationPref: NotificationPreference
  createdAt: string
}

export function isSubscriptionRecord(record: any): record is SubscriptionRecord {
  return record && record.pkey && record.pkey.startsWith('SUBSCRIPTION#')
}

// ===== IN-APP NOTIFICATION SYSTEM =====

export type NotificationType =
  | 'event_shared'
  | 'contact_request'
  | 'edit_request'
  | 'rb_nomination'
  | 'speaker_invite'
  | 'system'

export type NotificationStatus = 'unread' | 'read'

// Notification Record - Stored in tee-admin table
// pkey: NOTIFICATIONS#{personId}, skey: NOTIFICATION#{notificationId}
// Notifications belong to the PERSON, never an email address (owner, 2026-12-01).
export interface NotificationRecord extends BaseRecord {
  pkey: string              // NOTIFICATIONS#{personId}
  skey: string              // NOTIFICATION#{notificationId}
  notificationId: string    // {Date.now()}-{random7}
  recipientPersonId: string
  type: NotificationType
  status: NotificationStatus
  title: string
  body: string
  actionUrl?: string        // Relative path to navigate to (e.g., /events/evt-123)
  sourceId?: string         // Originating record ID
  sourceType?: string       // 'event', 'contact_request', etc.
  senderEmail?: string      // Who triggered this
  createdAt: string         // ISO 8601
  readAt?: string           // ISO 8601, set when marked read
  ttl: number               // Unix epoch seconds (createdAt + 30 days) — DynamoDB auto-deletes
}

export type NotificationQueryResult = {
  items: NotificationRecord[]
  lastEvaluatedKey?: Record<string, any>
}

export function isNotificationRecord(record: any): record is NotificationRecord {
  return record && record.pkey && record.pkey.startsWith('NOTIFICATIONS#') && record.skey?.startsWith('NOTIFICATION#')
}

// ===== ORGANIZATION SYSTEM =====
// Cross-ecclesia groups (fraternal gatherings, Bible schools, charities, youth groups)
// composed of members from multiple ecclesias. Organizations can publish events
// and ecclesias can subscribe to them using the existing subscription model.

export type OrganizationType = 'fraternal_gathering' | 'bible_school' | 'charity' | 'youth_group' | 'other'

// Organization Record - Stored in tee-admin table
// pkey: ORGANIZATION#{country}|{province}, skey: {city}#{name}
// GSI1: gsi1pk: ORGANIZATION#{name}, gsi1sk: {country}|{province}|{city}
export interface OrganizationRecord extends BaseRecord {
  pkey: string                   // ORGANIZATION#{country}|{province}
  skey: string                   // {city}#{name}
  gsi1pk: string                 // ORGANIZATION#{name}
  gsi1sk: string                 // {country}|{province}|{city}
  name: string
  type: OrganizationType
  description?: string
  country: string
  province: string
  city: string
  contactEmail?: string
  website?: string
  memberEcclesias: string[]      // Names of participating ecclesias
  externalLinks?: {
    newsletterUrl?: string
    youtube?: string
    facebook?: string
    otherLinks?: Array<{ label: string; url: string }>
  }
  logoUrl?: string
  timezone?: string
  latitude?: number
  longitude?: number
  createdAt: string
  lastUpdated: string
}

export function isOrganizationRecord(record: any): record is OrganizationRecord {
  return record && record.pkey && record.pkey.startsWith('ORGANIZATION#')
}

// ===== MAILING LIST REGISTRY (multi-tenant, in-house subscriptions) =====
// Mailing-list subscriptions live IN-HOUSE (R5), keyed only by listId. Sends
// name a listId and resolve recipients from the registry. SES topics are no
// longer per list: a send names one SAFETY-NET topic (see
// apps/next/utils/mailing-lists/safety-net.ts) as its final gate.

// Consent basis for a list.
//   reminders               — service/class reminders (self-serve)
//   newsletters             — periodicals / recaps (self-serve)
//   ecclesial_correspondence— inter-ecclesia correspondence (self-serve)
//   operational             — office/membership-conferred, NOT self-serve: a
//                             member/office holder receives it by virtue of role.
export type ConsentCategory =
  | 'reminders'
  | 'newsletters'
  | 'ecclesial_correspondence'
  | 'operational'

// The scope a list is offered at. Scope ladder: ecclesia → region → continent → global.
export type MailingListScope = 'ecclesia' | 'region' | 'continent' | 'global'

// A tenant is an ecclesia OR an organization (ADR-0001) — keyed by ownerType + ownerId.
export type MailingListOwnerType = 'ecclesia' | 'organization'

// Mailing List Record — a subscribable list owned by a tenant, offered at a scope.
// The owner is stored BY ID (the ecclesia's stable `ecclesiaId`, or the
// organization's slug id), never by name: a rename must not orphan a list. The
// display name ("Toronto East Newsletter") is DERIVED at read time from the
// owner's current name plus `name` — it is never stored.
// pkey: LIST#{listId}, skey: 'DETAILS'
// GSI1 (list by tenant): gsi1pk = TENANT#{ownerType}#{ownerId}, gsi1sk = {scope}#{name}
// GSI2 (list by scope):  gsi2pk = SCOPE#{scope}#{scopeValue},   gsi2sk = {ownerId}#{name}
// GSI4 (every list):     gsi4pk = MAILING_LISTS,                gsi4sk = {ownerType}#{ownerId}#{name}
export interface MailingListRecord extends BaseRecord {
  pkey: string           // LIST#{listId}
  skey: string           // 'DETAILS'
  gsi1pk: string         // TENANT#{ownerType}#{ownerId}
  gsi1sk: string         // {scope}#{name}
  gsi2pk: string         // SCOPE#{scope}#{scopeValue}
  gsi2sk: string         // {ownerId}#{name}
  gsi4pk?: string        // MAILING_LISTS
  gsi4sk?: string        // {ownerType}#{ownerId}#{name}

  listId: string         // uuid
  ownerType: MailingListOwnerType
  ownerId: string        // ecclesiaId (R3) or organization id
  scope: MailingListScope
  // ecclesia scope → an ecclesiaId; region → region key; continent → continent
  // key; global → ''.
  scopeValue: string
  category: ConsentCategory
  key: string            // slug (e.g. 'newsletter')
  name: string           // the list's own name, WITHOUT the owner ("Newsletter")
  description: string
  defaultOptIn: boolean
  status: 'active' | 'archived'
  // LEGACY bridge: set ONLY on the 7 migrated Toronto East lists. Read by a send
  // only while the SES safety-net topics are not yet switched on (a list not
  // cut over still sends from this topic, and a cut-over list still names it).
  // Deleted by scripts/retire-ses-topic-fields.ts after the switch.
  sesTopic?: string
  // Per-list cutover. true → sends resolve recipients from the registry
  // (LISTSUB#); absent/false on a bridged list → its SES topic. A list with no
  // sesTopic always sends from the registry. Ignored once the safety net is on.
  sendFromRegistry?: boolean
  createdAt: string
}

export function isMailingListRecord(record: any): record is MailingListRecord {
  return record && record.pkey && record.pkey.startsWith('LIST#') && record.skey === 'DETAILS'
}

// List Subscription Record — one person's opt-in/opt-out for one list, per email.
// Named ListSubscriptionRecord to avoid a name collision with the ecclesia-event
// SubscriptionRecord (PK 'SUBSCRIPTION#...') defined above.
// An opt-out is a status FLIP, never a delete — the row is kept for the audit trail.
// pkey: PERSON#{personId}, skey: SUB#{listId}#{emailId}
// GSI1 (send-path fan-out): gsi1pk = LISTSUB#{listId}, gsi1sk = {email}
export interface ListSubscriptionRecord extends BaseRecord {
  pkey: string           // PERSON#{personId}
  skey: string           // SUB#{listId}#{emailId}
  gsi1pk: string         // LISTSUB#{listId}
  gsi1sk: string         // {email}

  listId: string
  emailId: string
  email: string
  status: 'opt_in' | 'opt_out'
  source: 'self' | 'migration' | 'rb-assist' | 'default'
  basis: 'express' | 'implied' | 'migrated'
  subscribedAt: string
}

export function isListSubscriptionRecord(record: any): record is ListSubscriptionRecord {
  return (
    record &&
    record.pkey &&
    record.pkey.startsWith('PERSON#') &&
    record.skey?.startsWith('SUB#')
  )
}