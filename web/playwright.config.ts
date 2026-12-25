import { defineConfig } from '@playwright/test'

// SITE=https://cpu.vuktacic.com npm run e2e checks the live site instead of a local build
const site = process.env.SITE
const port = 4173
// keep test runs out of the visitor counts
const uncounted = '--host-resolver-rules=MAP static.cloudflareinsights.com ~NOTFOUND'

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'node_modules/.cache/e2e',
  timeout: 45_000,
  workers: 3,
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: site ?? `http://localhost:${port}`, viewport: { width: 1440, height: 900 } },
  webServer: site ? undefined : { command: `npx vite preview --port ${port} --strictPort`, port },
  projects: [
    // no WebGL: quick, and covers the fallback
    { name: 'flat', testMatch: 'page.spec.ts', use: { launchOptions: { args: ['--disable-3d-apis', uncounted] } } },
    {
      name: '3d',
      testMatch: 'chip3d.spec.ts',
      workers: 1,
      use: { launchOptions: { args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', uncounted] } },
    },
  ],
})
