import '../learned-g1/learned.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { verifyPolicy } from '../learned-g1/world'
import { loadOfficialVisual } from '../learned-g1/view'
import { FoamDefenseWorld, verifyFoamDefense } from './world'
import { FoamDefenseView } from './view'

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('learned-' + id) as T
const btn = (id: string) => el<HTMLButtonElement>(id)
const select = el<HTMLSelectElement>('scenario')
let selectedLane = Number(select.value)
let world: FoamDefenseWorld | undefined, view: FoamDefenseView | undefined
let voluntary = true,
  running = false,
  paused = false,
  pending = false,
  faulted = false
let epoch = 0,
  acc = 0,
  last = performance.now(),
  dirty = true
function status(state: string, message: string) {
  const s = el('status')
  s.dataset.state = state
  if (s.textContent !== message) s.textContent = message
}
function refresh() {
  btn('start').disabled = !world || running || faulted || !!world?.finished
  btn('pause').disabled = !running
  btn('pause').textContent = paused ? 'Resume' : 'Pause'
  btn('reset').disabled = !world
  select.disabled = !world || running
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-defense]')) {
    b.disabled = !world || running
    b.setAttribute('aria-pressed', String((b.dataset.defense === 'sidestep') === voluntary))
  }
}
function readings() {
  if (!world) return
  const r = world.result
  el('time').textContent = world.time.toFixed(2) + ' s'
  el('distance').textContent = r.rootDisplacement[1].toFixed(2) + ' m'
  el('ball-contact').textContent = String(r.ballRobotContactTicks) + ' ticks'
  el('ball-floor').textContent = String(r.ballFloorContactTicks) + ' ticks'
  el('contacts').textContent =
    r.finalFootContacts.map((v) => (v ? '●' : '○')).join(' ') +
    ' · ' +
    r.supportedSwingCounts.join('/') +
    ' swings'
  el('tilt').textContent = ((r.peakTilt * 180) / Math.PI).toFixed(1) + '°'
  el('force').textContent = (r.forceRatio * 100).toFixed(1) + '%'
  el('rate').textContent = running && !paused && acc > 0.2 ? '1× target · device lag' : '1× target'
  el('command').textContent = voluntary ? 'Voluntary sidestep' : 'Neutral stand'
}
function reset() {
  if (!world || !view) return
  epoch++
  running = paused = faulted = false
  acc = 0
  // Keep the explicit lane choice stable during mode switches. Report the
  // actual initial solver coordinates, not a UI guess or contact inference.
  select.value = String(selectedLane)
  world.reset(world.plan.scenarios[selectedLane], voluntary)
  const launch = world.launchState
  const canvas = el<HTMLCanvasElement>('canvas')
  canvas.dataset.launchLane = String(selectedLane)
  canvas.dataset.launchMode = voluntary ? 'sidestep' : 'neutral'
  canvas.dataset.launchPosition = JSON.stringify(launch.position)
  canvas.dataset.launchVelocity = JSON.stringify(launch.velocity)
  el('launch').textContent = `Lane ${selectedLane + 1} · ${Math.abs(launch.velocity[0]).toFixed(2)} m/s roll`
  view.resetCamera()
  view.draw()
  readings()
  el('error').hidden = true
  status('ready', 'Ready · fixed rolling lane')
  refresh()
}
function error(e: unknown) {
  epoch++
  running = paused = false
  faulted = true
  el('error').hidden = false
  el('error').textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Stopped · reset required')
  refresh()
}
function start() {
  if (!world || running || faulted || world.finished) return
  running = true
  paused = false
  acc = 0
  last = performance.now()
  status('running', 'Actual physics · free foam ball')
  refresh()
}
function pause() {
  if (!running) return
  paused = !paused
  if (paused) world?.cancelPendingStep()
  acc = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Actual physics · free foam ball')
  refresh()
}
btn('start').addEventListener('click', start)
btn('pause').addEventListener('click', pause)
btn('reset').addEventListener('click', reset)
select.addEventListener('change', () => {
  const lane = Number(select.value)
  if (!world || running || !Number.isInteger(lane) || !world.plan.scenarios[lane]) {
    select.value = String(selectedLane)
    return
  }
  selectedLane = lane
  reset()
})
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-defense]'))
  b.addEventListener('click', () => {
    if (running || !world) return
    voluntary = b.dataset.defense === 'sidestep'
    reset()
  })
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) pause()
})
async function advance() {
  if (!world || !view || pending || !running || paused) return
  pending = true
  const token = epoch
  try {
    let n = 0
    while (acc >= 0.02 && running && !paused && !world.finished && token === epoch && n++ < 10) {
      if ((await world.step()) && token === epoch) {
        acc = Math.max(0, acc - 0.02)
        dirty = true
      }
    }
    if (token === epoch && world.finished) {
      running = false
      dirty = true
      const r = world.result
      status(
        'done',
        voluntary
          ? world.qualified
            ? 'Lane clear · supported recovery'
            : 'Incomplete defensive trial'
          : r.ballRobotContactTicks
            ? 'Neutral · physical contact'
            : 'Neutral · ball passed naturally',
      )
      readings()
      refresh()
    }
  } catch (e) {
    if (token === epoch) error(e)
  } finally {
    pending = false
  }
}
function frame(now: number) {
  const dt = Math.max(0, (now - last) / 1000)
  last = now
  if (running && !paused) {
    acc += dt
    void advance()
  }
  view?.draw(dirty)
  if (dirty || (running && !paused)) readings()
  dirty = false
  requestAnimationFrame(frame)
}
async function get(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw new Error('Missing ' + path)
  return new Uint8Array(await r.arrayBuffer())
}
async function init() {
  try {
    const base = '/policies/unitree-g1/',
      court = '/arena/g1-foam-dodgeball-defense'
    const [engine, raw, xml, onnx, glb, caseRaw, model] = await Promise.all([
      load({ locateFile: () => binary }),
      get(base + 'manifest.json'),
      get(base + 'physics.xml'),
      get(base + 'velocity.onnx'),
      get('/embodiments/g1.glb'),
      get(court + '.json'),
      get(court + '.xml'),
    ])
    const decode = (b: Uint8Array) => new TextDecoder().decode(b)
    const manifest = await verifyPolicy(JSON.parse(decode(raw)), xml, onnx, glb)
    const plan = await verifyFoamDefense(JSON.parse(decode(caseRaw)), model, manifest, onnx)
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    ort.env.wasm.wasmPaths = { wasm: new URL(wasm, location.href).href }
    const session = await ort.InferenceSession.create(onnx, { executionProviders: ['wasm'] })
    if (session.inputNames.join() !== 'obs' || session.outputNames.join() !== 'actions')
      throw new Error('ONNX signature mismatch')
    const infer = async (obs: Float32Array) => {
      const result = await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) }),
        y = result.actions
      if (y.type !== 'float32' || y.dims.join() !== '1,29')
        throw new Error('Typed ONNX outputs incompatible')
      return y.data as Float32Array
    }
    world = new FoamDefenseWorld(engine, decode(model), plan, manifest, infer)
    view = new FoamDefenseView(el<HTMLCanvasElement>('canvas'), world, await loadOfficialVisual(glb))
    reset()
    requestAnimationFrame(frame)
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
refresh()
void init()
