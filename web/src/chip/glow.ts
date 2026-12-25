import layout from '../data/layout.json'
import { NET_COUNT, netlist, type Sim } from '../sim/sim'

export const REGIONS = ['alu', 'b', 'pc', 'control', 'ram', 'output', 'loader', 'shared'] as const
export type Region = (typeof REGIONS)[number]

export const CELL_COUNT = netlist.cellOut.length
export const cellRegion: readonly number[] = layout.cellRegion

const SHARED = REGIONS.indexOf('shared')
/** Region of whatever drives each net; pins driven from outside count as shared. */
export const netRegion = new Uint8Array(NET_COUNT).fill(SHARED)
netlist.cellOut.forEach((net, cell) => (netRegion[net] = cellRegion[cell]))

const PULSE_FADE = 0.38 // seconds for a single pulse to fade to about a third
const ACTIVITY_MEMORY = 0.7 // seconds of history behind blended brightness
const ACTIVITY_LIMIT = 24 // so the busiest wires don't stay lit long after a stop
const EASE = 0.18

/** Brightness of every wire and cell, driven only by the simulator's changed nets. */
export class Glow {
  /** 0 to 1 per net. */
  readonly net = new Float32Array(NET_COUNT)
  /** Recent activity per cell: the brightness of the net it drives. */
  readonly cell = new Float32Array(CELL_COUNT)
  /** 1 where a flip-flop holds a 1. */
  readonly held = new Uint8Array(CELL_COUNT)
  private readonly activity = new Float32Array(NET_COUNT)
  private blended = false

  constructor(private readonly sim: Sim) {}

  /** Record one tick. `blended` ticks come too fast to show one by one. */
  tick(changed: readonly number[], blended: boolean): void {
    this.blended = blended
    if (blended) for (const n of changed) this.activity[n] = Math.min(this.activity[n] + 1, ACTIVITY_LIMIT)
    else for (const n of changed) this.net[n] = 1
  }

  /** Let the light change for a frame. */
  frame(seconds: number): void {
    const fade = Math.exp(-seconds / PULSE_FADE)
    const forget = Math.exp(-seconds / ACTIVITY_MEMORY)
    const ease = 1 - Math.exp(-seconds / EASE)
    const { net, activity } = this
    for (let n = 0; n < NET_COUNT; n++) {
      const steady = this.blended && activity[n] > 0.01 ? activity[n] / (activity[n] + 4) : 0
      activity[n] *= forget
      // brightness from fast activity eases in both directions, so nothing flickers
      net[n] = steady > net[n] ? net[n] + (steady - net[n]) * ease : Math.max(steady, net[n] * fade)
      if (net[n] < 0.004) net[n] = 0
    }
    netlist.cellOut.forEach((n, cell) => (this.cell[cell] = net[n]))
    for (const cell of netlist.flops) this.held[cell] = this.sim.values[netlist.cellOut[cell]]
  }
}
