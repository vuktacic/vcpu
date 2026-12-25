// Draw public/og.jpg, the picture shown when the site is shared, from the real 3D view.
//   npm run build && npx vite preview --port 4173   (in another terminal)
//   node scripts/og.mjs [url]
import { chromium } from '@playwright/test'

const url = process.argv[2] ?? 'http://localhost:4173'
const browser = await chromium.launch({ args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.goto(url)
await page.addStyleTag({
  content: `
    #stage-view { position: fixed !important; inset: 45px 40px 45px 370px !important; height: auto !important; z-index: 1000; }
    .chip-labels { display: none; }
    #og { position: fixed; inset: 0; z-index: 999; background: #07080b; padding: 0 0 56px 56px;
      display: flex; flex-direction: column; justify-content: flex-end; }
    #og b { font: 700 92px/1 var(--mono); letter-spacing: -0.03em; }
    #og span { margin-top: 18px; font-size: 32px; line-height: 1.3; color: #c3cad6; }`,
})
await page.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend', '<div id="og"><b>vcpu</b><span>An 8-bit CPU<br>running in your<br>browser</span></div>')
})
await page.waitForSelector('#stage-view[data-kind="3d"]')
await page.locator('#speed').selectOption('60').catch(() => {})
await page.waitForTimeout(4000)
await page.screenshot({ path: 'public/og.jpg', type: 'jpeg', quality: 88 })
await browser.close()
