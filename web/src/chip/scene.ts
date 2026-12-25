// Builds the three.js objects of the 3D view. The cell instancing is adapted from buildScene() in
// tinytapeout_gds_viewer src/viewer.js (Apache-2.0, see vendor/NOTICE.md).

import * as THREE from 'three'
import layout from '../data/layout.json'
import { CELL_COUNT, cellRegion, netRegion, REGIONS } from './glow'
import { DIE, NAMED_REGIONS, REGION_INFO, SHARED_COLOR, type NamedRegion } from './regions'
import { GF180_LAYERS, type Layer } from './vendor/layers'
import type { CellMesh, GdsData, Reference } from './vendor/gds_data'

/** Heights are stretched so the layers can be told apart at an angle. */
export const Z = 3
/** Top of the cells' own metal: where picking and projection happen. */
export const CELL_TOP = GF180_LAYERS.Metal1.zmax * Z
/** Top of the highest wires. */
export const TOP = GF180_LAYERS.Metal4.zmax * Z

const LIB = 'gf180mcu_fd_sc_mcu7t5v0__'
const FILLER = /__(fill|fillcap|filltie|endcap)(_\d+)?$/
const TEXTURE_WIDTH = 256
const POWER = 65535

/** For our own shaders, which write colours to the screen as they are, so none are converted. */
const srgb = (hex: string) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace)

// ---- which placement is which cell ----

function referenceKey(r: Reference): string {
  const turns = ((Math.round(r.rotation / (Math.PI / 2)) % 4) + 4) % 4
  const kind = r.cell.replace(LIB, '')
  return `${kind}:${Math.round(r.x * 1000)}:${Math.round(r.y * 1000)}:${turns}:${r.reflected ? 1 : 0}`
}

/** Working cell index of each placement, -1 for filler. Every working cell must be found. */
export function matchCells(references: readonly Reference[]): Int32Array {
  const wanted = new Map(layout.cellRef.map((key, cell) => [key, cell]))
  const found = Int32Array.from(references, (r) => {
    const key = referenceKey(r)
    const cell = wanted.get(key)
    if (cell === undefined) return -1
    wanted.delete(key)
    return cell
  })
  if (wanted.size) throw new Error(`${wanted.size} cells are missing from the layout file`)
  return found
}

// ---- brightness textures and shared uniforms ----

function lookup(count: number, channels: 1 | 2): THREE.DataTexture {
  const rows = Math.ceil(count / TEXTURE_WIDTH)
  const format = channels === 1 ? THREE.RedFormat : THREE.RGFormat
  const texture = new THREE.DataTexture(
    new Uint8Array(TEXTURE_WIDTH * rows * channels), TEXTURE_WIDTH, rows, format)
  texture.needsUpdate = true
  return texture
}

export function createUniforms() {
  const colors = REGIONS.map((r) => 
    r === 'shared' ? srgb(SHARED_COLOR).multiplyScalar(0.62) : srgb(REGION_INFO[r].color))
  return {
    uNets: { value: lookup(netRegion.length, 1) },
    uCells: { value: lookup(CELL_COUNT, 2) },
    uRegion: { value: colors },
    /** 0 when the whole chip is small on screen, 1 close up; quiets detail that would shimmer. */
    uDetail: { value: 0 },
    /** World units covered by one CSS pixel at distance 1. */
    uPixel: { value: 0.001 },
  }
}
export type Uniforms = ReturnType<typeof createUniforms>

const COMMON = /* glsl */ `
  uniform vec3 uRegion[${REGIONS.length}];
  uniform float uDetail;
  ivec2 texel(float i) { return ivec2(int(i) % ${TEXTURE_WIDTH}, int(i) / ${TEXTURE_WIDTH}); }
`

/** Flat shading from screen derivatives (no stored normals), with a soft metallic sheen. */
const SHADE = /* glsl */ `
  varying vec3 vWorld;
  float shade() {
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    if (dot(n, cameraPosition - vWorld) < 0.0) n = -n;
    float diffuse = 0.5 + 0.5 * max(dot(n, normalize(vec3(-0.25, -0.35, 0.9))), 0.0);
    vec3 halfway = normalize(vec3(-0.15, 0.55, 0.82) + normalize(cameraPosition - vWorld));
    return diffuse + 0.7 * pow(max(dot(n, halfway), 0.0), 24.0);
  }
`

// ---- cells ----

