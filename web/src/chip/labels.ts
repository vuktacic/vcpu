import { NAMED_REGIONS, REGION_INFO, type NamedRegion } from './regions'
import type { ChipView } from './view'

export interface Size { width: number; height: number }

export interface LabelItem {
  id: string
  /** The point the label is centred on when nothing is in the way. */
  anchor: { x: number; y: number }
  size: Size
}

export interface Placed {
  id: string
  /** Top left corner. */
  x: number
  y: number
  width: number
  height: number
  /** How far it was pushed from where it wanted to be; fed back to keep it steady. */
  dx: number
  dy: number
}

export interface Rect { x: number; y: number; width: number; height: number }

const GAP = 3 // space kept between labels
const EDGE = 3 // space kept from the stage's sides
/** A pushed label stays near its old offset unless another spot is better by this much. */
const STICKY = 12

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high))

function centred(at: { x: number; y: number }, size: Size, bounds: Size): Rect {
  return {
    x: clamp(at.x - size.width / 2, EDGE, bounds.width - EDGE - size.width),
    y: clamp(at.y - size.height / 2, EDGE, bounds.height - EDGE - size.height),
    width: size.width,
    height: size.height,
  }
}

/** Area shared by two rectangles, counting anything closer than `gap` as touching. */
function overlap(a: Rect, b: Rect, gap: number): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gap
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gap
  return w > 0.01 && h > 0.01 ? w * h : 0
}

/** The closest spot to `home` that clears every label already placed. */
function push(home: Rect, taken: readonly Rect[], bounds: Size, before?: Placed): Rect {
  const covered = (r: Rect) => taken.reduce((sum, other) => sum + overlap(r, other, GAP), 0)
  if (!covered(home)) return home
  // a free spot, if there is one, can always be found flush against the sides of other labels
  const xs = [home.x, EDGE, bounds.width - EDGE - home.width]
  const ys = [home.y, EDGE, bounds.height - EDGE - home.height]
  for (const other of taken) {
    xs.push(other.x - home.width - GAP, other.x + other.width + GAP)
    ys.push(other.y - home.height - GAP, other.y + other.height + GAP)
  }
  const at = (x: number, y: number): Rect => ({
    ...home,
    x: clamp(x, EDGE, bounds.width - EDGE - home.width),
    y: clamp(y, EDGE, bounds.height - EDGE - home.height),
  })
  const kept = before && (before.dx || before.dy) ? at(home.x + before.dx, home.y + before.dy) : null
  // overlap matters far more than distance, so it only survives when there is no room at all
  const cost = (r: Rect) =>
    covered(r) * 1000 +
    Math.hypot(r.x - home.x, r.y - home.y) +
    (kept ? Math.min(STICKY, Math.hypot(r.x - kept.x, r.y - kept.y)) : 0)
  let best = home
  let lowest = cost(home)
  for (const x of xs) {
    for (const y of ys) {
      const spot = at(x, y)
      const value = cost(spot)
      if (value < lowest) {
        best = spot
        lowest = value
      }
    }
  }
  return best
}

/**
 * Titles are never dropped. Earlier items get their wanted spot first. `previous` is the last
 * result, used so that tiny camera movements don't make anything flicker. `covered` holds what
 * floats over the stage, which labels keep clear of.
 */
export function layoutLabels(
  items: readonly LabelItem[],
  bounds: Size,
  previous: readonly Placed[] = [],
  covered: readonly Rect[] = [],
): Placed[] {
  const last = new Map(previous.map((p) => [p.id, p]))
  const taken: Rect[] = [...covered]
  return items.map((item) => {
    const home = centred(item.anchor, item.size, bounds)
    const spot = push(home, taken, bounds, last.get(item.id))
    taken.push(spot)
    return { id: item.id, ...spot, dx: spot.x - home.x, dy: spot.y - home.y }
  })
}

/**
 * Each label sits on a side of its region's outline, chosen to keep labels apart and off the
 * middle of the drawing: across and up are fractions of the box's width and height.
 */
