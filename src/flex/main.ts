import './flex.css'
import '../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { FlexWorld, dt, materials, validateSettings } from './world'
import type { Material, Trial } from './world'
import { FlexView } from './view'
import type { Engine } from '../sim/physics'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const material = el<HTMLSelectElement>('flex-material'),
  height = el<HTMLInputElement>('flex-height')
const run = el<HTMLButtonElement>('flex-run'),
  pause = el<HTMLButtonElement>('flex-pause'),
  reset = el<HTMLButtonElement>('flex-reset'),
  download = el<HTMLButtonElement>('flex-download')
const status = el('flex-status')
let engine: Engine,
  xml: string,
  world: FlexWorld | undefined,
  view: FlexView | undefined,
  sourceSha256 = ''
let running = false,
  paused = false,
  accumulator = 0,
  last = performance.now()
let frame = 0
function setStatus(state: string, label: string) {
  status.dataset.state = state
  status.textContent = label
}
function buttons() {
  const ready = !!world && !!view
  material.disabled = height.disabled = run.disabled = !ready || running
  pause.disabled = !running
  pause.textContent = paused ? 'Resume' : 'Pause'
  reset.disabled = !ready
  download.disabled = !world?.finished
}
function show() {
  if (!world) return
  const r = world.result
  el('flex-time').textContent = r.simulatedSeconds.toFixed(2) + ' s'
  el('flex-sag').textContent = (world.centerSag * 100).toFixed(1) + ' cm'
  el('flex-peak').textContent = (r.peakCenterSag * 100).toFixed(1) + ' cm'
  el('flex-contact').textContent = r.contactSteps ? 'Observed' : 'No'
}
function configure() {
  const next = validateSettings(material.value, height.valueAsNumber)
  const old = world
  if (old?.result.material === next.material) old.reset(next.height)
  else {
    const fresh = new FlexWorld(engine, xml, next.material, next.height)
    world = fresh
    old?.dispose()
  }
  running = paused = false
  accumulator = 0
  show()
  view?.draw(world!, true)
  buttons()
  el('flex-result').textContent = 'A trial simulates three seconds. Physics advances only when you start.'
  setStatus('ready', 'Ready · no trial running')
}
function safe(fn: () => void) {
  try {
    fn()
  } catch (e) {
    running = paused = false
    setStatus('error', e instanceof Error ? e.message : 'Invalid state')
    buttons()
  }
}
function step(now: number) {
  const elapsed = Math.min(0.05, Math.max(0, (now - last) / 1000))
  last = now
  let changed = false
  try {
    if (world && running && !paused) {
      accumulator += elapsed
      let budget = 25
      while (accumulator >= dt && budget-- > 0 && !world.finished) {
        world.step()
        accumulator -= dt
        changed = true
      }
      if (world.finished) {
        running = false
        setStatus('done', 'Trial complete')
        const r = world.result
        el('flex-result').textContent =
          `Peak center deflection: ${(r.peakCenterSag * 100).toFixed(2)} cm. ${r.contactSteps} contact steps. Anchor drift: ${r.anchorDrift.toFixed(6)} m.`
        buttons()
      }
      if (changed) show()
    }
    if (world && view) view.draw(world, changed)
  } catch (e) {
    running = paused = false
    setStatus('error', e instanceof Error ? e.message : 'Physics error')
    buttons()
  }
  frame = requestAnimationFrame(step)
}
async function exportTrial() {
  if (!world?.finished) return
  const trial = world.result
  const model = xml.replace('young="40000"', `young="${trial.youngPa}"`)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(model))
  const modelSha256 = Array.from(new Uint8Array(digest), (i) => i.toString(16).padStart(2, '0')).join('')
  const result = {
    schemaVersion: 1,
    kind: 'robot-flex-trial',
    engine: 'MuJoCo 4.2 WASM finite elements',
    sourceSha256,
    modelSha256,
    timestep: dt,
    trial,
  }
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(result, null, 2) + '\n'], { type: 'application/json' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'robot-flex-trial.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function reference(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw Error('Invalid reference file.')
  const report = raw as { schemaVersion: number; kind: string; sourceSha256: string; trials: Trial[] }
  if (
    report.schemaVersion !== 1 ||
    report.kind !== 'robot-flex-baseline' ||
    report.sourceSha256 !== sourceSha256 ||
    !Array.isArray(report.trials) ||
    report.trials.length !== 3
  )
    throw Error('Reference evidence model mismatch')
  const body = el<HTMLTableSectionElement>('flex-baselines')
  body.replaceChildren()
  for (const r of report.trials) {
    if (
      !Object.hasOwn(materials, r.material) ||
      r.youngPa !== materials[r.material] ||
      ![r.peakCenterSag, r.contactSteps, r.anchorDrift].every(Number.isFinite) ||
      r.peakCenterSag < 0 ||
      r.contactSteps < 0 ||
      r.anchorDrift < 0
    )
      throw Error('Malformed reference trial')
    const row = body.insertRow()
    for (const v of [
      r.material.charAt(0).toUpperCase() + r.material.slice(1),
      r.youngPa / 1000 + ' kPa',
      (r.peakCenterSag * 100).toFixed(2) + ' cm',
      String(r.contactSteps),
      r.anchorDrift.toFixed(6) + ' m',
    ])
      row.insertCell().textContent = v
  }
}
async function init() {
  const base = import.meta.env.BASE_URL
  const [loaded, source, evidence] = await Promise.all([
    load({ locateFile: () => binary }),
    fetch(base + 'flex/net.xml'),
    fetch(base + 'flex/baseline-report.json'),
  ])
  if (!source.ok || !evidence.ok) throw Error('Missing local flex assets.')
  engine = loaded
  xml = await source.text()
  sourceSha256 = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(xml))),
    (i) => i.toString(16).padStart(2, '0'),
  ).join('')
  reference(await evidence.json())
  world = new FlexWorld(engine, xml, material.value as Material, height.valueAsNumber)
  view = new FlexView(el<HTMLCanvasElement>('flex-canvas'), world)
  configure()
  frame = requestAnimationFrame(step)
}
material.addEventListener('change', () => safe(configure))
height.addEventListener('input', () => {
  el('flex-height-value').textContent = height.valueAsNumber.toFixed(2) + ' m'
  safe(configure)
})
run.addEventListener('click', () =>
  safe(() => {
    configure()
    if (!world) return
    running = true
    paused = false
    setStatus('running', 'Running real physics')
    buttons()
  }),
)
pause.addEventListener('click', () => {
  if (!running) return
  paused = !paused
  accumulator = 0
  setStatus(paused ? 'paused' : 'running', paused ? 'Paused' : 'Running real physics')
  buttons()
})
reset.addEventListener('click', () => safe(configure))
download.addEventListener('click', () => {
  void exportTrial().catch((e) =>
    setStatus('error', e instanceof Error ? e.message : 'Unable to export trial.'),
  )
})
document.querySelectorAll<HTMLButtonElement>('[data-camera]').forEach((b) =>
  b.addEventListener('click', () => {
    if (!view) return
    view.selectCamera(b.dataset.camera as 'perspective' | 'side' | 'top')
    document
      .querySelectorAll('[data-camera]')
      .forEach((c) => c.setAttribute('aria-pressed', String(c === b)))
  }),
)
addEventListener(
  'pagehide',
  () => {
    cancelAnimationFrame(frame)
    view?.dispose()
    world?.dispose()
  },
  { once: true },
)
void init().catch((e) =>
  setStatus('error', e instanceof Error ? e.message : 'Unable to load deformables lab'),
)
