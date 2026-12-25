import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { assemble, type Program } from '../src/asm/assembler'
import { Machine } from '../src/cpu/machine'
import { INPUT, OUTPUT } from '../src/cpu/signals'

const asm = (name: string) =>
  assemble(readFileSync(fileURLToPath(new URL(`../../assembly/${name}.asm`, import.meta.url)), 'utf8'))

function loaded(program: Program | string, inputs: number[] = [0], then: 'running' | 'stopped' = 'running') {
  const machine = new Machine()
  machine.setInputs(inputs)
  machine.load(typeof program === 'string' ? assemble(program) : program, then)
  machine.finishLoading()
  return machine
}

function ticks(machine: Machine, count: number): Machine {
  for (let i = 0; i < count; i++) machine.tick()
  return machine
}

function toHalt(machine: Machine, limit = 5000): Machine {
  for (let i = 0; i < limit && !machine.halted; i++) machine.tick()
  expect(machine.halted).toBe(true)
  return machine
}

/** Tick until the given number of values have been written out. */
function toOutputs(machine: Machine, count: number): number[] {
  for (let i = 0; i < 20_000 && machine.outputs.length < count; i++) machine.tick()
  return machine.outputs.slice(0, count)
}

const ram = (machine: Machine) => Array.from({ length: 32 }, (_, i) => machine.signals.ram(i))
const padded = (program: Program) => [...program.bytes, ...Array(32 - program.bytes.length).fill(0)]

// ---- the programs (spec section 8) ----

test.each([
  ['add', [0], [179]],
  ['countdown', [5], [5, 4, 3, 2, 1, 0]],
  ['divide', [42, 6], [7]],
  ['multiply', [6, 7], [42]],
  ['naive-multiply', [6, 7], [42]],
])('%s gives the expected result and halts', (name, inputs, outputs) => {
  const machine = toHalt(loaded(asm(name), inputs))
  expect(machine.outputs).toEqual(outputs)
  expect(machine.signals.outputPins).toBe(outputs.at(-1))
  expect(machine.mode).toBe('stopped')
})

test('counter counts up and wraps after 255', () => {
  const machine = loaded(asm('counter'))
  expect(toOutputs(machine, 5)).toEqual([1, 2, 3, 4, 5])
  const seen: number[] = []
  let last = machine.instructions
  while (seen.length < 260) {
    machine.tick()
    if (machine.instructions === last) continue
    last = machine.instructions
    const output = machine.history.at(-1)!.output
    if (output !== undefined) seen.push(output)
  }
  expect(seen.slice(248, 253)).toEqual([254, 255, 0, 1, 2])
  expect(machine.halted).toBe(false)
})

test('fibonacci runs past 233 and wraps', () => {
  const machine = loaded(asm('fibonacci'))
  expect(toOutputs(machine, 16)).toEqual([1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 121, 98, 219])
})

test('echo follows an input changed mid-run', () => {
  const machine = loaded(asm('echo'), [7])
  expect(toOutputs(machine, 3)).toEqual([7, 7, 7])
  machine.setInputs([99])
  ticks(machine, 40)
  expect(machine.outputs.at(-1)).toBe(99)
  expect(machine.signals.outputPins).toBe(99)
})

// ---- input lists ----

const THREE_READS = 'LD [IN]\nST [OUT]\nLD [IN]\nST [OUT]\nLD [IN]\nST [OUT]\nHLT'

test('quick reads receive successive values and the last one stays', () => {
  const machine = toHalt(loaded(THREE_READS, [3, 4]))
  expect(machine.outputs).toEqual([3, 4, 4])
  expect(machine.inputIndex).toBe(1)
  expect(machine.signals.inputPins).toBe(4)
})

test('a new list replaces the old one at once, from its first value', () => {
  const machine = loaded(THREE_READS, [3, 4, 5])
  toOutputs(machine, 1)
  expect(machine.input).toBe(4)
  machine.setInputs([200, 201])
  expect(machine.input).toBe(200)
  expect(machine.signals.inputPins).toBe(200)
  toHalt(machine)
  expect(machine.outputs).toEqual([3, 200, 201])
  machine.setInputs([])
  expect(machine.signals.inputPins).toBe(0)
})

