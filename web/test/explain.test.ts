import { describe, expect, test } from 'vitest'
import { assemble } from '../src/asm/assembler'
import { decode, type Instruction } from '../src/cpu/isa'
import { disassemble, explain, type Context } from '../src/cpu/explain'
import { INPUT, OUTPUT } from '../src/cpu/signals'

// Opcodes and source bits from docs/ISA.md.
const OPCODE = {
  HLT: 0x00, LD: 0x01, ADD: 0x02, SUB: 0x03, AND: 0x04, OR: 0x05, XOR: 0x06, SHL: 0x07, SHR: 0x08,
  ST: 0x09, JMP: 0x0a, JZ: 0x0b, JC: 0x0c, CALL: 0x0d, RET: 0x0e, TAB: 0x0f, TBA: 0x10, INCB: 0x11,
  DECB: 0x12, NOP: 0x13,
} as const
type Name = keyof typeof OPCODE
const NAMES = Object.keys(OPCODE) as Name[] // index is the opcode
const IMM = 0
const DIRECT = 1
const REG_B = 2
const INDIRECT_B = 3

const byte = (name: Name, mode = IMM) => (OPCODE[name] << 2) | mode

const LABELS = new Map([[5, 'count'], [12, 'loop']])
const NUMBER = (value: number) => `<${value}>`
const label = (address: number) => LABELS.get(address)

function context(over: Partial<Context> = {}, memory: Map<number, number> = new Map([[5, 7]])): Context {
  return {
    a: 3,
    b: 0,
    z: 0,
    c: 0,
    address: 10,
    read: (at) => {
      if (at === INPUT) return 0x42
      if (at === OUTPUT) return 0x2a
      return memory.get(at) ?? 0
    },
    label,
    number: NUMBER,
    ...over,
  }
}

/** The sentence for one instruction, with the context set by `over`. */
function say(bytes: number[], over: Partial<Context> = {}, memory?: Map<number, number>): string {
  return explain(decode(bytes[0], bytes[1] ?? 0), context(over, memory))
}

