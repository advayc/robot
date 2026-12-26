import './learned.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { OfficialG1World, verifyPolicy, type VelocityCommand } from './world'
import { OfficialG1View, loadOfficialVisual } from './view'

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('learned-' + id) as T
const btn = (id: string) => el<HTMLButtonElement>(id)
let world: OfficialG1World | undefined,
  view: OfficialG1View | undefined,
  chosen: VelocityCommand | undefined
let running = false,
  faulted = false,
  paused = false,
  pending = false,
  generation = 0,
  acc = 0,
  last = performance.now(),
  drawNeeded = true
function status(state: string, message: string) {
  const s = el('status')
  s.dataset.state = state
  if (s.textContent !== message) s.textContent = message
}
function refresh() {
  const ready = !!world
  btn('start').disabled = !ready || faulted || running || world!.time >= 21
  btn('pause').disabled = !ready || !running
  btn('pause').textContent = paused ? 'Resume' : 'Pause'
  btn('reset').disabled = !ready
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-velocity]')) {
    b.disabled = !ready || faulted || world!.time >= 18
    b.setAttribute('aria-pressed', String(b.dataset.velocity === chosen?.id))
  }
}
function readings() {
  if (!world) return
  const r = world.telemetry
  el('time').textContent = world.time.toFixed(2) + ' s'
  el('velocity').textContent = r.velocity[0].toFixed(2) + ' / ' + r.velocity[1].toFixed(2) + ' m/s'
  el('distance').textContent = r.distance.toFixed(2) + ' m'
  el('contacts').textContent =
    r.contacts.map((v) => (v ? '●' : '○')).join(' ') + ' · ' + r.swings.join('/') + ' swings'
  el('tilt').textContent = ((r.peakTilt * 180) / Math.PI).toFixed(1) + '°'
  el('force').textContent = (100 * r.forceRatio).toFixed(1) + '%'
  el('rate').textContent = running && !paused && acc > 0.2 ? '1× target · device lag' : '1× target'
  el('command').textContent = chosen?.label ?? 'Stand'
}
function reset() {
  if (!world || !view) return
  generation++
  faulted = false
  running = paused = false
  acc = 0
  world.reset()
  chosen = world.policy.commands[1]
  view.resetCamera()
  view.draw()
  readings()
  el('error').hidden = true
  status('ready', 'Ready · official learned policy')
  refresh()
}
function error(e: unknown) {
  faulted = true
  generation++
  running = paused = false
  el('error').hidden = false
  el('error').textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Stopped · reset required')
  refresh()
}
function start() {
  if (!world || faulted || running || world.time >= 21) return
  running = true
  paused = false
  acc = 0
  last = performance.now()
  status('running', 'Live learned locomotion')
  refresh()
}
function togglePause() {
  if (!running) return
  paused = !paused
  if (paused) world?.cancelPendingStep()
  acc = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Live learned locomotion')
  refresh()
}
btn('start').addEventListener('click', start)
btn('pause').addEventListener('click', togglePause)
btn('reset').addEventListener('click', reset)
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-velocity]'))
  b.addEventListener('click', () => {
    if (!world || faulted || world.time >= 18) return
    chosen = world.policy.commands.find((c) => c.id === b.dataset.velocity)
    refresh()
    readings()
  })
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) togglePause()
})
async function advance() {
  if (!world || !view || !chosen || pending || !running || paused) return
  pending = true
  const epoch = generation
  try {
    let work = 0
    while (acc >= 0.02 && running && !paused && world.time < 21 && epoch === generation && work++ < 10) {
      if (world.time >= 18) {
        chosen = world.policy.commands[0]
        refresh()
      }
      const ok = await world.step(chosen)
      if (ok && epoch === generation) {
        acc = Math.max(0, acc - 0.02)
        drawNeeded = true
      }
    }
    if (epoch === generation && world.time >= 21) {
      running = false
      readings()
      status('done', 'Session complete · standing')
      refresh()
      drawNeeded = true
    }
  } catch (e) {
    if (epoch === generation) error(e)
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
  view?.draw(drawNeeded)
  if (drawNeeded || (running && !paused)) readings()
  drawNeeded = false
  requestAnimationFrame(frame)
}
async function get(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw new Error('Missing ' + path)
  return new Uint8Array(await r.arrayBuffer())
}
async function init() {
  try {
    const base = '/policies/unitree-g1/'
    const [engine, raw, xml, onnx, glb] = await Promise.all([
      load({ locateFile: () => binary }),
      get(base + 'manifest.json'),
      get(base + 'physics.xml'),
      get(base + 'velocity.onnx'),
      get('/embodiments/g1.glb'),
    ])
    const manifest = await verifyPolicy(JSON.parse(new TextDecoder().decode(raw)), xml, onnx, glb)
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    ort.env.wasm.wasmPaths = { wasm: new URL(wasm, location.href).href }
    const session = await ort.InferenceSession.create(onnx, { executionProviders: ['wasm'] })
    if (session.inputNames.join() !== 'obs' || session.outputNames.join() !== 'actions')
      throw new Error('ONNX signature mismatch')
    const infer = async (obs: Float32Array) => {
      const result = await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })
      const y = result.actions
      if (y.type !== 'float32' || y.dims.join() !== '1,29')
        throw new Error('Typed ONNX outputs incompatible')
      return y.data as Float32Array
    }
    const visual = await loadOfficialVisual(glb)
    world = new OfficialG1World(engine, new TextDecoder().decode(xml), manifest, infer)
    view = new OfficialG1View(el<HTMLCanvasElement>('canvas'), world, visual)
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