test('restart goes back to the start of the list', () => {
  const machine = toHalt(loaded(THREE_READS, [3, 4]))
  machine.restart()
  machine.finishLoading()
  expect(machine.input).toBe(3)
  machine.run()
  expect(toHalt(machine).outputs).toEqual([3, 4, 4])
})

test('a list typed during loading is used from its first value', () => {
  const machine = new Machine()
  machine.load(assemble(THREE_READS), 'running')
  ticks(machine, 100)
  machine.setInputs([8, 9])
  machine.finishLoading()
  expect(toHalt(machine).outputs).toEqual([8, 9, 9])
})

test('reading through [B] counts as a read, writing to IN does not', () => {
  const machine = toHalt(loaded('ST [IN]\nLD #254\nTAB\nLD [B]\nST [OUT]\nADD [B]\nST [OUT]\nHLT', [3, 4, 5]))
  expect(machine.outputs).toEqual([3, 7])
  expect(machine.inputIndex).toBe(2)
})

test('an instruction fetched from address 254 reads the input', () => {
  const machine = loaded('JMP 254', [0x13 << 2, 99]) // NOP, then address 255 holds 0: HLT
  toHalt(machine)
  expect(machine.history.map((h) => [h.address, h.instruction.mnemonic])).toEqual(
    [[0, 'JMP'], [254, 'NOP'], [255, 'HLT']],
  )
  expect(machine.inputIndex).toBe(1)
  expect(machine.signals.inputPins).toBe(99)
})

// ---- controls ----

const record = (machine: Machine) => ({
  history: machine.history,
  outputs: machine.outputs,
  ticks: machine.ticks,
  ram: ram(machine),
})

test('stop then run at any tick loses nothing', () => {
  const plain = ticks(loaded(asm('multiply'), [13, 11]), 400)
  const poked = loaded(asm('multiply'), [13, 11])
  while (poked.ticks < plain.ticks && !poked.halted) {
    poked.stop()
    const before = poked.ticks
    poked.advance(1)
    expect(poked.ticks).toBe(before)
    poked.run()
    poked.tick()
  }
  expect(record(poked)).toEqual(record(plain))
})

test('stepping through a program gives the same history as running it', () => {
  const plain = toHalt(loaded(asm('divide'), [42, 6]))
  const stepped = loaded(asm('divide'), [42, 6], 'stopped')
  for (let i = 0; !stepped.halted; i++) {
    expect(stepped.betweenInstructions).toBe(true)
    const before = { ticks: stepped.ticks, instructions: stepped.instructions }
    stepped.step()
    while (stepped.mode === 'stepping') stepped.advance(0.05)
    expect(stepped.instructions, `step ${i}`).toBe(before.instructions + 1)
    expect(stepped.ticks - before.ticks).toBeGreaterThanOrEqual(3)
    expect(stepped.ticks - before.ticks).toBeLessThanOrEqual(5)
  }
  expect(record(stepped)).toEqual(record(plain))
})

test('step shows the first tick at once and the rest at a visible pace', () => {
  const machine = loaded('LD [3]\nHLT\n.byte 9', [0], 'stopped')
  machine.step()
  machine.advance(0)
  expect(machine.ticks).toBe(1)
  machine.advance(0.1)
  expect(machine.ticks).toBe(1)
  expect(machine.mode).toBe('stepping')
})

test('step from the middle of an instruction finishes just that one', () => {
  for (const mid of [1, 2, 3]) {
    const machine = loaded('LD [3]\nHLT\n.byte 9', [0], 'running')
    ticks(machine, mid).stop()
    machine.step()
    while (machine.mode === 'stepping') machine.advance(0.05)
    expect([machine.ticks, machine.instructions, machine.signals.a]).toEqual([5, 1, 9])
    expect(machine.betweenInstructions).toBe(true)
  }
})

test('pressing step during a step completes it and starts the next', () => {
  const machine = loaded('LD #1\nADD #2\nHLT', [0], 'stopped')
  machine.step()
  machine.advance(0)
  machine.step()
  expect([machine.instructions, machine.mode]).toEqual([1, 'stepping'])
  while (machine.mode === 'stepping') machine.advance(0.05)
  expect([machine.instructions, machine.signals.a]).toEqual([2, 3])
})

