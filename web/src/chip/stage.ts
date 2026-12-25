import { FloorPlan } from './floorplan'
import type { Glow } from './glow'
import { Labels, type Rect } from './labels'
import type { NamedRegion } from './regions'
import './stage.css'
import type { ChipView } from './view'

export type StageKind = 'loading' | '3d' | 'plan'
export type PlanReason = 'no-webgl' | 'failed' | 'slow' | 'chosen'

export interface StageOptions {
  /** A title or cell was clicked, or empty space. */
  onSelect(region: NamedRegion | null): void
  onKind(kind: StageKind, reason?: PlanReason): void
  /** Elements that can float over the stage; labels keep clear of them. */
  overlays: readonly HTMLElement[]
}

type View3D = ChipView & { onLost?: () => void }

const DRAG = 5 // CSS pixels of movement that turn a click into a drag
const WARM_UP = 3 // seconds of 3D ignored before timing it
const SAMPLE = 4 // seconds of visible frames timed
/** Frames a second below which 3D gives way to the floor plan. Choppy 3D still beats none. */
const TOO_SLOW = 8
const LONGEST_GAP = 2 // seconds one frame can count for, so waking from sleep isn't mistaken for a slow frame

function hasWebGL(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2')
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return !!gl
}

/** The chip on the page: shows the floor plan or the 3D view, with labels over either. */
export class Stage {
  private readonly plan: FloorPlan
  private readonly labels: Labels
  private view: ChipView
  private three: View3D | null = null
  private loading = false
  private wanted: '3d' | 'plan' = '3d'
  private selected: NamedRegion | null = null
  private covered: Rect[] = []
  private width = 0
  private height = 0
  private readonly lowPower =
    matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600
  private autoSwitch = true
  private retried = false
  /** Frame timing of the 3D view; null when not measuring. */
  private timing: { last: number; warm: number; time: number; frames: number } | null = null
  private readonly wired = new WeakSet<HTMLCanvasElement>()

  constructor(
    private readonly container: HTMLElement,
    private readonly glow: Glow,
    private readonly options: StageOptions,
  ) {
    this.plan = new FloorPlan(glow)
    this.view = this.plan
    this.labels = new Labels((region) => options.onSelect(region))
    container.classList.add('chip-stage')
    container.append(this.labels.element)
    this.forwardFromLabels()
    const watch = new ResizeObserver(() => {
      this.covered = this.findCovered()
      this.resize()
    })
    for (const element of [container, ...options.overlays]) watch.observe(element)
    document.addEventListener('visibilitychange', () => {
      if (this.timing) this.timing.last = 0 // time spent hidden is not a slow frame
    })
  }

  start(): void {
    this.show(this.plan)
    void this.load()
  }

  frame(seconds: number): void {
    this.view.render(seconds)
    this.labels.update(this.view, { width: this.width, height: this.height }, this.covered)
    if (this.timing) this.measure()
  }

  select(region: NamedRegion | null): void {
    this.selected = region
    this.labels.select(region)
    this.view.focus(region)
  }

  setLabels(on: boolean): void {
    this.labels.setVisible(on)
  }

  resetView(): void {
    this.view.focus(null)
  }

  use(kind: '3d' | 'plan'): void {
    this.wanted = kind
    if (kind === 'plan') {
      this.toPlan('chosen')
      return
    }
    this.autoSwitch = false
    if (this.three) this.to3D()
    else void this.load()
  }

  private async load(): Promise<void> {
    this.options.onKind('loading')
    if (this.loading) return
    if (!hasWebGL()) {
      this.toPlan('no-webgl')
      return
    }
    this.loading = true
    try {
      const { loadView3D } = await import('./view3d')
      const view: View3D = await loadView3D(this.glow, { lowPower: this.lowPower })
      view.onLost = () => this.lost(view)
      this.three = view
      if (this.wanted === '3d') this.to3D()
    } catch (error) {
      console.error('3D view failed to load', error)
      if (this.wanted === '3d') this.toPlan('failed')
      this.retry()
    } finally {
      this.loading = false
    }
  }

  private to3D(): void {
    this.show(this.three!)
    this.timing = { last: 0, warm: 0, time: 0, frames: 0 }
    this.options.onKind('3d')
  }

