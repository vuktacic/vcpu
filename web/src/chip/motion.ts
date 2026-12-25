import settings from '../../camera.json'

// Keep the current view and simulation intact when tweaking the next move in Vite.
let camera = settings
if (import.meta.hot) {
  import.meta.hot.accept('../../camera.json', (module) => {
    if (module) camera = module.default
  })
}

function duration(ms: number, fallback: number) {
  return Number.isFinite(ms) ? Math.max(0, ms) : fallback
}

export function timing(view: '2D' | '3D', reset: boolean) {
  const fallback = view === '3D' ? 600 : 500
  const label = view === '3D' ? camera.label3D : camera.label2D
  const resetMs = duration(view === '3D' ? camera.reset3DMs : camera.reset2DMs, fallback)
  const pan = reset ? resetMs : duration(label?.panMs, fallback)
  const zoom = reset ? resetMs : duration(label?.zoomMs, fallback)
  const rotate = view === '2D' ? 0 : reset ? resetMs : duration(camera.label3D?.rotateMs, fallback)
  return { pan, zoom, rotate, total: Math.max(pan, zoom, rotate) }
}

export function progress(elapsedMs: number, durationMs: number) {
  if (elapsedMs >= durationMs) return 1
  const t = elapsedMs / durationMs
  return t * t * (3 - 2 * t)
}