describe('explain: the sentence for each instruction and addressing mode', () => {
  test.each<[string, number[], Partial<Context>, string]>([
    ['LD #immediate', [byte('LD'), 9], {}, 'Putting the number <9> into A.'],
    ['LD [label]', [byte('LD', DIRECT), 5], {}, 'Copying the number at `count` (<7>) into A.'],
    ['LD B', [byte('LD', REG_B)], { b: 0 }, 'Copying B (<0>) into A.'],
    ['LD [B]', [byte('LD', INDIRECT_B)], { b: 5 }, 'B holds <5>, so this uses address <5>. Copying the number at `count` (<7>) into A.'],
    ['LD [IN]', [byte('LD', DIRECT), INPUT], {}, 'Copying the input (<66>) into A.'],
    ['LD [OUT]', [byte('LD', DIRECT), OUTPUT], {}, 'Copying the current output (<42>) into A.'],
    ['LD [40], empty memory', [byte('LD', DIRECT), 40], {}, 'Copying the empty memory at address <40> (<0>) into A.'],
    ['LD [253], empty memory', [byte('LD', DIRECT), 253], {}, 'Copying the empty memory at address <253> (<0>) into A.'],
    ['ADD #immediate', [byte('ADD'), 5], { a: 3 }, 'Adding <5> to A: <3> + <5> = <8>.'],
    ['ADD [label], no carry', [byte('ADD', DIRECT), 5], { a: 3 }, 'Adding the number at `count` (<7>) to A: <3> + <7> = <10>.'],
    [
      'ADD [label], carry',
      [byte('ADD', DIRECT), 5],
      { a: 250 },
      'Adding the number at `count` (<7>) to A: <250> + <7> = <257>. That\'s more than one byte can hold, so A keeps <1> and the carry flag turns on.',
    ],
    ['ADD [B], carry', [byte('ADD', INDIRECT_B)], { a: 250, b: 5 }, 'B holds <5>, so this uses address <5>. Adding the number at `count` (<7>) to A: <250> + <7> = <257>. That\'s more than one byte can hold, so A keeps <1> and the carry flag turns on.'],
    ['SUB #immediate, no borrow', [byte('SUB'), 3], { a: 10 }, 'Subtracting <3> from A: <10> − <3> = <7>.'],
    [
      'SUB #immediate, borrow',
      [byte('SUB'), 5],
      { a: 3 },
      'Subtracting <5> from A: <3> − <5> goes below zero, so A wraps around to <254> and the carry flag turns on.',
    ],
    ['AND', [byte('AND', DIRECT), 5], { a: 12 }, 'Keeping only the bits that are on in both A (<12>) and the number at `count` (<7>): <4>.'],
    ['OR', [byte('OR'), 3], { a: 12 }, 'Turning on every bit that is on in either A (<12>) or <3>: <15>.'],
    ['XOR', [byte('XOR'), 10], { a: 12 }, 'Keeping the bits that differ between A (<12>) and <10>: <6>.'],
    ['SHL, top bit out', [byte('SHL')], { a: 129 }, 'Sliding A\'s bits left, which doubles it: <129> becomes <2>. The top bit falls off into the carry flag.'],
    ['SHL, no carry', [byte('SHL')], { a: 3 }, 'Sliding A\'s bits left, which doubles it: <3> becomes <6>.'],
    ['SHR, bottom bit out', [byte('SHR')], { a: 3 }, 'Sliding A\'s bits right, which halves it: <3> becomes <1>. The bottom bit falls off into the carry flag.'],
    ['SHR, no carry', [byte('SHR')], { a: 8 }, 'Sliding A\'s bits right, which halves it: <8> becomes <4>.'],
    ['ST [label]', [byte('ST', DIRECT), 5], { a: 3 }, 'Storing A (<3>) in memory at `count`.'],
    ['ST [OUT]', [byte('ST', DIRECT), OUTPUT], { a: 3 }, 'Sending A (<3>) to the output.'],
    ['ST [IN]', [byte('ST', DIRECT), INPUT], { a: 3 }, 'The input can\'t be written to, so nothing changes.'],
    ['ST [40], no memory', [byte('ST', DIRECT), 40], { a: 3 }, 'There is no memory at address <40>, so nothing is stored.'],
    ['ST [253], no memory', [byte('ST', DIRECT), 253], { a: 3 }, 'There is no memory at address <253>, so nothing is stored.'],
    ['ST [B] to OUT', [byte('ST', INDIRECT_B)], { a: 3, b: 255 }, 'B holds <255>, so this uses address <255>. Sending A (<3>) to the output.'],
    ['ST [B] to 40', [byte('ST', INDIRECT_B)], { a: 3, b: 40 }, 'B holds <40>, so this uses address <40>. There is no memory at address <40>, so nothing is stored.'],
    ['JMP #label', [byte('JMP'), 12], {}, 'Jumping to `loop`.'],
    ['JMP #address', [byte('JMP'), 7], {}, 'Jumping to address <7>.'],
    ['JMP B', [byte('JMP', REG_B)], { b: 20 }, 'Jumping to the address in B (<20>).'],
    ['JZ, taken', [byte('JZ'), 12], { z: 1 }, 'The zero flag is on, so the program jumps to `loop`.'],
    ['JZ, not taken', [byte('JZ'), 12], { z: 0 }, 'The zero flag is off, so the program does not jump and moves to the next instruction.'],
    ['JZ B, taken', [byte('JZ', REG_B)], { z: 1, b: 20 }, 'The zero flag is on, so the program jumps to the address in B (<20>).'],
    ['JC, taken', [byte('JC'), 12], { c: 1 }, 'The carry flag is on, so the program jumps to `loop`.'],
    ['JC, not taken', [byte('JC'), 12], { c: 0 }, 'The carry flag is off, so the program does not jump and moves to the next instruction.'],
    ['JC B, not taken', [byte('JC', REG_B)], { c: 0, b: 20 }, 'The carry flag is off, so the program does not jump and moves to the next instruction.'],
    ['CALL', [byte('CALL'), 12], { address: 10 }, 'Saving the way back (address <12>) in B, then jumping to `loop`.'],
    ['CALL at the end of memory', [byte('CALL'), 7], { address: 254 }, 'Saving the way back (address <0>) in B, then jumping to address <7>.'],
    ['RET', [byte('RET')], { b: 12 }, 'Jumping back to the address saved in B (<12>).'],
    ['TAB', [byte('TAB')], { a: 3 }, 'Copying A (<3>) into B.'],
    ['TBA', [byte('TBA')], { b: 12 }, 'Copying B (<12>) into A.'],
    ['INCB', [byte('INCB')], { b: 5 }, 'Adding <1> to B: <5> becomes <6>.'],
    ['INCB, wrap', [byte('INCB')], { b: 255 }, 'Adding <1> to B: <255> is the most a byte can hold, so it wraps around to <0>.'],
    ['DECB', [byte('DECB')], { b: 5 }, 'Subtracting <1> from B: <5> becomes <4>.'],
    ['DECB, wrap', [byte('DECB')], { b: 0 }, 'Subtracting <1> from B: it can\'t go below <0>, so it wraps around to <255>.'],
    ['NOP', [byte('NOP')], {}, 'Doing nothing for one instruction.'],
    ['HLT', [byte('HLT')], {}, 'Stopping: the program is finished.'],
    ['an invalid opcode (0x14 and up)', [0x50], {}, 'The byte <80> is not an instruction, so the chip stops here.'],
    ['HLT with source bits set', [0x01], {}, 'The byte <1> is not an instruction, so the chip stops here.'],
    ['an invalid byte, top of range', [0xff, 0], {}, 'The byte <255> is not an instruction, so the chip stops here.'],
  ])('%s', (_, bytes, over, expected) => {
    expect(say(bytes, over)).toBe(expected)
  })

  test('the memory is read at the address the instruction uses', () => {
    // a value stored at address 5 is what LD [5] and ADD [5] read
    expect(say([byte('LD', DIRECT), 5], {}, new Map([[5, 99]]))).toBe('Copying the number at `count` (<99>) into A.')
    expect(say([byte('ADD', DIRECT), 5], { a: 1 }, new Map([[5, 99]]))).toBe(
      'Adding the number at `count` (<99>) to A: <1> + <99> = <100>.',
    )
  })

  test('LD [B] names the address held in B first', () => {
    expect(say([byte('LD', INDIRECT_B)], { b: 40 })).toBe(
      'B holds <40>, so this uses address <40>. Copying the empty memory at address <40> (<0>) into A.',
    )
  })
})

