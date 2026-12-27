import './side-on-badminton.css'
import '../../site/shell'
import { SideOnBadmintonView, type BadmintonCamera } from './renderer'
import type { Frame, WorkerCommand, WorkerReply, RenderMeta } from './contract'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('bd-' + id) as T
const feed = el<HTMLSelectElement>('feed'),
  mode = el<HTMLSelectElement>('mode'),
  slow = el<HTMLInputElement>('slow'),
  command = el<HTMLInputElement>('command'),
  canvas = el<HTMLCanvasElement>('canvas')
const cameras: BadmintonCamera[] = ['wide', 'court', 'player', 'top', 'shuttle', 'grip-camera']
const buttons = ['start', 'pause', 'reset', 'command-run'].map((id) => el<HTMLButtonElement>(id))
const replay = el<HTMLButtonElement>('replay')
let view: SideOnBadmintonView | undefined,
  worker: Worker | undefined,
  lastFrame: Frame | undefined,
  ready = false,
  running = false,
  paused = false,
  recorded = false,
  replaying = false,
  attempt = 0,
  score = 0,
  attempts = 0,
  displayStatus = 'loading'
function status(state: string, text: string) {
  displayStatus = state
  el('status').dataset.state = state
  el('status').textContent = text
}
function setButtons() {
  feed.disabled = mode.disabled = slow.disabled = !ready || running
  el<HTMLInputElement>('trail').disabled = !ready
  for (const camera of cameras) el<HTMLButtonElement>(camera).disabled = !ready
  command.disabled = buttons[3].disabled = !ready
  buttons[0].disabled = !ready || running
  replay.disabled = !ready || running || !recorded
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
function start(isReplay = false) {
  if (!ready || running) throw Error('Finish or reset the current physical attempt')
  replaying = isReplay
  recorded = false
  running = true
  paused = false
  el('feedback').textContent = ''
  status('running', replaying ? 'Slow replay' : 'Returning the shuttle')
  post({
    type: 'start',
    attempt: ++attempt,
    index: Number(feed.value),
    passive: mode.value === 'passive',
    slow: replaying || slow.checked,
  })
  setButtons()
}
function reset(clear = false) {
  if (!ready) throw Error('Physical solver is loading')
  running = paused = recorded = replaying = false
  if (clear) {
    score = attempts = 0
    counts()
  }
  el('feedback').textContent = ''
  post({
    type: 'reset',
    attempt: ++attempt,
    index: Number(feed.value),
    passive: mode.value === 'passive',
    slow: slow.checked,
  })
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
    el('speed').textContent = `Measured · ${speed.toFixed(2)}×`
    el('speed').dataset.realtime = String(speed >= (replaying || slow.checked ? 0.45 : 0.9))
  } else {
    el('speed').textContent = replaying || slow.checked ? 'Target · ½×' : 'Target · 1×'
    delete el('speed').dataset.realtime
  }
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
    if (!replaying) {
      attempts++
      score += Number(r.legal)
      counts()
    }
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
replay.addEventListener('click', () => safely(() => start(true)))
buttons[1].addEventListener('click', () => safely(pause))
buttons[2].addEventListener('click', () => safely(() => reset()))
feed.addEventListener('change', () => safely(() => reset()))
slow.addEventListener('change', () => {
  if (lastFrame?.time === 0) read(lastFrame)
})
mode.addEventListener('change', () => safely(() => reset()))
el<HTMLInputElement>('trail').addEventListener('change', (ev) =>
  view?.setTrail((ev.target as HTMLInputElement).checked),
)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) post({ type: 'pause' })
})
for (const camera of cameras)
  el(camera).addEventListener('click', () => {
    view?.setCamera(camera)
    for (const c of cameras) el(c).setAttribute('aria-pressed', String(camera === c))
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
      if (running) throw Error('Finish or reset the current return.')
      mode.value = 'active'
      start()
    } else if (['passive', 'passive control'].includes(c)) {
      if (running) throw Error('Finish or reset the current return.')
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
    el('feedback').textContent = ''
  })
})
async function onReady(meta: RenderMeta, labels: string[]) {
  view = await SideOnBadmintonView.create(canvas, meta)
  for (const [i, label] of labels.entries()) {
    const option = document.createElement('option')
    option.value = String(i)
    option.textContent = label
    feed.append(option)
  }
  ready = true
  if (lastFrame) view.update(lastFrame)
  status('ready', 'Ready to return')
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
    // A previous feed can still be preparing when the next return starts.
    if ('attempt' in data && data.attempt !== attempt) return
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
      if (ready || displayStatus !== 'loading') {
        if (replaying && data.state === 'running') status(data.state, 'Slow replay')
        else if (replaying && data.state === 'finished') status(data.state, 'Replay complete')
        else status(data.state, data.message)
      }
      setButtons()
    }
  }
  worker.onerror = (ev) => error(ev.message || 'Physical worker failed')
  post({ type: 'init' })
  setButtons()
} catch (e) {
  error(e)
}
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  worker?.terminate()
  view?.dispose()
})
