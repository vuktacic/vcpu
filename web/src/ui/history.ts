import { disassemble } from '../cpu/explain'
import type { HistoryEntry } from '../cpu/machine'
import type { Page } from './context'
import { $, el } from './dom'

const BATCH_MS = 200
const ROWS = 500

export function createHistory(page: Page) {
  const { machine } = page
  const list = $('history-list')
  const outputs = $('output-history')
  const empty = $('history-empty')
  let source: HistoryEntry[] | null = null
  let newest = 0
  let hex = false
  let drawnAt = 0

  function action(entry: HistoryEntry): string {
    const n = page.number
    const { before, after, instruction, wrote, output } = entry
    const target = page.label(after.pc) ?? n(after.pc)
    switch (instruction.mnemonic) {
      case 'TAB': return `Copy A to B (${n(before.a)})`
      case 'TBA': return `Copy B to A (${n(before.b)})`
      case 'LD': return `Load ${n(after.a)} into A`
      case 'ST':
        if (output !== undefined) return `Output ${n(output)}`
        if (wrote) return `Store ${n(wrote.value)} in ${page.label(wrote.address) ?? n(wrote.address)}`
        return 'No write'
      case 'ADD': return `Add · A = ${n(after.a)}`
      case 'SUB': return `Subtract · A = ${n(after.a)}`
      case 'AND': case 'OR': case 'XOR': return `Bitwise ${instruction.mnemonic} · A = ${n(after.a)}`
      case 'SHL': return `Shift left · A = ${n(after.a)}`
      case 'SHR': return `Shift right · A = ${n(after.a)}`
      case 'INCB': return `Increment B to ${n(after.b)}`
      case 'DECB': return `Decrement B to ${n(after.b)}`
      case 'JZ': return before.z ? `Jump to ${target}` : 'Zero clear, continue'
      case 'JC': return before.c ? `Jump to ${target}` : 'Carry clear, continue'
      case 'JMP': return `Jump to ${target}`
      case 'CALL': return `Call ${target} · B = ${n(after.b)}`
      case 'RET': return `Return to ${target}`
      case 'NOP': return 'No operation'
      default: return 'Stopped'
    }
  }

  function changes(entry: HistoryEntry): string {
    const parts = [action(entry)]
    const { before, after } = entry
    if (after.z !== before.z) parts.push(`Z=${after.z}`)
    if (after.c !== before.c) parts.push(`C=${after.c}`)
    return parts.join(', ')
  }

  function row(entry: HistoryEntry): HTMLLIElement {
    const item = el('li')
    const count = el('small', '', `#${entry.id}`)
    item.append(
      count,
      el('code', '', disassemble(entry.instruction, page)),
      el('span', '', changes(entry)),
    )
    return item
  }

  return {
    update(now: number): void {
      const { history } = machine
      const reset = history !== source || page.hex !== hex
      const last = history.at(-1)?.id ?? 0
      if (!reset && last === newest) return
      const fast = machine.mode === 'running' && machine.speed > 60
      if (!reset && fast && now - drawnAt < BATCH_MS) return
      drawnAt = now

      let fresh = history.length
      if (!reset) while (fresh > 0 && history[history.length - fresh].id <= newest) fresh--
      // newest first
      const entries = history.slice(history.length - fresh).reverse()
      const rows = entries.map(row)
      list.style.setProperty('--counter-width', `${String(last).length + 1}ch`)
      if (reset || fresh >= ROWS) {
        outputs.replaceChildren(...machine.outputs.slice().reverse().map(value => el('li', '', page.number(value))))
      } else {
        const writes = entries.flatMap(({ output }) =>
          output === undefined ? [] : [el('li', '', page.number(output))],
        )
        if (writes.length) outputs.prepend(...writes)
        while (outputs.childElementCount > machine.outputs.length) outputs.lastElementChild!.remove()
      }
      if (reset || fresh >= ROWS) list.replaceChildren(...rows)
      else {
        list.prepend(...rows)
        while (list.childElementCount > ROWS) list.lastElementChild!.remove()
      }
      empty.hidden = history.length > 0
      source = history
      hex = page.hex
      newest = last
    },
  }
}
