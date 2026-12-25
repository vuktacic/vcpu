import type { NamedRegion } from './regions'

/** One way of drawing the chip. Both views read brightness from the same Glow. */
export interface ChipView {
  readonly element: HTMLCanvasElement
  /** Size in CSS pixels. */
  resize(width: number, height: number): void
  /** Draw one frame. Brightness comes from the Glow given to the constructor. */
  render(seconds: number): void
  /** Where a point on the chip (microns, y up) lands, in CSS pixels from the element's top left. */
  project(x: number, y: number): { x: number; y: number; visible: boolean }
  /** Move to a region, or back to the whole chip. */
  focus(region: NamedRegion | null): void
  /** The region of the cell under a point given in CSS pixels from the element's top left. */
  pick(x: number, y: number): NamedRegion | null
  dispose(): void
}
