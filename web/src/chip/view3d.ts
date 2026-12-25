import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import layout from '../data/layout.json'
import { CELL_COUNT, REGIONS, type Glow } from './glow'
import { DIE, REGION_INFO, type NamedRegion } from './regions'
import {
  buildCells, buildDie, buildOutlines, buildWires, CELL_LAYERS, CELL_TOP, createUniforms, TOP, type Uniforms,
} from './scene'
import { parseLayout } from './vendor/gds_data'
import type { ChipView } from './view'
import { progress, timing } from './motion'

/** `onLost` is called once if the browser takes the WebGL context away; the view is dead after that. */
export type ChipView3D = ChipView & { onLost?: () => void }

const BACKGROUND = '#07080b'
const FOV = 32
/** Degrees the start view leans back from straight down. */
const TILT = 30
const MAX_TILT = 72
const UP = new THREE.Vector3(0, 0, 1)

interface Pose { target: THREE.Vector3; distance: number; polar: number; azimuth: number }

const offset = ({ distance, polar, azimuth }: Pose) =>
  new THREE.Vector3(Math.sin(polar) * Math.sin(azimuth), -Math.sin(polar) * Math.cos(azimuth), Math.cos(polar))
    .multiplyScalar(distance)

class View3D implements ChipView3D {
  readonly element: HTMLCanvasElement
  onLost?: () => void

  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 10_000)
  private readonly controls: OrbitControls
  private width = 1
  private height = 1
  private focused: NamedRegion | null = null
  /** True once the visitor has moved the camera, so a resize no longer reframes. */
  private moved = false
  private grabbed = false
  private move: { from: Pose; to: Pose; elapsed: number; ms: ReturnType<typeof timing> } | null = null
  private cells!: ReturnType<typeof buildCells>
  private wires!: ReturnType<typeof buildWires>
  private outlines!: ReturnType<typeof buildOutlines>
  private lost = false

  private readonly scene = new THREE.Scene()
  private readonly uniforms: Uniforms = createUniforms()

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly glow: Glow,
    private readonly lowPower: boolean,
  ) {
    this.element = renderer.domElement
    this.element.addEventListener('webglcontextlost', this.contextLost)
    this.scene.background = new THREE.Color().setStyle(BACKGROUND)
    this.camera.up.copy(UP)
    this.controls = new OrbitControls(this.camera, this.element)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.minPolarAngle = 0
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(MAX_TILT)
    // close enough to see single cells, still above the highest wires at the steepest tilt
    this.controls.minDistance = 80
    this.controls.screenSpacePanning = false
    // one finger up or down still scrolls the page; sideways turns the chip
    this.element.style.touchAction = 'pan-y'
    this.element.style.display = 'block'
    // a click alone moves nothing, so only a change while grabbed counts as the visitor moving
    this.controls.addEventListener('start', () => (this.grabbed = true))
    this.controls.addEventListener('end', () => (this.grabbed = false))
    this.controls.addEventListener('change', () => {
      if (!this.grabbed) return
      this.move = null
      this.moved = true
    })
  }

  build(gds: Awaited<ReturnType<typeof parseLayout>>, wires: ArrayBuffer): void {
    this.cells = buildCells(gds, this.uniforms, this.lowPower)
    this.wires = buildWires(wires, this.uniforms)
    this.outlines = buildOutlines()
    this.outlines.highlight(null)
    this.scene.add(buildDie(), this.cells.group, this.wires.group, this.outlines.group)
    // draw once now, so a shader the GPU rejects fails the load instead of showing a blank chip
    let broken = false
    this.renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      broken = true
      console.error(gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment))
    }
    this.resize(300, 200)
    this.render(0)
    if (broken || this.renderer.getContext().isContextLost()) throw new Error('WebGL could not draw the chip')
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1 || this.lost) return
    this.width = width
    this.height = height
    // on ordinary screens, render above their resolution: sub-pixel wiring shimmers otherwise
    const dpr = window.devicePixelRatio
    this.renderer.setPixelRatio(this.lowPower ? Math.min(dpr, 1.25) : THREE.MathUtils.clamp(dpr, 1.5, 2))
    this.renderer.setSize(width, height)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    const whole = this.frame(null)
    this.controls.maxDistance = whole.distance * 1.5
    if (!this.moved) {
      this.move = null
      this.apply(this.focused ? this.frame(this.focused) : whole)
    }
  }

  render(seconds: number): void {
    if (this.lost) return
    const { camera, controls, move } = this
    if (move) {
      move.elapsed += seconds * 1000
      const { from, to, elapsed, ms } = move
      const rotate = progress(elapsed, ms.rotate)
      this.apply({
        target: from.target.clone().lerp(to.target, progress(elapsed, ms.pan)),
        distance: from.distance * (to.distance / from.distance) ** progress(elapsed, ms.zoom),
        polar: THREE.MathUtils.lerp(from.polar, to.polar, rotate),
        azimuth: THREE.MathUtils.lerp(from.azimuth, to.azimuth, rotate),
      })
      if (elapsed >= ms.total) this.move = null
    } else {
      controls.update()
      controls.target.x = THREE.MathUtils.clamp(controls.target.x, 0, DIE[0])
      controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0, DIE[1])
    }

    const distance = camera.position.distanceTo(controls.target)
    camera.near = distance * 0.05
    camera.far = distance * 4 + 1000
    camera.updateProjectionMatrix()

    // drop detail that would be smaller than a pixel
    const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / this.height
    const perMicron = 1 / (distance * pixel)
    this.cells.setLevel(perMicron > 8 && !this.lowPower ? 2 : perMicron > 3.5 ? 1 : 0)
    for (const via of this.wires.vias) via.visible = perMicron > 2.5
    this.uniforms.uDetail.value = THREE.MathUtils.smoothstep(perMicron, 1.2, 5)
    this.uniforms.uPixel.value = pixel

    this.upload()
    this.renderer.render(this.scene, camera)
  }

  private upload(): void {
    const { glow } = this
    const nets = this.uniforms.uNets.value
    const data = nets.image.data as Uint8Array
    for (let n = 0; n < glow.net.length; n++) data[n] = Math.round(Math.min(glow.net[n], 1) * 255)
    nets.needsUpdate = true
    const cells = this.uniforms.uCells.value
    const rg = cells.image.data as Uint8Array
    for (let c = 0; c < CELL_COUNT; c++) {
      rg[2 * c] = Math.round(Math.min(glow.cell[c], 1) * 255)
      rg[2 * c + 1] = glow.held[c] * 255
    }
    cells.needsUpdate = true
  }

  project(x: number, y: number): { x: number; y: number; visible: boolean } {
    this.camera.updateMatrixWorld()
    const point = new THREE.Vector3(x, y, CELL_TOP).project(this.camera)
    const at = { x: ((point.x + 1) / 2) * this.width, y: ((1 - point.y) / 2) * this.height }
    const inside = Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1
    return { ...at, visible: inside }
  }

  focus(region: NamedRegion | null): void {
    this.focused = region
    this.outlines.highlight(region)
    this.moved = false
    const from = this.pose()
    const to = this.frame(region)
    // turn the short way round
    from.azimuth -= Math.round((from.azimuth - to.azimuth) / (2 * Math.PI)) * 2 * Math.PI
    this.stopCoasting()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.move = null
      this.apply(to)
    } else {
      this.move = { from, to, elapsed: 0, ms: timing('3D', region === null) }
    }
  }

  pick(x: number, y: number): NamedRegion | null {
    this.camera.updateMatrixWorld()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2), this.camera)
    const at = ray.ray.intersectPlane(new THREE.Plane(UP, -CELL_TOP), new THREE.Vector3())
    if (!at) return null
    const px = at.x * 1000
    const py = at.y * 1000
    const cell = layout.cellBox.findIndex(
      ([cx, cy, w, h]) => px >= cx && px < cx + w && py >= cy && py < cy + h)
    const region = cell < 0 ? 'shared' : REGIONS[layout.cellRegion[cell]]
    return region === 'shared' ? null : region
  }

  dispose(): void {
    const gone = this.renderer.getContext().isContextLost()
    this.lost = true
    this.element.removeEventListener('webglcontextlost', this.contextLost)
    this.controls.dispose()
    this.scene.traverse((object) => {
      const { geometry, material } = object as THREE.Mesh
      geometry?.dispose()
      for (const m of material ? [material].flat() : []) m.dispose()
      if (object instanceof THREE.InstancedMesh) object.dispose()
    })
    this.uniforms.uNets.value.dispose()
    this.uniforms.uCells.value.dispose()
    this.renderer.dispose()
    if (!gone) this.renderer.forceContextLoss()
    this.element.remove()
  }

  // ---- camera ----

  private readonly contextLost = () => {
    if (this.lost) return
    this.lost = true
    this.onLost?.()
  }

  private pose(): Pose {
    const at = new THREE.Spherical().setFromVector3(
      // Spherical measures from +y, so swap the axes to measure from +z
      new THREE.Vector3().subVectors(this.camera.position, this.controls.target)
        .applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2))
    return { target: this.controls.target.clone(), distance: at.radius, polar: at.phi, azimuth: at.theta }
  }

  private apply(pose: Pose): void {
    this.controls.target.copy(pose.target)
    this.camera.position.copy(pose.target).add(offset(pose))
    this.camera.lookAt(pose.target)
  }

  /** Forget any damped motion left over from a drag. */
  private stopCoasting(): void {
    const position = this.camera.position.clone()
    const target = this.controls.target.clone()
    this.controls.enableDamping = false
    this.controls.update()
    this.controls.enableDamping = true
    this.camera.position.copy(position)
    this.controls.target.copy(target)
  }

  /** The pose that fills the view with a region, or with the whole chip. */
  private frame(region: NamedRegion | null): Pose {
    const [x0, y0, x1, y1] = region ? REGION_INFO[region].box : [0, 0, ...DIE]
    const pad = region ? 8 : 0
    const margin = region ? 0.86 : 0.95
    const corners: THREE.Vector3[] = []
    for (const x of [x0 - pad, x1 + pad])
      for (const y of [y0 - pad, y1 + pad]) for (const z of [0, TOP]) corners.push(new THREE.Vector3(x, y, z))
    const pose: Pose = {
      target: new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, CELL_TOP / 2),
      distance: 1000,
      polar: THREE.MathUtils.degToRad(TILT),
      azimuth: 0,
    }
    const camera = this.camera.clone()
    camera.near = 1
    camera.far = 100_000
    camera.updateProjectionMatrix()
    const tanY = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    const point = new THREE.Vector3()
    // perspective pushes a tilted rectangle off centre, so adjust aim and distance a few times
    for (let i = 0; i < 8; i++) {
      camera.position.copy(pose.target).add(offset(pose))
      camera.lookAt(pose.target)
      camera.updateMatrixWorld()
      const min = new THREE.Vector2(Infinity, Infinity)
      const max = new THREE.Vector2(-Infinity, -Infinity)
      for (const corner of corners) {
        point.copy(corner).project(camera)
        min.min(point as unknown as THREE.Vector2)
        max.max(point as unknown as THREE.Vector2)
      }
      pose.target.x += ((min.x + max.x) / 2) * pose.distance * tanY * camera.aspect
      pose.target.y += (((min.y + max.y) / 2) * pose.distance * tanY) / Math.cos(pose.polar)
      pose.distance *= Math.max(max.x - min.x, max.y - min.y) / (2 * margin)
    }
    return pose
  }
}

async function fetchData(path: string): Promise<ArrayBuffer> {
  const response = await fetch(`${import.meta.env.BASE_URL}${path}`)
  if (!response.ok) throw new Error(`Could not load ${path}: ${response.status}`)
  return response.arrayBuffer()
}

/** The chip in 3D. Rejects, leaving nothing behind, if WebGL or any of the files fail. */
export async function loadView3D(glow: Glow, options: { lowPower: boolean }): Promise<ChipView3D> {
  // first, so that a browser without WebGL downloads nothing
  const renderer = new THREE.WebGLRenderer({
    antialias: !options.lowPower,
    powerPreference: options.lowPower ? 'default' : 'high-performance',
  })
  let view: View3D | null = null
  try {
    view = new View3D(renderer, glow, options.lowPower)
    const [oas, wires] = await Promise.all([fetchData('chip/vcpu.oas'), fetchData('chip/wires.bin')])
    view.build(await parseLayout(oas, CELL_LAYERS), wires)
    return view
  } catch (error) {
    if (view) view.dispose()
    else renderer.dispose()
    throw error
  }
}
