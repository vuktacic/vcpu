import { beforeAll, expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assemble, AssemblyError } from '../src/asm/assembler'

// The real Python assembler is the reference: every source below is assembled by both.
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PYTHON = `import json, sys
from tools.vcpu import assemble
results = []
for source in json.load(sys.stdin):
    try:
        results.append({"bytes": list(assemble(source))})
    except ValueError as error:
        results.append({"error": str(error)})
json.dump(results, sys.stdout)
`

type Outcome = { bytes: number[] } | { error: string; line: number | null }

const MNEMONICS = [
  'HLT', 'LD', 'ADD', 'SUB', 'AND', 'OR', 'XOR', 'SHL', 'SHR', 'ST', 'JMP', 'JZ', 'JC',
  'CALL', 'RET', 'TAB', 'TBA', 'INCB', 'DECB', 'NOP',
]
const FORMS = ['', '#5', '[5]', 'B', '[B]', '5', 'label', '#label', '[label]', 'b', '[b]', '#LABEL', '[Label]']
const NUMBERS = [
  '0', '255', '256', '-1', '+5', '007', '0x1F', '0X1f', '0b101', '0o17', '1_000', '1_0', '0_0', '0_7',
  '1__0', '_1', '0x', '0x_1F', '1e3', '1.5', '', '1 2', '- 5', '\u0661\u0662\u0663', '\u0662\u0665\u0665',
  '\u0660\u0665', '0x\u0661F', '-0', '00', '0_', '7'.repeat(5000), '0'.repeat(5000), '0x' + 'F'.repeat(5000),
  '1'.repeat(4300), '1'.repeat(4301),
  '1_' + '0'.repeat(4999), '0x' + '1_'.repeat(2500) + '1',
]
const LABEL_LINES = [
  'Foo: NOP\nfoo: NOP', 'IN: NOP', 'OUT: NOP', 'in: NOP', 'out: NOP', 'B: NOP', 'B: NOP\nJMP B',
  'b: NOP\nJMP b', 'JMP B\nB: NOP', 'x: NOP\nJMP X', 'x: LD #1\nJMP x', 'start: LD #1\nJMP start',
  'a:b: NOP', 'a: b: NOP', ': NOP', ' : NOP', 'spaced  :  NOP', 'two words: NOP', '1a: NOP', "it's: NOP",
  'say "hi": NOP', `a'"b: NOP`, 'a\\b: NOP', 'a\tb: NOP', '\u00e9: NOP', '\u00df: NOP', 'emoji \ud83d\ude00: NOP',
  'a\u0000: NOP', 'a\x7f: NOP', '\ufb01: NOP', '\u3000x: NOP', 'x\u00a0: NOP', 'x\u200b: NOP', 'x\ufeff: NOP',
  'x\u0301: NOP', 'k: NOP\nK: NOP', 'NOP\n'.repeat(31) + 'x: JMP x', 'NOP\n'.repeat(32) + 'end:',
  'NOP\n'.repeat(31) + 'end:', 'NOP\n'.repeat(32) + 'end:\nJMP end', 'JMP fwd\nNOP\nfwd: HLT',
  'back: NOP\nJMP back', 'JMP later\nlater:', 'NOP\nend:', 'NOP\nend:\n', 'NOP\nend:   \n', 'NOP\nend:\r\n',
  'end:', 'x: x: NOP', 'x: \n', 'label:', 'label: label: NOP', 'lbl: .byte lbl', 'x: .byte x, IN, OUT',
  '.byte fwd\nfwd: NOP', 'JMP IN', 'JMP OUT', 'JMP 255', 'JMP 256', 'LD [IN]', 'ST [IN]', 'ST [OUT]',
  'LD [OUT]', 'ST #1', 'LD IN', 'JMP B', 'CALL B', 'CALL label\nlabel: RET',
  '\ufb01: NOP\nJMP \ufb01', '\u00df: NOP\nJMP \u00df', '\u0131: NOP\nJMP \u0131', 'a\ud800: NOP', 'a\u0378: NOP',
  '\u01c5: NOP\nJMP \u01c6', 'i\u0307: NOP', 'x: .byte \u017f, \u0131',
]
const BYTE_LINES = [
  '.byte 1, 2, 3', '.byte', '.byte ', '.byte ,', '.byte 1,', '.byte 1,,2', '.byte ,1', '.BYTE 1', '.byte\t1',
  '.Byte 0x1F, 0b1', '.byte IN, OUT', 'v: .byte 1\n.byte v', 'v: .byte 1, v', '.byte #5', '.byte 1 2', '.byte -1',
  '.byte 256', '.byte [5]', '.byte B', '.byte "1"', '.byte 1;2', '.byte 1 ; 2', '.byte 0x', '.byte  1 ,  2  ',
  '.byte\u00a01,\u30002', '.byte 1,2\n.byte 3', '.byte \u0663, \u0661', '.byte label', '.byte lbl\nlbl:',
  '.byte 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32',
  '.byte 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33',
]
const LAYOUT_LINES = [
  '; only', ';', 'LD #1 ; comment', 'LD #1;x', '  \t LD  #1  \t', 'LD #1\r\nHLT', 'LD #1\rHLT', 'LD #1\nHLT\r',
  'LD #1\x0cHLT', 'LD #1\x0bHLT', 'LD\x1c#1', 'LD #1\x1dHLT', 'LD #1\x1eHLT', 'LD #1\x85HLT', 'LD #1\u2028HLT',
  'LD #1\u2029HLT', 'LD\u00a0#1', 'LD\u3000#1', 'LD\ufeff#1', '\ufeffLD #1', 'LD #1\u200bHLT', 'LD #1\u180eHLT',
  'LD\u2003#1', 'LD\u202f#1', 'LD\u205f#1', 'LD\u1680#1', '\u00a0HLT', '\u3000', '\n\n\n', '', '\r', '\r\n', '\n',
  'HLT\n\n', 'HLT\u0085', ' HLT ', 'NOP\u2028\u2028', 'LD #\u00a01', 'LD #1\t;\tcomment', 'HLT ; \ufeff', 'LD\u000b#1',
  'LD #1\u000cSHL', 'HLT\x00', 'HLT\x7f', 'HLT\x1f', 'HLT\x20', 'NOP\u180e', 'HLT\r\n\r\n', 'HLT\n\r\n',
  'HLT\u2028\nNOP', 'label:\tHLT', 'label:\u00a0\u00a0NOP', 'HLT\t', 'NOP\u3000\u3000\u3000', '\tNOP\t\n\tHLT\t',
]
const SIZE_LINES = [
  'NOP\n'.repeat(32).trimEnd(), 'NOP\n'.repeat(32), 'NOP\n'.repeat(33), 'LD #1\n'.repeat(16),
  'LD #1\n'.repeat(17), 'LD [5]\n'.repeat(11), 'JMP 1\n'.repeat(16), 'NOP\n'.repeat(32) + 'HLT',
  'HLT\nNOP\n', 'NOP\n'.repeat(31) + 'HLT', 'NOP\n'.repeat(31) + 'LD #1',
]
const SPACES = [' ', '  ', '\t', ' \t ', '\u00a0', '\u3000', '\ufeff', '\u200b', '\x1c', '\x85', '\u2028']
const BREAKS = ['\n', '\r\n', '\r', '\x0c', '\x0b', '\x1d', '\x1e', '\u2029']
const RANDOM_MNEMONICS = [...MNEMONICS, 'ld', 'Add', '.byte', '.BYTE', 'FOO', 'jmp', 'nop']
const RANDOM_OPERANDS = [
  ...FORMS, '1,2', '1, 2', '3 ,4', 'x y', '#B', '[IN]', '#0xFF', '1_0', '\u0663', 'Label', 'end', '"a"', "'",
  '\\', '\t5', '#', '[', ']', '#256', '-1', '0x1F', '[B', 'B]',
]
const RANDOM_LABELS = ['label', 'Label', 'LABEL', 'start', 'end', 'x', 'IN', 'OUT', 'B', '1a', "it's", 'a b', '', '\u00e9']
const RANDOM_COMMENTS = ['', ' ; c', ';', '  ;x;y']
const RANDOM_GAPS = [' ', '  ', '\t', '\u00a0', '\u3000', '\u2028', '\x1c', '\ufeff']

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomPrograms(count: number): string[] {
  const next = random(2026)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
  const programs: string[] = []
  for (let p = 0; p < count; p++) {
    const lines: string[] = []
    const size = 1 + Math.floor(next() * 8)
    for (let k = 0; k < size; k++) {
      let line = ''
      if (next() < 0.25) line += pick(RANDOM_LABELS) + pick(['', ' ', '\t']) + ':' + pick(['', ' ', '\t'])
      if (next() < 0.9) {
        line += pick(RANDOM_MNEMONICS)
        if (next() < 0.85) line += pick(RANDOM_GAPS) + pick(RANDOM_OPERANDS)
      }
      if (next() < 0.2) line += pick(RANDOM_COMMENTS)
      lines.push(line)
    }
    const separators = next() < 0.5 ? [pick(BREAKS)] : BREAKS
    let source = lines.map((line, k) => (k ? pick(separators) : '') + line).join('')
    if (next() < 0.3) source = pick(SPACES) + source
    if (next() < 0.3) source += pick(BREAKS) + pick(SPACES)
    programs.push(source)
  }
  return programs
}

