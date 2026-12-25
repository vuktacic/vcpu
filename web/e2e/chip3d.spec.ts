import { expect, test, type Browser } from '@playwright/test'

test('the 3D chip loads, keeps up and can be clicked', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: '2D' })).toBeVisible()
  await expect(page.locator('#stage-message')).toHaveText('', { timeout: 20_000 })

  const measure = () =>
    page.evaluate(
      () =>
        new Promise<number>((done) => {
          let frames = 0
          const start = performance.now()
          const count = () => {
            frames++
            if (performance.now() - start < 3000) requestAnimationFrame(count)
            else done((frames * 1000) / (performance.now() - start))
          }
          requestAnimationFrame(count)
        }),
    )
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')!
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL) as string
  })
  const slow = await measure()
  await page.locator('#speed').selectOption('1000')
  const fast = await measure()
  const before = await page.locator('#history-list li').count()
  expect(before).toBeGreaterThan(100) // 1,000 ticks a second is at least 200 instructions a second
  console.log(`${renderer}: ${slow.toFixed(0)} fps at 4 ticks/s, ${fast.toFixed(0)} fps at 1,000`)
  if (!/SwiftShader|llvmpipe/.test(renderer)) {
    expect(slow).toBeGreaterThan(50)
    expect(fast).toBeGreaterThan(50)
  }

  // the middle of the lower right is RAM
  const box = (await page.locator('#stage-view canvas').boundingBox())!
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.75)
  await expect(page.locator('#region-title')).toHaveText('RAM')
  await page.getByRole('button', { name: '2D' }).click()
  await expect(page.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true')
})

// a phone whose frames take this long
async function onPhone(browser: Browser, baseURL: string | undefined, frame: number) {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await context.addInitScript((ms) => {
    window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), ms)
  }, frame)
  const page = await context.newPage()
  await page.goto('/')
  await expect(page.locator('#stage-view')).toHaveAttribute('data-kind', '3d', { timeout: 20_000 })
  return page
}

test('a choppy phone keeps 3D', async ({ browser, baseURL }) => {
  const page = await onPhone(browser, baseURL, 80) // about 12 fps
  await page.waitForTimeout(10_000)
  await expect(page.locator('#stage-view')).toHaveAttribute('data-kind', '3d')
})

for (const ms of [250, 2500]) {
  test(`${ms} ms a frame gives way to the flat plan`, async ({ browser, baseURL }) => {
    const page = await onPhone(browser, baseURL, ms)
    await expect(page.locator('#stage-view')).toHaveAttribute('data-kind', 'plan', { timeout: 25_000 })
    await page.locator('#view-3d').click()
    await expect(page.locator('#stage-view')).toHaveAttribute('data-kind', '3d')
  })
}

test('3D comes back after the browser drops it, once', async ({ page }) => {
  await page.goto('/')
  const stage = page.locator('#stage-view')
  const drop = () =>
    page.locator('#stage-view canvas').evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext())
  await expect(stage).toHaveAttribute('data-kind', '3d', { timeout: 20_000 })
  await drop()
  await expect(stage).toHaveAttribute('data-kind', 'plan')
  await expect(stage).toHaveAttribute('data-kind', '3d', { timeout: 20_000 })
  await drop()
  await expect(stage).toHaveAttribute('data-kind', 'plan')
  await page.waitForTimeout(3000)
  await expect(stage).toHaveAttribute('data-kind', 'plan')
})
