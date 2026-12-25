// The gate simulation against the real Verilog in src/, on every tick.
// TypeScript drives the pins and records them; one testbench replays all cases through iverilog.
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { assemble, type Program } from '../src/asm/assembler'
import { decode, INSTRUCTIONS } from '../src/cpu/isa'
import { Machine } from '../src/cpu/machine'
import { DUMP, LOAD, Signals, STROBE, type State } from '../src/cpu/signals'
import { netlist, Sim } from '../src/sim/sim'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const SOURCES = ['project', 'alu', 'regs', 'pc', 'mem', 'loader', 'fsm'].map((n) => path(`../../src/${n}.v`))
const STATES: State[] = ['fetch', 'decode', 'operand', 'memory', 'execute', 'halt', 'loading']
const FIELDS = ['uo_out', 'uio_out', 'uio_oe', 'A', 'B', 'PC', 'Z', 'C', 'IR', 'operand', 'last_addr',
  'out_reg', 'state', 'RAM']

const hex = (value: number, digits = 2) => value.toString(16).padStart(digits, '0')

/** The pins of every tick of one case, and what the gate simulation showed after each. */
class Trace {
  pins: string[] = []
  seen: string[] = []
  /** uo_out after each tick. */
  uo: number[] = []
  signals!: Signals
  private ui = 0
  private uio = 0
  private rst = 0

  sim!: Sim

  constructor() {
    this.record(new Sim())
  }

  /** Watch a simulator: whoever drives it, its pins and results land here. */
  record(sim: Sim): void {
    this.sim = sim
    this.signals = new Signals(sim)
    const setPins = sim.setPins.bind(sim)
    const tick = sim.tick.bind(sim)
    let fresh = '1' // bit 24 tells the testbench to zero the chip first, matching a new Sim
    sim.setPins = (ui, uio, rst) => {
      this.ui = ui
      this.uio = uio
      this.rst = rst
      setPins(ui, uio, rst)
    }
    sim.tick = () => {
      tick()
      this.pins.push(fresh + hex(this.ui) + hex(this.uio) + hex(this.rst))
      this.seen.push(this.snapshot())
      fresh = '0'
    }
  }

  private snapshot(): string {
    const s = this.signals
    const { values } = this.sim
    const { ports, signals } = netlist
    // at most one state wire at a time
    const active = Object.values(signals.state).filter((net) => values[net]).length
    const state = active > 1 ? 'x' : String(STATES.indexOf(s.state))
    let ram = ''
    for (let i = 0; i < 32; i++) ram += hex(s.ram(i))
    this.uo.push(s.outputPins)
    return [hex(s.outputPins), hex(s.statusPins), hex(this.sim.read(ports.uio_oe)), hex(s.a), hex(s.b),
      hex(s.pc), s.z, s.c, hex(s.ir), hex(s.op), hex(s.lastAddr), hex(s.outReg), state, ram].join(' ')
  }

  hold(ui: number, uio: number, ticks = 4, rst = 1): void {
    for (let i = 0; i < ticks; i++) {
      this.sim.setPins(ui, uio, rst)
      this.sim.tick()
    }
  }

  reset(ui = 0, uio = 0): void {
    this.hold(ui, uio, 4, 0)
  }

  strobe(ui: number, uio: number): void {
    this.hold(ui, uio | STROBE)
    this.hold(ui, uio)
  }

  load(bytes: ArrayLike<number>): void {
    this.hold(0, LOAD)
    for (let i = 0; i < bytes.length; i++) this.strobe(bytes[i], LOAD)
  }

  ram(): number[] {
    return Array.from({ length: 32 }, (_, i) => this.signals.ram(i))
  }
}

function asm(name: string): Program {
  return assemble(readFileSync(path(`../../assembly/${name}.asm`), 'utf8'))
}


