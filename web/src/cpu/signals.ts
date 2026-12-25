import { netlist, type Sim } from '../sim/sim'

export type State = 'fetch' | 'decode' | 'operand' | 'memory' | 'execute' | 'halt' | 'loading'

/** The pins that control the chip (uio_in). */
export const LOAD = 1
export const DUMP = 2
export const STROBE = 4

export const RAM_BYTES = 32
export const INPUT = 0xfe
export const OUTPUT = 0xff

const { signals, ports } = netlist
const states = Object.entries(signals.state) as [State, number][]

/** Named values, read straight from the simulated wires. */
export class Signals {
  constructor(private readonly sim: Sim) {}

  get a() { return this.sim.read(signals.a) }
  get b() { return this.sim.read(signals.b) }
  get pc() { return this.sim.read(signals.pc) }
  get z() { return this.sim.values[signals.z] }
  get c() { return this.sim.values[signals.c] }
  get ir() { return this.sim.read(signals.ir) }
  get op() { return this.sim.read(signals.op) }
  get lastAddr() { return this.sim.read(signals.lastAddr) }
  get outReg() { return this.sim.read(signals.outReg) }
  get inputPins() { return this.sim.read(ports.ui_in) }
  get outputPins() { return this.sim.read(ports.uo_out) }
  get statusPins() { return this.sim.read(ports.uio_out) }

  get state(): State {
    // the chip has no flip-flop for "loading": it is the state where no other is set
    return states.find(([, net]) => this.sim.values[net])?.[0] ?? 'loading'
  }

  ram(address: number): number {
    return this.sim.read(signals.ram[address])
  }

  /** What the CPU would read at an address. */
  read(address: number): number {
    if (address < RAM_BYTES) return this.ram(address)
    if (address === INPUT) return this.inputPins
    return address === OUTPUT ? this.outReg : 0
  }
}
