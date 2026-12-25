import type { Machine } from '../cpu/machine'
import { formatNumber } from './text'

/** What every part of the page needs: the chip, and how to write numbers and names. */
export class Page {
  hex = false
  private names = new Map<number, string>()
  private namedFor: unknown = null

  constructor(readonly machine: Machine) {}

  readonly number = (value: number): string => formatNumber(value, this.hex)

  /** The loaded program's name for a RAM address. */
  readonly label = (address: number): string | undefined => {
    const { program } = this.machine
    if (program !== this.namedFor) {
      this.namedFor = program
      this.names = new Map()
      for (const [name, at] of program?.labels ?? []) if (!this.names.has(at)) this.names.set(at, name)
    }
    return this.names.get(address)
  }
}
