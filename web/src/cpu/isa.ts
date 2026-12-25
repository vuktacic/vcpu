export const IMM = 0
export const DIRECT = 1
export const REG_B = 2
export const INDIRECT_B = 3
export type Mode = 0 | 1 | 2 | 3

export const ALU_MODES = [IMM, DIRECT, REG_B, INDIRECT_B] as const
const JUMP_MODES = [IMM, REG_B] as const
const NONE = [] as const

export const INSTRUCTIONS = {
  HLT: { opcode: 0x00, modes: NONE },
  LD: { opcode: 0x01, modes: ALU_MODES },
  ADD: { opcode: 0x02, modes: ALU_MODES },
  SUB: { opcode: 0x03, modes: ALU_MODES },
  AND: { opcode: 0x04, modes: ALU_MODES },
  OR: { opcode: 0x05, modes: ALU_MODES },
  XOR: { opcode: 0x06, modes: ALU_MODES },
  SHL: { opcode: 0x07, modes: NONE },
  SHR: { opcode: 0x08, modes: NONE },
  ST: { opcode: 0x09, modes: [DIRECT, INDIRECT_B] },
  JMP: { opcode: 0x0a, modes: JUMP_MODES },
  JZ: { opcode: 0x0b, modes: JUMP_MODES },
  JC: { opcode: 0x0c, modes: JUMP_MODES },
  CALL: { opcode: 0x0d, modes: [IMM] },
  RET: { opcode: 0x0e, modes: NONE },
  TAB: { opcode: 0x0f, modes: NONE },
  TBA: { opcode: 0x10, modes: NONE },
  INCB: { opcode: 0x11, modes: NONE },
  DECB: { opcode: 0x12, modes: NONE },
  NOP: { opcode: 0x13, modes: NONE },
} as const satisfies Record<string, { opcode: number; modes: readonly Mode[] }>

export type Mnemonic = keyof typeof INSTRUCTIONS
export const JUMPS: ReadonlySet<string> = new Set(['JMP', 'JZ', 'JC', 'CALL'])
/** Instructions that take a value and put a result in A. */
export const ALU: ReadonlySet<string> = new Set(['LD', 'ADD', 'SUB', 'AND', 'OR', 'XOR'])

const byOpcode = Object.keys(INSTRUCTIONS) as Mnemonic[] // opcodes run 0, 1, 2... in this order

export interface Instruction {
  /** Null when the byte is not a real instruction; the chip stops on those. */
  mnemonic: Mnemonic | null
  mode: Mode
  /** The second byte, when the instruction has one. */
  operand: number | null
  opcodeByte: number
}

export function decode(opcodeByte: number, operand: number): Instruction {
  const mode = (opcodeByte & 3) as Mode
  const mnemonic = byOpcode[opcodeByte >> 2] as Mnemonic | undefined
  const modes: readonly Mode[] = mnemonic ? INSTRUCTIONS[mnemonic].modes : NONE
  const valid = mnemonic && (modes.length ? modes.includes(mode) : mode === 0)
  return {
    mnemonic: valid ? mnemonic : null,
    mode,
    operand: valid && modes.length && mode <= DIRECT ? operand : null,
    opcodeByte,
  }
}
