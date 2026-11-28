/**
 * @deprecated This file contains legacy USER# record management.
 *
 * Migration to Unified People System:
 * - createCredentialsUser -> personRepository.createFromCredentials
 * - findCredentialsUserByEmail -> personRepository.getByEmail (uses GSI1)
 * - findAnyUserByEmail -> personRepository.emailExists (uses GSI1, no scan)
 * - verifyCredentialsUser -> personRepository.getCredentialsForVerification
 * - createEmailVerificationToken -> tokenRepository.createEmailVerification
 * - verifyEmailToken -> tokenRepository.verifyAndConsume + personRepository.markEmailVerified
 * - createPasswordResetToken -> tokenRepository.createPasswordReset
 * - validatePasswordResetToken -> tokenRepository.verify
 * - resetPassword -> tokenRepository.verifyAndConsume + personRepository.updatePassword
 * - createInvitationCode -> tokenRepository.createInvitation
 * - validateInvitationCode -> tokenRepository.verify
 *
 * Set UNIFIED_PEOPLE_AUTH=true in environment to use the new system.
 * This file will be removed once all users are migrated to PersonRecords.
 */
import { DynamoDBDocument } from '@aws-sdk/lib-dynamodb'
import { DynamoDB } from '@aws-sdk/client-dynamodb'
import { randomUUID } from 'crypto'
import { getAwsDbConfig } from '../email/sesClient'
import { hashPassword, verifyPassword } from '../password'
import { generateSecureToken, generateInvitationCode, isTokenExpired } from '../tokens'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { TABLE_NAMES } from '@my/app/provider/dynamodb/table-names'

const dbClientConfig = getAwsDbConfig()
const client = DynamoDBDocument.from(new DynamoDB(dbClientConfig), {
  marshallOptions: {
    convertEmptyValues: true,
    removeUndefinedValues: true,
    convertClassInstanceToMap: true,
  },
})

const TABLE_NAME = TABLE_NAMES.admin

export interface CredentialsUser {
  id: string
  email: string
  hashedPassword: string
  name: string
  firstName: string
  lastName: string
  ecclesia: string
  role: string
  emailVerified?: Date
  provider: 'credentials'
  createdAt: Date
}

export interface InvitationCode {
  code: string
  firstName: string
  lastName: string
  ecclesia: string
  role: string
  createdBy: string
  createdAt: Date
  expiresAt: Date
  used: boolean
  usedBy?: string
  usedAt?: Date
}

export interface VerificationToken {
  token: string
  email: string
  type: 'email_verification' | 'password_reset'
  createdAt: Date
  expiresAt: Date
}

export async function createCredentialsUser(data: {
  email: string
  password: string
  firstName: string
  lastName: string
  ecclesia: string
  role?: string
  invitationCode?: string
}): Promise<CredentialsUser> {
  // CRITICAL: Normalize email to lowercase for consistent lookups
  // DynamoDB GSI queries are case-sensitive, so we must store and query with lowercase
  const normalizedEmail = data.email.toLowerCase().trim()

  // Check if ANY user already exists with this email (any provider)
  const existingAnyUser = await findAnyUserByEmail(normalizedEmail)
  if (existingAnyUser) {
    throw new Error('User with this email already exists. Please sign in with your existing account or use a different email.')
  }

  // Check if credentials user specifically exists
  const existingUser = await findCredentialsUserByEmail(normalizedEmail)
  if (existingUser) {
    throw new Error('User with this email already exists')
  }

  const userId = randomUUID()
  const hashedPassword = await hashPassword(data.password)
  const now = new Date()

  const user: CredentialsUser = {
    id: userId,
    email: normalizedEmail, // Store normalized email
    hashedPassword,
    name: `${data.firstName} ${data.lastName}`,
    firstName: data.firstName,
    lastName: data.lastName,
    ecclesia: data.ecclesia,
    role: data.role || ROLES.GUEST,
    provider: 'credentials',
    createdAt: now,
  }

  // Store user in DynamoDB with condition to prevent duplicates
  // GSI1 uses normalized (lowercase) email for consistent lookups
  await client.put({
    TableName: TABLE_NAME,
    Item: {
      pkey: `USER#${userId}`,
      skey: `USER#${userId}`,
      gsi1pk: `USER#${normalizedEmail}`,
      gsi1sk: `USER#${normalizedEmail}`,
      type: 'USER',
      ...user,
    },
    ConditionExpression: 'attribute_not_exists(pkey)',
  })

  // Mark invitation code as used if provided
  if (data.invitationCode) {
    await markInvitationCodeAsUsed(data.invitationCode, userId)
  }

  return user
}

