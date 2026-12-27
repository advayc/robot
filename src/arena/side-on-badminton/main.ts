import './side-on-badminton.css'
import '../../site/shell'
import { SideOnBadmintonView, type BadmintonCamera } from './renderer'
import { RallyPlayback } from './playback'
import { initTraining } from './training'
import { feedSeed } from './training-loop'
import { DRILLS } from './rally.js'
import { SinglesGame, names, type Service } from './match'
import type { Drill, Policy, Frame, WorkerCommand, WorkerReply, RenderMeta } from './contract'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('bd-' + id) as T
const feed = el<HTMLSelectElement>('feed'),
  mode = el<HTMLSelectElement>('mode'),
  slow = el<HTMLInputElement>('slow'),
  command = el<HTMLInputElement>('command'),
  canvas = el<HTMLCanvasElement>('canvas')
const cameras: BadmintonCamera[] = ['wide', 'court', 'player', 'orange', 'top', 'shuttle', 'grip-camera']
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
  displayStatus = 'loading',
  seed = 1,
  selectedPolicy: Policy | undefined,
  game: SinglesGame | undefined = new SinglesGame(21),
  service: Service | undefined = game.service,
  betweenPoints = false,
  nextPoint: number | undefined,
  blue = 0,
  orange = 0,
  round = 0
