import '../humanoid/gym.css'
import './reciprocal.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { HumanoidGym, loadG1Visual, type G1Visual, type GymCamera } from '../humanoid/gym'
import {
  ReciprocalWorld,
  verifyExchangeAssets,
  isTripleMode,
  isCarryMode,
  type ExchangeMode,
  type Scenario,
} from './world'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => el<HTMLButtonElement>(id)
let world: ReciprocalWorld | undefined,
  gym: HumanoidGym | undefined,
  scenarios: Scenario[] = [],
  twoScenarios: Scenario[] = [],
  threeScenarios: Scenario[] = [],
  carryScenarios: Scenario[] = []
let running = false,
  paused = false,
  viewPaused = false,
  acc = 0,
  last = performance.now()
let mode: ExchangeMode = 'exchange'
const status = (state: string, msg: string) => {
  const e = el('arena-status')
  e.dataset.state = state
  if (e.textContent !== msg) e.textContent = msg
}
function buttons() {
  for (const id of [
    'exchange-start',
    'exchange-single',
    'exchange-negative',
    'exchange-fixed',
    'exchange-carry-no-release',
  ])
    button(id).disabled = !world || running
  button('exchange-render-pause').disabled = !world
  button('exchange-pause').disabled = !running
  button('exchange-pause').textContent = paused ? 'Resume' : 'Pause'
  button('exchange-reset').disabled = !world
  button('exchange-export').disabled = !world?.result
  el<HTMLSelectElement>('exchange-scenario').disabled = !world || running
  el<HTMLSelectElement>('exchange-length').disabled = !world || running
}
function readings() {
  if (!world) return
  el('exchange-time').textContent = world.time.toFixed(2) + ' s'
  const n =
    Number(world.firstResult?.success ?? false) +
    Number(world.secondResult?.success ?? false) +
    Number(world.thirdResult?.success ?? false)
  el('exchange-count').textContent =
    String(n) + ' / ' + (mode === 'single' || isCarryMode(mode) ? 1 : isTripleMode(mode) ? 3 : 2)
  el('exchange-flight').textContent =
    world.flightSeconds === null ? '—' : world.flightSeconds.toFixed(3) + ' s'
  el('exchange-grip').textContent = world.gripSeconds.toFixed(3) + ' s'
  el('exchange-blue').textContent =
    'Blue · ' + world.lastContactCounts[0] + '/2 hands · ' + world.lastPads[0] + '/8 pads'
  el('exchange-coral').textContent =
    'Coral · ' + world.lastContactCounts[1] + '/2 hands · ' + world.lastPads[1] + '/8 pads'
  el('exchange-rate').textContent =
    running && !paused && acc > 0.25 ? '1× target · device lag' : '1× target'
  const labels = {
    forward: 'Blue → Coral',
    preparation: 'Coral prepares return',
    return: 'Coral → Blue',
    'third-preparation': 'Blue prepares third transfer',
    third: 'Blue → Coral again',
    acquisition: 'Physically acquire cradle',
    carry: 'Physical possession step',
    'carry-transfer': 'Carry complete · Blue → Coral',
    done: 'Measured result',
  }
  el('exchange-stage').textContent = labels[world.phase]
  const possession = el('exchange-possession')
  possession.hidden = !isCarryMode(mode)
  const t = world.carryTelemetry
  if (t && isCarryMode(mode)) {
    el('exchange-possession-stage').textContent = t.stage
    el('exchange-ball-advance').textContent = (t.ballAdvanceM * 1000).toFixed(1) + ' mm'
    el('exchange-foot-advance').textContent = (t.swingFootAdvanceM * 1000).toFixed(1) + ' mm'
    el('exchange-supported').textContent = t.supportedSwingS.toFixed(3) + ' s'
    el('exchange-dual-hold').textContent = (t.bothHandsFraction * 100).toFixed(1) + '%'
    el('exchange-palm-load').textContent = t.minPalmForceN.toFixed(2) + ' N'
  }
  const canvas = el('gym-canvas')
  canvas.dataset.phase = world.phase
  canvas.dataset.exchanges = String(n)
  canvas.dataset.physicalTime = String(world.time)
  canvas.dataset.firstSuccess = String(world.firstResult?.success ?? false)
  canvas.dataset.returnSuccess = String(world.secondResult?.success ?? false)
  canvas.dataset.thirdSuccess = String(world.thirdResult?.success ?? false)
  canvas.dataset.acquisitionSuccess = String(world.acquisitionResult?.success ?? false)
  canvas.dataset.carrySuccess = String(world.possessionResult?.success ?? false)
  if (world.result) {
    canvas.dataset.success = String(world.result.success)
    el('exchange-result').textContent = world.result.success
      ? isCarryMode(mode)
        ? 'Physically acquired cradle, supported possession step and measured airborne receiver capture. Same live ball.'
        : mode === 'single'
          ? 'Measured airborne pass and exclusive receiver capture.'
          : isTripleMode(mode)
            ? 'Three measured transfers complete, with real hand contacts, flight and stable grip. No mid-episode resets.'
            : 'Both measured transfers complete, with real hand contact, flight and stable grip. No mid-episode resets.'
      : 'Trial complete · ' +
        (isCarryMode(mode)
          ? !world.result.acquisition?.success
            ? 'physical acquisition gate not met; no step or pass.'
            : !world.result.possession?.success
              ? 'possession motion gate not met; no pass attempted.'
              : 'possession step met its gate; airborne transfer unavailable or failed.'
          : world.result.first?.success
            ? world.result.second?.success && isTripleMode(mode)
              ? 'first two passes met their gates; third unavailable or failed.'
              : 'first pass met its gate; return unavailable or failed.'
            : 'first pass gate not met.') +
        ' All outcomes are exported, including failures.'
  } else canvas.dataset.success = 'false'
}
function error(e: unknown) {
  running = paused = false
  el('gym-error').hidden = false
  el('gym-error').textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Stopped · reset required')
  buttons()
}
function selected() {
  return scenarios.find((s) => s.id === el<HTMLSelectElement>('exchange-scenario').value) ?? scenarios[0]
}
function reset(nextMode: ExchangeMode = mode) {
  if (!world || !gym) return
  mode = nextMode
  running = paused = false
  acc = 0
  world.reset(selected(), mode)
  gym.reset()
  gym.sync()
  // The explicit reset state is always drawn once, even when later 3D updates are paused.
  if (viewPaused) {
    gym.render(performance.now())
    el('gym-canvas').dataset.renderedPhysicalTime = String(world.time)
  }
  el('gym-error').hidden = true
  el('exchange-result').textContent =
    'Ready · explicit pre-set physical cradle. No ball or body position writes during the trial.'
  status(
    'ready',
    isCarryMode(mode) ? 'Ready · physical cradle acquisition' : 'Ready · true two-hand cradle',
  )
  readings()
  buttons()
}
function start(nextMode: ExchangeMode) {
  if (!world || running) return
  reset(nextMode)
  running = true
  paused = false
  last = performance.now()
  acc = 0
  status(
    'running',
    nextMode === 'no-return-release' || nextMode === 'no-third-release' || nextMode === 'carry-no-release'
      ? 'No-release baseline'
      : 'Live physical transfer',
  )
  buttons()
}
function pause() {
  if (!running) return
  paused = !paused
  acc = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Live physical transfer')
  buttons()
}
const threeSelected = () => el<HTMLSelectElement>('exchange-length').value === 'three'
const carrySelected = () => el<HTMLSelectElement>('exchange-length').value === 'carry'
const primaryMode = (): ExchangeMode =>
  carrySelected() ? 'carry-pass' : threeSelected() ? 'triple' : 'exchange'