export async function findCredentialsUserByEmail(email: string): Promise<CredentialsUser | null> {
  // CRITICAL: Normalize email to lowercase for consistent lookups
  const normalizedEmail = email.toLowerCase().trim()

  try {
    const result = await client.query({
      TableName: TABLE_NAME,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :pk',
      ExpressionAttributeValues: {
        ':pk': `USER#${normalizedEmail}`,
      },
    })

    if (result.Items && result.Items.length > 0) {
      // Look through all items to find the credentials user
      for (const item of result.Items) {
        if (item.provider === 'credentials') {
          return item as CredentialsUser
        }
      }
    }
    return null
  } catch (error) {
    console.error('Error finding credentials user:', error)
    return null
  }
}

/**
 * Every legacy credentials record for an address. The legacy store can hold
 * more than one (duplicates), which is why a reset could update one record
 * while sign-in read another. Used only as the fallback in
 * `utils/password-signin.ts` when the PersonRecord has no password yet.
 */
export async function findCredentialsUsersByEmail(email: string): Promise<CredentialsUser[]> {
  const normalizedEmail = email.toLowerCase().trim()
  try {
    const result = await client.query({
      TableName: TABLE_NAME,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :pk',
      ExpressionAttributeValues: { ':pk': `USER#${normalizedEmail}` },
    })
    return ((result.Items || []) as CredentialsUser[]).filter((item) => item.provider === 'credentials')
  } catch (error) {
    console.error('Error finding credentials users:', error)
    return []
  }
}

/** Consume (delete) a password-reset token. */
export async function deletePasswordResetToken(token: string): Promise<void> {
  await client.delete({
    TableName: TABLE_NAME,
    Key: { pkey: `RESET_TOKEN#${token}`, skey: `RESET_TOKEN#${token}` },
  })
}

/**
 * @deprecated This function uses full table SCAN which is inefficient.
 * Use personRepository.emailExists(email) instead for O(1) email existence check via GSI1.
 */
export async function findAnyUserByEmail(email: string): Promise<any | null> {
  // CRITICAL: Normalize email to lowercase for consistent lookups
  const normalizedEmail = email.toLowerCase().trim()

  try {
    // Use scan to find any user with this email (regardless of provider)
    // Note: This scan checks both normalized and original case for backward compatibility
    const result = await client.scan({
      TableName: TABLE_NAME,
      FilterExpression: '(email = :email OR email = :normalizedEmail) AND #type = :userType',
      ExpressionAttributeValues: {
        ':email': email, // Original case (for legacy records)
        ':normalizedEmail': normalizedEmail, // Normalized case (for new records)
        ':userType': 'USER'
      },
      ExpressionAttributeNames: {
        '#type': 'type'
      }
    })

    if (result.Items && result.Items.length > 0) {
      console.log('🔍 Found existing user with email:', normalizedEmail, 'provider:', result.Items[0].provider)
      return result.Items[0]
    }
    return null
  } catch (error) {
    console.error('Error finding any user by email:', error)
    return null
  }
}