/** Drawn in this order, so a shorter draw range leaves out the finest detail. */
const CELL_LEVELS: { layer: Layer; color: string }[][] = [
  [{ layer: GF180_LAYERS.substrate, color: '#141823' }, { layer: GF180_LAYERS.Metal1, color: '#333a4b' }],
  [{ layer: GF180_LAYERS.diff, color: '#222630' }, { layer: GF180_LAYERS.poly, color: '#2b2632' }],
  [{ layer: GF180_LAYERS.contact, color: '#3a3e49' }],
]
export const CELL_LAYERS = CELL_LEVELS.flat().map((l) => l.layer)

/** One geometry for a cell type: all its layers, each vertex tagged with its layer. */
function cellGeometry(meshes: readonly CellMesh[], levels: number) {
  const base = meshes.find((m) => m.layer === GF180_LAYERS.substrate.number)
  if (!base) throw new Error('A cell has no outline')
  // Wells and power rails spill over the cell's edge. Trimming them stops neighbours fighting.
  const limit = [0, 0]
  for (let i = 0; i < base.positions.length; i += 3) {
    limit[0] = Math.max(limit[0], base.positions[i])
    limit[1] = Math.max(limit[1], base.positions[i + 1])
  }
  const positions: number[] = []
  const layers: number[] = []
  const indices: number[] = []
  const ends: number[] = []
  let slot = 0
  CELL_LEVELS.forEach((level, depth) => {
    for (const { layer } of level) {
      const mesh = depth < levels ? meshes.find((m) => m.layer === layer.number) : undefined
      if (mesh) {
        const first = positions.length / 3
        const p = mesh.positions
        for (let i = 0; i < p.length; i += 3) {
          positions.push(
            Math.min(Math.max(p[i], 0), limit[0]), Math.min(Math.max(p[i + 1], 0), limit[1]), p[i + 2] * Z)
          layers.push(slot)
        }
        const bottom = Math.fround(layer.zmin)
        const under = (v: number) => p[v * 3 + 2] === bottom
        for (let i = 0; i < mesh.indices.length; i += 3) {
          const [a, b, c] = mesh.indices.subarray(i, i + 3)
          if (!(under(a) && under(b) && under(c))) indices.push(first + a, first + b, first + c)
        }
      }
      slot++
    }
    ends.push(indices.length)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('layer', new THREE.Float32BufferAttribute(layers, 1))
  geometry.setIndex(indices)
  return { geometry, ends }
}

function cellMaterial(uniforms: Uniforms) {
  const colors = CELL_LEVELS.flat().map((l) => srgb(l.color))
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...uniforms, uLayer: { value: colors } },
    vertexShader: /* glsl */ `
      ${COMMON}
      uniform sampler2D uCells;
      uniform vec3 uLayer[${colors.length}];
      attribute float layer;
      attribute float cellIndex;
      attribute float region;
      varying vec3 vColor;
      varying vec3 vGlow;
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
        bool tile = layer < 0.5;
        // far away, the layers close up on the tile's colour
        vec3 color = mix(uLayer[0], uLayer[int(layer)], tile ? 1.0 : 0.45 + 0.55 * uDetail);
        vGlow = vec3(0.0);
        if (cellIndex < -0.5) {
          color *= 0.78;
        } else {
          vec3 accent = uRegion[int(region)];
          bool member = region < ${REGIONS.indexOf('shared')}.0;
          if (member) color = mix(color, accent, tile ? 0.17 : 0.2);
          vec2 light = texelFetch(uCells, texel(cellIndex), 0).rg;
          float lit = light.r;
          float held = step(0.001, light.g);
          float part = tile ? 0.8 : 1.0;
          color = mix(color, accent, held * 0.42 * part);
          vGlow = (accent * 0.9 + 0.12 - color) * min(lit * 0.95, 1.0) * part;
        }
        vColor = color;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHADE}
      varying vec3 vColor;
      varying vec3 vGlow;
      void main() {
        gl_FragColor = vec4(vColor * shade() + vGlow, 1.0);
      }
    `,
  })
}

