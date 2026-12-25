// Transport buttons, speed, keyboard shortcuts and the sentence that says what is going on.
import { explainEntry, SPEEDS } from '../cpu/machine'
import { disassemble, explain } from '../cpu/explain'
import { ALU, DIRECT, INDIRECT_B, type Instruction } from '../cpu/isa'
import type { State } from '../cpu/signals'
import type { Page } from './context'
import { $, el, setAttr, setSentence, setText } from './dom'

const NARRATION_LIMIT = 15

const PHASES: [state: State, name: string][] = [
  ['fetch', 'Fetch'],
  ['decode', 'Decode'],
  ['operand', 'Get operand'],
  ['memory', 'Read memory'],
  ['execute', 'Execute'],
]

function phasesOf(i: Instruction): State[] {
  const phases: State[] = ['fetch', 'decode']
  if (i.operand !== null) phases.push('operand')
  if (i.mnemonic && ALU.has(i.mnemonic) && (i.mode === DIRECT || i.mode === INDIRECT_B)) phases.push('memory')
  phases.push('execute')
  return phases
}

export function createControls(page: Page, programName: () => string) {
  const { machine } = page
  const buttons = {
    stop: $('stop'),
    step: $('step'),
    run: $('run'),
    restart: $('restart'),
  }
  const speed = $<HTMLSelectElement>('speed')
  const loop = $<HTMLInputElement>('loop')
  let restartAt: number | null = null
  loop.addEventListener('change', () => {
    restartAt = loop.checked && machine.halted ? performance.now() + 2000 : null
    update()
  })
  for (const rate of SPEEDS) {
    speed.add(new Option(rate === 1000 ? 'Fast' : `${rate} tick${rate === 1 ? '' : 's'}/s`, String(rate)))
  }
  speed.value = String(machine.speed)
  speed.addEventListener('change', () => { machine.speed = Number(speed.value) })
  const sentence = $('sentence')
  const note = $('note')
  const announcer = $('announce')
  const strip = $('phases')
  const phases = PHASES.map(([state, name]) => {
    const item = el('li', '', name)
    strip.append(item)
    return { state, item }
  })

  const enabled = (button: HTMLElement) => button.getAttribute('aria-disabled') !== 'true'
  const actions: Record<keyof typeof buttons, () => void> = {
    stop: () => {
      restartAt = null
      machine.stop()
    },
    step: () => machine.step(),
    run: () => machine.run(),
    restart: () => machine.restart(),
  }
  // aria-disabled rather than disabled, so keyboard focus is never thrown away
  const press = (name: keyof typeof buttons) => {
    if (enabled(buttons[name])) actions[name]()
    update()
  }
  for (const name of Object.keys(buttons) as (keyof typeof buttons)[]) {
    buttons[name].addEventListener('click', () => press(name))
  }

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
    const target = event.target as Element
    if (target.closest?.('input, textarea, select, button, summary, dialog, [role="button"]')) return
    const key = event.key.toLowerCase()
    const name =
      key === ' ' ? (machine.mode === 'running' || restartAt !== null ? 'stop' : 'run')
      : key === 's' || key === '.' ? 'step'
      : key === 'r' ? 'restart'
      : null
    if (!name) return
    event.preventDefault()
    press(name)
  })

  /** The sentence for right now. */
  function describe(): string {
    const { mode, history } = machine
    if (mode === 'loading') return "Copying the program into the chip's memory, one byte at a time."
    const last = history.at(-1)
    if (machine.halted) {
      if (!last) return 'Program finished.'
      if (last.instruction.mnemonic !== 'HLT') {
        return `Program finished. ${explainEntry(last, page.label, page.number)}`
      }
      const out = machine.outputs.length
        ? ` The output is ${page.number(machine.signals.outputPins)}.`
        : ' It wrote nothing to the output.'
      return `Program finished. The chip reached \`HLT\` and stopped.${out}`
    }
    if (mode === 'running' && machine.speed > NARRATION_LIMIT) {
      return 'Too fast to narrate. Slow down or stop to follow each instruction.'
    }
    if (mode === 'stopped' && machine.betweenInstructions) {
      const next = `Next: \`${disassemble(machine.instruction, page)}\``
      if (last) return `${explainEntry(last, page.label, page.number)} ${next}`
      return `${programName()} is on the chip and ready. Press Run, or Step to go one instruction at a time. ${next}`
    }
    return explain(machine.instruction, machine.context(page.label, page.number))
  }

  let wasMode = machine.mode
  let wasHalted = false

  function update(): void {
    if (!machine.halted || !loop.checked) restartAt = null
    else if (!wasHalted) restartAt = performance.now() + 2000
    if (restartAt !== null && performance.now() >= restartAt && machine.program) {
      // Reload the original bytes, including any instructions overwritten during execution.
      machine.load(machine.program, 'running')
      restartAt = null
    }
    const { mode, halted, signals } = machine
    const loading = mode === 'loading'
    const off = (button: HTMLElement, value: boolean) => setAttr(button, 'aria-disabled', String(value))
    off(buttons.stop, !(loading || mode === 'running' || mode === 'stepping' || restartAt !== null))
    off(buttons.step, loading || halted)
    off(buttons.run, loading || halted || mode === 'running')
    off(buttons.restart, loading)
    setAttr(buttons.run, 'data-active', mode === 'running')
    setAttr(buttons.restart, 'data-offer', halted)
    speed.disabled = loading

    const said = describe()
    setSentence(sentence, said)

    const instruction = machine.instruction
    const narrating =
      !loading && !halted && !(mode === 'running' && machine.speed > NARRATION_LIMIT)
    const used = narrating ? phasesOf(instruction) : []
    // between instructions the strip shows the next one, not yet started
    const idle = mode === 'stopped' && machine.betweenInstructions
    setAttr(strip, 'data-hidden', !narrating)
    for (const { state, item } of phases) {
      setAttr(item, 'hidden', narrating && !used.includes(state))
      setAttr(item, 'aria-current', !idle && signals.state === state ? 'step' : 'false')
    }

    // has the program rewritten the instruction it is on?
    const { program, address } = machine
    let changed = false
    if (program && narrating) {
      const length = instruction.operand !== null ? 2 : 1
      for (let k = 0; k < length; k++) {
        const where = (address + k) & 255
        if (where < 32 && signals.ram(where) !== (program.bytes[where] ?? 0)) changed = true
      }
    }
    setText(note, changed ? '(the program has changed this instruction while running)' : '')

    if ((wasMode === 'stepping' && mode === 'stopped') || (halted && !wasHalted)) {
      announce(sentence.textContent ?? '')
    }
    wasMode = mode
    wasHalted = halted
  }

  function announce(text: string): void {
    announcer.textContent = ''
    // a fresh change, so the same words are read again
    requestAnimationFrame(() => (announcer.textContent = text))
  }

  return { update, announce }
}