/** A Machine whose ticks are recorded, loading and then running a program. */
function start(trace: Trace, program: Program, inputs: number[] = [0]): Machine {
  const machine = new Machine()
  trace.record(machine.sim)
  machine.setInputs(inputs)
  machine.load(program, 'running')
  return machine
}

/** Run until halted or out of ticks; a halted chip is then clocked a few more times. */
function run(trace: Trace, machine: Machine, ticks: number): void {
  machine.finishLoading()
  for (let i = 0; i < ticks && !machine.halted; i++) machine.tick()
  if (machine.halted) trace.hold(machine.input, 0, 6)
}

// mulberry32: small and seeded, so a failure can be repeated
function random(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below)
  }
}

const VALID = Object.values(INSTRUCTIONS).flatMap(({ opcode, modes }) =>
  modes.length ? modes.map((mode) => (opcode << 2) | mode) : [opcode << 2],
)

/** Mostly real instructions, so programs live long enough to be interesting. */
function randomProgram(next: (below: number) => number): Uint8Array {
  const opcode = () => (next(8) ? VALID[1 + next(VALID.length - 1)] : next(256))
  const operand = () => [next(32), next(32), next(32), 254, 255, 32 + next(222), opcode()][next(7)]
  const bytes: number[] = []
  while (bytes.length < 32) {
    const byte = opcode()
    bytes.push(byte)
    const i = decode(byte, 0)
    if (i.operand !== null) bytes.push(operand())
  }
  return Uint8Array.from(bytes.slice(0, 32))
}

const coverage = { instructions: new Set<string>(), states: new Set<string>(), high: 0, invalid: 0 }

function note(trace: Trace): void {
  const s = trace.signals
  const state = s.state
  coverage.states.add(state)
  if (state === 'decode' && s.lastAddr >= 254) coverage.high++
  if (state === 'execute') {
    const i = decode(s.ir, 0)
    if (i.mnemonic) coverage.instructions.add(`${i.mnemonic}/${i.mode}`)
    else coverage.invalid++
  }
}

const cases: Record<string, (trace: Trace) => void> = {}

const programCase = (title: string, name: string, inputs: number[], ticks: number, outputs: number[]) => {
  cases[title] = (trace) => {
    const machine = start(trace, asm(name), inputs)
    run(trace, machine, ticks)
    expect(machine.outputs.slice(0, outputs.length)).toEqual(outputs)
  }
}

programCase('add', 'add', [0], 100, [179])
programCase('countdown', 'countdown', [5], 1000, [5, 4, 3, 2, 1, 0])
// past the 255 wrap
cases.counter = (trace) => {
  const machine = start(trace, asm('counter'))
  run(trace, machine, 3300)
  // past the 255 wrap; only the latest 200 outputs are kept
  expect(machine.outputs.join()).toContain('254,255,0,1,2')
}
programCase('divide', 'divide', [42, 6], 1000, [7])
programCase('echo', 'echo', [7], 200, [7, 7])
programCase('fibonacci', 'fibonacci', [0], 600, [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 121])
programCase('multiply', 'multiply', [6, 7], 2000, [42])
programCase('naive-multiply', 'naive-multiply', [6, 7], 2000, [42])
for (const name of ['multiply', 'naive-multiply']) {
  for (const inputs of [[6, 0], [0, 7], [0, 0]]) {
    programCase(`${name} by zero ${inputs}`, name, inputs, 2000, [0])
  }
}
programCase('divide by zero', 'divide', [42, 0], 1000, [0])

cases['input list consumption and a new list mid-run'] = (trace) => {
  const source = 'loop: LD [IN]\nST [OUT]\nLD #254\nTAB\nLD [B]\nST [OUT]\nADD [IN]\nSUB [B]\nJMP loop'
  const machine = start(trace, assemble(source), [3, 4, 5, 6, 7])
  run(trace, machine, 70)
  machine.setInputs([200, 100, 50])
  run(trace, machine, 90)
}

