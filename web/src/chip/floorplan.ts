import layout from '../data/layout.json'
import { CELL_COUNT, cellRegion, REGIONS, type Glow } from './glow'
import { DIE, NAMED_REGIONS, REGION_INFO, SHARED_COLOR, type NamedRegion } from './regions'
import type { ChipView } from './view'
import { progress, timing } from './motion'

const BACKGROUND = '#07080b'
const DIE_FILL = '#10141d'
const DIE_EDGE = '#3a4356'
const PAD = 12 // CSS pixels kept free around the die
const MAX_ZOOM = 3 // relative to the whole-die fit
const PICK_SLACK = 6 // CSS pixels a click may miss a cell by
const STEPS = 16 // brightness levels, so fills can be batched
const REST = 0.2
const HELD = 0.55

/** Cells as x, y, w, h in microns, y up. */
const CELLS = Float32Array.from(layout.cellBox.flat(), (nm) => nm / 1000)
const SHARED = REGIONS.indexOf('shared')

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
const css = (c: number[]) => `rgb(${c.join()})`
const colorOf = (region: number) =>
  region === SHARED ? SHARED_COLOR : REGION_INFO[REGIONS[region] as NamedRegion].color

/** Fill style for every region and brightness step. Bright steps run a little towards white. */
const FILLS = REGIONS.flatMap((_, region) =>
  Array.from({ length: STEPS }, (_, step) => {
    let v = REST + ((1 - REST) * step) / (STEPS - 1)
    const white = Math.max(0, v - 0.7) / 0.3
    if (region === SHARED) v *= 0.6 // shared wiring stays in the background
    const color = mix(rgb(DIE_FILL), rgb(colorOf(region)), v)
    return css(mix(color, [255, 255, 255], white * (region === SHARED ? 0.1 : 0.45)))
  }),
)

interface Camera { x: number; y: number; scale: number }

/** The chip seen flat from above, on a 2D canvas. */
export class FloorPlan implements ChipView {
  readonly element = document.createElement('canvas')
  private readonly context = this.element.getContext('2d')!
  private width = 0
  private height = 0
  private ratio = 1
  private selected: NamedRegion | null = null
  /** Microns at the middle of the canvas, and CSS pixels per micron. */
  private camera: Camera = { x: DIE[0] / 2, y: DIE[1] / 2, scale: 1 }
  private move: { from: Camera; to: Camera; elapsed: number; ms: ReturnType<typeof timing> } | null = null
  /** Cell rectangles in device pixels, redone when the camera moves. */
  private readonly rects = new Float32Array(CELL_COUNT * 4)
  private stale = true
  private readonly bucket = new Uint8Array(CELL_COUNT)
  private readonly sorted = new Uint16Array(CELL_COUNT)
  private readonly ends = new Int32Array(FILLS.length)