export async function verifyCredentialsUser(email: string, password: string): Promise<CredentialsUser | null> {
  // CRITICAL: Normalize email to lowercase for consistent lookups
  const normalizedEmail = email.toLowerCase().trim()
  console.log('verifyCredentialsUser: Attempting sign-in for:', normalizedEmail)

  const user = await findCredentialsUserByEmail(normalizedEmail)
  if (!user) {
    console.log('verifyCredentialsUser: No user found for email:', email)
    return null
  }

  console.log('verifyCredentialsUser: User found, checking password...')
  
  const isValid = await verifyPassword(password, user.hashedPassword)
  if (!isValid) {
    console.log('verifyCredentialsUser: Invalid password for:', email)
    return null
  }

  console.log('verifyCredentialsUser: Password valid, checking email verification...')
  console.log('verifyCredentialsUser: emailVerified value:', user.emailVerified, typeof user.emailVerified)
  
  // Check if email is verified - handle various data types
  const isEmailVerified = user.emailVerified && (
    user.emailVerified instanceof Date || 
    typeof user.emailVerified === 'string' ||
    typeof user.emailVerified === 'number'
  )
  
  if (!isEmailVerified) {
    console.log('verifyCredentialsUser: Email not verified for:', email, 'emailVerified:', user.emailVerified)
    return null
  }

  console.log('verifyCredentialsUser: User verified successfully for:', email)
  return user
}

export async function createEmailVerificationToken(email: string): Promise<string> {
  // CRITICAL: Normalize email to lowercase for consistent lookups
  const normalizedEmail = email.toLowerCase().trim()
  const token = generateSecureToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) // 7 days

  await client.put({
    TableName: TABLE_NAME,
    Item: {
      pkey: `VERIFY_TOKEN#${token}`,
      skey: `VERIFY_TOKEN#${token}`,
      type: 'VERIFICATION_TOKEN',
      token,
      email: normalizedEmail, // Store normalized email
      tokenType: 'email_verification',
      createdAt: now,
      expiresAt,
    },
  })

  return token
}

export async function verifyEmailToken(token: string): Promise<{ email: string } | null> {
  try {
    const result = await client.get({
      TableName: TABLE_NAME,
      Key: {
        pkey: `VERIFY_TOKEN#${token}`,
        skey: `VERIFY_TOKEN#${token}`,
      },
    })

    if (!result.Item) return null

    const tokenData = result.Item as VerificationToken & { tokenType: string }
    
    // Check if token is expired
    if (isTokenExpired(tokenData.createdAt)) {
      return null
    }

    // Check if it's the right type
    if (tokenData.tokenType !== 'email_verification') {
      return null
    }

    // First, get the user ID from the email
    // Email should already be normalized when token was created, but normalize again to be safe
    const normalizedEmail = tokenData.email.toLowerCase().trim()
    const userResult = await client.query({
      TableName: TABLE_NAME,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :pk',
      ExpressionAttributeValues: {
        ':pk': `USER#${normalizedEmail}`,
      },
    })

    if (userResult.Items && userResult.Items.length > 0) {
      const userId = userResult.Items[0].id
      console.log('verifyEmailToken: Marking user as verified:', userId, 'for email:', normalizedEmail)
      
      // Mark user as verified using the primary key
      // IMPORTANT: Store as ISO string, not Date object, because DynamoDB marshalling
      // with convertClassInstanceToMap:true converts Date to {} (empty object)
      await client.update({
        TableName: TABLE_NAME,
        Key: {
          pkey: `USER#${userId}`,
          skey: `USER#${userId}`,
        },
        UpdateExpression: 'SET emailVerified = :now',
        ExpressionAttributeValues: {
          ':now': new Date().toISOString(),
        },
      })
      
      console.log('verifyEmailToken: User marked as verified successfully')
    } else {
      console.log('verifyEmailToken: No user found for email:', tokenData.email)
    }

    // Delete the verification token
    await client.delete({
      TableName: TABLE_NAME,
      Key: {
        pkey: `VERIFY_TOKEN#${token}`,
        skey: `VERIFY_TOKEN#${token}`,
      },
    })

    return { email: tokenData.email }
  } catch (error) {
    console.error('Error verifying email token:', error)
    return null
  }
}

export async function createInvitationCode(data: {
  firstName: string
  lastName: string
  ecclesia: string
  role: string
  createdBy: string
}): Promise<string> {
  const code = generateInvitationCode()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) // 7 days

  await client.put({
    TableName: TABLE_NAME,
    Item: {
      pkey: `INVITE_CODE#${code}`,
      skey: `INVITE_CODE#${code}`,
      type: 'INVITATION_CODE',
      code,
      firstName: data.firstName,
      lastName: data.lastName,
      ecclesia: data.ecclesia,
      role: data.role,
      createdBy: data.createdBy,
      createdAt: now,
      expiresAt,
      used: false,
    },
  })

  return code
}

