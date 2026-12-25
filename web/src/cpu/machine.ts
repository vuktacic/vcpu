import type { Program } from '../asm/assembler'
import { Sim } from '../sim/sim'
import { explain, type Context } from './explain'
import { ALU, decode, DIRECT, INDIRECT_B, type Instruction } from './isa'
import { INPUT, LOAD, OUTPUT, RAM_BYTES, Signals, STROBE, type State } from './signals'

export const SPEEDS = [1, 2, 4, 8, 15, 30, 60, 1000] as const
export const DEFAULT_SPEED = 4
/** Above this many ticks a second, activity is blended instead of flashed. */
export const FLASH_LIMIT = 8
const STEP_SPEED = 6
const LOAD_SECONDS = 1.5
const HISTORY_LIMIT = 500
const OUTPUT_LIMIT = 200
/** Longest stretch of time to catch up on, so a hidden tab doesn't come back in a burst. */
const MAX_CATCH_UP = 0.1

export type Mode = 'empty' | 'loading' | 'stopped' | 'running' | 'stepping'

export interface HistoryEntry {
  id: number
  address: number
  instruction: Instruction
  /** Values before the instruction took effect. */
  before: Omit<Context, 'number' | 'label' | 'read'> & { value: number }
  after: { a: number; b: number; pc: number; z: number; c: number }
  /** Input value this instruction read. */
  input?: number
  /** Value it sent to the output. */
  output?: number
  /** RAM byte it wrote. */
  wrote?: { address: number; value: number }
}

interface Pins { ui: number; uio: number; rst: number }

function loadSequence(bytes: Uint8Array): Pins[] {
  const hold = (pins: Pins, ticks = 4) => Array<Pins>(ticks).fill(pins)
  const sequence = [...hold({ ui: 0, uio: 0, rst: 0 }), ...hold({ ui: 0, uio: LOAD, rst: 1 })]
  for (let i = 0; i < RAM_BYTES; i++) {
    const ui = bytes[i] ?? 0
    sequence.push(...hold({ ui, uio: LOAD | STROBE, rst: 1 }), ...hold({ ui, uio: LOAD, rst: 1 }))
  }
  return sequence
}

/** The chip plus everything a visitor can do to it. The only owner of simulation state. */
export class Machine {
  readonly sim = new Sim()
  readonly signals = new Signals(this.sim)
  mode: Mode = 'empty'
  speed: number = DEFAULT_SPEED
  program: Program | null = null
  /** Every value written to the output since loading, newest last. */
  outputs: number[] = []
  history: HistoryEntry[] = []
  instructions = 0
  ticks = 0
  inputs: readonly number[] = [0]
  inputIndex = 0
  /** RAM address written most recently. */
  lastWrite: number | null = null
  /** Address of the instruction in progress, or about to start. */
  address = 0
  /** Called after every tick with the nets that changed. */
  onTick: (changed: readonly number[], blended: boolean) => void = () => {}

  private queue: Pins[] = []
  private queueAt = 0
  private afterLoad: 'running' | 'stopped' = 'stopped'
  private owed = 0

  get halted(): boolean {
    return this.mode !== 'loading' && this.signals.state === 'halt'
  }

  /** True when the last instruction has finished and the next hasn't begun. */
  get betweenInstructions(): boolean {
    return this.signals.state === 'fetch' || this.halted
  }

  get loadProgress(): number {
    return this.queue.length ? this.queueAt / this.queue.length : 0
  }

  load(program: Program, then: 'running' | 'stopped'): void {
    this.program = program
    this.queue = loadSequence(program.bytes)
    this.queueAt = 0
    this.afterLoad = then
    this.owed = 0
    this.mode = 'loading'
    this.outputs = []
    this.history = []
    this.instructions = 0
    this.ticks = 0
    this.lastWrite = null
    this.address = 0
    this.inputIndex = 0
  }

  restart(): void {
    if (this.program) this.load(this.program, 'stopped')
  }

  run(): void {
    if (this.mode === 'empty' || this.mode === 'loading' || this.halted) return
    this.mode = 'running'
    this.owed = 0
  }

  stop(): void {
    if (this.mode === 'loading') this.afterLoad = 'stopped'
    else if (this.mode !== 'empty') this.mode = 'stopped'
  }

  /** Finish the current instruction, or do the next one. Pressing again skips the wait. */
  step(): void {
    if (this.mode === 'empty' || this.mode === 'loading') return
    while (this.mode === 'stepping') this.tick()
    if (this.halted) return
    this.mode = 'stepping'
    this.owed = 1 // the first tick happens at once
  }

  setInputs(values: readonly number[]): void {
    this.inputs = values.length ? [...values] : [0]
    this.inputIndex = 0
    if (this.mode !== 'loading') this.drivePins()
  }

