import './arena.css'
import '../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import {
  BASKETBALL,
  parseCoach,
  policyPower,
  validatePolicy,
  type ShotAction,
  type ShotPolicy,
  type ShotResult,
} from './contract'
import { ArenaWorld } from './world'
import { ArenaView, type CameraMode } from './view'

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => element<HTMLButtonElement>('arena-' + id)
const input = (id: string) => element<HTMLInputElement>('arena-' + id)
const distance = input('distance')
const power = input('power')
const command = input('command')
const state = element('arena-status')
type State = 'loading' | 'ready' | 'running' | 'paused' | 'done' | 'made' | 'miss' | 'error'
let world: ArenaWorld | undefined
let view: ArenaView | undefined
let policy: ShotPolicy | undefined
let running = false,
  paused = false,
  recorded = false
type Controller = 'manual' | 'learned'
let controller: Controller = 'manual'
let history: (ShotResult & { controller: Controller })[] = []
let accumulator = 0
let last = performance.now()

function setStatus(tag: State, label: string) {
  // Status text only changes at state transitions (avoid assistive-tech spam).
  state.dataset.state = tag
  if (state.textContent !== label) state.textContent = label
}
function buttons() {
  const ready = !!world && !!view
  const idle = ready && !running
  distance.disabled = power.disabled = button('shoot').disabled = !idle
  button('learned').disabled = !idle || !policy
  button('reset').disabled = button('clear').disabled = !ready
  button('pause').disabled = !ready || !running
  button('pause').textContent = paused ? 'Resume' : 'Pause'
  command.disabled = button('command-run').disabled = !ready
}
function manualAction(): ShotAction {
  return { distance: distance.valueAsNumber, power: power.valueAsNumber / 100 }
}
function updateValues() {
  element('arena-distance-value').textContent = distance.valueAsNumber.toFixed(2) + ' m'
  element('arena-power-value').textContent = power.valueAsNumber.toFixed(0) + '%'
}
function updateTelemetry() {
  if (!world) return
  element('arena-time').textContent = world.time.toFixed(2) + ' s'
  element('arena-speed').textContent = world.speed.toFixed(2) + ' m/s'
  element('arena-contact').textContent = world.contact ? 'Yes' : '—'
  const crossing = world.rimCrossing
  element('arena-crossing').textContent = crossing ? (crossing.offset * 100).toFixed(1) + ' cm' : '—'
}
function score() {
  const makes = history.filter((s) => s.made).length
  element('arena-makes').textContent = String(makes)
  element('arena-shots').textContent = String(history.length)
  element('arena-points').textContent = String(makes * BASKETBALL.points)
  const body = element<HTMLTableSectionElement>('arena-history')
  body.replaceChildren()
  if (!history.length) {
    const cell = body.insertRow().insertCell()
    cell.colSpan = 4
    cell.textContent = 'Make your first attempt.'
  } else {
    for (let i = history.length - 1; i >= Math.max(0, history.length - 100); i--) {
      const s = history[i],
        row = body.insertRow()
      row.dataset.made = String(s.made)
      row.dataset.controller = s.controller
      row.dataset.power = String(s.power)
      row.dataset.distance = String(s.distance)
      for (const value of [
        String(i + 1),
        s.distance.toFixed(2) + ' m',
        (s.power * 100).toFixed(1) + '%',
        s.made ? 'Make' : 'Miss',
      ])
        row.insertCell().textContent = value
      row.cells[2].title = s.controller === 'learned' ? 'Learned policy action' : 'Manual power'
    }
  }
}
function clearError() {
  element('arena-error').hidden = true
}
function error(e: unknown) {
  running = paused = false
  const msg = element('arena-error')
  msg.hidden = false
  msg.textContent = e instanceof Error ? e.message : String(e)
  setStatus('error', 'Simulation stopped')
  buttons()
}

