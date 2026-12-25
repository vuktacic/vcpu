// A port of assemble() in tools/vcpu.py. Same syntax, same bytes, same messages;
// test/assembler.test.ts runs both on the same sources.
import { RAM_BYTES } from '../cpu/signals'
import { DIRECT, IMM, INDIRECT_B, INSTRUCTIONS, JUMPS, REG_B } from '../cpu/isa'

export interface Program {
  bytes: Uint8Array
  /** Source line (from 1) that produced each byte. */
  lines: number[]
  /** Label name, as written, to its value. IN and OUT are not included. */
  labels: Map<string, number>
}

export class AssemblyError extends Error {
  /** `line` is null when the problem is the whole program. */
  constructor(readonly line: number | null, readonly reason: string) {
    super(line === null ? reason : `line ${line}: ${reason}`)
  }
}

// Python and JavaScript disagree slightly about whitespace and line breaks.
const SPACE = '[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]'
const EDGES = new RegExp(`^${SPACE}+|${SPACE}+$`, 'g')
const GAP = new RegExp(`${SPACE}+`)
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/
const LABEL = /^[A-Za-z_][A-Za-z0-9_]*$/

const strip = (text: string) => text.replace(EDGES, '')

export function splitLines(source: string): string[] {
  const lines = source.split(LINE_BREAK)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** Quote a string the way Python's repr() does. */
function quote(text: string): string {
  const mark = text.includes("'") && !text.includes('"') ? '"' : "'"
  let out = ''
  for (const char of text) {
    const code = char.codePointAt(0)!
    if (char === '\\' || char === mark) out += `\\${char}`
    else if (char === '\t') out += '\\t'
    else if (char === '\n') out += '\\n'
    else if (char === '\r') out += '\\r'
    else if (char === ' ' || !/[\p{C}\p{Z}]/u.test(char)) out += char
    else if (code < 0x100) out += `\\x${code.toString(16).padStart(2, '0')}`
    else if (code < 0x10000) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += `\\U${code.toString(16).padStart(8, '0')}`
  }
  return mark + out + mark
}

/** Python accepts any script's decimal digits; turn them into 0-9. */
function plainDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (char) => {
    let start = char.codePointAt(0)!
    if (start < 0x80) return char
    const code = start
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--
    return String((code - start) % 10)
  })
}

/** Python's int(text, 0), plus leading zeros on decimals. Null when it is not a number. */
function parseNumber(text: string): number | null {
  const value = plainDigits(text)
  const decimal = /^([+-]?)(\d+|[1-9](?:_?\d)*|0(?:_?0)*)$/.exec(value)
  if (decimal) {
    const digits = decimal[2].replaceAll('_', '')
    // Python refuses to convert more than 4300 decimal digits (underscores don't count)
    return digits.length > 4300 ? null : (decimal[1] === '-' ? -1 : 1) * Number(digits)
  }
  const match = /^([+-]?)(?:0[xX]((?:_?[0-9a-fA-F])+)|0[bB]((?:_?[01])+)|0[oO]((?:_?[0-7])+))$/.exec(value)
  if (!match) return null
  const [, sign, hex, binary, octal] = match
  const digits = (hex ?? binary ?? octal).replaceAll('_', '')
  return (sign === '-' ? -1 : 1) * parseInt(digits, hex ? 16 : binary ? 2 : 8)
}

function byteValue(value: string, labels: Map<string, number>): number {
  const label = labels.get(value.toUpperCase())
  if (label !== undefined) return label
  const number = parseNumber(value)
  if (number === null) throw new Error(`unknown label or invalid byte ${quote(value)}`)
  if (number < 0 || number > 255) throw new Error(`byte out of range ${quote(value)}`)
  return number
}

function operandMode(operand: string, mnemonic: string): [mode: number, value: string | null] {
  if (operand.startsWith('#')) return [IMM, strip(operand.slice(1))]
  if (operand.startsWith('[') && operand.endsWith(']')) {
    const address = strip(operand.slice(1, -1))
    return address.toUpperCase() === 'B' ? [INDIRECT_B, null] : [DIRECT, address]
  }
  if (operand.toUpperCase() === 'B') return [REG_B, null]
  if (JUMPS.has(mnemonic)) return [IMM, operand]
  throw new Error('expected #value, [address], B, or [B]')
}

function instructionBytes(mnemonic: string, operand: string): (number | string)[] {
  if (!Object.hasOwn(INSTRUCTIONS, mnemonic)) throw new Error(`unknown instruction ${mnemonic}`)
  const { opcode, modes } = INSTRUCTIONS[mnemonic as keyof typeof INSTRUCTIONS]
  if (!modes.length) {
    if (operand) throw new Error(`${mnemonic} takes no operand`)
    return [opcode << 2]
  }
  if (!operand) throw new Error(`${mnemonic} requires operand`)
  const [mode, value] = operandMode(operand, mnemonic)
  if (!(modes as readonly number[]).includes(mode)) throw new Error(`invalid addressing mode for ${mnemonic}`)
  return value === null ? [(opcode << 2) | mode] : [(opcode << 2) | mode, value]
}

export function assemble(source: string): Program {
  const values = new Map([['IN', 0xfe], ['OUT', 0xff]])
  const labels = new Map<string, number>()
  const pending: { line: number; value: number | string }[] = []
  const at = <T>(line: number, work: () => T): T => {
    try {
      return work()
    } catch (error) {
      throw new AssemblyError(line, (error as Error).message)
    }
  }

  splitLines(source).forEach((raw, index) => {
    const line = index + 1
    at(line, () => {
      let text = strip(raw.split(';', 1)[0])
      const colon = text.indexOf(':')
      if (colon >= 0) {
        const written = strip(text.slice(0, colon))
        text = strip(text.slice(colon + 1))
        if (!LABEL.test(written)) throw new Error(`invalid label ${quote(written)}`)
        const name = written.toUpperCase()
        if (values.has(name)) throw new Error(`duplicate label ${name}`)
        values.set(name, pending.length)
        labels.set(written, pending.length)
      }
      if (!text) return
      const gap = GAP.exec(text)
      const mnemonic = (gap ? text.slice(0, gap.index) : text).toUpperCase()
      const operand = gap ? text.slice(gap.index + gap[0].length) : ''
      const bytes = mnemonic === '.BYTE' ? operand.split(',').map(strip) : instructionBytes(mnemonic, operand)
      pending.push(...bytes.map((value) => ({ line, value })))
      if (pending.length > RAM_BYTES) throw new Error(`program exceeds ${RAM_BYTES} bytes of RAM`)
    })
  })

  if (!pending.length) throw new AssemblyError(null, 'empty program')
  const bytes = pending.map(({ line, value }) =>
    at(line, () => (typeof value === 'string' ? byteValue(value, values) : value)),
  )
  return { bytes: Uint8Array.from(bytes), lines: pending.map((p) => p.line), labels }
}

