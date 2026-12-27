import './learned.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { OfficialG1World, verifyPolicy, type VelocityCommand } from './world'
import { OfficialG1View, loadOfficialVisual } from './view'
import { parseInstruction } from './language'
import { type LanguageRun, type GroundedPose } from './language-runner'
import { SENSOR_SIZE, type SceneReading } from './marker-sensor'
import { loadGrounder, type LearnedMarkerGrounder } from './learned-marker-grounder'
import { loadVisibilityGate, type VisibilityGate } from './visibility-gate'
import {
  readGroundingFrame,
  cameraPreviewPixels,
  grounderDescription,
  isDiagnostic,
  acceptGroundingInstruction,
  type GroundingMode,
  type MarkerChallenge,
} from './diagnostic-grounding'

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('learned-' + id) as T
const btn = (id: string) => el<HTMLButtonElement>(id)
let world: OfficialG1World | undefined,
  view: OfficialG1View | undefined,
  chosen: VelocityCommand | undefined
let languageRun: LanguageRun | undefined
let learnedGrounder: LearnedMarkerGrounder | undefined
let visibilityGate: VisibilityGate | undefined
let groundingMode: GroundingMode = 'baseline'
let markerChallenge: MarkerChallenge = 'plain'
const grounderSelect = el<HTMLSelectElement>('grounder')
const challengeSelect = el<HTMLSelectElement>('marker-challenge')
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
  btn('language-run').disabled = !ready || faulted
  btn('scene-read').disabled = !ready || faulted
  el<HTMLInputElement>('language-input').disabled = !ready || faulted
  el<HTMLInputElement>('cover-red').disabled = !ready || faulted
  grounderSelect.disabled = !ready || faulted || running || !learnedGrounder
  const optionV2 = grounderSelect.querySelector<HTMLOptionElement>('option[value=visibility-v2]')
  if (optionV2) optionV2.disabled = !learnedGrounder || !visibilityGate
  challengeSelect.disabled = !ready || faulted || running
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-velocity]')) {
    b.disabled = !ready || faulted || !!languageRun || world!.time >= 18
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
  el('plan-progress').textContent = languageRun?.message ?? 'No active language plan.'
}
function reset() {
  if (!world || !view) return
  generation++
  faulted = false
  languageRun = undefined
  running = paused = false
  acc = 0
  world.reset()
  chosen = world.policy.commands[1]
  view.resetCamera()
  el<HTMLInputElement>('cover-red').checked = false
  view.setRedOccluded(false)
  challengeSelect.value = 'plain'
  markerChallenge = 'plain'
  view.setMarkerChallenge('plain')
  view.draw()
  readings()
  el('error').hidden = true
  status('ready', 'Ready · official learned policy')
  el('language-feedback').textContent = 'Type a bounded motion or read the marker scene.'
  try {
    observe()
  } catch {
    el('scene-reading').textContent = 'RGB marker sensor unavailable.'
  }
  refresh()
}
function error(e: unknown) {
  faulted = true
  languageRun = undefined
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
  if (paused) {
    world?.cancelPendingStep()
    // A completed inference batch may be one frame ahead of the visible clock.
    readings()
  }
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
    if (!world || faulted || languageRun || world.time >= 18) return
    chosen = world.policy.commands.find((c) => c.id === b.dataset.velocity)
    refresh()
    readings()
  })
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) togglePause()
})
function currentPose(): GroundedPose {
  if (!world) throw new Error('The physical model is not ready.')
  const q = world.d.qpos
  return {
    x: q[0],
    y: q[1],
    yaw: Math.atan2(2 * (q[3] * q[6] + q[4] * q[5]), 1 - 2 * (q[5] * q[5] + q[6] * q[6])),
    linearSpeed: Math.hypot(world.d.qvel[0], world.d.qvel[1]),
  }
}
function observe(): SceneReading {
  if (!view) throw new Error('The RGB marker camera is not available.')
  const pixels = view.observeMarkers()
  const reading = readGroundingFrame(pixels, groundingMode, learnedGrounder, visibilityGate)
  el('grounding-engine').textContent = grounderDescription(groundingMode)
  const canvas = el<HTMLCanvasElement>('sensor-preview')
  const ctx = canvas.getContext('2d')
  if (ctx) {
    // WebGL readback is bottom-up, so flip only for the displayed preview.
    const topDown = cameraPreviewPixels(pixels)
    ctx.putImageData(new ImageData(topDown, SENSOR_SIZE, SENSOR_SIZE), 0, 0)
  }
  const info = reading.markers.map((m) => m.color + ' ' + m.range.toFixed(2) + ' m')
  if (reading.uncertain.length) info.push('uncertain ' + reading.uncertain.join(', '))
  el('scene-reading').textContent = info.join(' · ') || 'No marker detected'
  el('scene-time').textContent = 'Last RGB frame · ' + (world?.time ?? 0).toFixed(2) + ' s'
  return reading
}
function feedback(text: string) {
  el('language-feedback').textContent = text
}
function stopLanguage() {
  if (!world) return
  world.cancelPendingStep()
  generation++
  languageRun = undefined
  chosen = world.policy.commands[0]
  acc = 0
  last = performance.now()
  feedback(
    running
      ? paused
        ? 'Stand selected. Simulation remains paused until you resume.'
        : 'Standing controller selected; current motion cancelled.'
      : 'The simulation is stopped; stand is selected.',
  )
  readings()
  refresh()
}
function submitLanguage(input: string) {
  if (!world || faulted) return
  try {
    const instruction = parseInstruction(input)
    if (instruction.kind !== 'query' && instruction.kind !== 'stop' && running)
      throw new Error(
        'A motion is already running. Use “stop”, or finish/reset the current bounded session before starting another plan.',
      )
    const decision = acceptGroundingInstruction(
      instruction,
      groundingMode,
      markerChallenge,
      observe,
      currentPose(),
      Math.max(0, 18 - world.time),
    )
    if (decision.kind === 'answer') {
      feedback(
        (isDiagnostic(groundingMode, markerChallenge) ? 'Diagnostic RGB reading only: ' : '') +
          decision.text,
      )
      return
    }
    if (decision.kind === 'stop') {
      stopLanguage()
      return
    }
    languageRun = decision.runner
    // Do not reset the solver, policy phase or previous action. This session
    // takes exclusive command selection only while the bounded plan executes.
    feedback(decision.text)
    running = true
    paused = false
    acc = 0
    last = performance.now()
    status('running', 'Grounded language plan')
    refresh()
    readings()
  } catch (e) {
    feedback(e instanceof Error ? e.message : String(e))
  }
}
el<HTMLFormElement>('language-form').addEventListener('submit', (e) => {
  e.preventDefault()
  submitLanguage(el<HTMLInputElement>('language-input').value)
})
btn('scene-read').addEventListener('click', () => submitLanguage('what can you see'))
grounderSelect.addEventListener('change', () => {
  if (!view || faulted || running) return
  const v = grounderSelect.value
  if (v !== 'baseline' && v !== 'learned' && v !== 'visibility-v2') return
  if (
    (v === 'learned' && !learnedGrounder) ||
    (v === 'visibility-v2' && (!learnedGrounder || !visibilityGate))
  ) {
    grounderSelect.value = groundingMode
    feedback('Requested learned RGB diagnostic unavailable. Selection unchanged.')
    return
  }
  groundingMode = v
  try {
    observe()
    feedback('Marker grounder changed. Fresh RGB frame read.')
  } catch (err) {
    feedback(err instanceof Error ? err.message : String(err))
  }
})
challengeSelect.addEventListener('change', () => {
  if (!view || faulted || running) return
  const v = challengeSelect.value
  if (v !== 'plain' && v !== 'dim' && v !== 'clutter') return
  markerChallenge = v
  view.setMarkerChallenge(v)
  try {
    observe()
    if (!languageRun) feedback('Paint challenge changed. Fresh RGB frame read.')
  } catch (err) {
    feedback(err instanceof Error ? err.message : String(err))
  }
  drawNeeded = true
})
el<HTMLInputElement>('cover-red').addEventListener('change', (e) => {
  if (!view || faulted) return
  const covered = (e.target as HTMLInputElement).checked
  view.setRedOccluded(covered)
  try {
    observe()
    if (!languageRun)
      feedback(covered ? 'Red marker covered; scene re-read.' : 'Red marker uncovered; scene re-read.')
  } catch (err) {
    feedback(err instanceof Error ? err.message : String(err))
  }
  drawNeeded = true
})
async function advance() {
  if (!world || !view || !chosen || pending || !running || paused) return
  pending = true
  const epoch = generation
  try {
    let work = 0
    while (acc >= 0.02 && running && !paused && world.time < 21 && epoch === generation && work++ < 10) {
      const active = languageRun
      if (active) {
        const command = active.command(currentPose(), observe)
        if (!command && active.done) {
          running = false
          chosen = world.policy.commands[0]
          feedback(active.message)
          languageRun = undefined
          // A timed/distance request may not have needed image feedback while
          // moving; update the preview from the final physical pose.
          try {
            observe()
          } catch {
            el('scene-reading').textContent = 'RGB camera unavailable.'
          }
          readings()
          status(
            'done',
            active.failed ? 'Plan stopped · see feedback' : 'Language plan complete · standing',
          )
          refresh()
          drawNeeded = true
          break
        }
        chosen = world.policy.commands.find((c) => c.id === command)
        if (!chosen) throw new Error('Unsupported internal language command.')
        refresh()
      } else if (world.time >= 18) {
        chosen = world.policy.commands[0]
        refresh()
      }
      const ok = await world.step(chosen)
      if (active) {
        if (ok && epoch === generation && languageRun === active) active.committed()
        else active.cancelled()
      }
      if (ok && epoch === generation) {
        acc = Math.max(0, acc - 0.02)
        drawNeeded = true
      }
    }
    if (epoch === generation && world.time >= 21) {
      running = false
      if (languageRun) {
        feedback('The physical session limit was reached; no language completion is claimed.')
        languageRun = undefined
      }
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
    try {
      learnedGrounder = await loadGrounder(await get('/policies/visual-grounder/marker-grounder.json'))
      el('model-status').textContent = 'Learned locator ready · diagnostic queries only'
      try {
        visibilityGate = await loadVisibilityGate(
          await get('/policies/visual-grounder/visibility-gate-v2.json'),
        )
        el('model-status').textContent =
          'Learned locator ready · diagnostic queries only · V2 visibility veto ready'
      } catch {
        visibilityGate = undefined
        el('model-status').textContent =
          'Learned locator ready · diagnostic queries only · V2 unavailable'
      }
    } catch {
      learnedGrounder = undefined
      visibilityGate = undefined
      el('model-status').textContent =
        'Learned locator unavailable · deterministic baseline remains available'
    }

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