const populateScenarios = () => {
  scenarios = carrySelected() ? carryScenarios : threeSelected() ? threeScenarios : twoScenarios
  const select = el<HTMLSelectElement>('exchange-scenario')
  select.replaceChildren(
    ...scenarios.map((s) => {
      const option = document.createElement('option')
      option.value = s.id
      option.textContent = s.label
      return option
    }),
  )
  button('exchange-start').textContent = carrySelected()
    ? 'Play possession + pass'
    : threeSelected()
      ? 'Play three passes'
      : 'Play exchange'
  button('exchange-single').hidden = carrySelected()
  button('exchange-carry-no-release').hidden = !carrySelected()
  button('exchange-negative').textContent = carrySelected()
    ? 'No step'
    : threeSelected()
      ? 'No third release'
      : 'No return release'
  button('exchange-fixed').textContent = carrySelected()
    ? 'Fixed pass receiver'
    : threeSelected()
      ? 'Fixed third receiver'
      : 'Fixed return receiver'
}
for (const [id, action] of [
  ['exchange-start', primaryMode],
  ['exchange-single', (): ExchangeMode => 'single'],
  ['exchange-carry-no-release', (): ExchangeMode => 'carry-no-release'],
  [
    'exchange-negative',
    (): ExchangeMode =>
      carrySelected() ? 'carry-no-step' : threeSelected() ? 'no-third-release' : 'no-return-release',
  ],
  [
    'exchange-fixed',
    (): ExchangeMode =>
      carrySelected()
        ? 'carry-fixed-receiver'
        : threeSelected()
          ? 'fixed-third-receiver'
          : 'fixed-return-receiver',
  ],
] as const)
  button(id).addEventListener('click', () => {
    try {
      start(action())
    } catch (e) {
      error(e)
    }
  })