test('step and run do nothing once halted', () => {
  const machine = toHalt(loaded(asm('add')))
  const before = machine.ticks
  for (const press of [() => machine.step(), () => machine.run(), () => machine.tick()]) {
    press()
    machine.advance(1)
    expect([machine.mode, machine.ticks]).toEqual(['stopped', before])
  }
})

test('nothing happens before a program is loaded', () => {
  const machine = new Machine()
  machine.run()
  machine.step()
  machine.stop()
  machine.restart()
  machine.advance(1)
  machine.setInputs([5])
  expect([machine.mode, machine.ticks, machine.halted, machine.reading]).toEqual(['empty', 0, false, null])
})

test('restart reloads the original bytes and pauses at the start', () => {
  const program = asm('multiply')
  const machine = toHalt(loaded(program, [6, 7]))
  expect(ram(machine)).not.toEqual(padded(program))
  machine.restart()
  expect([machine.mode, machine.halted, machine.outputs, machine.history]).toEqual(['loading', false, [], []])
  machine.finishLoading()
  expect(ram(machine)).toEqual(padded(program))
  const { a, b, pc, z, c, state, outputPins } = machine.signals
  expect([a, b, pc, z, c, state, outputPins]).toEqual([0, 0, 0, 0, 0, 'fetch', 0])
  expect([machine.mode, machine.address, machine.instructions, machine.ticks, machine.lastWrite]).toEqual(
    ['stopped', 0, 0, 0, null],
  )
  machine.run()
  expect(toHalt(machine).outputs).toEqual([42])
})

test('loading during a run, or during another load, starts over cleanly', () => {
  for (const partway of [1, 20, 137, 263]) {
    const machine = ticks(loaded(asm('fibonacci')), 50 + (partway % 7))
    machine.load(asm('counter'), 'running')
    ticks(machine, partway)
    expect(machine.mode).toBe('loading')
    expect(machine.loadProgress).toBeGreaterThan(0)
    machine.load(asm('add'), 'running')
    machine.finishLoading()
    expect(ram(machine)).toEqual(padded(asm('add')))
    expect(toHalt(machine).outputs).toEqual([179])
    expect(machine.history[0]).toMatchObject({ id: 1, address: 0 })
  }
})

test('the state reads as loading while the program is copied in', () => {
  const machine = new Machine()
  machine.load(asm('add'), 'stopped')
  ticks(machine, 100)
  expect(machine.signals.state).toBe('loading')
  machine.run()
  machine.step()
  expect(machine.mode).toBe('loading')
})

test('stop during a load leaves it paused at the start', () => {
  const machine = new Machine()
  machine.load(asm('add'), 'running')
  ticks(machine, 30)
  machine.stop()
  expect(machine.mode).toBe('loading')
  machine.finishLoading()
  expect([machine.mode, machine.ticks]).toEqual(['stopped', 0])
})

// ---- time ----

test.each([1, 4, 8, 60, 1000])('%i ticks/s: a long gap does not cause a burst', (speed) => {
  const machine = loaded(asm('echo'))
  machine.speed = speed
  machine.advance(60)
  expect(machine.ticks).toBeLessThanOrEqual(Math.ceil(speed / 10))
})

test.each([4, 60, 1000])('%i ticks/s is delivered at 60 frames a second', (speed) => {
  const machine = loaded(asm('echo'))
  machine.speed = speed
  const start = performance.now()
  for (let frame = 0; frame < 300; frame++) machine.advance(1 / 60)
  const cost = (performance.now() - start) / Math.max(1, machine.ticks)
  expect(Math.abs(machine.ticks - speed * 5)).toBeLessThanOrEqual(1)
  if (speed === 1000) {
    console.log(`one tick costs ${(cost * 1000).toFixed(1)} us: ${(cost * 1000).toFixed(1)} ms per second at Fast`)
    expect(cost).toBeLessThan(0.5) // half the time budget, on a much slower computer
  }
})

test('loading takes about a second and a half', () => {
  const machine = new Machine()
  machine.load(asm('add'), 'running')
  let frames = 0
  while (machine.mode === 'loading') {
    machine.advance(1 / 60)
    frames++
  }
  console.log(`loading: ${(frames / 60).toFixed(2)} s`)
  expect(frames / 60).toBeGreaterThan(1.4)
  expect(frames / 60).toBeLessThan(1.7)
  expect(machine.ticks).toBe(0)
})

