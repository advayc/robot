import './side-on-badminton.css'
import '../../site/shell'
import { SideOnBadmintonView, type BadmintonCamera } from './renderer'
import type { G1Visual } from '../humanoid/gym'
import type { Frame, WorkerCommand, WorkerReply, RenderMeta } from './contract'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('bd-' + id) as T
const feed = el<HTMLSelectElement>('feed'),
  mode = el<HTMLSelectElement>('mode'),
  command = el<HTMLInputElement>('command'),
  canvas = el<HTMLCanvasElement>('canvas')
const buttons = ['start', 'pause', 'reset', 'command-run'].map((id) => el<HTMLButtonElement>(id))
let view: SideOnBadmintonView | undefined,
  worker: Worker | undefined,
  lastFrame: Frame | undefined,
  ready = false,
  running = false,
  paused = false,
  recorded = false,
  score = 0,
  attempts = 0,
  displayStatus = 'loading'
function status(state: string, text: string) {
  displayStatus = state
  el('status').dataset.state = state
  el('status').textContent = text
}
function setButtons() {
  feed.disabled = mode.disabled = !ready || running
  command.disabled = buttons[3].disabled = !ready
  buttons[0].disabled = !ready || running
  buttons[1].disabled = !running
  buttons[1].textContent = paused ? 'Resume' : 'Pause'
  buttons[2].disabled = !ready
}
function error(err: unknown) {
  running = paused = ready = false
  status('error', 'Physics stopped')
  el('error').hidden = false
  el('error').textContent = err instanceof Error ? err.message : String(err)
  setButtons()
}
function post(message: WorkerCommand) {
  if (!worker) throw Error('Actual solver not loaded')
  worker.postMessage(message)
}
function start() {
  if (!ready || running) throw Error('Finish or reset the current physical attempt')
  recorded = false
  running = true
  paused = false
  status('running', 'Physical return requested')
  post({ type: 'start', index: Number(feed.value), passive: mode.value === 'passive' })
  setButtons()
}
function reset(clear = false) {
  if (!ready) throw Error('Physical solver is loading')
  running = paused = recorded = false
  if (clear) {
    score = attempts = 0
    counts()
  }
  post({ type: 'reset', index: Number(feed.value), passive: mode.value === 'passive' })
  setButtons()
}
function pause() {
  if (!running) throw Error('No return in progress')
  post({ type: paused ? 'resume' : 'pause' })
}
function counts() {
  el('score').textContent = String(score)
  el('attempts').textContent = String(attempts)
  el('misses').textContent = String(attempts - score)
}
function read(frame: Frame) {
  lastFrame = frame
  view?.update(frame)
  const r = frame.result
  el('time').textContent = frame.time.toFixed(2) + ' s'
  if (frame.wallSeconds > 0.15) {
    const speed = frame.time / frame.wallSeconds
    el('speed').textContent = `Measured · ${speed.toFixed(2)}×${speed < 0.9 ? ' (slower)' : ''}`
    el('speed').dataset.realtime = String(speed >= 0.9)
  } else el('speed').textContent = 'Target · 1×'
  el('contact').textContent = 'Racket · ' + (r.active ? 'Active hit' : r.hit ? 'Passive hit' : '—')
  el('net').textContent = 'Net · ' + (r.outgoing === null ? '—' : `${(100 * r.outgoing).toFixed(1)} cm`)
  el('grip').textContent = frame.finished
    ? 'Grip · ' + (r.retained && r.recovered ? 'Recovered' : 'Not qualified')
    : 'Grip · physical'
  canvas.dataset.actualSolverTime = String(frame.time)
  canvas.dataset.scored = String(r.legal)
  canvas.dataset.energyValid = String(r.energy)
  canvas.dataset.gripRetained = String(r.retained)
  canvas.dataset.recovered = String(r.recovered)
  canvas.dataset.actualContact = String(r.active)
  el('impact').textContent = 'Impact · ' + (r.normalCOR === null ? '—' : `COR ${r.normalCOR.toFixed(3)}`)
  if (frame.finished && running && !recorded) {
    recorded = true
    attempts++
    score += Number(r.legal)
    counts()
  }
}
function safely(fn: () => void) {
  try {
    fn()
  } catch (e) {
    el('feedback').textContent = e instanceof Error ? e.message : String(e)
  }
}
buttons[0].addEventListener('click', () => safely(start))
buttons[1].addEventListener('click', () => safely(pause))
buttons[2].addEventListener('click', () => safely(() => reset()))
feed.addEventListener('change', () => safely(() => reset()))
mode.addEventListener('change', () => safely(() => reset()))
el<HTMLInputElement>('trail').addEventListener('change', (ev) =>
  view?.setTrail((ev.target as HTMLInputElement).checked),
)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) post({ type: 'pause' })
})
for (const camera of ['wide', 'court', 'player', 'top'] as BadmintonCamera[])
  el(camera).addEventListener('click', () => {
    view?.setCamera(camera)
    for (const c of ['wide', 'court', 'player', 'top'])
      el(c).setAttribute('aria-pressed', String(camera === c))
  })