/** Every number in a sentence, read from the `<n>` markers. */
const numbersIn = (text: string) => [...text.matchAll(/<(\d+)>/g)].map((m) => Number(m[1]))

describe('explain: the arithmetic matches docs/ISA.md for every value', () => {
  test('ADD: A += src, carry out of bit 7', () => {
    const wrong: string[] = []
    for (let a = 0; a < 256; a++) {
      for (let v = 0; v < 256; v++) {
        const text = say([byte('ADD'), v], { a })
        const sum = a + v
        const carry = text.includes('carry flag turns on')
        const ok = numbersIn(text).slice(0, 4).join() === [v, a, v, sum].join() && carry === sum > 255
        if (!ok || (carry && numbersIn(text)[4] !== (sum & 255))) wrong.push(text)
      }
    }
    expect(wrong.slice(0, 3)).toEqual([])
  })

  test('SUB: A -= src, borrow when A < src', () => {
    const wrong: string[] = []
    for (let a = 0; a < 256; a++) {
      for (let v = 0; v < 256; v++) {
        const text = say([byte('SUB'), v], { a })
        const difference = a - v
        const carry = text.includes('carry flag turns on')
        if (numbersIn(text)[3] !== (difference & 255) || carry !== difference < 0) wrong.push(text)
      }
    }
    expect(wrong.slice(0, 3)).toEqual([])
  })

  test('AND, OR and XOR compute the bitwise result', () => {
    for (let a = 0; a < 256; a += 3) {
      for (let v = 0; v < 256; v += 5) {
        expect(numbersIn(say([byte('AND'), v], { a })).at(-1)).toBe(a & v)
        expect(numbersIn(say([byte('OR'), v], { a })).at(-1)).toBe(a | v)
        expect(numbersIn(say([byte('XOR'), v], { a })).at(-1)).toBe(a ^ v)
      }
    }
  })

  test('SHL and SHR move the bit that falls off into carry', () => {
    for (let a = 0; a < 256; a++) {
      const left = say([byte('SHL')], { a })
      expect(numbersIn(left).at(-1), left).toBe((a << 1) & 255)
      expect(left.includes('top bit falls off'), left).toBe((a & 128) !== 0)
      const right = say([byte('SHR')], { a })
      expect(numbersIn(right).at(-1), right).toBe(a >> 1)
      expect(right.includes('bottom bit falls off'), right).toBe((a & 1) !== 0)
    }
  })

  test('INCB and DECB wrap around at 0 and 255', () => {
    for (let b = 0; b < 256; b++) {
      const up = say([byte('INCB')], { b })
      expect(numbersIn(up).at(-1), up).toBe((b + 1) & 255)
      const down = say([byte('DECB')], { b })
      expect(numbersIn(down).at(-1), down).toBe((b - 1) & 255)
    }
  })
})

