import type { ReactNode } from 'react'
import { YStack, XStack, Text, Heading, Card, Paragraph, Button, LoadingState } from '@my/ui'
import { AlertTriangle, Info } from '@tamagui/lucide-icons'
import type { InviteContactView, ShortNotice } from './types'
import { formatDate } from './format'
import type { InviteIdentityState, InviteIdentitySlots } from './use-invite-identity'
import { Banner } from '../banner'
import { HeaderEcclesiaProvider } from '../../provider/ecclesia/header-ecclesia-context'

/**
 * The invite pages' frame: the site banner naming the INVITING ecclesia (not
 * the reader's own, which may be no one or someone else on a shared phone),
 * then a narrow centred column. `ecclesia` is null until the invitation loads;
 * the banner shows the brand's own title meanwhile.
 */
export function InvitePageColumn({
  children,
  ecclesia = null,
  pageTitle,
}: {
  children: ReactNode
  ecclesia?: string | null
  pageTitle?: string
}) {
  return (
    <YStack width="100%" paddingTop="$4" gap="$2">
      <HeaderEcclesiaProvider value={ecclesia}>
        <Banner pageTitle={pageTitle} />
      </HeaderEcclesiaProvider>
      <YStack width="100%" maxWidth={640} alignSelf="center" padding="$4" gap="$4">
        {children}
      </YStack>
    </YStack>
  )
}

/**
 * "Hello Brother {Surname}" and who the page is acting as, stated plainly:
 * "You're signed in as Brother {Surname}. Not you? Sign in again" (spec §6;
 * owner 2026-11-30: say who they ARE signed in as, never "you were someone
 * else"). The title follows the recorded gender (§9b).
 */
export function InviteIdentityHeader({
  title,
  who,
  onSignInAgain,
}: {
  title: string
  who: string
  onSignInAgain: () => void
}) {
  return (
    <YStack gap="$2">
      <Heading size="$8" testID="invite-heading">
        {title}
      </Heading>
      <XStack gap="$1" flexWrap="wrap" alignItems="baseline">
        <Text fontSize="$2" color="$colorSecondary" testID="invite-signed-in-as">
          {`You’re signed in as ${who}.`}
        </Text>
        <Text
          fontSize="$2"
          color="$colorSecondary"
          textDecorationLine="underline"
          cursor="pointer"
          role="link"
          testID="invite-sign-in-again"
          onPress={onSignInAgain}
          hoverStyle={{ color: '$color' }}
        >
          Not you? Sign in again
        </Text>
      </XStack>
    </YStack>
  )
}

export function Notice({
  tone,
  children,
  testID,
}: {
  tone: 'info' | 'warning' | 'error' | 'success'
  children: ReactNode
  testID?: string
}) {
  const palette = {
    info: { bg: '$blue2', border: '$blue6', fg: '$blue11' },
    warning: { bg: '$yellow2', border: '$yellow7', fg: '$yellow11' },
    error: { bg: '$red2', border: '$red6', fg: '$red11' },
    success: { bg: '$green2', border: '$green6', fg: '$green11' },
  }[tone]
  return (
    <Card padding="$3" backgroundColor={palette.bg} borderWidth={1} borderColor={palette.border} testID={testID}>
      <XStack gap="$2" alignItems="flex-start">
        {tone === 'info' || tone === 'success' ? (
          <Info size={16} color={palette.fg} />
        ) : (
          <AlertTriangle size={16} color={palette.fg} />
        )}
        <Text flex={1} color={palette.fg}>
          {children}
        </Text>
      </XStack>
    </Card>
  )
}

/** "Please inform the Presiding brother of this change" (spec §7.6). */
export function ShortNoticeCallout({ notices }: { notices: ShortNotice[] | undefined }) {
  if (!notices || notices.length === 0) return null
  return (
    <YStack gap="$2" testID="short-notice">
      {notices.map((n) => (
        <Notice key={`${n.date}-${n.counterpartRole}`} tone="warning">
          {`This change is at short notice. Please inform the ${n.counterpartRole} brother${
            n.counterpartName ? ` (${n.counterpartName})` : ''
          } of this change for ${formatDate(n.date)}.`}
        </Notice>
      ))}
    </YStack>
  )
}

/**
 * "If you have any questions please reply to the original email or contact
 * {name}, {email}, {phone}" (owner, 2026-11-30).
 */