// ---- what the panels show ----

test('history records stores, outputs, input reads and jumps', () => {
  const machine = toHalt(loaded('LD [IN]\nST [9]\nST [OUT]\nJMP 9\n.byte 0, 0, 0, 0\nNOP\nHLT', [0x4c, 1]))
  const [read, store, write, jump] = machine.history
  expect(read).toMatchObject({
    id: 1, address: 0, input: 0x4c, instruction: { mnemonic: 'LD', operand: INPUT },
    before: { a: 0, value: 0x4c, address: 0 }, after: { a: 0x4c, pc: 2, z: 0 },
  })
  expect(read.output ?? read.wrote).toBeUndefined()
  expect(store).toMatchObject({ address: 2, wrote: { address: 9, value: 0x4c }, after: { a: 0x4c, pc: 4 } })
  expect(store.input ?? store.output).toBeUndefined()
  expect(write).toMatchObject({ address: 4, output: 0x4c, instruction: { operand: OUTPUT } })
  expect(write.wrote).toBeUndefined()
  expect(jump).toMatchObject({ address: 6, before: { a: 0x4c }, after: { pc: 9 } })
  expect(machine.history[4]).toMatchObject({ address: 9, instruction: { mnemonic: 'NOP' } })
  expect(machine.lastWrite).toBe(9)
})

test('history keeps the latest 500 and the outputs the latest 200', () => {
  const machine = loaded(asm('counter'))
  while (machine.instructions < 900) machine.tick()
  expect(machine.history).toHaveLength(500)
  expect(machine.history[0].id).toBe(401)
  expect(machine.history.at(-1)!.id).toBe(900)
  expect(machine.outputs).toHaveLength(200)
})

test('address, instruction, reading and lastWrite through each phase', () => {
  const machine = loaded('LD [5]\nST [6]\nHLT\n.byte 42', [0], 'stopped')
  const look = () => ({
    state: machine.signals.state, address: machine.address, reading: machine.reading,
    mnemonic: machine.instruction.mnemonic, operand: machine.instruction.operand, last: machine.lastWrite,
  })
  const seen = [look()]
  while (!machine.halted) {
    machine.tick()
    seen.push(look())
  }
  const ld = { address: 0, mnemonic: 'LD', operand: 5, last: null }
  const st = { address: 2, mnemonic: 'ST', operand: 6 }
  const hlt = { address: 4, mnemonic: 'HLT', operand: null, last: 6 }
  expect(seen).toEqual([
    { ...ld, state: 'fetch', reading: null },
    { ...ld, state: 'decode', reading: 0 },
    { ...ld, state: 'operand', reading: 1 },
    { ...ld, state: 'memory', reading: null },
    { ...ld, state: 'execute', reading: 5 },
    { ...st, state: 'fetch', reading: null, last: null },
    { ...st, state: 'decode', reading: 2, last: null },
    { ...st, state: 'operand', reading: 3, last: null },
    { ...st, state: 'execute', reading: null, last: null },
    { ...hlt, state: 'fetch', reading: null },
    { ...hlt, state: 'decode', reading: 4 },
    { ...hlt, state: 'execute', reading: null },
    { ...hlt, state: 'halt', reading: null },
  ])
})

test('a program that rewrites itself is shown as it is in RAM', () => {
  // turn the HLT at `target` into INCB before reaching it
  const machine = loaded('LD #68\nST [target]\ntarget: HLT\nHLT', [0], 'stopped')
  while (machine.instructions < 2) machine.tick()
  expect(machine.instruction.mnemonic).toBe('INCB')
  toHalt(machine)
  expect(machine.history.map((h) => h.instruction.mnemonic)).toEqual(['LD', 'ST', 'INCB', 'HLT'])
})

test('a byte that is not an instruction stops the chip', () => {
  const machine = toHalt(loaded('.byte 255'))
  expect(machine.history.at(-1)!.instruction).toMatchObject({ mnemonic: null, opcodeByte: 255 })
  expect([machine.mode, machine.address]).toEqual(['stopped', 0])
})
