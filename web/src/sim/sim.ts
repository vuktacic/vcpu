import netlist from '../data/netlist.json'
import { GATES, truthTable } from './gates'

export type Netlist = typeof netlist
export { netlist }

export const NET_COUNT = netlist.nets.length
const { ports } = netlist

/** The chip's logic, one clock tick at a time. Nets on the clock tree are never touched. */
export class Sim {
  /** Settled value of every net. */
  readonly values = new Uint8Array(NET_COUNT)
  /** Nets that differ from the previous tick. */
  changed: number[] = []

  private readonly before = new Uint8Array(NET_COUNT)
  private readonly tables: Uint8Array
  private readonly tableAt: Int32Array
  private readonly out: Int32Array
  private readonly inputAt: Int32Array
  private readonly inputs: Int32Array
  private readonly flopD: Int32Array
  private readonly flopQ: Int32Array
  private readonly latched: Uint8Array

  constructor() {
    const { kinds, pins, cellKind, cellIn, cellOut, order, flops } = netlist
    // one lookup table per gate kind, laid end to end
    const starts = new Map<string, number>()
    const tables: number[] = []
    kinds.forEach((kind, k) => {
      if (kind === 'dffq') return
      const gate = GATES[kind]
      if (!gate || gate.pins.join() !== pins[k].join()) throw new Error(`Unknown gate ${kind}(${pins[k]})`)
      starts.set(kind, tables.length)
      tables.push(...truthTable(gate))
    })
    this.tables = Uint8Array.from(tables)
    this.tableAt = Int32Array.from(order, (cell) => starts.get(kinds[cellKind[cell]])!)
    this.out = Int32Array.from(order, (cell) => cellOut[cell])
    this.inputAt = new Int32Array(order.length + 1)
    order.forEach((cell, i) => (this.inputAt[i + 1] = this.inputAt[i] + cellIn[cell].length))
    this.inputs = Int32Array.from(order.flatMap((cell) => cellIn[cell]))

    const d = pins[kinds.indexOf('dffq')].indexOf('D')
    this.flopD = Int32Array.from(flops, (cell) => cellIn[cell][d])
    this.flopQ = Int32Array.from(flops, (cell) => cellOut[cell])
    this.latched = new Uint8Array(flops.length)
    this.settle()
    this.before.set(this.values)
  }

  setPins(uiIn: number, uioIn: number, rstN: number): void {
    for (let i = 0; i < 8; i++) {
      this.values[ports.ui_in[i]] = (uiIn >> i) & 1
      this.values[ports.uio_in[i]] = (uioIn >> i) & 1
    }
    this.values[ports.rst_n] = rstN
  }

  /** One rising clock edge with the pins as last set. */
  tick(): void {
    const { values, before, flopD, flopQ, latched } = this
    this.settle()
    for (let i = 0; i < flopD.length; i++) latched[i] = values[flopD[i]]
    for (let i = 0; i < flopQ.length; i++) values[flopQ[i]] = latched[i]
    this.settle()
    const changed: number[] = []
    for (let n = 0; n < NET_COUNT; n++) if (values[n] !== before[n]) changed.push(n)
    before.set(values)
    this.changed = changed
  }

  /** Let pin changes ripple through the logic without a clock edge. */
  settle(): void {
    const { values, tables, tableAt, out, inputAt, inputs } = this
    for (let i = 0; i < out.length; i++) {
      let row = 0
      const start = inputAt[i]
      for (let j = inputAt[i + 1] - 1; j >= start; j--) row = (row << 1) | values[inputs[j]]
      values[out[i]] = tables[tableAt[i] + row]
    }
  }

  read(nets: readonly number[]): number {
    let value = 0
    for (let i = nets.length - 1; i >= 0; i--) value = (value << 1) | this.values[nets[i]]
    return value
  }
}
