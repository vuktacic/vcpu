import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { assemble } from '../src/asm/assembler'
import { CELL_COUNT, Glow } from '../src/chip/glow'
import { FLASH_LIMIT, Machine } from '../src/cpu/machine'
import layout from '../src/data/layout.json'
import { netlist } from '../src/sim/sim'

// the starting inputs of spec section 8
const PROGRAMS: [string, number[]][] = [
  ['add', [0]], ['countdown', [5]], ['counter', [0]], ['divide', [42, 6]], ['echo', [7]],
  ['fibonacci', [0]], ['multiply', [6, 7]], ['naive-multiply', [6, 7]],
]
const asm = (name: string) =>
  assemble(readFileSync(fileURLToPath(new URL(`../../assembly/${name}.asm`, import.meta.url)), 'utf8'))

function setup(name: string, inputs: number[], speed: number) {
  const machine = new Machine()
  const glow = new Glow(machine.sim)
  machine.onTick = (changed, blended) => glow.tick(changed, blended)
  machine.speed = speed
  machine.setInputs(inputs)
  const program = asm(name)
  const load = () => machine.load(program, 'running')
  load()
  return { machine, glow, load }
}

test.each(PROGRAMS)('%s: with pulses, exactly the nets that just changed are at full light', (name, inputs) => {
  const { machine, glow } = setup(name, inputs, FLASH_LIMIT)
  machine.finishLoading()
  glow.frame(1)
  for (let i = 0; i < 300 && !machine.halted; i++) {
    machine.tick()
    const lit: number[] = []
    for (let n = 0; n < glow.net.length; n++) if (glow.net[n] === 1) lit.push(n)
    expect(lit).toEqual(machine.sim.changed)
    glow.frame(1 / FLASH_LIMIT)
    expect(netlist.clockNets.filter((n) => glow.net[n] > 0)).toEqual([])
    expect(netlist.flops.filter((c) => glow.held[c] !== machine.sim.values[netlist.cellOut[c]])).toEqual([])
  }
})

test('the clock tree stays dark when blended and during loading', () => {
  const { machine, glow } = setup('fibonacci', [0], 1000)
  for (let frame = 0; frame < 300; frame++) {
    machine.advance(1 / 60)
    glow.frame(1 / 60)
    expect(netlist.clockNets.filter((n) => glow.net[n] > 0)).toEqual([])
  }
})

test('light fades away once the chip stops', () => {
  const { machine, glow } = setup('counter', [0], 1000)
  for (let frame = 0; frame < 200; frame++) {
    machine.advance(1 / 60)
    glow.frame(1 / 60)
  }
  machine.stop()
  // the busiest nets take several seconds after Fast, since their activity count is large
  for (let frame = 0; frame < 600; frame++) glow.frame(1 / 60)
  expect(Math.max(...glow.net)).toBe(0)
  expect(Math.max(...glow.cell)).toBe(0)
})

// ---- flashing ----
// WCAG 2.3: a flash is a pair of opposing changes of 10% or more in brightness. No more than three a
// second over a large area, taken here as lit cells covering 25% of the die.

const FPS = 60
const SWING = 0.1
/** How much brighter the views draw a flip-flop that holds a 1. */
const HELD = 0.55
const DIE_AREA = layout.die[0] * layout.die[1]
const AREA = Float64Array.from(layout.cellBox, ([, , w, h]) => (w * h) / 1e6 / DIE_AREA)

/** Watches the brightness of every cell, frame by frame. */
class Flashes {
  /** Largest share of the die whose cells each flashed more than three times within one second. */
  area = 0
  /** Most times in a second that a quarter of the die rose, or fell, all together. */
  together = 0
  private frame = 0
  private readonly extreme = new Float32Array(CELL_COUNT)
  private readonly direction = new Int8Array(CELL_COUNT)
  private readonly turns: number[][] = Array.from({ length: CELL_COUNT }, () => [])
  private readonly recent: { up: number; down: number }[] = []
  private sweeps: { frame: number; direction: number }[] = []

