import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'
import type { Plugin } from 'vite'

const path = fileURLToPath(new URL('./content.md', import.meta.url))

function sections() {
  const blocks = readFileSync(path, 'utf8').split(/^<!-- ([a-z-]+) -->\s*$/m)
  const result: Record<string, { title: string; body: string }> = {}
  for (let i = 1; i < blocks.length; i += 2) {
    const key = blocks[i]
    const text = blocks[i + 1].trim()
    const heading = text.match(/^#{1,2} (.+)/)
    const title = heading?.[1].trim() ?? ''
    const body = text.slice(heading?.[0].length).trim()
    if (result[key]) throw new Error(`Duplicate section in content.md: ${key}`)
    result[key] = { title, body: key.startsWith('chip-') ? marked.parse(body, { async: false }) : body }
  }
  return result
}

function escape(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

// Render the site's own Markdown at build time. The browser only needs the card and program data.
export function siteContent(): Plugin {
  return {
    name: 'vcpu-content',
    enforce: 'pre',
    load(id) {
      if (id !== path) return
      this.addWatchFile(path)
      const data = Object.entries(sections()).filter(([key]) => /^(chip|program|view)-/.test(key))
      return `export default ${JSON.stringify(Object.fromEntries(data))}`
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const { strip, how, credits } = sections()
        const title = escape(how.title)
        const writeup = [
          `<h2 id="how-title">${title}</h2>`,
          marked.parse(how.body, { async: false }),
          `<div class="quiet">${marked.parse(credits.body, { async: false })}</div>`,
        ].join('\n')
        return html
          .replaceAll('%HOW_TITLE%', () => title)
          .replace('%STRIP%', () => escape(strip.body))
          .replace('<!-- writeup -->', () => writeup)
      },
    },
  }
}