  get input(): number {
    return this.inputs[this.inputIndex]
  }

  /** Let real time pass. */
  advance(seconds: number): void {
    const rate =
      this.mode === 'loading' ? this.queue.length / LOAD_SECONDS
      : this.mode === 'stepping' ? STEP_SPEED
      : this.mode === 'running' ? this.speed
      : 0
    if (!rate) return
    const mode = this.mode
    this.owed += Math.min(seconds, MAX_CATCH_UP) * rate
    while (this.owed >= 1 && this.mode === mode) {
      this.owed--
      this.tick()
    }
  }

  /** Finish loading without the animation. */
  finishLoading(): void {
    while (this.mode === 'loading') this.tick()
  }

  tick(): void {
    if (this.mode === 'loading') this.loadTick()
    else if (this.mode !== 'empty' && !this.halted) this.cpuTick()
  }

  // ---- what the CPU is doing ----

  /** The instruction in progress, or about to start, as the chip will actually see it. */
  get instruction(): Instruction {
    const { signals } = this
    const state = signals.state
    const byte = (offset: number) => signals.read((this.address + offset) & 255)
    if (state === 'fetch' || state === 'decode') return decode(byte(0), byte(1))
    return decode(signals.ir, state === 'operand' ? byte(1) : signals.op)
  }

  context(label: Context['label'], number: Context['number']): Context {
    const { a, b, z, c } = this.signals
    return { a, b, z, c, address: this.address, read: (at) => this.signals.read(at), label, number }
  }

  /** Address of the byte the CPU is being handed right now. */
  get reading(): number | null {
    if (this.mode === 'empty' || this.mode === 'loading') return null
    const { state, lastAddr } = this.signals
    if (state === 'decode' || state === 'operand') return lastAddr
    return state === 'execute' && this.usesMemory(this.instruction) ? lastAddr : null
  }

  private usesMemory(i: Instruction): boolean {
    return i.mnemonic !== null && ALU.has(i.mnemonic) && (i.mode === DIRECT || i.mode === INDIRECT_B)
  }

  // ---- ticks ----

  private drivePins(): void {
    this.sim.setPins(this.input, 0, 1)
    this.sim.settle()
  }

  private loadTick(): void {
    const pins = this.queue[this.queueAt]
    if (pins) {
      this.queueAt++
      this.sim.setPins(pins.ui, pins.uio, pins.rst)
    } else {
      this.sim.setPins(this.input, 0, 1) // release LOAD and wait for the CPU to wake
    }
    this.sim.tick()
    this.onTick(this.sim.changed, true)
    if (!pins && this.signals.state === 'fetch') {
      this.mode = this.afterLoad
      this.owed = 0
    }
  }

  private cpuTick(): void {
    const { signals } = this
    const state: State = signals.state
    const { lastAddr } = signals
    const instruction = this.instruction
    const consumed =
      lastAddr === INPUT &&
      (state === 'decode' || state === 'operand' || (state === 'execute' && this.usesMemory(instruction)))
    const { a, b, z, c, inputPins } = signals

    this.sim.setPins(this.input, 0, 1)
    this.sim.tick()
    this.ticks++
    this.onTick(this.sim.changed, this.mode === 'running' && this.speed > FLASH_LIMIT)

    if (state === 'execute') {
      const target = instruction.mode === INDIRECT_B ? b : (instruction.operand ?? 0)
      const stored = instruction.mnemonic === 'ST'
      const value = this.usesMemory(instruction) ? (consumed ? inputPins : signals.read(target)) : 0
      const entry: HistoryEntry = {
        id: ++this.instructions,
        address: this.address,
        instruction,
        before: { a, b, z, c, address: this.address, value },
        after: { a: signals.a, b: signals.b, pc: signals.pc, z: signals.z, c: signals.c },
      }
      if (consumed) entry.input = inputPins
      if (stored && target === OUTPUT) {
        entry.output = a
        this.outputs.push(a)
        if (this.outputs.length > OUTPUT_LIMIT) this.outputs.shift()
      }
      if (stored && target < RAM_BYTES) {
        entry.wrote = { address: target, value: a }
        this.lastWrite = target
      }
      this.history.push(entry)
      if (this.history.length > HISTORY_LIMIT) this.history.shift()
      if (signals.state === 'fetch') this.address = signals.pc
      if (this.mode === 'stepping') this.mode = 'stopped'
    }
    if (consumed && this.inputIndex < this.inputs.length - 1) {
      this.inputIndex++
      this.drivePins()
    }
    if (this.halted) this.mode = 'stopped'
  }
}

/** Explain a finished instruction with the values it actually saw. */
export function explainEntry(entry: HistoryEntry, label: Context['label'], number: Context['number']): string {
  return explain(entry.instruction, { ...entry.before, read: () => entry.before.value, label, number })
}
