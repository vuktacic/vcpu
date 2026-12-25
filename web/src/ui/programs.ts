import { section } from '../copy'

// Friendly names for the programs in assembly/. The text itself is read from there at build time.
const sources = import.meta.glob('../../../assembly/*.asm', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

export interface SampleProgram {
  key: string
  name: string
  inputs: number[]
  source: string
}

const INFO: [key: string, inputs: number[]][] = [
  ['fibonacci', [0]],
  ['add', [0]],
  ['countdown', [5]],
  ['counter', [0]],
  ['multiply', [6, 7]],
  ['naive-multiply', [6, 7]],
  ['divide', [42, 6]],
  ['echo', [7]],
]

const sourceOf = (key: string) => {
  const found = Object.entries(sources).find(([path]) => path.endsWith(`/${key}.asm`))
  if (!found) throw new Error(`assembly/${key}.asm is missing`)
  return found[1].replace(/\r\n?/g, '\n')
}

export const PROGRAMS: SampleProgram[] = INFO.map(([key, inputs]) => ({
  key,
  name: section('program-' + key).title,
  inputs,
  source: sourceOf(key),
}))
