// Pure text helpers: numbers, the input list and editor colouring.
import { INSTRUCTIONS } from '../cpu/isa'

export function formatNumber(value: number, hex: boolean): string {
  if (!hex) return String(value)
  const digits = Math.abs(value).toString(16).toUpperCase().padStart(2, '0')
  return `${value < 0 ? '-' : ''}0x${digits}`
}

export const MAX_INPUTS = 32

/** "42" or "6, 7" to a list of bytes. */
export function parseInputs(text: string): { values: number[] } | { error: string } {
  // a separator at the end is someone still typing
  const parts = text.trim().replace(/[\s,]+$/, '').split(/\s*,\s*|\s+/)
  if (parts[0] === '') return { error: 'Type a number from 0 to 255.' }
  if (parts.length > MAX_INPUTS) return { error: `Use at most ${MAX_INPUTS} numbers.` }
  const values: number[] = []
  for (const part of parts) {
    if (!/^(0x[0-9a-f]+|\d+)$/i.test(part)) return { error: `“${part.slice(0, 12)}” is not a number.` }
    const value = Number(part)
    if (value > 255) return { error: `${part.slice(0, 12)} is too big. The largest value is 255.` }
    values.push(value)
  }
  return { values }
}

export type TokenKind = 'comment' | 'label' | 'op' | 'number' | 'plain'
export type Token = [kind: TokenKind, text: string]

/** One editor line cut into coloured pieces. The pieces join back into the line. */
export function highlightLine(line: string): Token[] {
  const tokens: Token[] = []
  const semi = line.indexOf(';')
  let code = semi < 0 ? line : line.slice(0, semi)
  const label = /^(\s*)([A-Za-z_]\w*)(\s*:)/.exec(code)
  if (label) {
    tokens.push(['plain', label[1]], ['label', label[2] + label[3]])
    code = code.slice(label[0].length)
  }
  let first = true
  for (const piece of code.split(/([A-Za-z0-9_.]+)/)) {
    if (!piece) continue
    const word = /^[A-Za-z0-9_.]+$/.test(piece)
    let kind: TokenKind = 'plain'
    if (word) {
      const name = piece.toUpperCase()
      if (first && (Object.hasOwn(INSTRUCTIONS, name) || name === '.BYTE')) kind = 'op'
      else if (/^\d/.test(piece)) kind = 'number'
      first = false
    }
    tokens.push([kind, piece])
  }
  if (semi >= 0) tokens.push(['comment', line.slice(semi)])
  return tokens.filter(([, text]) => text)
}