function reset(clear = false) {
  if (!world || !view) return
  running = paused = recorded = false
  accumulator = 0
  clearError()
  world.reset(manualAction())
  view.reset(distance.valueAsNumber)
  if (clear) {
    history = []
    score()
  }
  setStatus('ready', 'Ready to shoot')
  updateTelemetry()
  buttons()
}
function shoot(kind: Controller) {
  if (!world || !view || running)
    throw new Error('Finish or reset the current shot before starting another.')
  clearError()
  controller = kind
  const action = manualAction()
  if (kind === 'learned') {
    if (!policy) throw new Error('The learned policy is unavailable.')
    action.power = policyPower(policy, action.distance)
  }
  world.reset(action)
  view.reset(action.distance)
  running = true
  paused = recorded = false
  accumulator = 0
  last = performance.now()
  setStatus(
    'running',
    kind === 'learned'
      ? 'Learned shot · ' + (action.power * 100).toFixed(1) + '% power'
      : 'Manual shot · ' + (action.power * 100).toFixed(1) + '% power',
  )
  buttons()
}
function togglePause(want?: boolean) {
  if (!running) throw new Error('No shot is in progress.')
  paused = want ?? !paused
  last = performance.now()
  accumulator = 0
  setStatus(paused ? 'paused' : 'running', paused ? 'Paused' : 'Shot in progress')
  buttons()
}
function safely(fn: () => void) {
  try {
    fn()
  } catch (e) {
    error(e)
  }
}
button('shoot').addEventListener('click', () => safely(() => shoot('manual')))
button('learned').addEventListener('click', () => safely(() => shoot('learned')))
button('pause').addEventListener('click', () => safely(() => togglePause()))
button('reset').addEventListener('click', () => safely(() => reset()))
button('clear').addEventListener('click', () => safely(() => reset(true)))
power.addEventListener('input', updateValues)
distance.addEventListener('input', () =>
  safely(() => {
    updateValues()
    reset()
  }),
)
element('arena-coach').addEventListener('submit', (ev) => {
  ev.preventDefault()
  const feedback = element('arena-feedback')
  try {
    const cmd = parseCoach(command.value)
    if (cmd.kind === 'shoot') {
      if (running) throw new Error('Finish or reset the current shot first.')
      if (cmd.power !== undefined) {
        power.value = String(cmd.power * 100)
        updateValues()
      }
      shoot('manual')
      feedback.textContent = 'Manual shot started.'
    } else if (cmd.kind === 'learned-shot') {
      shoot('learned')
      feedback.textContent = 'Learned shot started.'
    } else if (cmd.kind === 'distance') {
      if (running) throw new Error('Finish or reset the current shot first.')
      distance.value = String(cmd.distance)
      updateValues()
      reset()
      feedback.textContent = 'Hoop set to ' + distance.valueAsNumber.toFixed(2) + ' m.'
    } else if (cmd.kind === 'pause' || cmd.kind === 'resume') {
      togglePause(cmd.kind === 'pause')
      feedback.textContent = cmd.kind === 'pause' ? 'Paused.' : 'Resumed.'
    } else {
      reset(cmd.kind === 'reset-match')
      feedback.textContent = cmd.kind === 'reset-match' ? 'Practice match reset.' : 'Shot reset.'
    }
  } catch (e) {
    feedback.textContent = e instanceof Error ? e.message : String(e)
  }
})
const cameras = ['court', 'side', 'top'] as const
for (const mode of cameras) {
  element('camera-' + mode).addEventListener('click', () => {
    if (!view) return
    view.setCamera(mode as CameraMode)
    for (const m of cameras) element('camera-' + m).setAttribute('aria-pressed', String(m === mode))
  })
}

function animate(now: number) {
  const elapsed = Math.max(0, Math.min(0.12, (now - last) / 1000))
  last = now
  if (world && view && running && !paused) {
    try {
      accumulator += elapsed * (input('slow').checked ? 0.25 : 1)
      const dt = BASKETBALL.timestep
      while (accumulator >= dt && !world.finished) {
        world.step()
        accumulator -= dt
        if (world.terminal && !recorded) {
          history.push({ ...world.result, controller })
          recorded = true
          score()
          setStatus(
            world.result.made ? 'made' : 'miss',
            world.result.made ? 'Basket · +2 points' : 'Miss · try again',
          )
        }
      }
      view.sync(true)
      updateTelemetry()
      if (world.finished) {
        running = false
        setStatus(
          world.result.made ? 'made' : 'miss',
          world.result.made ? 'Basket · +2 points' : 'Miss · try again',
        )
        buttons()
      }
    } catch (e) {
      error(e)
    }
  }
  view?.render(now)
  requestAnimationFrame(animate)
}

async function fetchBytes(path: string) {
  const r = await fetch(import.meta.env.BASE_URL + 'arena/' + path)
  if (!r.ok) throw new Error('Could not load ' + path + '.')
  return new Uint8Array(await r.arrayBuffer())
}

async function init() {
  try {
    const [engine, bytes] = await Promise.all([
      load({ locateFile: () => binary }),
      fetchBytes('basketball.xml'),
    ])
    world = new ArenaWorld(engine, new TextDecoder().decode(bytes))
    view = new ArenaView(world, element<HTMLCanvasElement>('arena-canvas'))
    canvasReady()
    reset()
    requestAnimationFrame(animate)
    // Policy is optional: a malformed or mismatched artifact disables learned
    // actions without compromising ordinary manual physics practice.
    try {
      const raw = await fetchBytes('basketball-policy.json')
      const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
      const digest = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
      policy = validatePolicy(JSON.parse(new TextDecoder().decode(raw)), digest)
      element('arena-policy-state').textContent =
        'Loaded · CEM contextual bandit · ' + policy.trainingBackend.backend
    } catch {
      element('arena-policy-state').textContent =
        'Learned policy unavailable or incompatible. Manual practice remains enabled.'
    }
    buttons()
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
function canvasReady() {
  element('arena-canvas').dataset.physics = 'mujoco'
  element('arena-canvas').dataset.geoms = String(world!.m.ngeom)
}
distance.min = String(BASKETBALL.minRange)
distance.max = String(BASKETBALL.maxRange)
distance.value = String(BASKETBALL.initialRange)
power.value = String(BASKETBALL.initialPower * 100)
updateValues()
buttons()
void init()