cases['instructions fetched from the input and output addresses'] = (trace) => {
  // address 254 is the input, so the input list is the program: NOP, then 255 reads out_reg (HLT)
  const machine = start(trace, assemble('JMP 254'), [INSTRUCTIONS.NOP.opcode << 2, 0])
  run(trace, machine, 40)
}

cases['DUMP after a run'] = (trace) => {
  trace.reset()
  trace.load(asm('multiply').bytes)
  trace.hold(6, 0, 8)
  for (let i = 0; i < 600; i++) trace.hold(i < 12 ? 6 : 7, 0, 1)
  expect(trace.signals.state).toBe('halt')
  const ram = trace.ram()
  trace.hold(0, DUMP, 6)
  const dumped: number[] = []
  for (let i = 0; i < 34; i++) {
    trace.strobe(0xa5, DUMP)
    dumped.push(trace.uo.at(-1)!)
  }
  expect(dumped).toEqual([...ram, ...ram.slice(0, 2)])
  trace.hold(0, 0, 8)
  expect(trace.signals.state).toBe('halt')
}

cases['DUMP while LOAD is held: LOAD wins'] = (trace) => {
  trace.reset()
  trace.hold(0, LOAD | DUMP, 6)
  for (let i = 0; i < 34; i++) trace.strobe(100 + i, LOAD | DUMP)
  expect(trace.ram().slice(0, 4)).toEqual([132, 133, 102, 103])
  // DUMP going off, on and off while LOAD stays does nothing special
  trace.hold(9, LOAD, 6)
  trace.strobe(9, LOAD)
  trace.hold(9, LOAD | DUMP, 6)
  trace.strobe(10, LOAD | DUMP)
  trace.hold(9, LOAD, 6)
  trace.hold(9, 0, 20)
}

cases['leaving LOAD with DUMP on'] = (trace) => {
  trace.reset()
  trace.load([11, 22, 33])
  trace.hold(0, LOAD | DUMP, 6)
  trace.hold(0, DUMP, 8)
  expect(trace.signals.state).toBe('loading')
  const dumped: number[] = []
  for (let i = 0; i < 3; i++) {
    trace.strobe(0, DUMP)
    dumped.push(trace.uo.at(-1)!)
  }
  expect(dumped).toEqual([11, 22, 33])
  // LOAD again in the middle of a dump, then both off at once
  trace.strobe(44, LOAD | DUMP)
  trace.hold(0, 0, 20)
  trace.hold(0, DUMP, 8)
  trace.strobe(0, DUMP)
  trace.hold(0, 0, 20)
}

cases['STROBE held for a long time'] = (trace) => {
  trace.reset()
  trace.hold(0, LOAD, 6)
  trace.hold(55, LOAD | STROBE, 200)
  trace.hold(66, LOAD | STROBE, 50)
  expect(trace.ram().slice(0, 2)).toEqual([55, 0])
  trace.hold(66, LOAD, 6)
  trace.strobe(77, LOAD)
  trace.hold(0, STROBE, 30)
  trace.hold(0, 0, 10)
  trace.hold(0, STROBE, 30)
  // STROBE already high when LOAD and DUMP rise
  trace.hold(88, LOAD | STROBE, 20)
  trace.hold(0, STROBE, 10)
  trace.hold(0, DUMP | STROBE, 30)
  trace.hold(0, DUMP, 10)
  trace.strobe(0, DUMP)
}

cases['reset in the middle of a run'] = (trace) => {
  const machine = start(trace, asm('fibonacci'))
  run(trace, machine, 100)
  // every offset through an instruction, including during the store
  for (let offset = 0; offset < 12; offset++) {
    trace.hold(0, 0, 30 + offset)
    trace.reset()
  }
  trace.hold(0, 0, 100)
  trace.hold(3, 0, 1, 0)
  trace.hold(0, 0, 100)
}