  private toPlan(reason: PlanReason): void {
    this.timing = null
    this.show(this.plan)
    this.options.onKind('plan', reason)
  }

  private lost(view: View3D): void {
    if (this.three !== view) return
    this.three = null
    if (this.view === view) this.toPlan('failed')
    view.dispose()
    this.retry()
  }

  /** Try 3D once more by itself: phones drop it when you switch apps, and downloads can fail. */
  private retry(): void {
    if (this.retried) return
    this.retried = true
    const again = () => {
      if (this.three || this.wanted !== '3d') return
      if (document.visibilityState === 'visible') void this.load()
      else document.addEventListener('visibilitychange', again, { once: true })
    }
    setTimeout(again, 1000)
  }

  private show(view: ChipView): void {
    const old = this.view
    this.view = view
    this.wire(view.element)
    if (old !== view) old.element.remove()
    this.container.dataset.kind = view === this.plan ? 'plan' : '3d'
    this.container.insertBefore(view.element, this.labels.element)
    this.width = 0 // force the new view to be sized
    this.resize()
    if (this.selected || view === this.plan) view.focus(this.selected)
  }

  private findCovered(): Rect[] {
    const stage = this.container.getBoundingClientRect()
    return this.options.overlays
      .map((element) => element.getBoundingClientRect())
      .filter((r) => r.width && r.bottom > stage.top && r.top < stage.bottom)
      .map((r) => ({ x: r.left - stage.left, y: r.top - stage.top, width: r.width, height: r.height }))
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container
    if (!width || !height || (width === this.width && height === this.height)) return
    this.width = width
    this.height = height
    this.view.resize(width, height)
    this.labels.remeasure()
    // drawing now avoids a blank flash, as resizing clears the canvas
    this.frame(0)
  }

  private measure(): void {
    const timing = this.timing!
    if (document.visibilityState !== 'visible') return
    const now = performance.now()
    const gap = timing.last ? Math.min((now - timing.last) / 1000, LONGEST_GAP) : 0
    timing.last = now
    if (!gap) return
    if (timing.warm < WARM_UP) {
      timing.warm += gap
      return
    }
    timing.time += gap
    timing.frames++
    if (timing.time < SAMPLE) return
    const fps = timing.frames / timing.time
    this.timing = null
    if (this.autoSwitch && fps < TOO_SLOW) {
      this.wanted = 'plan'
      this.toPlan('slow')
    }
  }

  /** Tell a click on the canvas from a drag, and pick what was clicked. */
  private wire(canvas: HTMLCanvasElement): void {
    if (this.wired.has(canvas)) return
    this.wired.add(canvas)
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', "The chip's layout. Lit spots are the parts at work.")
    let down: { id: number; x: number; y: number } | null = null
    const moved = (e: PointerEvent) => Math.hypot(e.clientX - down!.x, e.clientY - down!.y) >= DRAG
    canvas.addEventListener('pointerdown', (e) => {
      // a second finger means a pinch, not a click
      down = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
    })
    canvas.addEventListener('pointermove', (e) => {
      if (down?.id === e.pointerId && moved(e)) down = null
    })
    canvas.addEventListener('pointercancel', () => (down = null))
    canvas.addEventListener('pointerup', (e) => {
      if (down?.id !== e.pointerId || moved(e)) return
      down = null
      const box = canvas.getBoundingClientRect()
      this.options.onSelect(this.view.pick(e.clientX - box.left, e.clientY - box.top))
    })
  }

  /** Drags and wheel turns that start on a label belong to the canvas underneath. */
  private forwardFromLabels(): void {
    const layer = this.labels.element
    let down: PointerEvent | null = null
    layer.addEventListener('pointerdown', (e) => (down = e))
    layer.addEventListener('pointerup', () => (down = null))
    layer.addEventListener('pointercancel', () => (down = null))
    layer.addEventListener('pointermove', (e) => {
      if (!down || e.pointerId !== down.pointerId || !e.buttons) return
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < DRAG) return
      // replay the press on the canvas, which then captures the rest of the drag
      this.view.element.dispatchEvent(new PointerEvent('pointerdown', down))
      down = null
    })
    layer.addEventListener(
      'wheel',
      (e) => {
        if (!this.view.element.dispatchEvent(new WheelEvent('wheel', e))) e.preventDefault()
      },
      { passive: false },
    )
  }
}