function sourcesByCategory(): Record<string, string[]> {
  const assemblyDir = resolve(REPO, 'assembly')
  const files = readdirSync(assemblyDir).filter((name) => name.endsWith('.asm')).sort()
  return {
    'assembly files': files.map((name) => readFileSync(resolve(assemblyDir, name), 'utf8')),
    'tools/test_vcpu.py assembler tests': [
      'LD #7\nADD #5\nST [OUT]\nHLT',
      'JMP run\nvalue: .byte 0b1010\nrun: LD [value]\nADD B\nST [B]\nCALL run\n',
      'LD #256', 'CALL B', 'HLT #1', 'JMP missing', 'out: HLT', 'NOP\n'.repeat(33),
    ],
    'mnemonic and operand forms': MNEMONICS.flatMap((name) => [name, name.toLowerCase()]).flatMap((m) =>
      FORMS.flatMap((form) => [`${m} ${form}`, `label: NOP\n${m} ${form}`].map((s) => s.replace(/ $/, ''))),
    ),
    numbers: NUMBERS.flatMap((n) => [`.byte ${n}`, `LD #${n}`, `LD [${n}]`, `JMP ${n}`]),
    labels: LABEL_LINES,
    '.byte': BYTE_LINES,
    'whitespace, comments and line breaks': LAYOUT_LINES,
    'program size': SIZE_LINES,
    'random programs': randomPrograms(3000),
  }
}