const ANCHORS: Record<NamedRegion, [across: number, up: number]> = {
  alu: [0.5, 1],
  b: [0.5, 1],
  pc: [0.5, 0],
  control: [0.5, 1],
  ram: [0.5, 0],
  output: [0.5, 1],
  loader: [1, 0.5],
}

function anchorOf(region: NamedRegion): [number, number] {
  const [x0, y0, x1, y1] = REGION_INFO[region].box
  const [across, up] = ANCHORS[region]
  return [x0 + (x1 - x0) * across, y0 + (y1 - y0) * up]
}

const SVG = 'http://www.w3.org/2000/svg'
const LEADER_MIN = 6

/** A line from a label that was pushed aside back to its region, ending in a small square. */
function leader(at: { x: number; y: number; visible: boolean }, spot: Placed): string {
  const x = clamp(at.x, spot.x, spot.x + spot.width)
  const y = clamp(at.y, spot.y, spot.y + spot.height)
  if (!at.visible || Math.hypot(at.x - x, at.y - y) < LEADER_MIN) return ''
  return `M${x} ${y}L${at.x} ${at.y}m-2 -2h4v4h-4z`
}

interface Label {
  region: NamedRegion
  button: HTMLButtonElement
  size: Size
}

/** The region titles, as real buttons laid over whichever view is showing. */
export class Labels {
  readonly element = document.createElement('div')
  private readonly labels: Label[]
  private readonly leaders: SVGPathElement[]
  private placed: Placed[] = []
  private selected: NamedRegion | null = null
  private measured = false

  constructor(onPick: (region: NamedRegion) => void) {
    this.element.className = 'chip-labels'
    const drawing = document.createElementNS(SVG, 'svg')
    drawing.setAttribute('aria-hidden', 'true')
    this.element.append(drawing)
    this.leaders = NAMED_REGIONS.map((region) => {
      const path = document.createElementNS(SVG, 'path')
      path.setAttribute('stroke', REGION_INFO[region].color)
      return drawing.appendChild(path)
    })
    this.labels = NAMED_REGIONS.map((region) => {
      const { title, color } = REGION_INFO[region]
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'chip-label'
      button.dataset.region = region
      button.style.setProperty('--accent', color)
      button.setAttribute('aria-pressed', 'false')
      const name = document.createElement('strong')
      name.textContent = title
      button.append(name)
      button.addEventListener('click', () => onPick(region))
      this.element.append(button)
      return { region, button, size: { width: 0, height: 0 } }
    })
    document.fonts.ready.then(() => this.remeasure())
  }

  select(region: NamedRegion | null): void {
    this.selected = region
    for (const label of this.labels) {
      label.button.setAttribute('aria-pressed', String(label.region === region))
    }
    this.placed = []
  }

  setVisible(on: boolean): void {
    this.element.hidden = !on
  }

  /** Call when fonts or the stage size may have changed the labels' sizes. */
  remeasure(): void {
    this.measured = false
    this.placed = []
  }

  update(view: ChipView, bounds: Size, covered: readonly Rect[]): void {
    if (this.element.hidden || !bounds.width || !bounds.height) return
    if (!this.measured) this.measure()
    // the selected label is placed first, so it is never the one pushed aside
    const order = [...this.labels].sort(
      (a, b) => Number(b.region === this.selected) - Number(a.region === this.selected),
    )
    const anchors = new Map<string, { x: number; y: number; visible: boolean }>()
    const items = order.map(({ region, size }) => {
      const at = view.project(...anchorOf(region))
      anchors.set(region, at)
      return { id: region, anchor: at, size }
    })
    this.placed = layoutLabels(items, bounds, this.placed, covered)
    this.placed.forEach((spot, i) => {
      const { button } = order[i]
      const at = anchors.get(spot.id)!
      button.classList.toggle('away', !at.visible)
      this.leaders[NAMED_REGIONS.indexOf(order[i].region)].setAttribute('d', leader(at, spot))
      const transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`
      if (button.style.transform !== transform) button.style.transform = transform
    })
  }

  private measure(): void {
    for (const label of this.labels) {
      label.size = { width: label.button.offsetWidth, height: label.button.offsetHeight }
    }
    this.measured = this.labels[0].size.width > 0
  }
}
