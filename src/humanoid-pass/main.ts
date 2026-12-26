import '../humanoid-defense/court.css'
import '../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { validateG1Spec } from '../embodiments/g1'
import { CourtView } from '../humanoid-defense/view'
import { sha } from '../humanoid-defense/world'
import { PairedPassWorld, contractFrom } from './world'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('pass-' + id) as T
const btn = (id: string) => el<HTMLButtonElement>(id)
let w: PairedPassWorld | undefined,
  view: CourtView | undefined,
  running = false,
  paused = false,
  frame = 0,
  acc = 0,
  last = performance.now()
const status = (tag: string, msg: string) => {
  if (el('status').dataset.state !== tag || el('status').textContent !== msg) {
    el('status').dataset.state = tag
    el('status').textContent = msg
  }
}
function controls() {
  btn('active').disabled = !w || running
  btn('exchange').disabled = !w || running
  btn('negative').disabled = !w || running
  btn('pause').disabled = !running
  btn('reset').disabled = !w
  btn('download').disabled = !w?.finished
  btn('pause').textContent = paused ? 'Resume' : 'Pause'
}
function telemetry() {
  if (!w) return
  el('time').textContent = w.time.toFixed(2) + ' s'
  el('blue').textContent = w.feet[0] + '/2 · ' + w.endPads[0] + '/8 pads'
  el('coral').textContent = w.feet[1] + '/2 · ' + w.endPads[1] + '/8 pads'
  const rec = w.returnActive
    ? w.exchange.bothReceiverHands
      ? 2
      : w.exchange.firstReceiverStep
        ? 1
        : 0
    : w.receiverHands.length
  el('contact').textContent =
    w.returnActive && w.crossings.length > 1
      ? 'Returned over rail'
      : rec
        ? rec + ' receiving hand' + (rec === 1 ? '' : 's')
        : w.crossing?.clean
          ? 'Above rail'
          : w.crossing
            ? 'Crossing rejected'
            : w.senderHands.size
              ? 'Blue hands'
              : 'Physical cradle'
  if (!running) return
  if (w.finished) {
    running = paused = false
    controls()
    status(
      'done',
      w.success
        ? w.returnActive
          ? 'Measured exchange complete'
          : 'Measured pass complete'
        : w.recovered
          ? 'Trial complete · pass gate not met'
          : 'Trial complete · recovery gate not met',
    )
    el('result').textContent = w.success
      ? w.returnActive
        ? 'Two clear net crossings, actual Blue and Coral hand contacts, separate Earth-gravity free flights, Blue-side floor contact and both upright. No legal rally claimed.'
        : 'Clear first crossing, verified ballistic free-flight acceleration, separate receiver contacts, receiving-side landing and both upright. Rail contact after reception is included in export.'
      : (w.active
          ? 'The measured pass gate was not met.'
          : 'No-swing baseline: ' +
            (w.crossing ? 'crossing occurred, but pass gate failed.' : 'no crossing.')) +
        ' Both players ' +
        (w.recovered ? 'recovered.' : 'did not satisfy recovery.')
  } else if (w.time < 0.6) status('hold', 'Physical cradle')
  else if (w.time < 1.05) status('swing', w.active ? 'Blue swings' : 'Baseline · fixed arms')
  else if (w.time < 3.2)
    status(
      'receive',
      w.returnActive && w.crossings.length > 1
        ? 'Returned over rail'
        : rec
          ? 'Coral hand contact'
          : w.returnActive && w.time >= 1.3
            ? 'Coral swings'
            : 'Ball interaction',
    )
  else status('recover', 'Returning upright')
}
function reset(active = true, returnActive = false) {
  if (!w) return
  running = paused = false
  acc = 0
  w.reset(active, returnActive)
  status('ready', 'Ready · pre-set physical cradle')
  el('result').textContent =
    'Start two-touch exchange, active pass or matched no-swing baseline. Solver positions and velocities are only initialized at reset.'
  telemetry()
  controls()
  view?.draw(w, true)
}
function start(active: boolean, returnActive = false) {
  reset(active, returnActive)
  running = true
  controls()
  telemetry()
}
function safe(fn: () => void) {
  try {
    fn()
  } catch (e) {
    running = paused = false
    status('error', e instanceof Error ? e.message : 'Invalid simulation')
    controls()
    btn('exchange').disabled =
      btn('active').disabled =
      btn('negative').disabled =
      btn('download').disabled =
        true
  }
}
function tick(now: number) {
  const dt = Math.min(2, Math.max(0, (now - last) / 1000))
  last = now
  safe(() => {
    if (w && view) {
      let changed = false
      if (running && !paused) {
        acc += dt
        let budget = 1000
        while (acc >= 0.002 && budget-- > 0 && !w.finished) {
          w.step()
          acc -= 0.002
          changed = true
        }
        if (changed) telemetry()
      }
      view.draw(w, changed)
    }
  })
  frame = requestAnimationFrame(tick)
}
async function bytes(p: string) {
  const r = await fetch('/' + p)
  if (!r.ok) throw Error('Missing local pass asset.')
  return new Uint8Array(await r.arrayBuffer())
}
const parse = (p: Uint8Array) => JSON.parse(new TextDecoder().decode(p))
async function init() {
  const [engine, xml, rawContract, rawReport, rawExchange, rawSpec, glb, hull, source] =
    await Promise.all([
      load({ locateFile: () => binary }),
      bytes('humanoid-pass/court.xml'),
      bytes('humanoid-pass/contract.json'),
      bytes('humanoid-pass/report.json'),
      bytes('humanoid-pass/exchange.json'),
      bytes('embodiments/g1.json'),
      bytes('embodiments/g1.glb'),
      bytes('embodiments/g1-hand-contact-hulls.json'),
      bytes('embodiments/g1.xml'),
    ])
  const spec = validateG1Spec(parse(rawSpec))
  if ((await sha(glb)) !== spec.glbSha256 || (await sha(source)) !== spec.xmlSha256)
    throw Error('Official G1 asset checksum mismatch.')
  const c = await contractFrom(xml, parse(rawContract), spec, hull),
    report = parse(rawReport)
  if (
    report.schemaVersion !== 1 ||
    report.kind !== 'paired-g1-pass-evaluation' ||
    report.modelSha256 !== c.modelSha256 ||
    report.contractFileSha256 !== (await sha(rawContract)) ||
    !report.nominal?.success ||
    report.negativeNoSwing?.success ||
    !Array.isArray(report.stress?.cases) ||
    report.stress.cases.length !== report.stress.trials ||
    report.stress.cases.filter((r: { success: boolean }) => r.success).length !== report.stress.success
  )
    throw Error('Malformed native pass report.')
  const exchange = parse(rawExchange)
  if (
    exchange.schemaVersion !== 1 ||
    exchange.kind !== 'paired-g1-active-exchange' ||
    exchange.modelSha256 !== c.modelSha256 ||
    exchange.baseContractSha256 !== (await sha(rawContract)) ||
    !exchange.nominal?.success ||
    exchange.negativeNoReceiverSwing?.success ||
    !exchange.nominal.outboundFreeFlight?.gravityVerified ||
    !exchange.nominal.returnFreeFlight?.gravityVerified ||
    exchange.stress.cases.length !== exchange.stress.trials ||
    exchange.stress.cases.filter((r: { success: boolean }) => r.success).length !==
      exchange.stress.success
  )
    throw Error('Invalid native exchange report.')
  const x = exchange.nominal
  el('exchange-evidence').textContent =
    'Blue → Coral at ' +
    x.crossings[0].position[2].toFixed(3) +
    ' m; Coral → Blue at ' +
    x.crossings[1].position[2].toFixed(3) +
    ' m. ' +
    x.outboundFreeFlight.samples +
    ' and ' +
    x.returnFreeFlight.samples +
    ' consecutive contact-free samples, both fitted −9.81 m/s². Fixed Coral guard: outbound only, no active return. ' +
    exchange.stress.success +
    '/' +
    exchange.stress.trials +
    ' held-out exchange gates; ' +
    exchange.stress.recovered +
    '/' +
    exchange.stress.trials +
    ' recoveries. Scripted practice, not a legal rally or learned policy.'
  const table = el<HTMLTableSectionElement>('evidence')
  table.replaceChildren()
  for (const [label, r] of [
    ['Active swing', report.nominal],
    ['No swing', report.negativeNoSwing],
  ]) {
    const tr = table.insertRow()
    const a = r.crossing
    for (const value of [
      label,
      a ? a.position[2].toFixed(3) + ' m' + (a.clean ? ' · clear' : ' · rejected') : 'None',
      String(r.receiverHands.length),
      r.recovered ? 'Yes' : 'No',
      r.success ? 'Passed' : 'Not met',
    ])
      tr.insertCell().textContent = value
  }
  const physics = report.physicsProbes
  if (
    !physics ||
    physics.ballRadiusM !== 0.105 ||
    physics.ballMassKg !== 0.27 ||
    !report.nominal.freeFlight?.gravityVerified ||
    Math.abs(physics.drop.accelerationMps2 + 9.81) > 0.02 ||
    physics.lowNetContact.ballPosition[0] >= 0
  )
    throw Error('Missing native physics verification.')
  el('physics').textContent =
    '21 cm diameter · 270 g · Earth gravity. Actual contact-free flight fitted ' +
    report.nominal.freeFlight.accelerationMps2.toFixed(2) +
    ' m/s² across ' +
    report.nominal.freeFlight.samples +
    ' samples. Independent drop and low net-collision probes passed.'
  el('stress').textContent =
    report.stress.success +
    '/' +
    report.stress.trials +
    ' held-out pass gates; ' +
    report.stress.recovered +
    '/' +
    report.stress.trials +
    ' recovered. All outcomes, including misses, are in the report. This is not a learned or generalizable controller.'
  const model = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(new Uint8Array(glb).buffer, '')
  w = new PairedPassWorld(engine, new TextDecoder().decode(xml), spec, c)
  const drop = w.probeFloor()
  const expected = physics.floorRebound
  if (
    !drop.matchedNominalSpec ||
    !expected?.matchedNominalSpec ||
    Math.abs(drop.reboundM - expected.reboundM) > 1e-5 ||
    Math.abs(drop.peakSampledNormalForceN - expected.peakSampledNormalForceN) > 0.1
  )
    throw Error('Native/WASM floor rebound calibration mismatch.')
  el('physics').textContent +=
    ' Actual WASM 1 m drop rebounds ' +
    (drop.reboundM * 100).toFixed(1) +
    ' cm, peak sampled normal force ' +
    drop.peakSampledNormalForceN.toFixed(1) +
    ' N (FIVB testing target: 60–66 cm, 387.5–402.5 N; idealized physics, not lab certification).'
  view = new CourtView(el<HTMLCanvasElement>('canvas'), w, model.scene)
  reset()
  frame = requestAnimationFrame(tick)
}
btn('exchange').addEventListener('click', () => safe(() => start(true, true)))
btn('active').addEventListener('click', () => safe(() => start(true)))
btn('negative').addEventListener('click', () => safe(() => start(false)))
btn('reset').addEventListener('click', () => safe(() => reset()))
btn('pause').addEventListener('click', () => {
  paused = !paused
  controls()
  if (paused) status('paused', 'Paused')
  else telemetry()
})
btn('download').addEventListener('click', () => {
  if (!w?.finished) return
  const a = document.createElement('a'),
    url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              schemaVersion: 1,
              kind: 'paired-g1-pass-live',
              engine: 'MuJoCo 4.2 WASM',
              modelSha256: w.contract.modelSha256,
              result: w.report(),
            },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    )
  a.href = url
  a.download = 'paired-g1-pass-live.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})
document.querySelectorAll<HTMLButtonElement>('[data-camera]').forEach((b) =>
  b.addEventListener('click', () => {
    const mode = b.dataset.camera
    if (mode === 'court' || mode === 'side' || mode === 'detail') {
      view?.cameraMode(mode)
      document
        .querySelectorAll('[data-camera]')
        .forEach((e) => e.setAttribute('aria-pressed', String(e === b)))
    }
  }),
)
document.addEventListener('visibilitychange', () => {
  last = performance.now()
  acc = 0
  if (document.hidden && running) {
    paused = true
    controls()
    status('paused', 'Paused · tab hidden')
  }
})
window.addEventListener(
  'pagehide',
  () => {
    cancelAnimationFrame(frame)
    view?.dispose()
    w?.dispose()
  },
  { once: true },
)
void init().catch((e) =>
  safe(() => {
    throw e
  }),
)