const categories = sourcesByCategory()
const allSources = Object.values(categories).flat()
let reference: Outcome[] = []

beforeAll(() => {
  const raw = execFileSync('python3', ['-B', '-c', PYTHON], {
    cwd: REPO,
    input: JSON.stringify(allSources),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: 50_000,
  })
  reference = (JSON.parse(raw) as ({ bytes: number[] } | { error: string })[]).map((result) => {
    if ('bytes' in result) return result
    const match = /^line (\d+): /.exec(result.error)
    return { error: result.error, line: match ? Number(match[1]) : null }
  })
  expect(reference).toHaveLength(allSources.length)
})

function typescriptOutcome(source: string): Outcome {
  try {
    return { bytes: [...assemble(source).bytes] }
  } catch (error) {
    if (!(error instanceof AssemblyError)) throw error
    return { error: error.message, line: error.line }
  }
}

test.each(Object.entries(categories))('%s matches the Python assembler', (name, sources) => {
  const offset = Object.keys(categories).slice(0, Object.keys(categories).indexOf(name)).reduce(
    (sum, key) => sum + categories[key].length,
    0,
  )
  const mismatches = sources.flatMap((source, index) => {
    const expected = reference[offset + index]
    const actual = typescriptOutcome(source)
    return JSON.stringify(actual) === JSON.stringify(expected)
      ? []
      : [{ source: source.slice(0, 200), python: expected, typescript: actual }]
  })
  expect(mismatches.slice(0, 10)).toEqual([])
  expect(mismatches.length, `${mismatches.length} of ${sources.length} differ`).toBe(0)
})

test('lines, labels and byte values of a small program', () => {
  const program = assemble('start: LD #1 ; first\n  JMP start\nend:\n')
  expect([...program.bytes]).toEqual([0x04, 1, 0x28, 0])
  expect(program.lines).toEqual([1, 1, 2, 2])
  expect(program.labels).toEqual(new Map([['start', 0], ['end', 4]]))

  const data = assemble('v: .byte 7, 8\nHLT')
  expect([...data.bytes]).toEqual([7, 8, 0])
  expect(data.lines).toEqual([1, 1, 2])
  expect(data.labels).toEqual(new Map([['v', 0]]))
})

test('errors carry the source line, or null for a whole-program error', () => {
  expect(() => assemble('; nothing')).toThrow(AssemblyError)
  try {
    assemble('; nothing')
  } catch (error) {
    expect((error as AssemblyError).line).toBeNull()
    expect((error as AssemblyError).message).toBe('empty program')
  }
  try {
    assemble('NOP\nNOP\nJMP nowhere')
  } catch (error) {
    expect((error as AssemblyError).line).toBe(3)
    expect((error as AssemblyError).message).toBe("line 3: unknown label or invalid byte 'nowhere'")
  }
})
