import '../humanoid/gym.css'
import '../../site/shell'
import { mountCoach } from '../coach'
import { createView } from './view'
import { Playback } from './playback'
import type { FieldSport } from './venue'

const games = {
  baseball: () => import('../baseball'),
  volleyball: () => import('../volleyball'),
  dodgeball: () => import('../dodgeball'),
  penalties: () => import('../penalties'),
}
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const play = el<HTMLButtonElement>('play'),
  reset = el<HTMLButtonElement>('new-game'),
  replay = el<HTMLButtonElement>('replay')
const state = el('match-state'),
  canvas = el<HTMLCanvasElement>('court')
const slow = el<HTMLInputElement>('slow'),
  trace = el<HTMLInputElement>('trace')
async function start() {
  const sport = el('main').dataset.sport as FieldSport
  const { createGame } = await games[sport]()
  const param = new URLSearchParams(location.search).get('seed')
  let seed = param === null ? (sport === 'volleyball' ? 20 : 1) : Number(param) >>> 0
  let game = createGame(seed)
  const pitch = el<HTMLSelectElement>('pitch-type')
  const swing = el<HTMLSelectElement>('swing-timing')
  function configure() {
    if ('configure' in game) game.configure(pitch.value, swing.value)
  }
  const render = await createView(canvas, sport, game)
  configure()
  const attempts = document.getElementById('attempts')
  let attemptsShown = -1
  function updateAttempts() {
    if (!attempts || !('history' in game)) return
    const kicks = game.history as { team: number; result: string }[]
    if (kicks.length === attemptsShown) return
    attemptsShown = kicks.length
    // The newest sudden-death pair stays on screen as the strip fills up.
    const first = Math.max(0, Math.ceil(kicks.length / 2) - 5)
    attempts.replaceChildren()
    for (const [side, team] of ['Blue', 'Coral'].entries()) {
      const row = document.createElement('div')
      row.textContent = team
      for (let n = first; n < first + 5; n++) {
        const kick = kicks[n * 2 + side]
        const mark = document.createElement('span')
        mark.textContent = kick?.result ?? '–'
        mark.title = team + ' · Kick ' + (n + 1)
        if (kick) mark.dataset.goal = String(kick.result === 'Goal')
        row.append(mark)
      }
      attempts.append(row)
    }
  }
  const history = new Playback()
  history.record(game)
  let cursor = -1,
    running = false,
    last = 0,
    ticks = 0,
    lag = 0,
    request = 0
  // A live view interpolates one tick behind the solver. Replay ends at
  // this same fractional position, even if its final frame lands between ticks.
  const presented = () => history.presented(lag, game.winner !== null)
  function paint() {
    const reviewing = cursor >= 0
    const shown = history.sample(reviewing ? cursor : presented())
    canvas.dataset.displayTime = shown.clock.toFixed(6)
    render(shown, trace.checked)
    updateAttempts()
    const done = game.winner !== null
    canvas.dataset.time = game.clock.toFixed(3)
    canvas.dataset.phase = shown.phase
    canvas.dataset.seed = String(seed)
    if (reviewing) canvas.dataset.replay = shown.clock.toFixed(3)
    else delete canvas.dataset.replay
    state.dataset.state = reviewing
      ? 'replay'
      : done
        ? 'finished'
        : running
          ? 'playing'
          : ticks
            ? 'paused'
            : 'ready'
    const label = reviewing
      ? 'Replay · ' + shown.phase
      : done
        ? (game.winner === 0 ? 'Blue' : 'Coral') + ' wins'
        : shown.phase
    if (state.textContent !== label) state.textContent = label
    if (el('play-readout').textContent !== shown.detail) el('play-readout').textContent = shown.detail
    for (const [i, id] of ['blue-score', 'coral-score'].entries()) {
      const score = String(game.score[i])
      if (el(id).textContent !== score) el(id).textContent = score
    }
    play.disabled = done && !reviewing
    reset.disabled = false
    replay.disabled = presented() <= 0 || reviewing
    const text = reviewing ? 'Exit replay' : running ? 'Pause' : ticks ? 'Resume' : 'Play'
    if (play.textContent !== text) play.textContent = text
  }
  function loop(now: number) {
    const reviewing = cursor >= 0
    const dt = Math.min(0.125, Math.max(0, (now - last) * 0.001))
    last = now
    if (reviewing) {
      cursor += dt * 60
      if (cursor >= presented()) cursor = -1
    } else {
      lag += dt * (slow.checked ? 60 : 120)
      while (lag >= 1) {
        lag--
        game.step()
        ticks++
        history.record(game)
        if (game.winner !== null) {
          running = false
          break
        }
      }
    }
    paint()
    if (running || cursor >= 0) request = requestAnimationFrame(loop)
  }
  function schedule() {
    cancelAnimationFrame(request)
    last = performance.now()
    paint()
    if (running || cursor >= 0) request = requestAnimationFrame(loop)
  }
  function updatePitch() {
    configure()
    if (!ticks) {
      history.clear()
      history.record(game)
      paint()
    }
  }
  if (pitch && swing) pitch.onchange = swing.onchange = updatePitch
  play.onclick = () => {
    if (cursor >= 0) cursor = -1
    else running = !running
    schedule()
  }
  reset.onclick = () => {
    running = false
    cursor = -1
    ticks = lag = 0
    history.clear()
    game = createGame(++seed)
    configure()
    history.record(game)
    schedule()
  }
  replay.onclick = () => {
    running = false
    cursor = 0
    schedule()
  }
  trace.onchange = () => paint()
  mountCoach(sport, {
    running: () => running || cursor >= 0,
    reviewing: () => cursor >= 0,
    call(command) {
      if (game.winner !== null) throw Error('Start a new game before calling a play.')
      if (command.sport === 'volleyball' && 'nextServe' in game) {
        if ('serve' in command) {
          game.nextServe = command.serve
          const target = [command.serve.depth, command.serve.side].filter(Boolean).join(' ')
          return target ? 'Next serve · ' + target : 'Serve called.'
        }
        game.nextSpike = command.spike
        return command.spike === 'line' ? 'Next spike down the line.' : 'Next spike cross court.'
      }
      if (command.sport === 'dodgeball' && 'callThrow' in game) {
        game.callThrow(command.style)
        return command.style + (ticks ? ' on the next possession.' : ' throw called.')
      }
      if (command.sport === 'penalties' && 'aim' in game) {
        game.aim(command.aim)
        return 'Next kick · ' + [command.aim.height, command.aim.side].filter(Boolean).join(' ')
      }
      if (command.sport === 'baseball' && 'configure' in game) {
        if (command.pitch) pitch.value = command.pitch
        if (command.swing) swing.value = command.swing
        updatePitch()
        return 'Next pitch · ' + pitch.selectedOptions[0].text + ' · ' + swing.selectedOptions[0].text
      }
      throw Error('Choose a play for this sport.')
    },
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (running || cursor >= 0)) play.click()
  })
  document.addEventListener('keydown', (e) => {
    if (
      e.code !== 'Space' ||
      e.repeat ||
      (e.target as HTMLElement)?.closest('select,button,input,textarea,summary,a')
    )
      return
    e.preventDefault()
    play.click()
  })
  paint()
}
start().catch((error) => {
  state.dataset.state = 'error'
  state.textContent = 'Court unavailable'
  el('gym-error').hidden = false
  el('gym-error').textContent = String(error) + '. Reload the page to try again.'
})
