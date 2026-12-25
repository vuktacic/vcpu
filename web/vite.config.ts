import { siteContent } from './content.ts'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/',
  plugins: [siteContent()],
  build: { target: 'es2022' },
  worker: { format: 'es' },
  // the programs are read from assembly/ at the repo root
  server: {
    host: '127.0.0.1',
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
  },
  test: { include: ['test/**/*.test.ts'] },
})
