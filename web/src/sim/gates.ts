// What each GF180 standard cell computes. Inputs arrive in pin-name order.
// test/gates.test.ts checks every entry against the chip kit's own Verilog.

type Bits = readonly number[]
export interface Gate {
  pins: readonly string[]
  f: (inputs: Bits) => number
}

const all = (bits: Bits) => (bits.every(Boolean) ? 1 : 0)
const any = (bits: Bits) => (bits.some(Boolean) ? 1 : 0)
const odd = (bits: Bits) => bits.reduce((a, b) => a ^ b, 0)
const not = (bit: number) => bit ^ 1

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `A${i + 1}`)
const simple = (count: number, f: (bits: Bits) => number): Gate => ({ pins: numbered(count), f })

// "aoi221" is AND groups of 2, 2 and 1, ORed, then inverted. "oai" swaps AND and OR.
function grouped(sizes: readonly number[], inner: typeof all, outer: typeof all): Gate {
  const pins = sizes.flatMap((size, g) => {
    const letter = 'ABC'[g]
    return size === 1 ? [letter] : Array.from({ length: size }, (_, i) => `${letter}${i + 1}`)
  })
  return {
    pins,
    f: (bits) => {
      let at = 0
      return not(outer(sizes.map((size) => inner(bits.slice(at, (at += size))))))
    },
  }
}
const aoi = (...sizes: number[]) => grouped(sizes, all, any)
const oai = (...sizes: number[]) => grouped(sizes, any, all)

const buffer: Gate = { pins: ['I'], f: ([i]) => i }
const inverter: Gate = { pins: ['I'], f: ([i]) => not(i) }

export const GATES: Record<string, Gate> = {
  and2: simple(2, all),
  and3: simple(3, all),
  and4: simple(4, all),
  nand2: simple(2, (b) => not(all(b))),
  nand3: simple(3, (b) => not(all(b))),
  nand4: simple(4, (b) => not(all(b))),
  or2: simple(2, any),
  or3: simple(3, any),
  or4: simple(4, any),
  nor2: simple(2, (b) => not(any(b))),
  nor3: simple(3, (b) => not(any(b))),
  nor4: simple(4, (b) => not(any(b))),
  xor2: simple(2, odd),
  xor3: simple(3, odd),
  xnor2: simple(2, (b) => not(odd(b))),
  aoi21: aoi(2, 1),
  aoi211: aoi(2, 1, 1),
  aoi22: aoi(2, 2),
  aoi221: aoi(2, 2, 1),
  aoi222: aoi(2, 2, 2),
  oai21: oai(2, 1),
  oai211: oai(2, 1, 1),
  oai22: oai(2, 2),
  oai221: oai(2, 2, 1),
  oai31: oai(3, 1),
  oai32: oai(3, 2),
  mux2: { pins: ['I0', 'I1', 'S'], f: ([i0, i1, s]) => (s ? i1 : i0) },
  mux4: { pins: ['I0', 'I1', 'I2', 'I3', 'S0', 'S1'], f: (b) => b[b[4] + 2 * b[5]] },
  buf: buffer,
  clkbuf: buffer,
  dlyb: buffer,
  inv: inverter,
  clkinv: inverter,
  tieh: { pins: [], f: () => 1 },
  tiel: { pins: [], f: () => 0 },
}

/** Every output of a gate, indexed by its inputs read as a binary number (first pin is bit 0). */
export function truthTable(gate: Gate): Uint8Array {
  const n = gate.pins.length
  return Uint8Array.from({ length: 1 << n }, (_, row) =>
    gate.f(Array.from({ length: n }, (_, i) => (row >> i) & 1)),
  )
}