const playback = new RallyPlayback()
const chosen = () => (game ? 'rally' : DRILLS.find((name) => name === mode.value))
function selectMode(value: string) {
  mode.value = value
  round = 0
  game = value === 'game' ? new SinglesGame(21) : value === 'quick' ? new SinglesGame(5) : undefined
  service = game?.service
  counts()
}
const policyFor = initTraining((drill, trialSeed, policy) => {
  if (!ready) return
  if (running || betweenPoints) reset()
  selectMode(drill)
  seed = trialSeed
  selectedPolicy = policy
  canvas.scrollIntoView({ block: 'center' })
  start(true)
})
function status(state: string, text: string) {
  if (state === displayStatus && el('status').textContent === text) return
  displayStatus = state
  el('status').dataset.state = state
  el('status').textContent = text
}
function serviceLabel({ server, serviceRight }: Service) {
  return `${names[server]} serves · ${serviceRight ? 'Right' : 'Left'}`
}
function setButtons() {
  const drill = chosen()
  feed.hidden = !!drill
  const rally = drill === 'rally'
  el('player').textContent = rally ? 'Blue' : 'Player'
  el('orange').hidden = !rally
  if (!rally && el('orange').getAttribute('aria-pressed') === 'true') {
    el('orange').setAttribute('aria-pressed', 'false')
    el('player').setAttribute('aria-pressed', 'true')
    view?.setCamera('player', false)
  }
  const over = game && game.winner !== null
  const startLabel = rally ? 'Play' : drill ? 'Hit' : 'Return'
  buttons[0].textContent = over ? 'New game' : betweenPoints ? 'Next' : startLabel
  el('left').textContent = rally ? names[0] : drill ? 'In' : 'Returns'
  el('middle').textContent = rally ? 'Hits' : 'Attempts'
  el('right').textContent = rally ? names[1] : 'Misses'
  const serving = replaying && running ? service : over ? undefined : game?.service
  for (const [player, id] of ['left', 'right'].entries()) {
    const label = el(id)
    label.toggleAttribute('data-serving', serving?.server === player)
    if (serving?.server === player) label.setAttribute('aria-label', serviceLabel(serving))
    else label.removeAttribute('aria-label')
  }
  el('stage').hidden = !game || (replaying && running)
  if (game) el('stage').textContent = betweenPoints ? serviceLabel(game.service) : game.situation
  feed.disabled = slow.disabled = !ready || running
  mode.disabled = !ready || (running && !game)
  el<HTMLInputElement>('trail').disabled = !ready
  for (const camera of cameras) el<HTMLButtonElement>(camera).disabled = !ready
  command.disabled = buttons[3].disabled = !ready
  buttons[0].disabled = !ready || running || (betweenPoints && paused)
  replay.disabled = !ready || running || !recorded
  buttons[1].disabled = !running && !betweenPoints
  buttons[1].textContent = paused ? 'Resume' : 'Pause'
  buttons[2].disabled = !ready
}
function cancelNext() {
  window.clearTimeout(nextPoint)
  betweenPoints = false
}
function error(err: unknown) {
  cancelNext()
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
  cancelNext()
  playback.clear()
  replaying = isReplay
  recorded = false
  running = true
  paused = false
  el('feedback').textContent = ''
  const drill = chosen()
  if (!isReplay) {
    if (game && game.winner !== null) game = new SinglesGame(game.target)
    service = game?.service
    seed = feedSeed(1, round)
    selectedPolicy = drill ? policyFor(drill) : undefined
  }
  counts()
  status('running', replaying ? 'Slow replay' : drill ? 'In play' : 'Returning the shuttle')
  post({
    type: 'start',
    drill,
    service,
    seed,
    policy: selectedPolicy,
    attempt: ++attempt,
    index: Number(feed.value),
    passive: mode.value === 'passive',
    slow: replaying || slow.checked,
  })
  setButtons()
}
function reset(clear = false, modeChanged = false) {
  if (!ready) throw Error('Physical solver is loading')
  cancelNext()
  playback.clear()
  running = paused = recorded = replaying = false
  if (game || modeChanged) selectMode(mode.value)
  if (clear) {
    score = attempts = blue = orange = round = 0
    counts()
  }
  el('feedback').textContent = ''
  seed = feedSeed(1, round)
  post({
    type: 'reset',
    drill: chosen(),
    service,
    seed,
    attempt: ++attempt,
    index: Number(feed.value),
    passive: mode.value === 'passive',
    slow: slow.checked,
  })
  setButtons()
}
function pause() {
  if (betweenPoints) {
    if (paused) return start()
    window.clearTimeout(nextPoint)
    paused = true
    status('paused', 'Paused')
    setButtons()
    return
  }
  if (!running) throw Error('No return in progress')
  post({ type: paused ? 'resume' : 'pause' })
}
function counts(hits = 0) {
  if (chosen() === 'rally') {
    el('score').textContent = String(game?.points[0] ?? blue)
    el('attempts').textContent = String(hits)
    el('misses').textContent = String(game?.points[1] ?? orange)
    return
  }
  el('score').textContent = String(score)
  el('attempts').textContent = String(attempts)
  el('misses').textContent = String(attempts - score)
}
function read(frame: Frame) {
  const previousHits = lastFrame?.result.episodes
  lastFrame = frame
  if (frame.time === 0 || frame.finished || !running) {
    playback.clear()
    view?.update(frame)
  } else playback.push(frame)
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
  el('grip').hidden = !!frame.point
  el('impact').hidden = !!frame.point && !frame.point.speed
  el('net').hidden = !!frame.point && r.outgoing === null
  el('contact').hidden = !!frame.point && !frame.point.stroke
  if (frame.point) {
    const point = frame.point
    const stroke = point.airborne && point.stroke === 'smash' ? 'jump smash' : point.stroke
    canvas.dataset.hits = String(r.episodes)
    canvas.dataset.winner = point.winner === null ? '' : String(point.winner)
    canvas.dataset.seed = String(seed)
    delete canvas.dataset.gripRetained
    delete canvas.dataset.recovered
    delete canvas.dataset.energyValid
    el('contact').textContent = stroke ? stroke[0].toUpperCase() + stroke.slice(1) : 'Ready'
    el('impact').textContent = point.speed ? point.speed.toFixed(1) + ' m/s' : '—'
    if (frame.drill === 'rally') {
      if (previousHits !== r.episodes) counts(r.episodes)
      if (!replaying && running && !paused && stroke && !frame.finished) {
        status('running', names[point.player] + ' · ' + stroke)
      }
    }
  } else {
    delete canvas.dataset.hits
    delete canvas.dataset.winner
    delete canvas.dataset.seed
  }
  if (frame.finished && running && !recorded) {
    recorded = true
    if (!replaying) {
      if (frame.drill) round++
      if (game) game.award(frame.point?.winner ?? null)
      else if (frame.drill === 'rally') {
        if (frame.point?.winner === 0) blue++
        if (frame.point?.winner === 1) orange++
      } else {
        attempts++
        score += Number(r.legal)
      }
      counts(r.episodes)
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
mode.addEventListener('change', () => safely(() => reset(false, true)))
el<HTMLInputElement>('trail').addEventListener('change', (ev) =>
  view?.setTrail((ev.target as HTMLInputElement).checked),
)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (running || betweenPoints) && !paused) pause()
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
    if (DRILLS.includes(c as Drill) || c === 'game' || c === 'quick' || c === 'start') {
      if (running) throw Error('Finish or reset this point.')
      if (c !== 'start' && c !== mode.value) selectMode(c)
      start()
    } else if (['return', 'return the shuttle', 'hit the shuttle'].includes(c)) {
      if (running) throw Error('Finish or reset the current return.')
      selectMode('active')
      start()
    } else if (['passive', 'passive control'].includes(c)) {
      if (running) throw Error('Finish or reset the current return.')
      selectMode('passive')
      start()
    } else if (c === 'pause' || c === 'resume') {
      if ((c === 'pause' && paused) || (c === 'resume' && !paused))
        throw Error('Already ' + (paused ? 'paused' : 'running'))
      pause()
    } else if (c === 'reset' || c === 'new session') reset(c === 'new session')
    else throw Error('Try game, rally, a shot name, return, pause, resume or reset.')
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
  const drill = new URLSearchParams(location.search).get('drill')
  const requested = drill === 'forehand' ? 'active' : DRILLS.find((name) => name === drill)
  if (requested) {
    mode.value = requested
    reset(true, true)
  }
  if (lastFrame) view.update(lastFrame)
  status('ready', game ? serviceLabel(game.service) : 'Ready to rally')
  setButtons()
  const draw = (now: number) => {
    const pose = running && !paused && playback.sample(now, replaying || slow.checked ? 0.5 : 1)
    if (pose) view?.update(pose.a, pose.b, pose.fraction)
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
        playback.clear()
        if (lastFrame) view?.update(lastFrame)
      } else if (data.state === 'finished') {
        running = paused = false
        if (!replaying && game?.winner === null) {
          betweenPoints = true
          if (document.hidden) paused = true
          else nextPoint = window.setTimeout(() => safely(start), 2000)
        }
      } else if (data.state === 'ready' && ready) running = paused = false
      if (ready || displayStatus !== 'loading') {
        if (replaying && data.state === 'running') status(data.state, 'Slow replay')
        else if (replaying && data.state === 'finished') status(data.state, 'Replay complete')
        else if (betweenPoints && paused) status('paused', 'Paused')
        else if (game && data.state === 'finished' && game.winner !== null)
          status(data.state, `${names[game.winner]} wins`)
        else if (game && (data.state === 'ready' || data.state === 'running'))
          status(data.state, serviceLabel(game.service))
        else status(data.state, data.message)
      }
      setButtons()
    }
  }
  worker.onerror = (ev) => error(ev.message || 'Physical worker failed')
  post({ type: 'init', service })
  setButtons()
} catch (e) {
  error(e)
}
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  cancelNext()
  worker?.terminate()
  view?.dispose()
})