  see(glow: Glow): void {
    let flashing = 0
    let up = 0
    let down = 0
    for (let cell = 0; cell < CELL_COUNT; cell++) {
      const v = Math.max(glow.cell[cell], HELD * glow.held[cell])
      const direction = this.direction[cell]
      const move = v - this.extreme[cell]
      const turns = this.turns[cell]
      if (direction >= 0 && move <= -SWING) {
        this.direction[cell] = -1
        this.extreme[cell] = v
        turns.push(this.frame)
        down += AREA[cell]
      } else if (direction <= 0 && move >= SWING) {
        this.direction[cell] = 1
        this.extreme[cell] = v
        turns.push(this.frame)
        up += AREA[cell]
      } else if (direction * move > 0) {
        this.extreme[cell] = v
      }
      while (turns.length && turns[0] <= this.frame - FPS) turns.shift()
      // seven changes are three flashes and the start of a fourth
      if (turns.length >= 7) flashing += AREA[cell]
    }
    this.area = Math.max(this.area, flashing)

    // changes spread over a few frames still look like one
    this.recent.push({ up, down })
    if (this.recent.length > 6) this.recent.shift()
    for (const [direction, key] of [[1, 'up'], [-1, 'down']] as const) {
      const share = this.recent.reduce((sum, r) => sum + r[key], 0)
      if (share >= 0.25 && this.sweeps.at(-1)?.direction !== direction) {
        this.sweeps.push({ frame: this.frame, direction })
      }
    }
    this.sweeps = this.sweeps.filter((s) => s.frame > this.frame - FPS)
    this.together = Math.max(this.together, Math.floor(this.sweeps.length / 2))
    this.frame++
  }
}

/** Play a program for some seconds of frames, reloading it a second after it halts. */
function play(name: string, inputs: number[], speed: number, seconds: number): Flashes {
  const { machine, glow, load } = setup(name, inputs, speed)
  const flashes = new Flashes()
  let halted = 0
  for (let frame = 0; frame < seconds * FPS; frame++) {
    machine.advance(1 / FPS)
    glow.frame(1 / FPS)
    flashes.see(glow)
    halted = machine.halted ? halted + 1 : 0
    if (halted > FPS) load()
  }
  return flashes
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`

test('the flash detector notices a chip blinking five times a second', () => {
  const cell = new Float32Array(CELL_COUNT)
  const glow = { cell, held: new Uint8Array(CELL_COUNT) } as unknown as Glow
  const flashes = new Flashes()
  for (let frame = 0; frame < 3 * FPS; frame++) {
    cell.fill(frame % 12 < 6 ? 0.2 : 0)
    flashes.see(glow)
  }
  expect(flashes.area).toBeGreaterThan(0.25)
  expect(flashes.together).toBeGreaterThan(3)
})

// loading is the first 1.5 s of every run
test.each([4, FLASH_LIMIT, 15, 30, 60, 1000])('%i ticks/s: no large area flashes over three times a second', (speed) => {
  let area = 0
  let together = 0
  for (const [name, inputs] of PROGRAMS) {
    const flashes = play(name, inputs, speed, 10)
    area = Math.max(area, flashes.area)
    together = Math.max(together, flashes.together)
    expect(flashes.area, name).toBeLessThan(0.25)
    expect(flashes.together, name).toBeLessThanOrEqual(3)
  }
  console.log(`${speed} ticks/s: worst area flashing >3/s ${percent(area)}, quarter-die flashes/s ${together}`)
}, 60_000)

test('loading over and over does not flash', () => {
  const { machine, glow, load } = setup('fibonacci', [0], 1000)
  const flashes = new Flashes()
  for (let frame = 0; frame < 10 * FPS; frame++) {
    if (frame % 40 === 39) load()
    machine.advance(1 / FPS)
    glow.frame(1 / FPS)
    flashes.see(glow)
  }
  console.log(`reloading: ${percent(flashes.area)}, quarter-die flashes/s ${flashes.together}`)
  expect(flashes.area).toBeLessThan(0.25)
  expect(flashes.together).toBeLessThanOrEqual(3)
})

test.each([4, FLASH_LIMIT])('%i ticks/s: one pulse covers well under a quarter of the die', (speed) => {
  let worst = 0
  for (const [name, inputs] of PROGRAMS) {
    const { machine } = setup(name, inputs, speed)
    machine.finishLoading()
    for (let i = 0; i < 600 && !machine.halted; i++) {
      machine.tick()
      const changed = new Set(machine.sim.changed)
      let area = 0
      netlist.cellOut.forEach((net, cell) => changed.has(net) && (area += AREA[cell]))
      worst = Math.max(worst, area)
    }
  }
  console.log(`${speed} ticks/s: largest single pulse ${percent(worst)} of the die`)
  expect(worst).toBeLessThan(0.2)
}, 60_000)
