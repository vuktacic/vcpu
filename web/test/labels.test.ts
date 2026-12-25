import { describe, expect, it } from 'vitest'
import { layoutLabels, type LabelItem, type Placed } from '../src/chip/labels'

const bounds = { width: 800, height: 500 }
const item = (id: string, x: number, y: number): LabelItem => ({
  id,
  anchor: { x, y },
  size: { width: 90, height: 22 },
})

function overlapping(placed: readonly Placed[]): string[] {
  return placed.flatMap((a, i) =>
    placed.slice(i + 1).flatMap((b) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
        ? [`${a.id}/${b.id}`]
        : [],
    ),
  )
}

function inside(placed: readonly Placed[], size = bounds): boolean {
  return placed.every((p) => p.x >= 0 && p.y >= 0 && p.x + p.width <= size.width && p.y + p.height <= size.height)
}

describe('layoutLabels', () => {
  it('centres a free label on its anchor', () => {
    const [a] = layoutLabels([item('a', 400, 250)], bounds)
    expect(a).toMatchObject({ x: 355, y: 239, dx: 0, dy: 0 })
  })

  it('leaves nearby labels in place when they fit', () => {
    const placed = layoutLabels([item('a', 200, 200), item('b', 200, 230), item('c', 600, 200)], bounds)
    expect(overlapping(placed)).toEqual([])
    // the titles alone have room, so nothing needed to move
    expect(placed.map((p) => [p.dx, p.dy])).toEqual([[0, 0], [0, 0], [0, 0]])
  })

  it('pushes titles apart when they still collide, leaving the first where it wanted to be', () => {
    const placed = layoutLabels([item('a', 200, 200), item('b', 205, 205), item('c', 200, 200)], bounds)
    expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(placed[0]).toMatchObject({ dx: 0, dy: 0 })
    expect(overlapping(placed)).toEqual([])
  })

  it('keeps clear of what floats over the stage', () => {
    const card = { x: 0, y: 340, width: 330, height: 160 }
    const placed = layoutLabels([item('a', 150, 420), item('b', 600, 200)], bounds, [], [card])
    expect(overlapping([...placed, { ...placed[0], ...card, id: 'card' }])).toEqual([])
    expect(inside(placed)).toBe(true)
  })

  it('keeps every label inside the stage, even for anchors far outside it', () => {
    const items = [item('a', -500, -500), item('b', -400, -450), item('c', 5000, 5000), item('d', 400, -90)]
    const placed = layoutLabels(items, bounds)
    expect(inside(placed)).toBe(true)
    expect(overlapping(placed)).toEqual([])
  })

  it('fits seven crowded titles on a phone without overlaps', () => {
    const size = { width: 390, height: 360 }
    const items = Array.from({ length: 7 }, (_, i) => item(String(i), 180 + i, 150 + i))
    const placed = layoutLabels(items, size)
    expect(placed).toHaveLength(7)
    expect(inside(placed, size)).toBe(true)
    expect(overlapping(placed)).toEqual([])
  })

  it('keeps a pushed label on the same side through small movements', () => {
    let previous = layoutLabels([item('a', 400, 250), item('b', 400, 251)], bounds)
    const side = Math.sign(previous[1].dy)
    expect(side).not.toBe(0)
    for (const y of [249, 251, 248, 252]) {
      previous = layoutLabels([item('a', 400, 250), item('b', 400, y)], bounds, previous)
      expect(Math.sign(previous[1].dy)).toBe(side)
    }
  })
})
