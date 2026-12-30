import '../arena.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import {
  BADMINTON as C,
  parseCoach,
  policyAction,
  validatePolicy,
  type ReturnAction,
  type ReturnPolicy,
  type ReturnResult,
} from './contract'
import { BadmintonWorld } from './world'
import { BadmintonView } from './view'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const btn = (id: string) => el<HTMLButtonElement>('arena-' + id)
const input = (id: string) => el<HTMLInputElement>('arena-' + id)
const cfg = {
  speed: input('serve-speed'),
  serveHeight: input('serve-height'),
  racketHeight: input('racket-height'),
  delay: input('delay'),
}
const keys = Object.keys(cfg) as (keyof ReturnAction)[]
const command = input('command')
type Controller = 'manual' | 'learned'
let world: BadmintonWorld | undefined, view: BadmintonView | undefined, policy: ReturnPolicy | undefined
let running = false,
  paused = false,
  recorded = false
let controller: Controller = 'manual'
let history: (ReturnResult & { controller: Controller })[] = []
let accumulator = 0,
  last = performance.now()
const status = (tag: string, label: string) => {
  const state = el('arena-status')
  state.dataset.state = tag
  if (state.textContent !== label) state.textContent = label
}
function buttons() {
  const ready = !!world && !!view,
    idle = ready && !running
  for (const k of keys) cfg[k].disabled = !idle
  btn('shoot').disabled = !idle
  btn('learned').disabled = !idle || !policy
  btn('reset').disabled = btn('clear').disabled = !ready
  btn('pause').disabled = !ready || !running
  btn('pause').textContent = paused ? 'Resume' : 'Pause'
  command.disabled = btn('command-run').disabled = !ready
}
function action(): ReturnAction {
  return {
    speed: cfg.speed.valueAsNumber,
    serveHeight: cfg.serveHeight.valueAsNumber,
    racketHeight: cfg.racketHeight.valueAsNumber,
    delay: cfg.delay.valueAsNumber,
  }
}
function values() {
  for (const k of keys)
    el(cfg[k].id + '-value').textContent =
      cfg[k].valueAsNumber.toFixed(k === 'delay' ? 3 : 2) +
      (k === 'delay' ? ' s' : k === 'speed' ? ' m/s' : ' m')
}
function telemetry() {
  if (!world) return
  const r = world.result
  el('arena-time').textContent = world.time.toFixed(2) + ' s'
  el('arena-speed').textContent = world.speed.toFixed(2) + ' m/s'
  el('arena-contact').textContent = r.active ? 'Active' : r.contact ? 'Passive' : '—'
  el('arena-crossing').textContent = r.netHit
    ? 'Net hit'
    : r.clearance === null
      ? '—'
      : (r.clearance * 100).toFixed(1) + ' cm'
  el('arena-landing').textContent = r.landing === null ? '—' : r.landing[0].toFixed(2) + ' m'
}
function score() {
  const made = history.filter((r) => r.scored).length
  el('arena-makes').textContent = el('arena-points').textContent = String(made)
  el('arena-shots').textContent = String(history.length)
  const body = el<HTMLTableSectionElement>('arena-history')
  body.replaceChildren()
  if (!history.length) {
    const cell = body.insertRow().insertCell()
    cell.colSpan = 4
    cell.textContent = 'Make your first attempt.'
  } else
    for (let i = history.length - 1; i >= Math.max(0, history.length - 100); i--) {
      const r = history[i],
        row = body.insertRow()
      row.dataset.made = String(r.scored)
      row.dataset.controller = r.controller
      row.dataset.speed = String(r.speed)
      row.dataset.serveHeight = String(r.serveHeight)
      row.dataset.racketHeight = String(r.racketHeight)
      row.dataset.delay = String(r.delay)
      row.dataset.active = String(r.active)
      for (const v of [
        String(i + 1),
        r.speed.toFixed(2) + ' m/s',
        r.landing ? r.landing[0].toFixed(2) + ' m' : '—',
        r.scored ? 'Legal' : 'Miss',
      ])
        row.insertCell().textContent = v
      row.cells[1].title = 'Serve height ' + r.serveHeight.toFixed(2) + ' m · ' + r.controller
      row.cells[3].title = r.active ? 'Active strike' : r.contact ? 'Passive contact' : 'No contact'
    }
}
const clearError = () => (el('arena-error').hidden = true)
function error(e: unknown) {
  running = paused = false
  const msg = el('arena-error')
  msg.hidden = false
  msg.textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Simulation stopped')
  buttons()
}
function reset(clear = false) {
  if (!world || !view) return
  running = paused = recorded = false
  accumulator = 0
  clearError()
  world.reset(action())
  view.reset()
  if (clear) {
    history = []
    score()
  }
  status('ready', 'Ready to return')
  telemetry()
  buttons()
}
function start(kind: Controller) {
  if (!world || !view || running) throw new Error('Finish or reset the current return first.')
  clearError()
  controller = kind
  let a = action()
  if (kind === 'learned') {
    if (!policy) throw new Error('The learned return policy is unavailable.')
    a = policyAction(policy, a)
  }
  world.reset(a)
  view.reset()
  running = true
  paused = recorded = false
  accumulator = 0
  last = performance.now()
  status(
    'running',
    (kind === 'learned' ? 'Learned' : 'Manual') +
      ' · ' +
      a.racketHeight.toFixed(2) +
      ' m / ' +
      a.delay.toFixed(3) +
      ' s',
  )
  buttons()
}
function pause(want?: boolean) {
  if (!running) throw new Error('No return in progress.')
  paused = want ?? !paused
  last = performance.now()
  accumulator = 0
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Return in progress')
  buttons()
}
function safely(fn: () => void) {
  try {
    fn()
  } catch (e) {
    error(e)
  }
}
btn('shoot').addEventListener('click', () => safely(() => start('manual')))
btn('learned').addEventListener('click', () => safely(() => start('learned')))
btn('pause').addEventListener('click', () => safely(() => pause()))
btn('reset').addEventListener('click', () => safely(() => reset()))
btn('clear').addEventListener('click', () => safely(() => reset(true)))
for (const k of keys)
  cfg[k].addEventListener('input', () =>
    safely(() => {
      values()
      reset()
    }),
  )
