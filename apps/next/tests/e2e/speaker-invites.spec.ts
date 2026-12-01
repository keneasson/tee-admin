import { test, expect, type Page, type Route } from '@playwright/test'

/**
 * Speaker invitations — invitee page regressions (SPEAKER_INVITATIONS.md §6, §10).
 *
 * Every API call is mocked with `page.route`: these tests never reach a real
 * route, session or database. All names and addresses are placeholders.
 */

const INVITE_ID = 'inv-test-0001'
const TOKEN = 'test-token'
const D1 = '2030-03-03'
const D2 = '2030-03-10'
const D3 = '2030-03-17'
const D4 = '2030-03-24'

const slot = (date: string, state: 'OPEN' | 'FILLED' | 'NO_MEETING' = 'OPEN', extra: Record<string, unknown> = {}) => ({
  date,
  time: '11:00',
  tz: 'America/Toronto',
  state,
  ...extra,
})

function invite(overrides: Record<string, unknown> = {}) {
  return {
    inviteId: INVITE_ID,
    ecclesia: 'Example Ecclesia',
    type: 'memorial',
    status: 'sent',
    invitee: { firstName: 'Sam', lastName: 'Placeholder', title: 'Brother' },
    inviter: { name: 'Pat Inviter', email: 'inviter@example.test', phone: '555-0100' },
    note: 'Looking forward to having you with us.',
    offeredDates: [slot(D1), slot(D2), slot(D3, 'FILLED', { speakerName: 'Alex' })],
    otherDates: null,
    swapAvailable: false,
    ...overrides,
  }
}

const accepted = (date: string) =>
  invite({
    status: 'accepted',
    acceptedDate: date,
    acceptedTime: '11:00',
    acceptedTz: 'America/Toronto',
    swapAvailable: true,
    place: { hallName: 'Example Hall', address: '1 Placeholder St' },
    googleCalendarUrl: 'https://calendar.google.com/calendar/render?action=TEMPLATE',
    icsUrl: `/api/invite/${INVITE_ID}/ics?token=${TOKEN}`,
  })

/** next-auth client endpoints, signed out unless `session` says otherwise. */
async function mockAuth(page: Page, calls: string[], session: () => Record<string, unknown> = () => ({})) {
  await page.route('**/api/auth/**', async (route: Route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/auth/', '')
    calls.push(`${route.request().method()} ${path}`)
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === 'session') return json(session())
    if (path === 'csrf') return json({ csrfToken: 'csrf' })
    if (path === 'providers') return json({ otp: { id: 'otp', name: 'OTP', type: 'credentials' } })
    if (path === 'signout') return json({ url: `${url.origin}/` })
    if (path.startsWith('callback/')) return json({ url: `${url.origin}/` })
    if (path.startsWith('resolve-signin-token')) return json({ valid: true, expired: false, email: 'speaker@example.test' })
    return json({})
  })
  // Notification polling etc. — nothing else may reach the server.
  await page.route('**/api/notifications/**', (route) => route.fulfill({ status: 401, body: '{}' }))
}

