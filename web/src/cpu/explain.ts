import { ALU, DIRECT, IMM, INDIRECT_B, REG_B, type Instruction } from './isa'
import { INPUT, OUTPUT, RAM_BYTES } from './signals'

/** The live values an explanation can mention. */
export interface Context {
  a: number
  b: number
  z: number
  c: number
  /** Address of the instruction. */
  address: number
  read: (address: number) => number
  /** The program's name for a RAM address, if it has one. */
  label: (address: number) => string | undefined
  /** How to write a number (decimal or hex). */
  number: (value: number) => string
}

/** The instruction as it would be written in a program. */
export function disassemble(i: Instruction, ctx: Pick<Context, 'label' | 'number'>): string {
  if (!i.mnemonic) return `(not an instruction: ${ctx.number(i.opcodeByte)})`
  const name = (address: number) =>
    address === INPUT ? 'IN' : address === OUTPUT ? 'OUT' : (ctx.label(address) ?? ctx.number(address))
  if (i.operand !== null) {
    if (i.mode === DIRECT) return `${i.mnemonic} [${name(i.operand)}]`
    return ALU.has(i.mnemonic) ? `${i.mnemonic} #${ctx.number(i.operand)}` : `${i.mnemonic} ${name(i.operand)}`
  }
  return i.mode === REG_B ? `${i.mnemonic} B` : i.mode === INDIRECT_B ? `${i.mnemonic} [B]` : i.mnemonic
}

function place(address: number, ctx: Context): string {
  const label = ctx.label(address)
  return label ? `\`${label}\`` : `address ${ctx.number(address)}`
}

/** One plain sentence about what an instruction is doing, using live values. */
export function explain(i: Instruction, ctx: Context): string {
  const { a, b, z, c, number: n } = ctx
  if (!i.mnemonic) return `The byte ${n(i.opcodeByte)} is not an instruction, so the chip stops here.`

  const address = i.mode === INDIRECT_B ? b : (i.operand ?? 0)
  const viaB = i.mode === INDIRECT_B ? `B holds ${n(b)}, so this uses address ${n(b)}. ` : ''
  const value = i.mode === IMM ? (i.operand ?? 0) : i.mode === REG_B ? b : ctx.read(address)
  // a noun phrase for the value being used, with the value itself
  const source =
    i.mode === IMM ? n(value)
    : i.mode === REG_B ? `B (${n(value)})`
    : address === INPUT ? `the input (${n(value)})`
    : address === OUTPUT ? `the current output (${n(value)})`
    : address >= RAM_BYTES ? `the empty memory at address ${n(address)} (${n(value)})`
    : `the number at ${place(address, ctx)} (${n(value)})`
  const target = i.mode === REG_B ? `the address in B (${n(b)})` : place(i.operand ?? 0, ctx)

  switch (i.mnemonic) {
    case 'LD':
      return i.mode === IMM ? `Putting the number ${source} into A.` : `${viaB}Copying ${source} into A.`
    case 'ADD': {
      const sum = a + value
      const wrap = sum > 255 ? ` That's more than one byte can hold, so A keeps ${n(sum & 255)} and the carry flag turns on.` : ''
      return `${viaB}Adding ${source} to A: ${n(a)} + ${n(value)} = ${n(sum)}.${wrap}`
    }
    case 'SUB': {
      const difference = a - value
      if (difference >= 0) return `${viaB}Subtracting ${source} from A: ${n(a)} − ${n(value)} = ${n(difference)}.`
      return `${viaB}Subtracting ${source} from A: ${n(a)} − ${n(value)} goes below zero, so A wraps around to ${n(difference & 255)} and the carry flag turns on.`
    }
    case 'AND':
      return `${viaB}Keeping only the bits that are on in both A (${n(a)}) and ${source}: ${n(a & value)}.`
    case 'OR':
      return `${viaB}Turning on every bit that is on in either A (${n(a)}) or ${source}: ${n(a | value)}.`
    case 'XOR':
      return `${viaB}Keeping the bits that differ between A (${n(a)}) and ${source}: ${n(a ^ value)}.`
    case 'SHL':
      return `Sliding A's bits left, which doubles it: ${n(a)} becomes ${n((a << 1) & 255)}.${a & 128 ? ' The top bit falls off into the carry flag.' : ''}`
    case 'SHR':
      return `Sliding A's bits right, which halves it: ${n(a)} becomes ${n(a >> 1)}.${a & 1 ? ' The bottom bit falls off into the carry flag.' : ''}`
    case 'ST':
      if (address === OUTPUT) return `${viaB}Sending A (${n(a)}) to the output.`
      if (address === INPUT) return `${viaB}The input can't be written to, so nothing changes.`
      if (address >= RAM_BYTES) return `${viaB}There is no memory at address ${n(address)}, so nothing is stored.`
      return `${viaB}Storing A (${n(a)}) in memory at ${place(address, ctx)}.`
    case 'JMP':
      return `Jumping to ${target}.`
    case 'JZ':
      return z ? `The zero flag is on, so the program jumps to ${target}.` : 'The zero flag is off, so the program does not jump and moves to the next instruction.'
    case 'JC':
      return c ? `The carry flag is on, so the program jumps to ${target}.` : 'The carry flag is off, so the program does not jump and moves to the next instruction.'
    case 'CALL':
      return `Saving the way back (address ${n((ctx.address + 2) & 255)}) in B, then jumping to ${target}.`
    case 'RET':
      return `Jumping back to the address saved in B (${n(b)}).`
    case 'TAB':
      return `Copying A (${n(a)}) into B.`
    case 'TBA':
      return `Copying B (${n(b)}) into A.`
    case 'INCB':
      return b === 255 ? `Adding ${n(1)} to B: ${n(255)} is the most a byte can hold, so it wraps around to ${n(0)}.` : `Adding ${n(1)} to B: ${n(b)} becomes ${n(b + 1)}.`
    case 'DECB':
      return b === 0 ? `Subtracting ${n(1)} from B: it can't go below ${n(0)}, so it wraps around to ${n(255)}.` : `Subtracting ${n(1)} from B: ${n(b)} becomes ${n(b - 1)}.`
    case 'NOP':
      return 'Doing nothing for one instruction.'
    case 'HLT':
      return 'Stopping: the program is finished.'
  }
}