el('arena-coach').addEventListener('submit', (ev) => {
  ev.preventDefault()
  const feedback = el('arena-feedback')
  try {
    const c = parseCoach(command.value)
    if (c.kind === 'manual' || c.kind === 'learned') {
      start(c.kind)
      feedback.textContent = 'Return started.'
    } else if (c.kind === 'serve') {
      if (running) throw new Error('Finish or reset the current return first.')
      cfg[c.key].value = String(c.value)
      values()
      reset()
      feedback.textContent = 'Return setup updated.'
    } else if (c.kind === 'pause' || c.kind === 'resume') {
      pause(c.kind === 'pause')
      feedback.textContent = c.kind === 'pause' ? 'Paused.' : 'Resumed.'
    } else {
      reset(c.kind === 'reset-match')
      feedback.textContent = 'Practice reset.'
    }
  } catch (e) {
    feedback.textContent = e instanceof Error ? e.message : String(e)
  }
})
const cameras = ['court', 'side', 'top'] as const
for (const mode of cameras)
  el('camera-' + mode).addEventListener('click', () => {
    if (!view) return
    view.setCamera(mode)
    for (const m of cameras) el('camera-' + m).setAttribute('aria-pressed', String(m === mode))
  })
const finalStatus = (r: ReturnResult) =>
  status(
    r.scored ? 'made' : 'miss',
    r.scored
      ? 'Legal return · +1 point'
      : r.netHit
        ? 'Miss · net contact'
        : !r.active
          ? 'Miss · no active strike'
          : 'Miss · out or short',
  )
function animate(now: number) {
  const elapsed = Math.max(0, Math.min(0.12, (now - last) / 1000))
  last = now
  if (world && view && running && !paused)
    try {
      accumulator += elapsed * (input('slow').checked ? 0.25 : 1)
      while (accumulator >= C.timestep && !world.finished) {
        world.step()
        accumulator -= C.timestep
        if (world.terminal && !recorded) {
          history.push({ ...world.result, controller })
          recorded = true
          score()
          finalStatus(world.result)
        }
      }
      view.sync(true)
      telemetry()
      if (world.finished) {
        running = false
        finalStatus(world.result)
        buttons()
      }
    } catch (e) {
      error(e)
    }
  view?.render(now)
  requestAnimationFrame(animate)
}
async function bytes(path: string) {
  const r = await fetch('/arena/' + path)
  if (!r.ok) throw new Error('Could not load ' + path + '.')
  return new Uint8Array(await r.arrayBuffer())
}
async function init() {
  try {
    const [engine, model] = await Promise.all([
      load({ locateFile: () => binary }),
      bytes('badminton.xml'),
    ])
    world = new BadmintonWorld(engine, new TextDecoder().decode(model))
    view = new BadmintonView(world, el<HTMLCanvasElement>('arena-canvas'))
    el('arena-canvas').dataset.physics = 'mujoco'
    el('arena-canvas').dataset.geoms = String(world.m.ngeom)
    reset()
    requestAnimationFrame(animate)
    try {
      const raw = await bytes('badminton-policy.json'),
        hash = await crypto.subtle.digest('SHA-256', new Uint8Array(model).buffer)
      const digest = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
      policy = validatePolicy(JSON.parse(new TextDecoder().decode(raw)), digest)
      el('arena-policy-state').textContent =
        'Loaded · CEM contextual bandit · ' + policy.trainingBackend.backend
    } catch {
      el('arena-policy-state').textContent =
        'Learned policy unavailable or incompatible. Manual practice remains enabled.'
    }
    buttons()
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
values()
buttons()
void init()
