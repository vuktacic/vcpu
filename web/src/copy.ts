import sections from '../content.md'

export function section(key: string) {
  const entry = sections[key]
  if (!entry || (/^(chip|program)-/.test(key) && !entry.title)) throw new Error(`Missing heading or section in content.md: ${key}`)
  return entry
}
