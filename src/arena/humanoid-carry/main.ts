import '../humanoid/gym.css'
import './carry.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { HumanoidGym, loadG1Visual, type G1Visual, type GymCamera } from '../humanoid/gym'
import { CarryWorld, verifyCarryPlan } from './world'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => el<HTMLButtonElement>(id)
let world: CarryWorld | undefined, gym: HumanoidGym | undefined
let running = false,
  paused = false,
  acc = 0,
  last = performance.now()
function status(state: string, text: string) {
  const a = el('arena-status')
  a.dataset.state = state
  if (a.textContent !== text) a.textContent = text
}
function buttons() {
  button('carry-start').disabled = !world || running || world.finished
  button('carry-pause').disabled = !world || !running
  button('carry-pause').textContent = paused ? 'Resume' : 'Pause'
  button('carry-reset').disabled = !world
}
function readings() {
  if (!world) return
  const t = world.telemetry
  el('carry-time').textContent = world.time.toFixed(2) + ' s'
  el('carry-stage').textContent = t.stage.replaceAll('-', ' ')
  el('carry-rate').textContent = running && !paused && acc > 0.25 ? '1× target · device lag' : '1× target'
  el('carry-ball').textContent = (100 * t.ballAdvance).toFixed(1) + ' cm'
  el('carry-foot').textContent = (100 * t.footAdvance).toFixed(1) + ' cm'
  el('carry-hands').textContent = 'Hands · ' + t.hands + '/2'
  el('carry-pads').textContent = 'Sole pads · ' + t.pads + '/8'
  el('carry-grip').textContent = 'Dual contact · ' + (100 * t.dualContactFraction).toFixed(1) + '%'
  el('carry-lift').textContent = 'Lift · ' + (100 * t.maxLift).toFixed(1) + ' cm'
  el('carry-tilt').textContent = 'Tilt · ' + ((t.maxTilt * 180) / Math.PI).toFixed(1) + '°'
  const canvas = el('gym-canvas')
  canvas.dataset.hands = String(t.hands)
  canvas.dataset.pads = String(t.pads)
  canvas.dataset.stage = t.stage
  canvas.dataset.ballAdvance = String(t.ballAdvance)
}
function fail(e: unknown) {
  running = paused = false
  const x = el('gym-error')
  x.hidden = false
  x.textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Stopped · reset required')
  buttons()
}
function reset() {
  if (!world || !gym) return
  running = paused = false
  acc = 0
  world.reset()
  gym.reset()
  gym.sync()
  readings()
  el('gym-error').hidden = true
  status('ready', 'Ready · true two-hand cradle')
  buttons()
}
function start() {
  if (!world || world.finished || running) return
  running = true
  paused = false
  last = performance.now()
  acc = 0
  status('running', 'Physical possession step')
  buttons()
}
function pause() {
  if (!running) return
  paused = !paused
  acc = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Physical possession step')
  buttons()
}
button('carry-start').addEventListener('click', () => {
  try {
    start()
  } catch (e) {
    fail(e)
  }
})
button('carry-pause').addEventListener('click', pause)
button('carry-reset').addEventListener('click', () => {
  try {
    reset()
  } catch (e) {
    fail(e)
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) pause()
})
for (const mode of ['wide', 'court', 'close', 'side', 'top'] as GymCamera[]) {
  button('gym-camera-' + mode).addEventListener('click', () => {
    gym?.setCamera(mode)
    for (const m of ['wide', 'court', 'close', 'side', 'top'])
      el('gym-camera-' + m).setAttribute('aria-pressed', String(m === mode))
  })
}
// Default and only playback rate is real time. The accumulator consumes actual
// elapsed visible-wall time at 2ms solver ticks; bounded work per frame leaves
// backlog for the next frame instead of playing faster or dropping physics.
function frame(now: number) {
  const elapsed = Math.max(0, (now - last) / 1000)
  last = now
  if (world && gym && running && !paused) {
    try {
      acc += elapsed
      let work = 0
      while (acc >= world.dt && !world.finished && work++ < 125) {
        world.step()
        acc -= world.dt
      }
      gym.sync(true)
      readings()
      if (world.finished) {
        running = false
        status('done', 'Possession held · recovered')
        buttons()
      }
    } catch (e) {
      fail(e)
    }
  }
  gym?.render(now)
  requestAnimationFrame(frame)
}
async function bytes(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw new Error('Cannot load ' + path)
  return new Uint8Array(await r.arrayBuffer())
}
async function init() {
  try {
    const [engine, xml, raw, glb, manifestBytes] = await Promise.all([
      load({ locateFile: () => binary }),
      bytes('/arena/g1-basketball-dribble.xml'),
      bytes('/arena/g1-basketball-carry.json'),
      bytes('/embodiments/g1.glb'),
      bytes('/embodiments/g1.json'),
    ])
    const decode = (v: Uint8Array) => new TextDecoder().decode(v)
    const plan = await verifyCarryPlan(JSON.parse(decode(raw)), xml)
    const manifest = JSON.parse(decode(manifestBytes)) as G1Visual
    const model = await loadG1Visual(glb, manifest)
    world = new CarryWorld(engine, decode(xml), plan)
    gym = new HumanoidGym(el<HTMLCanvasElement>('gym-canvas'), engine, world, model, manifest, {
      players: [{ prefix: '', name: 'G1' }],
      ballGeom: 'sports_ball',
      hoopBody: 'sports_hoop',
      cameraTarget: [0.21, 0, 0.75],
    })
    gym.setCamera('close', false)
    reset()
    requestAnimationFrame(frame)
  } catch (e) {
    world?.dispose()
    world = undefined
    fail(e)
  }
}
buttons()
void init()