export function InviterContactLine({ inviter }: { inviter: InviteContactView | null | undefined }) {
  const reach = inviter ? [inviter.name, inviter.email, inviter.phone].filter((x): x is string => !!x?.trim()) : []
  return (
    <Paragraph color="$colorSecondary" testID="inviter-contact">
      {reach.length > 0
        ? `If you have any questions please reply to the original email or contact ${reach.join(', ')}.`
        : 'If you have any questions please reply to the original email.'}
    </Paragraph>
  )
}

/**
 * Everything the identity hook can end in, other than "ready". Each is a
 * clear message with a way forward, never a blank page (ADR-0005).
 */
export function InviteIdentityStates<T>({
  identity,
  slots,
  callbackUrl,
  noun,
  testCopy = false,
}: {
  identity: InviteIdentityState<T>
  slots: InviteIdentitySlots
  /** Where sign-in returns to (this page). */
  callbackUrl: string
  /** "invitation" | "swap request" */
  noun: string
  /** The link came from a TEST copy (`test=1`), whose {noun} was never saved. */
  testCopy?: boolean
}) {
  if (identity.phase === 'loading') return <LoadingState label={noun} />

  if (identity.phase === 'sign-in') {
    return (
      <Card padding="$5" gap="$3" bordered testID="invite-sign-in">
        <Heading size="$6">Sign in to see this {noun}</Heading>
        <Paragraph>
          This link didn’t include a valid sign-in, or it has expired. Sign in with the email address the {noun} was
          sent to and you’ll come straight back here.
        </Paragraph>
        <XStack>
          <Button variant="action" onPress={() => slots.startSignIn(callbackUrl)}>
            Sign in
          </Button>
        </XStack>
      </Card>
    )
  }

  if (identity.phase === 'not-invitee') {
    return (
      <Card padding="$5" gap="$3" bordered testID="invite-not-invitee">
        <Heading size="$6">This {noun} is for someone else</Heading>
        <Paragraph>
          You’re signed in as a different person. If this {noun} is yours, sign in with the email address it was sent
          to, or open the link in that email again.
        </Paragraph>
        <XStack>
          <Button variant="action" onPress={() => slots.signInAgain(callbackUrl)}>
            Sign in as someone else
          </Button>
        </XStack>
      </Card>
    )
  }

  if (identity.phase === 'not-found' && testCopy) {
    return (
      <Card padding="$5" gap="$3" bordered testID="invite-test-copy">
        <Heading size="$6">This was a test copy</Heading>
        <Paragraph>
          A test {noun} is only a preview of the email, so nothing was saved and its buttons don’t open anything. When
          you send the real {noun}, these buttons open this page for the person you invited.
        </Paragraph>
      </Card>
    )
  }

  if (identity.phase === 'not-found') {
    return (
      <Card padding="$5" gap="$3" bordered testID="invite-not-found">
        <Heading size="$6">We couldn’t find this {noun}</Heading>
        <Paragraph>
          The link may be incomplete or the {noun} may have been removed. Check the link in your email, or reply to
          that email and the sender will help.
        </Paragraph>
      </Card>
    )
  }

  if (identity.phase === 'error') {
    return (
      <Card padding="$5" gap="$3" bordered testID="invite-error">
        <Heading size="$6">Something went wrong loading this {noun}</Heading>
        <Paragraph>{identity.error?.error || 'Please try again in a moment.'}</Paragraph>
        <XStack>
          <Button variant="outlined" onPress={() => void identity.reload()}>
            Try again
          </Button>
        </XStack>
      </Card>
    )
  }

  return null
}

/** A row-sized choice button: a date, its time, and why it can't be chosen. */
export function DateChoice({
  label,
  detail,
  selected,
  disabled,
  onPress,
  testID,
}: {
  label: string
  detail?: string
  selected: boolean
  disabled?: boolean
  onPress?: () => void
  testID?: string
}) {
  return (
    <Button
      size="$6"
      height="auto"
      paddingVertical="$3"
      justifyContent="flex-start"
      variant={selected ? 'action' : 'outlined'}
      disabled={disabled}
      opacity={disabled ? 0.55 : 1}
      onPress={disabled ? undefined : onPress}
      aria-pressed={selected}
      testID={testID}
    >
      <YStack alignItems="flex-start" gap="$1">
        <Text fontSize="$5" fontWeight="600" color={selected ? '$primaryForeground' : '$color'}>
          {label}
        </Text>
        {detail ? (
          <Text fontSize="$3" color={selected ? '$primaryForeground' : '$colorSecondary'}>
            {detail}
          </Text>
        ) : null}
      </YStack>
    </Button>
  )
}