export async function validateInvitationCode(code: string): Promise<InvitationCode | null> {
  try {
    const result = await client.get({
      TableName: TABLE_NAME,
      Key: {
        pkey: `INVITE_CODE#${code}`,
        skey: `INVITE_CODE#${code}`,
      },
    })

    if (!result.Item) return null

    const inviteData = result.Item as InvitationCode

    // Check if code is expired
    if (isTokenExpired(inviteData.createdAt)) {
      return null
    }

    // Check if code is already used
    if (inviteData.used) {
      return null
    }

    return inviteData
  } catch (error) {
    console.error('Error validating invitation code:', error)
    return null
  }
}

export async function markInvitationCodeAsUsed(code: string, userId: string): Promise<void> {
  await client.update({
    TableName: TABLE_NAME,
    Key: {
      pkey: `INVITE_CODE#${code}`,
      skey: `INVITE_CODE#${code}`,
    },
    UpdateExpression: 'SET used = :used, usedBy = :userId, usedAt = :now',
    ExpressionAttributeValues: {
      ':used': true,
      ':userId': userId,
      ':now': new Date(),
    },
  })
}

export async function createPasswordResetToken(email: string): Promise<string> {
  // CRITICAL: Normalize email to lowercase for consistent lookups
  const normalizedEmail = email.toLowerCase().trim()
  const token = generateSecureToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) // 7 days

  await client.put({
    TableName: TABLE_NAME,
    Item: {
      pkey: `RESET_TOKEN#${token}`,
      skey: `RESET_TOKEN#${token}`,
      type: 'PASSWORD_RESET_TOKEN',
      token,
      email: normalizedEmail, // Store normalized email
      tokenType: 'password_reset',
      createdAt: now,
      expiresAt,
    },
  })

  return token
}

export async function validatePasswordResetToken(token: string): Promise<{ email: string } | null> {
  try {
    const result = await client.get({
      TableName: TABLE_NAME,
      Key: {
        pkey: `RESET_TOKEN#${token}`,
        skey: `RESET_TOKEN#${token}`,
      },
    })

    if (!result.Item) {
      return null
    }

    const tokenData = result.Item as VerificationToken & { tokenType: string }
    
    // Check if token is expired
    if (isTokenExpired(tokenData.createdAt)) {
      return null
    }

    // Check if it's the right type
    if (tokenData.tokenType !== 'password_reset') {
      return null
    }

    return { email: tokenData.email }
  } catch (error) {
    console.error('Error validating password reset token:', error)
    return null
  }
}

export async function resetPassword(token: string, newPassword: string): Promise<boolean> {
  try {
    const tokenData = await validatePasswordResetToken(token)
    if (!tokenData) return false

    const hashedPassword = await hashPassword(newPassword)

    // First, get the user ID from the email
    // Email should already be normalized when token was created, but normalize again to be safe
    const normalizedEmail = tokenData.email.toLowerCase().trim()
    const userResult = await client.query({
      TableName: TABLE_NAME,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :pk',
      ExpressionAttributeValues: {
        ':pk': `USER#${normalizedEmail}`,
      },
    })

    if (!userResult.Items || userResult.Items.length === 0) {
      return false
    }

    const userId = userResult.Items[0].id

    // Update user password using the primary key
    await client.update({
      TableName: TABLE_NAME,
      Key: {
        pkey: `USER#${userId}`,
        skey: `USER#${userId}`,
      },
      UpdateExpression: 'SET hashedPassword = :password',
      ExpressionAttributeValues: {
        ':password': hashedPassword,
      },
    })

    // Delete the reset token
    await client.delete({
      TableName: TABLE_NAME,
      Key: {
        pkey: `RESET_TOKEN#${token}`,
        skey: `RESET_TOKEN#${token}`,
      },
    })

    return true
  } catch (error) {
    console.error('Error resetting password:', error)
    return false
  }
}