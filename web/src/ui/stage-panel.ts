import { section } from '../copy'
// The buttons under the chip and the card that describes a selected region.
import type { NamedRegion } from '../chip/regions'
import { REGION_INFO } from '../chip/regions'
import type { StageOptions, Stage } from '../chip/stage'
import { disassemble } from '../cpu/explain'
import type { Page } from './context'
import { $, setAttr, setSentence, setText } from './dom'

const REASONS = {
  'no-webgl': section('view-no-webgl').body,
  slow: section('view-slow').body,
  failed: section('view-failed').body,
  chosen: '',
}

export function createStagePanel(page: Page, makeStage: (options: StageOptions) => Stage) {
  const { machine } = page
  const labels = $('labels')
  const view = $('view-kind')
  const three = $('view-3d')
  const plan = $('view-plan')
  const message = $('stage-message')
  const card = $('region-card')
  const title = $('region-title')
  const about = $('region-about')
  const now = $('region-now')
  let selected: NamedRegion | null = null
  let labelled = true

  function showCard(region: NamedRegion | null): void {
    selected = region
    card.hidden = !region
    if (!region) return
    const info = REGION_INFO[region]
    setText(title, info.title)
    about.innerHTML = info.body
    card.style.setProperty('--region', info.color)
    update()
  }

  const stage = makeStage({
    overlays: [view, card, $('stage-bar')],
    onSelect(region) {
      stage.select(region)
      showCard(region)
    },
    onKind(next, reason) {
      setAttr(three, 'aria-pressed', String(next === '3d'))
      setAttr(plan, 'aria-pressed', String(next === 'plan'))
      setAttr(three, 'disabled', reason === 'no-webgl')
      setText(message, next === 'loading' ? 'Loading the 3D view.' : reason ? REASONS[reason] : '')
    },
  })

  function close(): void {
    if (!selected) return
    stage.select(null)
    showCard(null)
  }

  $('region-close').addEventListener('click', close)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close()
  })
  labels.addEventListener('click', () => {
    labelled = !labelled
    stage.setLabels(labelled)
    setText(labels, labelled ? 'Hide labels' : 'Show labels')
  })
  $('reset-view').addEventListener('click', () => {
    close()
    stage.resetView()
  })
  three.addEventListener('click', () => stage.use('3d'))
  plan.addEventListener('click', () => stage.use('plan'))

  function current(region: NamedRegion): string {
    const n = page.number
    const { signals, mode, program } = machine
    const loading = mode === 'loading'
    switch (region) {
      case 'alu':
        return `Value: ${n(signals.a)}`
      case 'b':
        return `Value: ${n(signals.b)}`
      case 'pc':
        return `Value: ${n(signals.pc)}`
      case 'control':
        if (loading) return 'It is waiting while the program loads.'
        if (machine.halted) return 'It has stopped.'
        return `It is on \`${disassemble(machine.instruction, page)}\`.`
      case 'ram':
        return program ? `This program uses ${program.bytes.length} of the 32 bytes.` : 'It is empty.'
      case 'output':
        return `Value: ${n(signals.outputPins)}`
      case 'loader':
        return loading ? 'Busy: copying the program in.' : 'Idle'
    }
  }

  function update(): void {
    if (selected) setSentence(now, current(selected))
  }

  stage.start()
  return { update, frame: (seconds: number) => stage.frame(seconds) }
}