cases['reset in the middle of loading'] = (trace) => {
  trace.reset()
  trace.hold(0, LOAD, 6)
  for (let i = 0; i < 7; i++) trace.strobe(i + 1, LOAD)
  trace.hold(9, LOAD | STROBE, 2)
  trace.reset(9, LOAD | STROBE) // pins still asserted through the reset
  trace.hold(9, LOAD | STROBE, 10)
  trace.strobe(123, LOAD)
  trace.hold(0, 0, 40)
  trace.hold(0, DUMP, 6)
  trace.strobe(0, DUMP)
  trace.reset(0, DUMP)
  trace.hold(0, DUMP, 10)
  trace.strobe(0, DUMP)
  trace.hold(0, 0, 20)
  // and through the Machine: a second load interrupting the first
  const machine = start(trace, asm('add'))
  for (let i = 0; i < 101; i++) machine.tick()
  machine.load(asm('countdown'), 'running')
  run(trace, machine, 60)
}

for (let seed = 1; seed <= 48; seed++) {
  cases[`random program ${seed}`] = (trace) => {
    const next = random(seed)
    trace.reset()
    trace.load(randomProgram(next))
    let input = next(256)
    for (let i = 0; i < 400; i++) {
      if (!next(6)) input = next(2) ? VALID[next(VALID.length)] : next(256)
      trace.hold(input, 0, 1)
      note(trace)
      // a halted chip would sit there, so reset and go again with whatever RAM holds now
      if (trace.signals.state === 'halt' && !next(8)) trace.reset(input)
    }
  }
}

// each of these starts at address 254 or 255, where the instruction comes from a pin or a register
for (let seed = 1; seed <= 6; seed++) {
  cases[`random inputs executed from address 254, ${seed}`] = (trace) => {
    const next = random(1000 + seed)
    const target = seed % 2 ? 254 : 255
    trace.reset()
    trace.load([...assemble(`LD #${VALID[1 + next(VALID.length - 1)]}\nST [OUT]\nJMP ${target}`).bytes])
    for (let i = 0; i < 300; i++) {
      trace.hold(VALID[1 + next(VALID.length - 1)], 0, 1)
      note(trace)
      if (trace.signals.state === 'halt') trace.reset()
    }
  }
}

for (let seed = 1; seed <= 6; seed++) {
  cases[`random control pins ${seed}`] = (trace) => {
    const next = random(2000 + seed)
    trace.reset()
    trace.load(randomProgram(next))
    for (let i = 0; i < 250; i++) {
      trace.hold(next(256), next(3) ? next(8) : next(32) << 3, 1 + next(6), next(60) ? 1 : 0)
      note(trace)
    }
  }
}

function bench(ticks: number): string {
  const zeroed = ['last_addr', 'out_reg', 'dump_reg', 'loader_inst.load_flop_m', 'loader_inst.dump_flop_m',
    'loader_inst.strobe_flop_m', 'loader_inst.load_flop', 'loader_inst.dump_flop', 'loader_inst.strobe_flop',
    'loader_inst.load_prev', 'loader_inst.dump_prev', 'loader_inst.strobe_prev', 'loader_inst.addr_reg',
    'mem_inst.data_out', 'fsm_inst.state', 'fsm_inst.ir', 'fsm_inst.op', 'regs_inst.a_out', 'regs_inst.b_out',
    'regs_inst.z_out', 'regs_inst.c_out', 'pc_inst.pc_out']
  const ram = Array.from({ length: 32 }, (_, i) => `dut.mem_inst.mem[${i}]`).join(', ')
  return `\`default_nettype none
module bench;
  reg clk = 0, rst_n = 0;
  reg [7:0] ui = 0, uio = 0;
  wire [7:0] uo, uio_o, oe;
  reg [27:0] pins [0:${ticks - 1}];
  integer t, i;
  tt_um_vuktacic_vcpu dut (.ui_in(ui), .uo_out(uo), .uio_in(uio), .uio_out(uio_o), .uio_oe(oe), .ena(1'b1),
    .clk(clk), .rst_n(rst_n));
  initial begin
    $readmemh("pins.hex", pins);
    #1;
    for (t = 0; t < ${ticks}; t = t + 1) begin
      if (pins[t][24]) begin
        ${zeroed.map((name) => `dut.${name} = 0;`).join(' ')}
        for (i = 0; i < 32; i = i + 1) dut.mem_inst.mem[i] = 0;
      end
      ui = pins[t][23:16]; uio = pins[t][15:8]; rst_n = pins[t][0];
      #5 clk = 1;
      #1 $display("%h %h %h %h %h %h %h %h %h %h %h %h %h %h", uo, uio_o, oe, dut.regs_inst.a_out,
        dut.regs_inst.b_out, dut.pc_inst.pc_out, dut.regs_inst.z_out, dut.regs_inst.c_out, dut.fsm_inst.ir,
        dut.fsm_inst.op, dut.last_addr, dut.out_reg, dut.fsm_inst.state, {${ram}});
      #4 clk = 0;
    end
  end
endmodule
`
}