describe('explain: sentence rules', () => {
  // every opcode byte, several operands, and a spread of live values
  const cases = Array.from({ length: 256 }, (_, opcode) => opcode).flatMap((opcode) =>
    [0, 5, 12, 31, 32, 127, 253, 254, 255].flatMap((operand) =>
      [0, 3, 200, 255].flatMap((a) =>
        [0, 5, 255].flatMap((b) =>
          [0, 1].flatMap((z) => [0, 1].map((c) => ({ bytes: [opcode, operand], over: { a, b, z, c, address: 250 } }))),
        ),
      ),
    ),
  )

  test('every sentence starts with a capital, ends with a full stop, and has no broken text', () => {
    const problems: string[] = []
    for (const { bytes, over } of cases) {
      const text = say(bytes, over, new Map(Array.from({ length: 32 }, (_, k) => [k, (k * 37 + 11) & 255])))
      const parts = text.split(/(?<=\.) /)
      const bad =
        /undefined|NaN|``|[—–]/.test(text) ||
        text.replace(/<\d+>/g, '').match(/\d/) !== null ||
        parts.some((part) => !/^[A-Z]/.test(part) || !part.endsWith('.'))
      if (bad) problems.push(`${bytes.join(',')} over=${JSON.stringify(over)}: ${text}`)
    }
    expect(problems.slice(0, 5)).toEqual([])
  })

  test('every number goes through ctx.number', () => {
    // with a number function that marks numbers, no bare digit is left in the text
    expect(say([byte('ADD'), 5], { a: 9 })).not.toMatch(/(^|[^<\w])\d/)
    expect(say([byte('DECB')], { b: 0 })).not.toMatch(/(^|[^<\w])\d/)
  })

  test('the label name is in backticks wherever a label is shown', () => {
    expect(say([byte('JMP'), 12])).toContain('`loop`')
    expect(say([byte('ST', DIRECT), 5])).toContain('`count`')
    expect(say([byte('LD', DIRECT), 5])).toContain('`count`')
  })
})