  constructor(private readonly glow: Glow) {}

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    this.ratio = Math.min(devicePixelRatio, 2)
    this.element.width = Math.round(width * this.ratio)
    this.element.height = Math.round(height * this.ratio)
    this.element.style.width = `${width}px`
    this.element.style.height = `${height}px`
    this.camera = this.cameraFor(this.selected)
    this.move = null
    this.stale = true
  }

  focus(region: NamedRegion | null): void {
    this.selected = region
    const to = this.cameraFor(region)
    if (!this.width || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.camera = to
      this.move = null
    } else {
      this.move = { from: { ...this.camera }, to, elapsed: 0, ms: timing('2D', region === null) }
    }
    this.stale = true
  }

  project(x: number, y: number): { x: number; y: number; visible: boolean } {
    const { camera, width, height } = this
    const px = width / 2 + (x - camera.x) * camera.scale
    const py = height / 2 - (y - camera.y) * camera.scale
    return { x: px, y: py, visible: px >= 0 && px <= width && py >= 0 && py <= height }
  }

  pick(x: number, y: number): NamedRegion | null {
    const { camera, width, height } = this
    const cx = camera.x + (x - width / 2) / camera.scale
    const cy = camera.y - (y - height / 2) / camera.scale
    let best: NamedRegion | null = null
    let nearest = PICK_SLACK / camera.scale
    for (let i = 0; i < CELL_COUNT; i++) {
      if (cellRegion[i] === SHARED) continue
      const at = i * 4
      const dx = Math.max(CELLS[at] - cx, 0, cx - CELLS[at] - CELLS[at + 2])
      const dy = Math.max(CELLS[at + 1] - cy, 0, cy - CELLS[at + 1] - CELLS[at + 3])
      const distance = Math.hypot(dx, dy)
      if (distance <= nearest) {
        nearest = distance
        best = REGIONS[cellRegion[i]] as NamedRegion
      }
    }
    return best
  }

  render(seconds: number): void {
    if (!this.width || !this.height) return
    if (this.move) this.advance(seconds)
    if (this.stale) this.place()
    const { context } = this
    context.fillStyle = BACKGROUND
    context.fillRect(0, 0, this.element.width, this.element.height)

    const [left, top, width, height] = this.rect(0, 0, DIE[0], DIE[1])
    context.fillStyle = DIE_FILL
    context.fillRect(left, top, width, height)
    this.outline([left, top, width, height], DIE_EDGE, 1)

    this.drawCells()
    for (const region of NAMED_REGIONS) this.drawOutline(region)
  }

  dispose(): void {
    this.element.remove()
  }

  private cameraFor(region: NamedRegion | null): Camera {
    const { width, height } = this
    const fit = Math.min((width - 2 * PAD) / DIE[0], (height - 2 * PAD) / DIE[1])
    if (!region) return { x: DIE[0] / 2, y: DIE[1] / 2, scale: fit }
    const [x0, y0, x1, y1] = REGION_INFO[region].box
    const close = Math.min(width / (x1 - x0), height / (y1 - y0)) * 0.75
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.max(fit, Math.min(close, fit * MAX_ZOOM)) }
  }

  private advance(seconds: number): void {
    const move = this.move!
    move.elapsed += seconds * 1000
    const { from, to, elapsed, ms } = move
    const pan = progress(elapsed, ms.pan)
    this.camera = {
      x: from.x + (to.x - from.x) * pan,
      y: from.y + (to.y - from.y) * pan,
      scale: from.scale * (to.scale / from.scale) ** progress(elapsed, ms.zoom),
    }
    if (elapsed >= ms.total) this.move = null
    this.stale = true
  }

  /** A rectangle in microns as whole device pixels: left, top, width, height. */
  private rect(x: number, y: number, w: number, h: number): [number, number, number, number] {
    const a = this.project(x, y + h)
    const b = this.project(x + w, y)
    const left = Math.round(a.x * this.ratio)
    const top = Math.round(a.y * this.ratio)
    return [left, top, Math.round(b.x * this.ratio) - left, Math.round(b.y * this.ratio) - top]
  }

  private place(): void {
    const { rects } = this
    // leave a hairline between cells once they are big enough to spare it
    const gap = this.camera.scale * this.ratio > 1.4 ? 1 : 0
    for (let i = 0; i < CELL_COUNT * 4; i += 4) {
      const [x, y, w, h] = this.rect(CELLS[i], CELLS[i + 1], CELLS[i + 2], CELLS[i + 3])
      rects[i] = x
      rects[i + 1] = y
      rects[i + 2] = Math.max(1, w - gap)
      rects[i + 3] = Math.max(1, h - gap)
    }
    this.stale = false
  }

  private drawCells(): void {
    const { context, rects, bucket, sorted, ends, glow } = this
    ends.fill(0)
    for (let i = 0; i < CELL_COUNT; i++) {
      const v = Math.max(glow.held[i] ? HELD : REST, REST + (1 - REST) * Math.min(1, glow.cell[i]))
      bucket[i] = cellRegion[i] * STEPS + Math.round(((v - REST) / (1 - REST)) * (STEPS - 1))
      ends[bucket[i]]++
    }
    // counting sort, so each fill style is set once
    for (let b = 0, total = 0; b < ends.length; b++) {
      const count = ends[b]
      ends[b] = total
      total += count
    }
    for (let i = 0; i < CELL_COUNT; i++) sorted[ends[bucket[i]]++] = i

    for (let b = 0, k = 0; b < ends.length; b++) {
      if (k === ends[b]) continue
      context.fillStyle = FILLS[b]
      context.beginPath()
      for (; k < ends[b]; k++) {
        const at = sorted[k] * 4
        context.rect(rects[at], rects[at + 1], rects[at + 2], rects[at + 3])
      }
      context.fill()
    }
  }

  private drawOutline(region: NamedRegion): void {
    const { context } = this
    const { color, box: [x0, y0, x1, y1] } = REGION_INFO[region]
    const box = this.rect(x0, y0, x1 - x0, y1 - y0)
    const on = region === this.selected
    if (on) {
      context.globalAlpha = 0.08
      context.fillStyle = color
      context.fillRect(...box)
    }
    context.globalAlpha = on ? 1 : this.selected ? 0.25 : 0.5
    this.outline(box, color, on ? 2 : 1)
    context.globalAlpha = 1
  }

  /** A sharp line, `weight` CSS pixels wide. */
  private outline([x, y, w, h]: [number, number, number, number], color: string, weight: number): void {
    const line = Math.max(1, Math.round(weight * this.ratio))
    const half = (line % 2) / 2 // odd widths sit on pixel centres
    this.context.lineWidth = line
    this.context.strokeStyle = color
    this.context.strokeRect(x + half, y + half, w, h)
  }
}
