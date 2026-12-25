import './style.css'
import { Glow } from './chip/glow'
import { Machine } from './cpu/machine'
import { Page } from './ui/context'
import { createControls } from './ui/controls'
import { $, load, store } from './ui/dom'
import { createEditor } from './ui/editor'
import { createHistory } from './ui/history'
import { createInput, createOutput, createRam, createRegisters } from './ui/panels'
import { createStagePanel } from './ui/stage-panel'
import { Stage } from './chip/stage'

const HEX_KEY = 'vcpu.hex'

// Suppress browser autoscroll while preserving middle-click on links.
document.addEventListener('mousedown', (event) => {
  if (event.button === 1 && !(event.target instanceof Element && event.target.closest('a[href]'))) {
    event.preventDefault()
  }
}, { capture: true })

const machine = new Machine()
const glow = new Glow(machine.sim)
machine.onTick = (changed, blended) => glow.tick(changed, blended)
const page = new Page(machine)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
const narrow = matchMedia('(max-width: 899px)')

let starting = true
const input = createInput(page, () => editor.keepInputs())
const controls = createControls(page, () => editor.loadedName())
const editor = createEditor({
  announce: (text) => controls.announce(text),
  onLoad(program, inputs) {
    if (inputs) machine.setInputs(inputs)
    machine.load(program, reducedMotion ? 'stopped' : 'running')
    input.refill()
    // on a phone the chip is off screen when Load is pressed
    if (!starting && narrow.matches) {
      $('stage').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' })
    }
  },
})

const hexBox = $<HTMLInputElement>('hex')
page.hex = hexBox.checked = load(HEX_KEY) === '1'
hexBox.addEventListener('change', () => {
  page.hex = hexBox.checked
  store(HEX_KEY, page.hex ? '1' : null)
  input.refill()
})

editor.start()
starting = false

const stale = $('stale')
const output = createOutput(page)
const registers = createRegisters(page)
const ram = createRam(page)
const history = createHistory(page)
const stage = createStagePanel(page, (options) => new Stage($('stage-view'), glow, options))

let last = performance.now()
function frame(now: number): void {
  const seconds = Math.min(Math.max(now - last, 0) / 1000, 0.1)
  last = now
  machine.advance(seconds)
  glow.frame(seconds)
  stage.frame(seconds)

  controls.update()
  input.update()
  output.update()
  registers.update()
  ram.update()
  history.update(now)
  stage.update()
  stale.hidden = !editor.update(machine.program, machine.address, machine.mode === 'loading')
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
