// Input, output, registers and RAM. Everything shown here is read from the machine.
import { RAM_BYTES } from '../cpu/signals'
import type { Page } from './context'
import { $, el, setAttr, setText } from './dom'
import { parseInputs } from './text'

export function createInput(page: Page, onTyped: () => void) {
  const { machine } = page
  const field = $<HTMLInputElement>('input-field')
  const error = $('input-error')
  const queue = $('input-queue')
  let shown = ''

  field.addEventListener('input', () => {
    const result = parseInputs(field.value)
    const bad = 'error' in result
    setText(error, bad ? result.error : '')
    setAttr(field, 'aria-invalid', String(bad))
    if (bad) return
    machine.setInputs(result.values)
    onTyped()
  })

  /** Write the current list into the field, for new programs and the hex switch. */
  function refill(): void {
    field.value = machine.inputs.map(page.number).join(', ')
    setText(error, '')
    setAttr(field, 'aria-invalid', 'false')
  }

  function update(): void {
    const { inputs, inputIndex } = machine
    const values = inputs.map(page.number)
    const key = `${values.join()}/${inputIndex}`
    if (key === shown) return
    shown = key
    // a single value is already in the field
    queue.replaceChildren(
      ...(values.length > 1 ? values : []).map((value, i) => {
        const item = el('li', i < inputIndex ? 'used' : i === inputIndex ? 'now' : '', value)
        if (i === inputIndex) item.title = 'On the pins now'
        return item
      }),
    )
  }

  return { refill, update }
}

export function createOutput(page: Page) {
  const { machine } = page
  const value = $('output-value')
  return {
    update(): void {
      setText(value, page.number(machine.signals.outputPins))
      setAttr(value, 'title', machine.mode === 'loading'
        ? 'While loading, the pins echo each byte.'
        : machine.signals.outputPins.toString(2).padStart(8, '0'))
    },
  }
}

export function createRegisters(page: Page) {
  const { signals } = page.machine
  const a = $('reg-a')
  const b = $('reg-b')
  const pc = $('reg-pc')
  const z = $('reg-z')
  const c = $('reg-c')
  return {
    update(): void {
      setText(a, page.number(signals.a))
      setText(b, page.number(signals.b))
      setText(pc, page.number(signals.pc))
      setText(z, String(signals.z))
      setText(c, String(signals.c))
    },
  }
}

export function createRam(page: Page) {
  const { machine } = page
  const cells = Array.from({ length: RAM_BYTES }, () => {
    const cell = el('li')
    const address = el('span', 'address')
    const value = el('span', 'value')
    const name = el('span', 'name')
    cell.append(address, value, name)
    $('ram-cells').append(cell)
    return { cell, address, value, name }
  })

  return {
    update(): void {
      const { mode, reading, lastWrite, program } = machine
      const length = mode !== 'loading' && program ? (machine.instruction.operand !== null ? 2 : 1) : 0
      cells.forEach(({ cell, address, value, name }, i) => {
        const byte = machine.signals.ram(i)
        const label = page.label(i)
        const current = length > 0 && i >= machine.address && i < machine.address + length
        const read = reading === i
        const wrote = lastWrite === i
        setText(address, page.number(i))
        setText(value, page.number(byte))
        setText(name, label ?? '')
        setAttr(cell, 'data-current', current)
        setAttr(cell, 'data-read', read)
        setAttr(cell, 'data-written', wrote)
        setAttr(cell, 'data-zero', byte === 0)
        const notes = [
          label ? `called ${label}` : '',
          current ? 'current instruction' : '',
          read ? 'being read' : '',
          wrote ? 'last written' : '',
        ].filter(Boolean)
        const title = [`Address ${page.number(i)} holds ${page.number(byte)}`, ...notes].join(', ')
        setAttr(cell, 'title', title)
        setAttr(cell, 'aria-label', title)
      })
    },
  }
}