el('coach').addEventListener('submit', (ev) => {
  ev.preventDefault()
  safely(() => {
    const c = command.value
      .toLowerCase()
      .trim()
      .replace(/[.!?]+$/, '')
      .replace(/\s+/g, ' ')
    if (['return', 'return the shuttle', 'hit the shuttle', 'start'].includes(c)) {
      mode.value = 'active'
      start()
    } else if (['passive', 'passive control'].includes(c)) {
      mode.value = 'passive'
      start()
    } else if (c === 'pause' || c === 'resume') {
      if ((c === 'pause' && paused) || (c === 'resume' && !paused))
        throw Error('Already ' + (paused ? 'paused' : 'running'))
      pause()
    } else if (c === 'reset' || c === 'new session') reset(c === 'new session')
    else
      throw Error(
        'This staged skill supports return, passive control, pause, resume and reset. Rallies are not qualified.',
      )
    el('feedback').textContent = 'Command accepted.'
  })
})
async function onReady(meta: RenderMeta, labels: string[]) {
  const [manifest, bytes] = await Promise.all([
    fetch('/embodiments/g1.json').then((x) => {
      if (!x.ok) throw Error('Missing G1 visual manifest')
      return x.json() as Promise<G1Visual>
    }),
    fetch('/embodiments/g1.glb').then(async (x) => {
      if (!x.ok) throw Error('Missing official G1 visual')
      return new Uint8Array(await x.arrayBuffer())
    }),
  ])
  view = await SideOnBadmintonView.create(canvas, meta, bytes, manifest)
  for (const [i, label] of labels.entries()) {
    const option = document.createElement('option')
    option.value = String(i)
    option.textContent = label
    feed.append(option)
  }
  ready = true
  if (lastFrame) view.update(lastFrame)
  status('ready', 'Measured side-on cold grip ready')
  setButtons()
  const draw = (now: number) => {
    view?.render(now)
    requestAnimationFrame(draw)
  }
  requestAnimationFrame(draw)
}
try {
  worker = new Worker('/runtime/side-on-badminton-worker.js', {
    type: 'module',
    name: 'g1-side-on-badminton-physical-solver',
  })
  worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    if (data.type === 'error') error(data.message)
    else if (data.type === 'ready') void onReady(data.meta, data.labels).catch(error)
    else if (data.type === 'frame') read(data.frame)
    else if (data.type === 'status') {
      if (data.state === 'running') {
        running = true
        paused = false
      } else if (data.state === 'paused') {
        running = paused = true
      } else if (data.state === 'finished') {
        running = paused = false
      } else if (data.state === 'ready' && ready) running = paused = false
      if (ready || displayStatus !== 'loading') status(data.state, data.message)
      setButtons()
    }
  }
  worker.onerror = (ev) => error(ev.message || 'Physical worker failed')
  post({ type: 'init' })
  setButtons()
} catch (e) {
  error(e)
}
window.addEventListener('pagehide', () => {
  worker?.terminate()
  view?.dispose()
})