test.describe('Speaker invitation page', () => {
  test('the date picked in the email is a confirmation: one date, Confirm, nothing posts until pressed', async ({ page }) => {
    const posts: unknown[] = []
    await mockAuth(page, [])
    await page.route(`**/api/invite/${INVITE_ID}**`, async (route) => {
      if (route.request().method() === 'POST') {
        posts.push(route.request().postDataJSON())
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: accepted(D2) }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: invite({ otherDates: [slot(D4)] }), actor: { trust: 'recognized' } }) })
    })

    await page.goto(`/invite/${INVITE_ID}?token=${TOKEN}&date=${D2}`)
    await expect(page.getByTestId('invite-heading')).toHaveText('Hello Brother Placeholder')
    await expect(page.getByTestId('invite-signed-in-as')).toHaveText('You’re signed in as Brother Placeholder.')
    // The banner names the INVITING ecclesia.
    await expect(page.getByRole('heading', { name: 'Example Ecclesia' })).toBeVisible()
    // The note, with no attribution.
    await expect(page.getByTestId('invite-note')).toHaveText('Looking forward to having you with us.')
    await expect(page.getByTestId('invite-selected-date')).toContainText('March 10, 2030')
    // Only the picked date: no lists until asked.
    await expect(page.getByTestId(`offered-date-${D1}`)).toHaveCount(0)
    await expect(page.getByTestId('other-dates')).toHaveCount(0)
    await expect(page.getByTestId('inviter-contact')).toHaveText(
      'If you have any questions please reply to the original email or contact Pat Inviter, inviter@example.test, 555-0100.'
    )

    await page.waitForTimeout(500)
    expect(posts).toHaveLength(0)

    await page.getByTestId('invite-confirm').click()
    await expect(page.getByTestId('booking')).toBeVisible()
    expect(posts).toEqual([{ action: 'accept', date: D2, token: TOKEN }])
    await expect(page.getByTestId('ics-link')).toHaveAttribute('href', `/api/invite/${INVITE_ID}/ics?token=${TOKEN}`)
    await expect(page.getByTestId('booking-place')).toContainText('Example Hall')
    await expect(page.getByTestId('google-calendar-link')).toBeVisible()
  })

  test('"Show me the other options" lists the dates; other dates sit in a month accordion; a pick returns to the confirmation', async ({ page }) => {
    const posts: unknown[] = []
    const others = [slot(D4), slot('2030-04-07'), slot('2030-04-14'), slot('2030-04-20', 'OPEN', { time: '10:00' })]
    await mockAuth(page, [])
    await page.route(`**/api/invite/${INVITE_ID}**`, async (route) => {
      if (route.request().method() === 'POST') {
        posts.push(route.request().postDataJSON())
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: accepted(D4) }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: invite({ otherDates: others }), actor: { trust: 'recognized' } }) })
    })

    await page.goto(`/invite/${INVITE_ID}?token=${TOKEN}&date=${D2}`)
    await page.getByTestId('invite-show-options').click()
    // The usual day and time are said once, not on every row.
    await expect(page.getByTestId('offered-usual')).toHaveText('Sundays · 11:00 a.m.')
    await expect(page.getByTestId(`offered-date-${D1}`)).toContainText('March 3, 2030')
    await expect(page.getByTestId(`offered-date-${D1}`)).not.toContainText('Sunday')
    // The filled date is shown, labelled, and not selectable.
    await expect(page.getByTestId(`offered-date-${D3}`)).toContainText('Filled: Alex')

    // Other open dates: one collapsed row per month; the same usual day isn't said twice.
    await expect(page.getByTestId('other-usual')).toHaveCount(0)
    await expect(page.getByTestId('other-month-toggle-2030-03')).toHaveText('March 2030 · 1 open')
    await expect(page.getByTestId('other-month-toggle-2030-04')).toHaveText('April 2030 · 3 open')
    await expect(page.getByTestId(`other-date-${D4}`)).toHaveCount(0)
    await page.getByTestId('other-month-toggle-2030-04').click()
    await expect(page.getByTestId('other-date-2030-04-07')).toHaveText('7')
    await expect(page.getByTestId('other-date-2030-04-14')).toHaveText('14')
    // A day off the usual weekday or time says so.
    await expect(page.getByTestId('other-date-2030-04-20')).toHaveText('Sat 20 · 10:00 a.m.')
    await page.getByTestId('other-month-toggle-2030-03').click()
    await page.getByTestId(`other-date-${D4}`).click()

    await expect(page.getByTestId('invite-selected-date')).toContainText('Sunday, March 24, 2030')
    await expect(page.getByTestId('invite-options')).toHaveCount(0)
    await page.getByTestId('invite-confirm').click()
    await expect(page.getByTestId('booking')).toBeVisible()
    expect(posts).toEqual([{ action: 'accept', date: D4, token: TOKEN }])
  })

  test('the email\'s pick is no longer open: says so and shows the open dates', async ({ page }) => {
    await mockAuth(page, [])
    await page.route(`**/api/invite/${INVITE_ID}**`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: invite(), actor: { trust: 'recognized' } }) })
    )
    await page.goto(`/invite/${INVITE_ID}?token=${TOKEN}&date=${D3}`)
    await expect(page.getByTestId('slot-taken')).toContainText('Sorry, Sunday, March 17, 2030 is no longer available')
    await expect(page.getByTestId(`offered-date-${D1}`)).toBeVisible()
    await expect(page.getByTestId('invite-confirm')).toHaveCount(0)
  })

  test('SLOT_TAKEN on Confirm: says so and shows the dates still open', async ({ page }) => {
    await mockAuth(page, [])
    await page.route(`**/api/invite/${INVITE_ID}**`, async (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'That date was just taken.', code: 'SLOT_TAKEN', openDates: [slot(D1)] }),
        })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: invite(), actor: { trust: 'recognized' } }) })
    })

    await page.goto(`/invite/${INVITE_ID}?token=${TOKEN}&date=${D2}`)
    await page.getByTestId('invite-confirm').click()
    await expect(page.getByTestId('slot-taken')).toContainText('Sorry, Sunday, March 10, 2030 is no longer available')
    await expect(page.getByTestId(`offered-date-${D1}`)).toBeVisible()
    await expect(page.getByTestId(`offered-date-${D2}`)).toHaveCount(0)
  })

  test('signed in as someone else: switches to the speaker and says who they are signed in as', async ({ page }) => {
    const authCalls: string[] = []
    await mockAuth(page, authCalls)
    await page.route(`**/api/invite/${INVITE_ID}**`, async (route) => {
      // Mismatch until this page has signed the other person out (dev mode may load twice).
      if (!authCalls.includes('POST signout')) {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'You are signed in as someone else.', code: 'SESSION_MISMATCH', mismatch: true, trust: 'authenticated' }),
        })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: invite(), actor: { trust: 'recognized' } }) })
    })

    await page.goto(`/invite/${INVITE_ID}?token=${TOKEN}`)
    await expect(page.getByTestId('invite-signed-in-as')).toHaveText('You’re signed in as Brother Placeholder.')
    await expect(page.getByText('someone else')).toHaveCount(0)
    expect(authCalls).toContain('POST signout')
    expect(authCalls).toContain('POST callback/otp')
  })

  test('a cancelled invitation shows a clear message and the sender', async ({ page }) => {
    await mockAuth(page, [])
    await page.route(`**/api/invite/${INVITE_ID}**`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ invite: invite({ status: 'cancelled' }), actor: { trust: 'recognized' } }) })
    )
    await page.goto(`/invite/${INVITE_ID}?token=${TOKEN}`)
    await expect(page.getByTestId('invite-closed')).toContainText('This invitation was cancelled')
    await expect(page.getByTestId('inviter-contact')).toContainText('Pat Inviter')
  })

  test('a swap link with ?action=accept preselects only; nothing posts until the button', async ({ page }) => {
    const posts: unknown[] = []
    await mockAuth(page, [])
    const swap = (status: string) => ({
      swapId: 'swap-test-0001',
      ecclesia: 'Example Ecclesia',
      type: 'memorial',
      status,
      viewerRole: 'target',
      requester: { name: 'Alex', date: D1, time: '11:00', tz: 'America/Toronto' },
      target: { name: 'Sam Placeholder', date: D2, time: '11:00', tz: 'America/Toronto' },
      expiresAt: '2030-03-01T00:00:00.000Z',
    })
    await page.route('**/api/invite/swap/swap-test-0001**', async (route) => {
      if (route.request().method() === 'POST') {
        posts.push(route.request().postDataJSON())
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ swap: swap('accepted') }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ swap: swap('open'), actor: { trust: 'recognized' } }) })
    })
    await page.goto(`/invite/swap/swap-test-0001?token=${TOKEN}&action=accept`)
    await expect(page.getByTestId('swap-preselected')).toBeVisible()
    await page.waitForTimeout(500)
    expect(posts).toHaveLength(0)
    await page.getByTestId('swap-accept').click()
    await expect(page.getByTestId('swap-outcome')).toContainText('Swap done')
    expect(posts).toEqual([{ action: 'accept', token: TOKEN }])
  })

  test('the requester sees "Waiting for … to reply" and no Accept/Decline', async ({ page }) => {
    await mockAuth(page, [])
    await page.route('**/api/invite/swap/swap-test-0002**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          swap: {
            swapId: 'swap-test-0002',
            ecclesia: 'Example Ecclesia',
            type: 'memorial',
            status: 'open',
            viewerRole: 'requester',
            requester: { name: 'Sam Placeholder', date: D2, time: '11:00', tz: 'America/Toronto' },
            target: { name: 'Alex', date: D1, time: '11:00', tz: 'America/Toronto' },
            expiresAt: '2030-03-01T00:00:00.000Z',
          },
          actor: { trust: 'recognized' },
        }),
      })
    )
    await page.goto(`/invite/swap/swap-test-0002?token=${TOKEN}`)
    await expect(page.getByTestId('swap-waiting')).toContainText('Waiting for Alex to reply')
    await expect(page.getByTestId('swap-accept')).toHaveCount(0)
    await expect(page.getByTestId('invite-heading')).toHaveText('Hello Sam')
  })
})
