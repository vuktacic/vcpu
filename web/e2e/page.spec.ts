import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const output = (page: Page) => page.locator('#output-value')
const sentence = (page: Page) => page.locator('#sentence')
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

// the visitor counter, which playwright.config.ts blocks
const counter = 'https://static.cloudflareinsights.com/beacon.min.js'

test.beforeEach(async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    if (message.location().url === counter) return
    // Chromium logs its own note when 3D is switched off
    if (message.type() === 'error' && !/WebGL/.test(message.text())) problems.push(message.text())
  })
  page.on('request', (request) => {
    if (request.url() === counter) return
    const { origin, protocol } = new URL(request.url())
    if (protocol.startsWith('http') && origin !== new URL(page.url()).origin && page.url() !== 'about:blank') {
      problems.push(`outside request: ${request.url()}`)
    }
  })
  ;(page as Page & { problems?: string[] }).problems = problems
})
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems?: string[] }).problems).toEqual([])
})

async function loadSource(page: Page, source: string) {
  await page.locator('#source').fill(source)
  await press(page, 'Load onto chip')
}

async function speedUp(page: Page) {
  await page.locator('#speed').selectOption('1000')
}

test('opens with Fibonacci running', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/vcpu/)
  await expect(page.locator('#program option:checked')).toHaveText('Fibonacci')
  await expect(sentence(page)).toContainText('Copying the program')
  await expect(page.locator('#history-list li').first()).toBeVisible({ timeout: 10_000 })
  await expect(output(page)).toHaveText('1', { timeout: 10_000 })
  await expect(page.locator('#stage-message')).toContainText(/draw 3D/)
})

test('stop, step, speed, run and restart', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#history-list li').first()).toBeVisible({ timeout: 10_000 })
  await press(page, 'Stop')
  const before = await page.locator('#history-list li').count()
  await page.waitForTimeout(600)
  expect(await page.locator('#history-list li').count()).toBe(before)

  await press(page, 'Step') // finishes the instruction it stopped in, or does the next
  await expect(page.locator('#history-list li')).toHaveCount(before + 1)
  await expect(sentence(page)).toContainText('Next:')
  await press(page, 'Step')
  await expect(page.locator('#history-list li')).toHaveCount(before + 2)

  await page.locator('#speed').selectOption('8')
  await expect(page.locator('#speed')).toHaveValue('8')
  await press(page, 'Run')
  await expect.poll(() => page.locator('#history-list li').count()).toBeGreaterThan(before + 4)

  await press(page, 'Restart')
  await expect(sentence(page)).toContainText('ready', { timeout: 5_000 })
  await expect(page.locator('#history-list li')).toHaveCount(0)
  await expect(output(page)).toHaveText('0')
})

test('a changed number gives a different result', async ({ page }) => {
  await page.goto('/')
  await page.locator('#program').selectOption({ label: 'Add two numbers' })
  await expect(page.locator('#load-status')).toContainText('Not on the chip yet')
  await press(page, 'Load onto chip')
  await expect(sentence(page)).toContainText('Program finished', { timeout: 15_000 })
  await expect(output(page)).toHaveText('179')
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toHaveAttribute('aria-disabled', 'true')

  await loadSource(page, (await page.locator('#source').inputValue()).replace('#56', '#57'))
  await expect(output(page)).toHaveText('180', { timeout: 15_000 })
  await page.locator('#hex').check()
  await expect(output(page)).toHaveText('0xB4')
})

test('an input list feeds two quick reads', async ({ page }) => {
  await page.goto('/')
  await page.locator('#program').selectOption({ label: 'multiply, shift & add' })
  await press(page, 'Load onto chip')
  await expect(page.locator('#input-field')).toHaveValue('6, 7')
  await speedUp(page)
  await expect(sentence(page)).toContainText('Program finished', { timeout: 15_000 })
  await expect(output(page)).toHaveText('42')
  await page.locator('#input-field').fill('300')
  await expect(page.locator('#input-error')).toContainText('too big')
  await page.locator('#input-field').fill('12, 11')
  // multiply rewrites itself, so this only works if Restart reloads it
  await press(page, 'Restart')
  await expect(sentence(page)).toContainText('ready', { timeout: 5_000 })
  await press(page, 'Run')
  await expect(output(page)).toHaveText('132', { timeout: 15_000 })
})

test('a bad program leaves the chip alone', async ({ page }) => {
  await page.goto('/')
  await expect(output(page)).toHaveText('1', { timeout: 10_000 })
  await expect(page.locator('#history-list li').first()).toBeVisible({ timeout: 10_000 })
  await loadSource(page, 'LD #1\nOOPS #2\nHLT')
  await expect(page.locator('#problem')).toHaveText('Line 2: unknown instruction OOPS')
  await expect(page.locator('#gutter .error')).toHaveText('2')
  await expect(page.locator('#stale')).toBeVisible()
  await expect(page.locator('#history-list li').first()).toBeVisible() // still running
})

test('open, save and unsaved edits', async ({ page }) => {
  await page.goto('/')
  await page.locator('#file').setInputFiles({
    name: 'mine.asm',
    mimeType: 'text/plain',
    buffer: Buffer.from('LD #9\r\nST [OUT]\r\nHLT\r\n'),
  })
  await expect(page.locator('#byte-count')).toHaveText('5 of 32 bytes')
  await press(page, 'Load onto chip')
  await expect(output(page)).toHaveText('9', { timeout: 15_000 })

  await page.locator('#source').fill('LD #10\nST [OUT]\nHLT\n')
  await page.locator('#program').selectOption({ label: 'Echo' })
  await press(page, 'Keep editing')
  await expect(page.locator('#source')).toHaveValue(/LD #10/)
  await page.reload()
  await expect(page.locator('#source')).toHaveValue(/LD #10/)

  const download = page.waitForEvent('download')
  await press(page, 'Save')
  expect(readFileSync(await (await download).path(), 'utf8')).toBe('LD #10\nST [OUT]\nHLT\n')
})

test('regions open from their titles, by keyboard', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /^RAM/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#region-card')).toContainText('32 bytes')
  await page.keyboard.press('Escape')
  await expect(page.locator('#region-card')).toBeHidden()
})

test('works with storage blocked and reduced motion', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce', baseURL })
  await context.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError') } })
  })
  const page = await context.newPage()
  await page.goto('/')
  await expect(sentence(page)).toContainText('ready', { timeout: 5_000 })
  await page.waitForTimeout(500)
  await expect(page.locator('#history-list li')).toHaveCount(0)
  await context.close()
})

test('the strip is on the first screen and leads to the writeup', async ({ page }) => {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    const strip = page.locator('.strip')
    await expect(strip).toBeInViewport({ ratio: 1 })
    await strip.click()
    // and the heading isn't hidden under the header, which stays put on a phone
    await expect.poll(() => page.evaluate(() => {
      const heading = document.querySelector('#how-title')!.getBoundingClientRect()
      const header = document.querySelector('.top')!.getBoundingClientRect()
      return heading.top >= Math.max(header.bottom, 0) && heading.bottom <= innerHeight
    })).toBe(true)
  }
})

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`fits ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    await expect(page.locator('#history-list li').first()).toBeVisible({ timeout: 10_000 })
    await expect(page.locator('#history-title')).toHaveText('History')
    expect(await page.locator('.history').evaluate(node => node.clientWidth)).toBeGreaterThan(200)
    await expect(page.locator('.ram-head #phases')).toBeVisible()
    await expect(page.locator('#reg-z')).toHaveText(/^[01]$/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  })
}
