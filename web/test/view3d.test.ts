import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import layout from '../src/data/layout.json'
import { matchCells } from '../src/chip/scene'
import init from '../src/chip/vendor/gds_processor.js'
import type { Reference } from '../src/chip/vendor/gds_data'

const file = (path: string) => readFileSync(new URL(path, import.meta.url))

/** Run the vendored parser here instead of in a worker, keeping only the placements. */
async function references(): Promise<Reference[]> {
  const found: Reference[] = []
  const nothing = () => {}
  Object.assign(globalThis, {
    self: globalThis,
    gds_add_reference: (_: string, cell: string, __: string, x: number, y: number, rotation: number, f: boolean) =>
      found.push({ cell, x, y, rotation, reflected: Boolean(f) }),
    gds_add_cell: nothing,
    gds_finished_references: nothing,
    gds_info_log: nothing,
    gds_process_progress: nothing,
    gds_stats: nothing,
  })
  const wasm = file('../src/chip/vendor/gds_processor.wasm')
  const module = await (init as (options: object) => Promise<any>)({
    instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) {
      void WebAssembly.instantiate(wasm, imports).then((r) => done(r.instance))
      return {}
    },
  })
  module.FS.mkdir('/uploaded')
  module.FS.writeFile('/uploaded/chip.oas', file('../public/chip/vcpu.oas'))
  module.ccall('processGDS', null, ['string', 'number'], ['/uploaded/chip.oas', 0])
  return found
}

test('every working cell is found in the published layout', async () => {
  const placed = await references()
  expect(placed).toHaveLength(layout.totalCells)
  const cells = matchCells(placed).filter((c) => c >= 0)
  expect(new Set(cells).size).toBe(layout.cellRef.length)
  expect(() => matchCells(placed.slice(0, 100))).toThrow(/missing/)
})
