// The program editor: a textarea over a coloured copy of itself, plus the program menu and files.
import { assemble, AssemblyError, type Program } from '../asm/assembler'
import { $, el, load, setAttr, setText, store } from './dom'
import { PROGRAMS, type SampleProgram } from './programs'
import { highlightLine } from './text'

const SAVED_KEY = 'vcpu.unsaved'
const MAX_FILE = 100_000
const CUSTOM = ':custom'

export interface EditorEvents {
  /** A program assembled and should go on the chip. `inputs` is set for a fresh menu choice. */
  onLoad(program: Program, inputs: number[] | null): void
  /** Something worth telling screen reader users. */
  announce(text: string): void
}

/** "line 3: x" to "Line 3: x". */
const sentenceCase = (text: string) => text[0].toUpperCase() + text.slice(1)

export function createEditor(events: EditorEvents) {
  const text = $<HTMLTextAreaElement>('source')
  const layer = $('highlight')
  const gutter = $('gutter')
  const menu = $<HTMLSelectElement>('program')
  const bytes = $('byte-count')
  const problem = $('problem')
  const status = $('load-status')
  const loadButton = $<HTMLButtonElement>('load')
  const file = $<HTMLInputElement>('file')
  const dialog = $<HTMLDialogElement>('replace')

  for (const sample of PROGRAMS) menu.add(new Option(sample.name, sample.key))
  const custom = new Option('', CUSTOM)
  custom.hidden = true
  menu.add(custom)

  /** The menu program or file the text came from. */
  let origin: { name: string; fileName: string; sample: SampleProgram | null }
  /** The text as last chosen, opened or saved. Anything else is unsaved. */
  let baseline = ''
  let loadedText: string | null = null
  let loadedName = ''
  /** Starting inputs waiting to be applied by the next load. */
  let pendingInputs: number[] | null = null
  let lines: HTMLElement[] = []
  let currentLine = 0
  let errorLine = 0
  let followed = 0

  const originOf = (sample: SampleProgram) => ({ name: sample.name, fileName: `${sample.key}.asm`, sample })

  function paint(): void {
    lines = text.value.split('\n').map((line) => {
      const row = el('div')
      row.append(
        ...highlightLine(line).map(([kind, part]) => (kind === 'plain' ? part : el('span', kind, part))),
      )
      return row
    })
    layer.replaceChildren(...lines)
    gutter.replaceChildren(...lines.map((_, i) => el('div', '', String(i + 1))))
    currentLine = 0
    markError(errorLine)
    scroll()
  }

  function scroll(): void {
    layer.style.transform = `translate(${-text.scrollLeft}px, ${-text.scrollTop}px)`
    gutter.style.transform = `translateY(${-text.scrollTop}px)`
  }

  /** Move a line marker, in both the text and the gutter. */
  function mark(className: string, from: number, to: number): void {
    for (const rows of [lines, gutter.children]) {
      rows[from - 1]?.classList.remove(className)
      rows[to - 1]?.classList.add(className)
    }
  }

  function markError(line: number): void {
    mark('error', errorLine, line)
    errorLine = line
  }

  function reveal(line: number): void {
    const row = lines[line - 1]
    if (!row) return
    const top = row.offsetTop
    const height = row.offsetHeight
    if (top < text.scrollTop) text.scrollTop = Math.max(0, top - height)
    else if (top + height * 2 > text.scrollTop + text.clientHeight) {
      text.scrollTop = top + height * 2 - text.clientHeight
    }
    scroll()
  }

  /** Byte count, unsaved state and the emphasis on Load. */
  function refresh(): void {
    const value = text.value
    try {
      const program = assemble(value)
      setText(bytes, `${program.bytes.length} of 32 bytes`)
      setText(problem, '')
    } catch (error) {
      if (!(error instanceof AssemblyError)) throw error
      setText(bytes, '– of 32 bytes')
      setText(problem, sentenceCase(error.message))
    }
    const dirty = value !== baseline
    store(SAVED_KEY, dirty ? JSON.stringify({ text: value, key: origin.sample?.key }) : null)
    const sample = origin.sample
    custom.text = sample ? `${sample.name} (edited)` : origin.name
    menu.value = sample && !dirty ? sample.key : CUSTOM
    const differs = value !== loadedText
    setAttr(loadButton, 'data-emphasis', differs)
    setText(
      status,
      loadedText === null ? ''
      : !differs ? ''
      : !dirty ? 'Not on the chip yet.'
      : 'Changed. Not on the chip yet.',
    )
  }

  function show(value: string): void {
    text.value = value
    text.scrollTop = 0
    text.scrollLeft = 0
    errorLine = 0
    paint()
  }

  function open(value: string, from: typeof origin): void {
    origin = from
    show(value)
    baseline = text.value
    pendingInputs = from.sample?.inputs ?? null
    refresh()
  }

  /** Ask before throwing away unsaved text. */
  function replaceable(): Promise<boolean> {
    if (text.value === baseline) return Promise.resolve(true)
    dialog.returnValue = ''
    dialog.showModal()
    return new Promise((done) =>
      dialog.addEventListener('close', () => done(dialog.returnValue === 'replace'), { once: true }),
    )
  }

  /** Assemble and send to the chip. On an error the chip keeps what it has. */
  function loadOnto(): boolean {
    let program: Program
    try {
      program = assemble(text.value)
    } catch (error) {
      if (!(error instanceof AssemblyError)) throw error
      const message = sentenceCase(error.message)
      setText(problem, message)
      setText(status, 'Not loaded. The chip still has its previous program.')
      events.announce(`${message}. Not loaded.`)
      if (error.line !== null) {
        const start = text.value.split('\n').slice(0, error.line - 1).join('\n').length
        const caret = error.line > 1 ? start + 1 : 0
        text.focus()
        text.setSelectionRange(caret, caret)
        markError(error.line)
        reveal(error.line)
      }
      return false
    }
    markError(0)
    loadedText = text.value
    loadedName = origin.sample && text.value === origin.sample.source ? origin.name : 'Your program'
    events.onLoad(program, pendingInputs)
    pendingInputs = null
    refresh()
    return true
  }

  text.addEventListener('input', () => {
    errorLine = 0
    paint()
    refresh()
  })
  text.addEventListener('scroll', scroll)
  loadButton.addEventListener('click', () => loadOnto())

  menu.addEventListener('change', async () => {
    const sample = PROGRAMS.find((p) => p.key === menu.value)
    if (!sample) return
    if (await replaceable()) open(sample.source, originOf(sample))
    else refresh()
  })

  $('open').addEventListener('click', () => file.click())
  file.addEventListener('change', async () => {
    const picked = file.files?.[0]
    file.value = ''
    if (!picked) return
    if (picked.size > MAX_FILE) {
      setText(status, `${picked.name} is too big to be a program. The limit is 100 KB.`)
      return
    }
    let contents: string
    try {
      contents = await picked.text()
    } catch {
      setText(status, `Couldn't read ${picked.name}. Try opening it again.`)
      return
    }
    if (!(await replaceable())) return
    open(contents, { name: picked.name, fileName: picked.name, sample: null })
  })

  $('save').addEventListener('click', () => {
    const link = el('a')
    link.href = URL.createObjectURL(new Blob([text.value], { type: 'text/plain' }))
    link.download = origin.fileName
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    baseline = text.value
    refresh()
  })

  /** First visit: Fibonacci. Coming back with unsaved text: that, if it assembles. */
  function start(): void {
    let saved: { text?: unknown; key?: unknown } = {}
    try {
      saved = JSON.parse(load(SAVED_KEY) ?? '{}') ?? {}
    } catch {
      // unreadable: start fresh
    }
    const fibonacci = PROGRAMS[0]
    if (typeof saved.text !== 'string') {
      open(fibonacci.source, originOf(fibonacci))
      loadOnto()
      return
    }
    const sample = PROGRAMS.find((p) => p.key === saved.key) ?? null
    const unsaved = saved.text
    const from = sample ? originOf(sample) : { name: 'Your program', fileName: 'program.asm', sample }
    try {
      assemble(unsaved)
    } catch {
      // put Fibonacci on the chip, then give them back their text
      open(fibonacci.source, originOf(fibonacci))
      loadOnto()
      origin = from
      show(unsaved)
      baseline = sample?.source ?? ''
      pendingInputs = sample?.inputs ?? null
      refresh()
      setText(status, "Your unsaved text doesn't assemble yet, so Fibonacci is on the chip.")
      return
    }
    origin = from
    show(unsaved)
    baseline = sample?.source ?? ''
    pendingInputs = sample?.inputs ?? null
    loadOnto()
    setText(status, 'Loaded your unsaved program from last time.')
  }

  return {
    start,
    loadedName: () => loadedName,
    /** The visitor typed an input, so a program's starting inputs no longer apply. */
    keepInputs: () => (pendingInputs = null),
    /** Mark the source line the chip is on, while the text still matches the chip. */
    update(program: Program | null, address: number, busy: boolean): boolean {
      const same = text.value === loadedText
      const line = same && !busy ? (program?.lines[address] ?? 0) : 0
      if (line !== currentLine) {
        mark('current', currentLine, line)
        currentLine = line
      }
      // keep the running line in view, unless someone is editing
      if (line && line !== followed && document.activeElement !== text) reveal(line)
      followed = line
      return !same && loadedText !== null
    },
  }
}
