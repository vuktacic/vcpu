// Changed from tinytapeout_gds_viewer src/GDS_data.js and the worker message handling in src/viewer.js
// (Apache-2.0, see NOTICE.md): plain data instead of three.js meshes in a global, one-shot parse that
// ends the worker, errors and a timeout reported through a promise.

import { WORKER_MSG_TYPE } from './defines.js'
import type { Layer } from './layers'

export interface CellMesh {
  layer: number
  /** x, y, z in microns. */
  positions: Float32Array
  indices: Uint32Array
}

export interface Reference {
  cell: string
  /** Origin in microns, rotation in radians. Reflection in x is applied before the rotation. */
  x: number
  y: number
  rotation: number
  reflected: boolean
}

export interface GdsData {
  topCell: string
  /** Meshes of every cell that isn't the top cell. */
  meshes: Map<string, CellMesh[]>
  /** Placements in the top cell. */
  references: Reference[]
}

const TIMEOUT = 30_000

/** Parse a layout file in a worker. The data buffer is transferred away. */
export function parseLayout(data: ArrayBuffer, layers: readonly Layer[]): Promise<GdsData> {
  const worker = new Worker(new URL('./gds_processor_worker.js', import.meta.url), { type: 'module' })
  const meshes = new Map<string, CellMesh[]>()
  const references: (Reference & { parent: string })[] = []
  let topCell = ''

  const parsed = new Promise<GdsData>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Layout parser timed out')), TIMEOUT)
    const fail = (why: string) => {
      clearTimeout(timer)
      reject(new Error(why))
    }
    worker.onerror = (event) => fail(`Layout parser failed: ${event.message}`)
    worker.onmessageerror = () => fail('Layout parser sent an unreadable message')
    worker.onmessage = ({ data: message }) => {
      switch (message.type) {
        case WORKER_MSG_TYPE.WORKER_READY: {
          for (const { number, name, zmin, zmax } of layers) {
            worker.postMessage({
              type: WORKER_MSG_TYPE.ADD_PROCESS_LAYER,
              layer_number: number,
              layer_datatype: 0,
              name,
              zmin,
              zmax,
            })
          }
          const bytes = new Uint8Array(data)
          worker.postMessage(
            { type: WORKER_MSG_TYPE.PROCESS_GDS, filename: '/uploaded/chip.oas', data: bytes },
            [data],
          )
          break
        }
        case WORKER_MSG_TYPE.ADD_CELL:
          if (message.is_top_cell) topCell = message.cell_name
          break
        case WORKER_MSG_TYPE.ADD_REFERENCE:
          references.push({
            parent: message.parent_cell_name,
            cell: message.cell_name,
            x: message.origin_x,
            y: message.origin_y,
            rotation: message.rotation,
            reflected: Boolean(message.x_reflection),
          })
          break
        case WORKER_MSG_TYPE.FINISHED_REFERENCES:
          worker.postMessage({ type: WORKER_MSG_TYPE.PROCESS_CELLS })
          break
        case WORKER_MSG_TYPE.ADD_MESH: {
          const { cell_name, layer_number, buffer, positions_count, indices_offset, indices_count } = message
          let list = meshes.get(cell_name)
          if (!list) meshes.set(cell_name, (list = []))
          list.push({
            layer: layer_number,
            positions: new Float32Array(buffer, 0, positions_count),
            indices: new Uint32Array(buffer, indices_offset * 4, indices_count),
          })
          break
        }
        case WORKER_MSG_TYPE.PROCESS_ENDED:
          clearTimeout(timer)
          meshes.delete(topCell)
          if (!topCell || !references.length) reject(new Error('Layout file has no cells'))
          else resolve({ topCell, meshes, references: references.filter((r) => r.parent === topCell) })
      }
    }
  })
  return parsed.finally(() => worker.terminate())
}
