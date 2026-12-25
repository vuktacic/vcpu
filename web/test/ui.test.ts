import { describe, expect, it } from 'vitest'
import { assemble } from '../src/asm/assembler'
import { Machine } from '../src/cpu/machine'
import { PROGRAMS } from '../src/ui/programs'
import { formatNumber, highlightLine, parseInputs } from '../src/ui/text'

describe('input list', () => {
  it('reads single values, lists, hex and a trailing separator', () => {
    expect(parseInputs('42')).toEqual({ values: [42] })
    expect(parseInputs(' 6, 7, ')).toEqual({ values: [6, 7] })
    expect(parseInputs('0x2A 3')).toEqual({ values: [42, 3] })
  })

  it('rejects what is not a byte', () => {
    for (const bad of ['', '256', '-1', 'x', '1.5', Array(33).fill(1).join()]) {
      expect(parseInputs(bad)).toHaveProperty('error')
    }
  })
})

it('writes numbers in decimal or hex', () => {
  expect(formatNumber(42, false)).toBe('42')
  expect(formatNumber(10, true)).toBe('0x0A')
  expect(formatNumber(300, true)).toBe('0x12C')
})

it('colours lines without changing their text', () => {
  const line = 'loop:  LD [prev] ; a LD 5'
  const tokens = highlightLine(line)
  expect(tokens.map(([, text]) => text).join('')).toBe(line)
  expect(tokens.filter(([kind]) => kind !== 'plain').map(([kind]) => kind)).toEqual(['label', 'op', 'comment'])
  for (const program of PROGRAMS) {
    for (const source of program.source.split('\n')) {
      expect(highlightLine(source).map(([, text]) => text).join('')).toBe(source)
    }
  }
})

describe('sample programs with their starting inputs', () => {
  const expected: Record<string, number[]> = {
    fibonacci: [1, 1, 2, 3, 5],
    add: [179],
    countdown: [5, 4, 3, 2, 1, 0],
    counter: [1, 2, 3, 4, 5],
    multiply: [42],
    'naive-multiply': [42],
    divide: [7],
    echo: [7, 7],
  }

  it('lists all eight', () => {
    expect(PROGRAMS.map((p) => p.key).sort()).toEqual(Object.keys(expected).sort())
  })

  it.each(PROGRAMS)('$key', ({ key, source, inputs }) => {
    const machine = new Machine()
    machine.setInputs(inputs)
    machine.load(assemble(source), 'stopped')
    machine.finishLoading()
    for (let i = 0; i < 3000 && !machine.halted && machine.outputs.length < expected[key].length; i++) {
      machine.tick()
    }
    expect(machine.outputs.slice(0, expected[key].length)).toEqual(expected[key])
  })
})
