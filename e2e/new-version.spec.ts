import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { expect as consoleExpect, test as consoleTest } from './console-fixtures'

// A new version of the screens (src/shared/new-version.ts): a screen asks
// its own page again now and then; a different entry script = a new
// version. Kiosks reload once idle; the console shows a banner.

// From now on the page's own address answers with a newer build (its entry
// script under another hash), or the same one. How often it was asked.
async function serveVersion(page: Page, newer = true) {
  const current = (await page.locator('script[type="module"][src^="/assets/"]').getAttribute('src'))!
  const next = newer ? current.replace(/-[A-Za-z0-9_-]{8}\.js$/, '-NEWVERS1.js') : current
  // The page as it is (its scripts are still there), as the server would send it.
  const html = (await page.content()).replace(current, next)
  const asked = { count: 0 }
  await page.route('**/*', async (route) => {
    const req = route.request()
    if (req.resourceType() !== 'fetch' || !(req.headers()['accept'] ?? '').includes('text/html')) return route.fallback()
    asked.count++
    await route.fulfill({ status: 200, contentType: 'text/html', body: html })
  })
  return asked
}

const mark = (page: Page) => page.evaluate(() => ((window as unknown as { marked: boolean }).marked = true))
const stillMarked = (page: Page) => page.evaluate(() => (window as unknown as { marked?: boolean }).marked === true)

test('the kassa reloads onto a new version only once nothing is in hand and nobody touched it for two minutes', async ({ kassa }) => {
  await kassa.clock.install()
  await kassa.reload()
  await expect(kassa.getByText('Toog - direct afrekenen')).toBeVisible()
  const asked = await serveVersion(kassa)

  // Something on the Toog: busy.
  const row = kassa.getByRole('button', { name: /^Fietstocht \(niet-lid\)/ })
  await row.click()
  await expect(row).toContainText('1×')
  await mark(kassa)
  await kassa.clock.runFor(10 * 60_000)
  await expect.poll(() => asked.count).toBe(1)
  await kassa.clock.runFor(5 * 60_000)
  expect(await stillMarked(kassa)).toBe(true)
  await expect(row).toContainText('1×')

  // Emptied (a touch): still not within two minutes of it.
  await kassa.getByRole('button', { name: 'Leegmaken' }).click()
  await kassa.clock.runFor(60_000)
  expect(await stillMarked(kassa)).toBe(true)

  // Idle long enough: reloaded.
  const reloaded = kassa.waitForEvent('load')
  await kassa.clock.runFor(75_000)
  await reloaded
  await expect(kassa.getByText('Toog - direct afrekenen')).toBeVisible()
  expect(await stillMarked(kassa)).toBe(false)

  // The reload still got the "old" page here: never again for that version.
  await mark(kassa)
  await kassa.clock.runFor(10 * 60_000)
  await expect.poll(() => asked.count).toBe(2)
  await kassa.clock.runFor(5 * 60_000)
  expect(await stillMarked(kassa)).toBe(true)
})

test('the kassa with the same version: asked, nothing happens', async ({ kassa }) => {
  await kassa.clock.install()
  await kassa.reload()
  await expect(kassa.getByText('Toog - direct afrekenen')).toBeVisible()
  const asked = await serveVersion(kassa, false)
  await mark(kassa)
  // (in steps that end on a check: its request is cut off when the clock runs on past it)
  await kassa.clock.runFor(10 * 60_000)
  await expect.poll(() => asked.count).toBe(1)
  await kassa.clock.runFor(10 * 60_000)
  await expect.poll(() => asked.count).toBe(2)
  expect(await stillMarked(kassa)).toBe(true)
})

consoleTest('the console is never reloaded: a banner says there is a new version, its button reloads', async ({ console: open, page }) => {
  await open('/products')
  await consoleExpect(page.getByTestId('categories-card')).toBeVisible()
  const asked = await serveVersion(page)
  await mark(page)
  // Shown again (another tab, the laptop opened): asked right away.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const banner = page.getByTestId('new-version-banner')
  await consoleExpect(banner).toContainText('Er is een nieuwe versie, herlaad de pagina.')
  consoleExpect(asked.count).toBe(1)
  consoleExpect(await stillMarked(page)).toBe(true)

  const reloaded = page.waitForEvent('load')
  await banner.getByRole('button', { name: 'Herladen' }).click()
  await reloaded
  consoleExpect(await stillMarked(page)).toBe(false)
})

consoleTest('the console with the same version: no banner', async ({ console: open, page }) => {
  await open('/products')
  await consoleExpect(page.getByTestId('categories-card')).toBeVisible()
  const asked = await serveVersion(page, false)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await consoleExpect.poll(() => asked.count).toBe(1)
  await page.waitForTimeout(200)
  await consoleExpect(page.getByTestId('new-version-banner')).toHaveCount(0)
})