el<HTMLSelectElement>('exchange-length').addEventListener('change', () => {
  try {
    populateScenarios()
    reset(primaryMode())
  } catch (e) {
    error(e)
  }
})
button('exchange-pause').addEventListener('click', pause)
button('exchange-reset').addEventListener('click', () => {
  try {
    reset()
  } catch (e) {
    error(e)
  }
})
el<HTMLSelectElement>('exchange-scenario').addEventListener('change', () => {
  try {
    reset()
  } catch (e) {
    error(e)
  }
})
button('exchange-export').addEventListener('click', () => {
  if (!world?.result) return
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(world.result, null, 2)], {
      type: 'application/json',
    }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'g1-physical-basketball-exchange.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})
button('exchange-render-pause').addEventListener('click', () => {
  if (!world || !gym) return
  viewPaused = !viewPaused
  const control = button('exchange-render-pause')
  control.setAttribute('aria-pressed', String(viewPaused))
  control.textContent = viewPaused ? 'Resume 3D rendering' : 'Pause 3D rendering'
  el('exchange-view-status').hidden = !viewPaused
  el('gym-canvas').dataset.renderingPaused = String(viewPaused)
  // Resume from real current MuJoCo body and ball poses, never from a stale animation.
  if (!viewPaused) {
    gym.sync(true)
    gym.render(performance.now())
    el('gym-canvas').dataset.renderedPhysicalTime = String(world.time)
  }
})
button('exchange-performance').addEventListener('click', () => {
  const control = button('exchange-performance')
  const next = control.getAttribute('aria-pressed') !== 'true'
  gym?.setPerformanceView(next)
  control.setAttribute('aria-pressed', String(next))
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) pause()
})
for (const camera of ['wide', 'court', 'close', 'side', 'top'] as GymCamera[])
  button('gym-camera-' + camera).addEventListener('click', () => {
    gym?.setCamera(camera)
    for (const m of ['wide', 'court', 'close', 'side', 'top'])
      el('gym-camera-' + m).setAttribute('aria-pressed', String(m === camera))
  })
// Actual visible wall time at 2ms ticks. Never drop physics or retime motions.
function frame(now: number) {
  const elapsed = Math.max(0, (now - last) / 1000)
  last = now
  if (world && gym && running && !paused) {
    try {
      acc += elapsed
      let budget = 125
      while (acc >= world.dt && !world.finished && budget-- > 0) {
        world.step()
        acc -= world.dt
      }
      if (!viewPaused) gym.sync(true)
      readings()
      if (world.finished) {
        running = false
        status(
          'done',
          world.result?.success ? 'Measured transfer complete' : 'Measured trial · gate not met',
        )
        buttons()
      }
    } catch (e) {
      error(e)
    }
  }
  if (!viewPaused && gym && world) {
    gym.render(now)
    el('gym-canvas').dataset.renderedPhysicalTime = String(world.time)
  }
  requestAnimationFrame(frame)
}
async function bytes(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw new Error('Missing local asset ' + path)
  return new Uint8Array(await r.arrayBuffer())
}
async function init() {
  try {
    const [
      engine,
      xml,
      pass,
      reciprocal,
      bank,
      third,
      thirdBank,
      carryPlan,
      carryBank,
      glb,
      manifestBytes,
    ] = await Promise.all([
      load({ locateFile: () => binary }),
      bytes('/arena/g1-basketball-pass.xml'),
      bytes('/arena/g1-basketball-pass.json'),
      bytes('/arena/g1-basketball-reciprocal.json'),
      bytes('/arena/g1-basketball-reciprocal-cases.json'),
      bytes('/arena/g1-basketball-triple.json'),
      bytes('/arena/g1-basketball-triple-cases.json'),
      bytes('/arena/g1-basketball-carry.json'),
      bytes('/arena/g1-basketball-carry-pass-cases.json'),
      bytes('/embodiments/g1.glb'),
      bytes('/embodiments/g1.json'),
    ])
    const assets = await verifyExchangeAssets(
      xml,
      pass,
      reciprocal,
      bank,
      third,
      thirdBank,
      carryPlan,
      carryBank,
    )
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as G1Visual
    const visual = await loadG1Visual(glb, manifest)
    twoScenarios = assets.bank.scenarios
    threeScenarios = assets.thirdBank?.scenarios ?? []
    carryScenarios = assets.carryBank?.scenarios ?? []
    populateScenarios()
    world = new ReciprocalWorld(
      engine,
      assets.xml,
      assets.pass,
      assets.reciprocal,
      assets.bank,
      assets.third,
      assets.thirdBank,
      assets.carryPlan,
      assets.carryBank,
    )
    gym = new HumanoidGym(el<HTMLCanvasElement>('gym-canvas'), engine, world, visual, manifest, {
      players: [
        { prefix: '', name: 'Blue G1' },
        { prefix: 'receiver_', name: 'Coral G1' },
      ],
      ballGeom: 'sports_ball',
      hoopBody: 'sports_hoop',
      cameraTarget: [0.48, 0, 0.79],
    })
    gym.setCamera('side', false)
    reset('exchange')
    requestAnimationFrame(frame)
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
buttons()
void init()