export function buildCells(gds: GdsData, uniforms: Uniforms, lowPower: boolean) {
  const cellOf = matchCells(gds.references)
  const byType = new Map<string, number[]>()
  gds.references.forEach((r, i) => {
    if (lowPower && cellOf[i] < 0 && FILLER.test(r.cell)) return
    const list = byType.get(r.cell)
    if (list) list.push(i)
    else byType.set(r.cell, [i])
  })
  const material = cellMaterial(uniforms)
  const group = new THREE.Group()
  const types: { geometry: THREE.BufferGeometry; ends: number[] }[] = []
  const matrix = new THREE.Matrix4()
  const position = new THREE.Vector3()
  const turn = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 0, 1)
  const scale = new THREE.Vector3()
  for (const [type, list] of byType) {
    const { geometry, ends } = cellGeometry(gds.meshes.get(type) ?? [], lowPower ? 2 : 3)
    const index = new Float32Array(list.length)
    const region = new Float32Array(list.length)
    const mesh = new THREE.InstancedMesh(geometry, material, list.length)
    list.forEach((r, i) => {
      const ref = gds.references[r]
      index[i] = cellOf[r]
      region[i] = cellOf[r] < 0 ? REGIONS.indexOf('shared') : cellRegion[cellOf[r]]
      position.set(ref.x, ref.y, 0)
      turn.setFromAxisAngle(up, ref.rotation)
      scale.set(1, ref.reflected ? -1 : 1, 1)
      mesh.setMatrixAt(i, matrix.compose(position, turn, scale))
    })
    geometry.setAttribute('cellIndex', new THREE.InstancedBufferAttribute(index, 1))
    geometry.setAttribute('region', new THREE.InstancedBufferAttribute(region, 1))
    group.add(mesh)
    types.push({ geometry, ends })
  }
  return {
    group,
    /** 0 draws outlines and metal, 1 adds transistors, 2 adds contacts. */
    setLevel(level: number) {
      for (const { geometry, ends } of types) geometry.setDrawRange(0, ends[level])
    },
  }
}

// ---- wires ----

const WIRE_COLORS: Record<string, string> = {
  Metal1: '#1f232e', Via1: '#232630', Metal2: '#252b37', Via2: '#292d37',
  Metal3: '#2b313e', Via3: '#2e323d', Metal4: '#252a35',
}

/** The boxes of one layer as instance attributes. */
function wireAttributes(table: Uint16Array, total: number, start: number, count: number) {
  const box = new Float32Array(count * 4)
  const net = new Float32Array(count)
  const region = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    for (let side = 0; side < 4; side++) box[i * 4 + side] = table[side * total + start + i] * layout.wireUnit
    const n = table[4 * total + start + i]
    net[i] = n
    region[i] = n === POWER ? REGIONS.indexOf('shared') : netRegion[n]
  }
  return {
    box: new THREE.InstancedBufferAttribute(box, 4),
    net: new THREE.InstancedBufferAttribute(net, 1),
    region: new THREE.InstancedBufferAttribute(region, 1),
  }
}

const WIRE_COMMON = /* glsl */ `
  ${COMMON}
  uniform sampler2D uNets;
  attribute vec4 box;
  attribute float net;
  attribute float region;
  bool power() { return net > ${POWER - 1}.5; }
  float brightness() { return power() ? 0.0 : texelFetch(uNets, texel(net), 0).r; }
`

function solidMaterial(uniforms: Uniforms, color: string, z0: number, z1: number) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...uniforms, uRest: { value: srgb(color) }, uZ: { value: new THREE.Vector2(z0, z1) } },
    vertexShader: /* glsl */ `
      ${WIRE_COMMON}
      uniform vec3 uRest;
      uniform vec2 uZ;
      varying vec3 vColor;
      varying float vLit;
      varying vec3 vWorld;
      void main() {
        vWorld = vec3(mix(box.xy, box.zw, position.xy), mix(uZ.x, uZ.y, position.z));
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        float b = brightness();
        vLit = min(b * 1.4, 1.0);
        vec3 rest = uRest * (power() ? 0.95 : 0.78 + 0.22 * uDetail);
        vColor = mix(rest, uRegion[int(region)] + 0.08 * b * b, vLit);
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHADE}
      varying vec3 vColor;
      varying float vLit;
      void main() {
        gl_FragColor = vec4(vColor * mix(shade(), 1.0, 0.6 * vLit), 1.0);
      }
    `,
  })
}

/** Keeps a lit wire visible while it is thinner than a pixel or two; close up it draws nothing. */
function haloMaterial(uniforms: Uniforms, z: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    // "screen": adds light, but hundreds of overlapping wires can't burn out to white
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
    uniforms: { ...uniforms, uZ: { value: z } },
    vertexShader: /* glsl */ `
      ${WIRE_COMMON}
      uniform float uZ;
      uniform float uPixel;
      varying vec3 vColor;
      varying vec2 vAt;
      varying vec2 vCore;
      varying float vEdge;
      void main() {
        float b = brightness();
        vec2 centre = (box.xy + box.zw) * 0.5;
        vec2 extent = (box.zw - box.xy) * 0.5;
        float pixel = -(viewMatrix * vec4(centre, uZ, 1.0)).z * uPixel;
        float needed = 1.0 - smoothstep(1.0, 2.5, 2.0 * min(extent.x, extent.y) / pixel);
        if (b < 0.03 || needed == 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vCore = max(extent, vec2(0.55 * pixel));
        vEdge = 0.7 * pixel;
        vAt = position.xy * (vCore + vEdge);
        gl_Position = projectionMatrix * viewMatrix * vec4(centre + vAt, uZ, 1.0);
        vColor = uRegion[int(region)] * pow(b, 1.3) * needed * 0.8;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying vec2 vAt;
      varying vec2 vCore;
      varying float vEdge;
      void main() {
        vec2 past = (abs(vAt) - vCore) / vEdge;
        gl_FragColor = vec4(vColor * (1.0 - clamp(max(past.x, past.y), 0.0, 1.0)), 1.0);
      }
    `,
  })
}

