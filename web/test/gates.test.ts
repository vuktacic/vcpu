import { expect, test } from 'vitest'
import tables from './fixtures/truth-tables.json'
import { GATES, truthTable } from '../src/sim/gates'
import { netlist, Sim } from '../src/sim/sim'
import gateRuns from './fixtures/gate-changes.json'

test.each(Object.entries(tables))('%s matches the chip kit', (cell, expected) => {
  expect(truthTable(GATES[cell.replace(/_\d+$/, '')]).join('')).toBe(expected)
})

test('every logic cell on the chip has a reference', () => {
  const kinds = new Set(Object.keys(tables).map((c) => c.replace(/_\d+$/, '')))
  expect([...kinds].sort()).toEqual(netlist.kinds.filter((k) => k !== 'dffq').sort())
})

test.each(Object.entries(gateRuns))('%s changes the same nets as the gate-level Verilog', (_, run) => {
  const sim = new Sim()
  run.pins.forEach(([ui, uio, rst], t) => {
    sim.setPins(ui, uio, rst)
    sim.tick()
    if (t >= run.first) expect(sim.changed, `tick ${t}`).toEqual(run.changes[t - run.first])
  })
})

test('the clock tree never changes', () => {
  const run = gateRuns.fibonacci
  const clock = new Set(netlist.clockNets)
  const sim = new Sim()
  for (const [ui, uio, rst] of run.pins) {
    sim.setPins(ui, uio, rst)
    sim.tick()
    expect(sim.changed.filter((n) => clock.has(n))).toEqual([])
  }
})
