import './court.css'
import '../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { validateG1Spec } from '../embodiments/g1'
import { PairedDefenseWorld, guardTargets, sha, type PhaseResult } from './world'
import { CourtView } from './view'
const dt = 0.002
const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('humanoid-' + id) as T
const button = (id: string) => el<HTMLButtonElement>(id)
let world: PairedDefenseWorld | undefined,
  view: CourtView | undefined,
  paused = false,
  auto = false,
  frame = 0,
  acc = 0,
  last = performance.now(),
  modelSha = '',
  lastState = ''
function state(s: string, msg: string) {
  const e = el('status')
  if (e.dataset.state !== s || e.textContent !== msg) {
    e.dataset.state = s
    e.textContent = msg
  }
}
function controls() {
  const ready = !!world && !!view && !world.active
  button('guard').disabled = !ready || world?.state !== 'standing'
  button('release').disabled = !ready || world?.state !== 'ready'
  button('recover').disabled = !ready || world?.state !== 'contacted'
  button('auto').disabled = !ready || world?.state !== 'standing'
  button('pause').disabled = !world?.active
  button('pause').textContent = paused ? 'Resume' : 'Pause'
  button('reset').disabled = !world || !view
  button('download').disabled = !world?.finished
}
function telemetry() {
  if (!world) return
  const { footContacts, padContacts } = world.metrics
  el('blue').textContent = footContacts[0] + '/2 · ' + padContacts[0] + '/8 pads'
  el('coral').textContent = footContacts[1] + '/2 · ' + padContacts[1] + '/8 pads'
  el('contact').textContent = world.handContact
    ? 'Blue left hand'
    : world.state === 'release'
      ? 'Released'
      : world.contactNames.length
        ? 'Other contact'
        : 'Not released'
  el('time').textContent = Math.max(0, world.time - 3).toFixed(2) + ' s'
}
function sync() {
  if (!world || lastState === world.state) return
  lastState = world.state
  const messages = {
    standing: 'Ready · both G1s upright',
    guard: 'Both players entering guard',
    ready: 'Guard set · both feet supported',
    release: 'Practice ball released',
    contacted: world.handContact ? 'Physical hand contact recorded' : 'No hand contact',
    recover: 'Recovering upright',
    done: 'Drill complete',
  }
  state(world.state, messages[world.state])
  if (world.state === 'done') {
    const m = world.metrics
    el('result').textContent =
      `Recovered both G1s upright (${m.heights.map((h) => h.toFixed(3)).join(' / ')} m). ${world.handContact ? 'Blue left hand contacted the practice ball.' : 'No hand contact recorded.'} No goal or match point is claimed.`
    auto = false
  }
  controls()
}
function reset() {
  if (!world) return
  paused = auto = false
  acc = 0
  world.reset()
  lastState = ''
  telemetry()
  sync()
  controls()
  view?.draw(world, true)
  el('result').textContent =
    'One scripted defensive posture/contact task. No match score, learned policy or physical robot connection.'
}
function begin(phase: 'guard' | 'release' | 'recover') {
  if (!world) return
  paused = false
  acc = 0
  world.begin(phase)
  sync()
  controls()
}
function safe(fn: () => void) {
  try {
    fn()
  } catch (e) {
    paused = true
    auto = false
    state('error', e instanceof Error ? e.message : 'Humanoid simulation invalid.')
    for (const id of ['guard', 'release', 'recover', 'auto', 'pause', 'download'])
      button(id).disabled = true
    button('reset').disabled = !world || !view
  }
}
function tick(now: number) {
  const elapsed = Math.min(0.2, Math.max(0, (now - last) / 1000))
  last = now
  let changed = false
  safe(() => {
    if (world?.active && !paused) {
      acc += elapsed
      let budget = 100
      while (acc >= dt && budget-- > 0 && world.active) {
        world.step()
        acc -= dt
        changed = true
      }
      if (changed) telemetry()
      sync()
      if (!world.active && auto) {
        if (world.state === 'ready') begin('release')
        else if (world.state === 'contacted') begin('recover')
      }
    }
    if (world && view) view.draw(world, changed)
  })
  frame = requestAnimationFrame(tick)
}
function record(raw: unknown, model: string, hull: string, source: string, guard: number[]) {
  if (!raw || typeof raw !== 'object') throw Error('Missing native reference.')
  const report = raw as {
    schemaVersion: number
    kind: string
    modelSha256: string
    hullSha256: string
    sourceSha256: string
    guard: number[]
    phases: PhaseResult[]
  }
  if (
    report.schemaVersion !== 1 ||
    report.kind !== 'humanoid-defense-drill' ||
    report.modelSha256 !== model ||
    report.hullSha256 !== hull ||
    report.sourceSha256 !== source ||
    JSON.stringify(report.guard) !== JSON.stringify(guard) ||
    !Array.isArray(report.phases) ||
    report.phases.length !== 4
  )
    throw Error('Paired court/reference fingerprint mismatch.')
  const table = el<HTMLTableSectionElement>('evidence')
  table.replaceChildren()
  for (const p of report.phases) {
    if (
      !p.end.heights.every(Number.isFinite) ||
      p.end.heights.length !== 2 ||
      !p.peakTilt.every(Number.isFinite) ||
      p.peakTilt.length !== 2 ||
      p.end.padContacts.length !== 2
    )
      throw Error('Malformed measured reference.')
    const row = table.insertRow()
    for (const v of [
      p.name,
      p.end.heights.map((h) => h.toFixed(3) + ' m').join(' / '),
      p.end.padContacts.join(' / ') + ' of 8',
      Math.max(...p.peakTilt).toFixed(3) + ' rad',
      p.firstHandContact ? `Blue left hand at ${p.firstHandContact.releaseSeconds.toFixed(3)} s` : '—',
    ])
      row.insertCell().textContent = v
  }
}
async function bytes(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw Error('Missing local humanoid asset.')
  return new Uint8Array(await r.arrayBuffer())
}
async function init() {
  const base = import.meta.env.BASE_URL
  const [engine, xml, report, meta, glb, hulls, source] = await Promise.all([
    load({ locateFile: () => binary }),
    bytes(base + 'humanoid-defense/court.xml'),
    bytes(base + 'humanoid-defense/report.json'),
    bytes(base + 'embodiments/g1.json'),
    bytes(base + 'embodiments/g1.glb'),
    bytes(base + 'embodiments/g1-hand-contact-hulls.json'),
    bytes(base + 'embodiments/g1.xml'),
  ])
  const decoder = new TextDecoder(),
    spec = validateG1Spec(JSON.parse(decoder.decode(meta)))
  if ((await sha(glb)) !== spec.glbSha256 || (await sha(source)) !== spec.xmlSha256)
    throw Error('Official G1 asset checksum mismatch.')
  modelSha = await sha(xml)
  record(
    JSON.parse(decoder.decode(report)),
    modelSha,
    await sha(hulls),
    spec.xmlSha256,
    guardTargets(spec),
  )
  const model = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(new Uint8Array(glb).buffer, '')
  world = new PairedDefenseWorld(engine, decoder.decode(xml), spec)
  view = new CourtView(el<HTMLCanvasElement>('canvas'), world, model.scene)
  telemetry()
  sync()
  controls()
  frame = requestAnimationFrame(tick)
}
function save() {
  if (!world?.finished) return
  const data = {
    schemaVersion: 1,
    kind: 'humanoid-defense-live-drill',
    engine: 'MuJoCo 4.2 WASM',
    modelSha256: modelSha,
    phases: world.phaseResults,
  }
  const u = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }),
  )
  const a = document.createElement('a')
  a.href = u
  a.download = 'robot-humanoid-defense-run.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(u), 1000)
}
for (const phase of ['guard', 'release', 'recover'] as const)
  button(phase).addEventListener('click', () => safe(() => begin(phase)))
button('auto').addEventListener('click', () =>
  safe(() => {
    auto = true
    begin('guard')
  }),
)
button('reset').addEventListener('click', () => safe(reset))
button('pause').addEventListener('click', () => {
  if (!world?.active) return
  paused = !paused
  acc = 0
  state(paused ? 'paused' : world.state, paused ? 'Paused' : 'Drill running')
  controls()
})
button('download').addEventListener('click', save)
document.querySelectorAll<HTMLButtonElement>('[data-camera]').forEach((b) =>
  b.addEventListener('click', () => {
    view?.cameraMode(b.dataset.camera as 'court' | 'side' | 'detail')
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
  state('error', e instanceof Error ? e.message : 'Paired defense could not load.'),
)