/** A box from 0 to 1 without its underside. */
function unitBox() {
  const corners = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]
  const faces = [4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7]
  const indices: number[] = []
  for (let f = 0; f < faces.length; f += 4) {
    const [a, b, c, d] = faces.slice(f, f + 4)
    indices.push(a, b, c, a, c, d)
  }
  return { position: new THREE.Float32BufferAttribute(corners, 3), index: indices }
}

export function buildWires(data: ArrayBuffer, uniforms: Uniforms) {
  const total = layout.wireCounts.reduce((sum, n) => sum + n, 0)
  if (data.byteLength !== total * 10) throw new Error('wires.bin does not match layout.json')
  const table = new Uint16Array(data)
  const group = new THREE.Group()
  const vias: THREE.Object3D[] = []
  const box = unitBox()
  const quad = new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)
  let start = 0
  layout.wireLayers.forEach((name, i) => {
    const count = layout.wireCounts[i]
    const attributes = wireAttributes(table, total, start, count)
    start += count
    const layer = GF180_LAYERS[name as keyof typeof GF180_LAYERS]
    const instanced = (position: THREE.BufferAttribute, index: number[], material: THREE.Material) => {
      const geometry = new THREE.InstancedBufferGeometry()
      geometry.instanceCount = count
      geometry.setAttribute('position', position)
      geometry.setIndex(index)
      for (const [key, value] of Object.entries(attributes)) geometry.setAttribute(key, value)
      const mesh = new THREE.Mesh(geometry, material)
      mesh.frustumCulled = false
      group.add(mesh)
      return mesh
    }
    // a hair taller than the layout says, so wires win where they lie on a cell's own metal
    const z0 = layer.zmin * Z - 0.03
    const z1 = layer.zmax * Z + 0.08
    const solid = instanced(box.position, box.index, solidMaterial(uniforms, WIRE_COLORS[name], z0, z1))
    if (name.startsWith('Via')) vias.push(solid)
    else instanced(quad, [0, 1, 2, 0, 2, 3], haloMaterial(uniforms, z1)).renderOrder = 1
  })
  return { group, vias }
}

// ---- the die and the region outlines ----

export function buildDie() {
  const [w, h] = DIE
  const depth = 12
  const sides = ['#12151c', '#12151c', '#171b23', '#171b23', '#141823', '#0d0f15']
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, depth), sides.map((color) => new THREE.MeshBasicMaterial({ color })))
  // its surface sits just under the cells', so the margin around them is level with the chip
  slab.position.set(w / 2, h / 2, -0.3 - depth / 2)
  return slab
}

export function buildOutlines() {
  const group = new THREE.Group()
  const marks = new Map<NamedRegion, { line: THREE.LineBasicMaterial; extra: THREE.Object3D }>()
  for (const region of NAMED_REGIONS) {
    const [x0, y0, x1, y1] = REGION_INFO[region].box
    const material = new THREE.LineBasicMaterial({
      color: REGION_INFO[region].color,
      transparent: true,
      depthTest: false,
    })
    const loop = (grow: number) => {
      const z = TOP + 1
      const points = [
        [x0 - grow, y0 - grow], [x1 + grow, y0 - grow], [x1 + grow, y1 + grow], [x0 - grow, y1 + grow],
      ].map(([x, y]) => new THREE.Vector3(x, y, z))
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), material)
      line.renderOrder = 2
      return line
    }
    // lines are one pixel wide, so the focused region gets a second one beside its own
    const extra = loop(0.5)
    group.add(loop(0), extra)
    marks.set(region, { line: material, extra })
  }
  return {
    group,
    highlight(focused: NamedRegion | null) {
      for (const [region, { line, extra }] of marks) {
        line.opacity = focused === null ? 0.6 : region === focused ? 1 : 0.25
        extra.visible = region === focused
      }
    },
  }
}