const traces = new Map<string, Trace>()
const expected = new Map<string, string[]>()
const failed = new Map<string, unknown>()
let work = ''

beforeAll(async () => {
  const exec = promisify(execFile)
  const tool = async (name: string, args: string[]) => {
    try {
      return await exec(name, args, { cwd: work, timeout: 60_000, maxBuffer: 1 << 28 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`${name} is not installed: these tests need Icarus Verilog (iverilog and vvp)`)
      }
      throw error
    }
  }
  const cache = path('../node_modules/.cache')
  mkdirSync(cache, { recursive: true })
  work = mkdtempSync(join(cache, 'rtl-'))
  await tool('iverilog', ['-V'])

  for (const [name, drive] of Object.entries(cases)) {
    const trace = new Trace()
    traces.set(name, trace)
    try {
      drive(trace)
    } catch (error) {
      failed.set(name, error)
    }
  }

  const all = [...traces.values()]
  const total = all.reduce((sum, t) => sum + t.pins.length, 0)
  writeFileSync(join(work, 'pins.hex'), all.flatMap((t) => t.pins).join('\n') + '\n')
  writeFileSync(join(work, 'bench.v'), bench(total))
  await tool('iverilog', ['-g2012', '-s', 'bench', '-o', 'bench.vvp', 'bench.v', ...SOURCES])
  const { stdout } = await tool('vvp', ['bench.vvp'])
  const rows = stdout.trim().split('\n')
  if (rows.length !== total) throw new Error(`vvp printed ${rows.length} lines for ${total} ticks`)
  let at = 0
  for (const [name, trace] of traces) expected.set(name, rows.slice(at, (at += trace.pins.length)))
  console.log(`compared ${total} ticks in ${traces.size} cases with the Verilog`)
}, 60_000)

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true })
})

test.each(Object.keys(cases))('%s', (name) => {
  const { seen, pins } = traces.get(name)!
  const rtl = expected.get(name)!
  expect(pins.length).toBeGreaterThan(0)
  const tick = seen.findIndex((row, i) => row !== rtl[i])
  if (tick >= 0) {
    const theirs = rtl[tick].split(' ')
    const differ = seen[tick].split(' ')
      .flatMap((v, i) => (v === theirs[i] ? [] : [`${FIELDS[i]}: gates ${v}, Verilog ${theirs[i]}`]))
    throw new Error(`tick ${tick} (ui uio rst = ${pins[tick].slice(1)}): ${differ.join('; ')}`)
  }
  // checks on what the case itself did, after the more useful tick comparison
  if (failed.has(name)) throw failed.get(name)
})

test('the random cases reached the awkward parts', () => {
  expect([...coverage.instructions].sort()).toEqual(VALID.map((byte) => {
    const i = decode(byte, 0)
    return `${i.mnemonic}/${i.mode}`
  }).sort())
  expect([...coverage.states].sort()).toEqual([...STATES].sort())
  expect(coverage.high).toBeGreaterThan(50)
  expect(coverage.invalid).toBeGreaterThan(20)
})
