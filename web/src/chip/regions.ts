import { section } from '../copy'
import layout from '../data/layout.json'
import type { Region } from './glow'

export type NamedRegion = Exclude<Region, 'shared'>

export interface RegionInfo {
  title: string
  /** The one accent used for this region everywhere on the page. */
  color: string
  /** Markdown for the selected region. */
  body: string
  /** x0, y0, x1, y1 in microns, y up: the middle 80% of the region's cells. */
  box: [number, number, number, number]
}

const box = (region: NamedRegion) => layout.bounds[region] as RegionInfo['box']

export const REGION_INFO: Record<NamedRegion, RegionInfo> = {
  alu: {
    color: '#ff9d4d',
    ...section('chip-alu'),
    box: box('alu'),
  },
  b: {
    color: '#f4d35e',
    ...section('chip-b'),
    box: box('b'),
  },
  pc: {
    color: '#7ddc8a',
    ...section('chip-pc'),
    box: box('pc'),
  },
  control: {
    color: '#ff6f91',
    ...section('chip-control'),
    box: box('control'),
  },
  ram: {
    color: '#5aa9ff',
    ...section('chip-ram'),
    box: box('ram'),
  },
  output: {
    color: '#4fe0d0',
    ...section('chip-output'),
    box: box('output'),
  },
  loader: {
    color: '#b794ff',
    ...section('chip-loader'),
    box: box('loader'),
  },
}

export const NAMED_REGIONS = Object.keys(REGION_INFO) as NamedRegion[]
/** Wiring and logic that serves several regions. */
export const SHARED_COLOR = '#9aa4b2'
export const DIE: readonly [number, number] = [layout.die[0], layout.die[1]]