describe('disassemble', () => {
  const plain = { label: () => undefined, number: String }

  test.each<[number[], string]>([
    [[byte('LD'), 5], 'LD #5'],
    [[byte('ADD', DIRECT), 5], 'ADD [5]'],
    [[byte('ADD', REG_B)], 'ADD B'],
    [[byte('ST', INDIRECT_B)], 'ST [B]'],
    [[byte('ST', DIRECT), INPUT], 'ST [IN]'],
    [[byte('ST', DIRECT), OUTPUT], 'ST [OUT]'],
    [[byte('JMP'), OUTPUT], 'JMP OUT'],
    [[byte('CALL'), 7], 'CALL 7'],
    [[byte('SHL')], 'SHL'],
    [[0x50], '(not an instruction: 80)'],
    [[0x01], '(not an instruction: 1)'],
  ])('%j is written as %s', (bytes, text) => {
    expect(disassemble(decode(bytes[0], bytes[1] ?? 0), plain)).toBe(text)
  })

  test('uses label names when there are any', () => {
    expect(disassemble(decode(byte('JMP'), 12), { label: label, number: String })).toBe('JMP loop')
    expect(disassemble(decode(byte('ST', DIRECT), 5), { label: label, number: String })).toBe('ST [count]')
  })

  test('every valid instruction assembles back to the same bytes', () => {
    const checked: string[] = []
    for (let opcode = 0; opcode < 256; opcode++) {
      for (let operand = 0; operand < 256; operand++) {
        const instruction: Instruction = decode(opcode, operand)
        if (!instruction.mnemonic) continue
        const text = disassemble(instruction, plain)
        const expected = instruction.operand === null ? [opcode] : [opcode, instruction.operand]
        const got = [...assemble(text).bytes]
        if (got.join(',') !== expected.join(',')) checked.push(`${text}: ${got} != ${expected}`)
      }
    }
    expect(checked.slice(0, 5)).toEqual([])
  })
})

/** The `valid` rule in src/fsm.v, for opc = byte[7:2] and src = byte[1:0]. */
function verilogValid(opcode: number): boolean {
  const opc = opcode >> 2
  const src = opcode & 3
  switch (opc) {
    case 0x01: case 0x02: case 0x03: case 0x04: case 0x05: case 0x06:
      return true
    case 0x09:
      return src === 1 || src === 3
    case 0x0a: case 0x0b: case 0x0c:
      return src === 0 || src === 2
    case 0x00: case 0x07: case 0x08: case 0x0d: case 0x0e: case 0x0f: case 0x10: case 0x11: case 0x12: case 0x13:
      return src === 0
    default:
      return false
  }
}

describe('decode', () => {
  test('every opcode byte is valid exactly when src/fsm.v says so', () => {
    const mismatched: number[] = []
    for (let opcode = 0; opcode < 256; opcode++) {
      const instruction = decode(opcode, 0x5a)
      if ((instruction.mnemonic !== null) !== verilogValid(opcode)) mismatched.push(opcode)
    }
    expect(mismatched.map((b) => b.toString(16))).toEqual([])
  })

  test('valid bytes name the instruction their opcode belongs to, with the right mode and operand', () => {
    for (let opcode = 0; opcode < 256; opcode++) {
      const instruction = decode(opcode, 0x5a)
      expect(instruction.opcodeByte).toBe(opcode)
      expect(instruction.mode).toBe(opcode & 3)
      if (!instruction.mnemonic) {
        expect(instruction.operand).toBeNull()
        continue
      }
      expect(instruction.mnemonic).toBe(NAMES[opcode >> 2])
      const usesOperand = instruction.mode === IMM || instruction.mode === DIRECT
      const takesOperand = ['LD', 'ADD', 'SUB', 'AND', 'OR', 'XOR', 'ST', 'JMP', 'JZ', 'JC', 'CALL'].includes(
        instruction.mnemonic,
      )
      expect(instruction.operand, `${opcode}`).toBe(takesOperand && usesOperand ? 0x5a : null)
    }
  })

  test('the opcodes match the table in docs/ISA.md', () => {
    NAMES.forEach((name, opcode) => expect(OPCODE[name]).toBe(opcode))
    expect(NAMES).toHaveLength(20)
  })
})
