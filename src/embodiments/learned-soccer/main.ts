import './soccer.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { verifyPolicy } from '../learned-g1/world'
import { loadOfficialVisual } from '../learned-g1/view'
import { SoccerWorld, verifySoccer, type SoccerMode } from './world'
import { SoccerView } from './view'

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('learned-' + id) as T
const btn = (id: string) => el<HTMLButtonElement>(id)
const select = el<HTMLSelectElement>('scenario')
let world: SoccerWorld | undefined, view: SoccerView | undefined
let mode: SoccerMode = 'short-pass',
  running = false,
  paused = false,
  pending = false,
  faulted = false,
  renderPaused = false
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
  btn('render').disabled = !world
  btn('render').textContent = renderPaused ? 'Resume 3D drawing' : 'Pause 3D drawing'
  btn('render').setAttribute('aria-pressed', String(renderPaused))
  el('render-status').textContent = renderPaused ? '3D frozen · physics continues' : '3D live'
  el('frozen-view').hidden = !renderPaused
  select.disabled = !world || running
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-soccer]')) {
    b.disabled = !world || running
    b.setAttribute('aria-pressed', String(b.dataset.soccer === mode))
  }
}
function readings() {
  if (!world) return
  const r = world.result
  el('time').textContent = world.time.toFixed(2) + ' s'
  el('distance').textContent = r.ballDisplacement[0].toFixed(3) + ' m'
  el('ball-contact').textContent = String(r.episodes.length) + ' touch episodes'
  el('ball-floor').textContent = String(r.ballGroundTicks) + ' ticks'
  el('other-contact').textContent = r.otherContacts.length ? r.otherContacts.join(', ') : 'none'
  el('contacts').textContent =
    r.finalFeet.map((v) => (v ? '●' : '○')).join(' ') + ' · ' + r.swings.join('/') + ' swings'
  el('tilt').textContent = ((r.peakTilt * 180) / Math.PI).toFixed(1) + '°'
  el('force').textContent = (r.forceRatio * 100).toFixed(1) + '%'
  el('rate').textContent = running && !paused && acc > 0.2 ? '1× target · device lag' : '1× target'
  el('command').textContent =
    mode === 'neutral'
      ? 'Neutral stand'
      : mode === 'short-pass'
        ? 'Short pass'
        : 'Close dribble · experimental'
}
function reset() {
  if (!world || !view) return
  epoch++
  running = paused = faulted = renderPaused = false
  acc = 0
  world.reset(world.plan.cases[Number(select.value)], mode)
  view.resetCamera()
  view.draw()
  readings()
  el('error').hidden = true
  status('ready', 'Ready · free regulation-size ball')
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
  status('running', 'Actual physics · free soccer ball')
  refresh()
}
function pause() {
  if (!running) return
  paused = !paused
  if (paused) world?.cancelPendingStep()
  acc = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Actual physics · free soccer ball')
  refresh()
}
btn('start').addEventListener('click', start)
btn('pause').addEventListener('click', pause)
btn('reset').addEventListener('click', reset)
btn('render').addEventListener('click', () => {
  if (!world || !view) return
  renderPaused = !renderPaused
  if (!renderPaused) {
    view.draw(true)
    dirty = false
  }
  refresh()
})
select.addEventListener('change', reset)
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-soccer]'))
  b.addEventListener('click', () => {
    if (running || !world) return
    mode = b.dataset.soccer as SoccerMode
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
    // Renderers that are already behind can catch up a bounded half-second
    // of actual policy ticks per frame. No solver tick is dropped; the async
    // actor and epoch guard remain responsive to pause/reset.
    while (acc >= 0.02 && running && !paused && !world.finished && token === epoch && n++ < 25) {
      if ((await world.step()) && token === epoch) {
        acc = Math.max(0, acc - 0.02)
        dirty = true
      }
    }
    if (token === epoch && world.finished) {
      running = false
      dirty = true
      const r = world.result
      const label =
        mode === 'neutral'
          ? r.ballFootTicks || r.otherContacts.length
            ? 'Neutral · unexpected actual contact'
            : 'Neutral · no foot contact'
          : world.qualified
            ? mode === 'short-pass'
              ? 'Short pass · physical recovery'
              : 'Close dribble · physical recovery'
            : 'Incomplete physical skill'
      status('done', label)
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
  if (!renderPaused) view?.draw(dirty)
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
      court = '/arena/g1-soccer-ground'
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
    const plan = await verifySoccer(JSON.parse(decode(caseRaw)), model, manifest, onnx)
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
    world = new SoccerWorld(engine, decode(model), plan, manifest, infer)
    view = new SoccerView(el<HTMLCanvasElement>('canvas'), world, await loadOfficialVisual(glb))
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
