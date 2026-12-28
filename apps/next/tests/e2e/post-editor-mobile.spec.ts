import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'

/**
 * The post editor on a phone (Pixel profile): select words, tap Place, the panel
 * opens on those words; typing in a panel field keeps focus. Uses the in-memory
 * brand showcase, so nothing is saved.
 *
 * Needs a test sign-in (a preview build or local dev with TEST_SIGNIN_KEY).
 * Skipped when no key is available. Run against staging with:
 *   E2E_BASE_URL=https://staging.tee-admin.com yarn playwright test post-editor-mobile --project=mobile-chrome
 * (staging sits behind Vercel protection: also set VERCEL_AUTOMATION_BYPASS_SECRET).
 *
 * A browser cannot reproduce Android's own selection handles (Android draws them,
 * not the page); this sets the selection in the page and exercises the editor.
 */

function signinKey(): string | undefined {
  if (process.env.TEST_SIGNIN_KEY) return process.env.TEST_SIGNIN_KEY
  try {
    return readFileSync(`${homedir()}/.config/tee-admin/test-signin-key`, 'utf8').trim()
  } catch {
    return undefined
  }
}

const KEY = signinKey()
const OWNER = 'owner@test-personas.invalid'

async function signInAsTestOwner(page: Page) {
  const csrf = await (await page.request.get('/api/auth/csrf')).json()
  const res = await page.request.post('/api/auth/callback/test-signin', {
    form: { csrfToken: csrf.csrfToken, email: OWNER, key: KEY as string, json: 'true' },
    maxRedirects: 0,
  })
  // A good sign-in answers with a redirect and sets the session cookie.
  expect(res.status()).toBe(302)
  expect((await page.context().cookies()).some((c) => c.name.includes('session-token'))).toBeTruthy()
}

/** Select the first occurrence of `words` inside the editor, as a long-press would. */
async function selectWords(page: Page, words: string) {
  await page.evaluate((w) => {
    const roots = document.querySelectorAll('.pde-content')
    const root = roots[roots.length - 1] as HTMLElement
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
      const i = (node.textContent ?? '').indexOf(w)
      if (i >= 0) {
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + w.length)
        const sel = window.getSelection()!
        sel.removeAllRanges()
        sel.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
        return
      }
    }
    throw new Error(`words not found: ${w}`)
  }, words)
}

test.describe('post editor on a phone', () => {
  test.skip(!KEY, 'no TEST_SIGNIN_KEY: test sign-in unavailable')
  // A cold dev server compiles the admin page on first load.
  test.setTimeout(150_000)

  test.beforeEach(async ({ page }) => {
    await signInAsTestOwner(page)
    await page.goto('/admin/ui-ux/brand/post-doc-editor')
    await page.locator('.pde-content').last().waitFor({ timeout: 120_000 })
    // The Next.js dev-mode overlay sits over the bottom of the screen and would catch taps meant for the tool.
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important }' })
  })

  test('select words, tap Place: the panel opens on those words, and typing keeps focus', async ({ page }) => {
    const editor = page.locator('.pde-content').last()
    await editor.click()
    await page.keyboard.type('Join us at Cambridge Ecclesia today')

    // (The demo page holds two editors, so two bars stack: use the top one.)
    // The tools are icons pinned to the TOP of the screen, with or without a
    // selection, so the keyboard can never open over them.
    const place = page.getByRole('button', { name: 'Place', exact: true }).last()
    await expect(place).toBeVisible()
    expect((await place.boundingBox())!.y).toBeLessThan(80)

    await selectWords(page, 'Cambridge Ecclesia')
    await expect(place).toBeVisible()
    expect((await place.boundingBox())!.y).toBeLessThan(80)
    // Just the tools: no "Insert" title, no instruction text.
    await expect(page.getByText('Select words and pick what they are')).toHaveCount(0)
    await expect(page.getByText('Insert', { exact: true })).toHaveCount(0)
    // A real finger tap at the button's spot (the panel is fixed to the screen, so
    // no scrolling into view: the page scrolls itself to keep the words visible).
    const box = (await place.boundingBox())!
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)

    // It tagged the words (not "click in the document to place").
    await expect(page.getByText('Click in the document to place')).toHaveCount(0)
    const words = page.getByLabel('Words in your post')
    await expect(words).toHaveValue('Cambridge Ecclesia')

    // Typing in the panel keeps focus in the panel.
    await words.click()
    await page.keyboard.type('s')
    await page.keyboard.type('!')
    await expect(words).toBeFocused()
    await expect(words).toHaveValue('Cambridge Ecclesias!')
  })

  test('the tools stay at the top after the panel is dismissed', async ({ page }) => {
    await page.locator('.pde-content').last().click()
    await page.keyboard.type('Join us at Cambridge Ecclesia today')
    await selectWords(page, 'Cambridge Ecclesia')
    const place = page.getByRole('button', { name: 'Place', exact: true }).last()
    let box = (await place.boundingBox())!
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    box = (await page.getByRole('button', { name: 'Close' }).first().boundingBox())!
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0)

    // The tools are still there.
    await expect(place).toBeVisible()
  })

  test('tags in a loaded post stay on the same line as their label, in the page font', async ({ page }) => {
    const editor = page.locator('.pde-content').first()
    for (const [label, words] of [
      ['Dates:', 'January 15–17, 2027'],
      ['Location:', 'Example Secondary School'],
    ]) {
      const labelEl = editor.getByText(label, { exact: true })
      const tagEl = editor.getByText(words, { exact: true })
      const a = (await labelEl.boundingBox())!
      const b = (await tagEl.boundingBox())!
      expect(Math.abs(a.y - b.y)).toBeLessThan(6)
      expect(b.x).toBeGreaterThan(a.x + a.width - 1)
      const font = (el: Element) => getComputedStyle(el).fontFamily + getComputedStyle(el).fontSize
      expect(await tagEl.evaluate(font)).toBe(await labelEl.evaluate(font))
    }
    await editor.screenshot({ path: 'test-results/loaded-tags.png' })
  })
})
