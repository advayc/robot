import { CourtMotion, CourtPlayback } from './playback'
import { mountCoach } from '../coach'
import { loadG1Visual, type G1Visual } from '../humanoid/gym'
import { HalfCourt, dt, type PlayCall } from './game'
import { CourtView, type Angle } from './view'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const status = el('match-state')
const play = el<HTMLButtonElement>('play'),
  reset = el<HTMLButtonElement>('new-game')
const call = el<HTMLSelectElement>('play-call')
const canvas = el<HTMLCanvasElement>('court')
const release = el<HTMLButtonElement>('release')
const replayButton = el<HTMLButtonElement>('match-replay')
const teams = ['Blue', 'Coral']
type Control = PlayCall | 'release' | null
type Replay = { game: HalfCourt; cursor: number; lag: number; end: number }

// Subtracting frame timestamps can leave an exact tick just below dt.
const tickDue = (seconds: number) => seconds + 1e-10 >= dt

function apply(game: HalfCourt, action: Control) {
  if (action === 'release') game.releaseShot()
  else game.next = action
}

function phaseName(game: HalfCourt) {
  switch (game.phase) {
    case 'rebound':
      return game.reboundJump ? 'Rebound jump' : 'Rebound'
    case 'clear':
      return 'Clear the ball'
    case 'swing':
      return `${game.passes > 0 ? 'Kick-out' : 'Wing pass'} · #${game.handler.id + 1} → #${game.shooter.id + 1}`
    case 'gather':
      return 'Gather'
    case 'flight':
      return game.points ? 'Made' : game.blocked ? 'Blocked' : 'Release'
    case 'drive':
      return game.secondChance ? 'Second chance' : 'Drive'
    default:
      return 'First to 11'
  }
}

export async function start() {
  try {
    const [bytes, manifest] = await Promise.all([
      fetch('/embodiments/g1.glb').then((r) => r.arrayBuffer()),
      fetch('/embodiments/g1.json').then((r) => r.json() as Promise<G1Visual>),
    ])
    const visual = await loadG1Visual(new Uint8Array(bytes), manifest)
    const controls: { at: number; action: Control }[] = []
    let seed: number | undefined,
      game = new HalfCourt(seed),
      motion = new CourtMotion(game, manifest.renderedBodies),
      replay: Replay | undefined,
      shot: { start: number; end: number } | undefined,
      possessionStart = 0,
      running = false,
      last = 0,
      accumulator = 0,
      wait = true,
      frame = 0
    const live = new CourtPlayback(),
      review = new CourtPlayback()
    const view = new CourtView(canvas, visual, manifest, game)
    canvas.dataset.controller = 'trained-3v3'
    canvas.dataset.physicsHz = String(1 / dt)
    const cameraButtons = document.querySelectorAll<HTMLButtonElement>('#match .gym-camera button')
    function paint(snap = false) {
      const shown = replay?.game ?? game
      release.hidden = !!replay || !input('local').checked || !running || !game.canRelease
      release.style.setProperty(
        '--aim',
        (game.timing === null ? game.meter : game.timing + 0.81) * 100 + '%',
      )
      const pose = replay
        ? review.sample(shown, replay.lag / dt)
        : game.phase === 'final'
          ? game
          : live.sample(shown, accumulator / dt)
      canvas.dataset.displayTime = pose.clock.toFixed(6)
      view.render(pose, input('trace').checked, snap, motion)
      if (replay) {
        canvas.dataset.replayTime = shown.clock.toFixed(3)
        canvas.dataset.replayPhase = shown.phase
      } else {
        delete canvas.dataset.replayTime
        delete canvas.dataset.replayPhase
      }
      canvas.dataset.phase = game.phase
      canvas.dataset.play = game.play
      canvas.dataset.blocked = String(game.blocked)
      canvas.dataset.releaseHeight = game.release.z.toFixed(3)
      canvas.dataset.team = String(game.team)
      canvas.dataset.time = game.clock.toFixed(3)
      el('blue-score').textContent = String(game.score[0])
      el('coral-score').textContent = String(game.score[1])
      const final = !replay && game.phase === 'final'
      const team = teams[game.team]
      const choosing = game.phase === 'clear' || game.phase === 'check'
      let message: string
      if (replay) message = `${running ? 'Replay' : 'Replay paused'} · ${shown.playName}`
      else if (final) message = team + ' wins'
      else if (!running && !wait) message = 'Paused'
      else if (choosing) message = team + (input('local').checked ? ' · Call a play' : ' · Possession')
      else message = team + (game.points ? ' +' + game.points : ' · ' + game.playName)
      if (status.textContent !== message) status.textContent = message
      if (replay) status.dataset.state = running ? 'replay' : 'paused'
      else status.dataset.state = final ? 'finished' : running ? 'running' : wait ? 'ready' : 'paused'
      el('play-readout').textContent =
        phaseName(shown) + ' · ' + (replay || input('slow').checked ? '½×' : '1×')
      const label = running ? 'Pause' : final ? 'New game' : wait && !replay ? 'Play' : 'Resume'
      if (play.textContent !== label) play.textContent = label
      const buttonLabel = replay ? 'Exit replay' : '½× replay'
      if (replayButton.textContent !== buttonLabel) replayButton.textContent = buttonLabel
      replayButton.disabled = !shot
      input('local').disabled = call.disabled = input('slow').disabled = !!replay
    }
    // A second seeded court reproduces the ball, players and score from
    // inputs. Replay reuses the live joint poses at the same court times.
    function control(action: Control) {
      if (replay) return
      controls.push({ at: game.clock, action })
      apply(game, action)
    }
    function selectPlay() {
      const next = (call.value || null) as PlayCall | null
      if (next !== game.next) control(next)
    }
    function replayStep(r: Replay) {
      while (controls[r.cursor]?.at <= r.game.clock) apply(r.game, controls[r.cursor++].action)
      r.game.step()
    }
    function toggleReplay() {
      if (!shot) return
      cancelAnimationFrame(frame)
      if (replay) {
        replay = undefined
        running = false
      } else {
        replay = { game: new HalfCourt(seed), cursor: 0, lag: 0, end: shot.end }
        const steps = Math.round(shot.start / dt)
        for (let i = 0; i < steps; i++) replayStep(replay)
        running = true
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
      paint(true)
    }
    function advance(elapsed: number) {
      accumulator += elapsed * (input('slow').checked ? 0.5 : 1)
      while (tickDue(accumulator)) {
        const prev = game.phase
        const before = game.clock
        accumulator = Math.max(0, accumulator - dt)
        if (!tickDue(accumulator)) live.remember(game)
        motion.step()
        if (prev === 'check' && game.phase === 'swing') {
          possessionStart = game.clock
          call.value = ''
        }
        if (prev === 'rebound' && game.phase === 'drive') possessionStart = Math.max(0, game.clock - 0.65)
        if (prev === 'flight' && game.phase !== 'flight') {
          shot = { start: possessionStart, end: game.clock }
          motion.discardBefore(shot.start)
        }
        // Keep the immediate landing and rebound, without following the next possession.
        else if (game.phase === 'rebound' && shot?.end === before && game.time <= 1) shot.end = game.clock
        if (prev === 'clear' && game.phase === 'check' && input('local').checked) {
          running = false
          wait = true
          break
        }
        if (game.phase === 'final') {
          running = false
          break
        }
      }
    }
    function tick(now: number) {
      if (!running) return
      const elapsed = Math.max(0, Math.min(0.18, (now - last) / 1000))
      last = now
      if (replay) {
        replay.lag += elapsed * 0.5
        while (tickDue(replay.lag)) {
          if (replay.game.clock >= replay.end || replay.game.phase === 'final') return toggleReplay()
          replay.lag = Math.max(0, replay.lag - dt)
          if (!tickDue(replay.lag)) review.remember(replay.game)
          replayStep(replay)
        }
      } else advance(elapsed)
      paint()
      if (running) frame = requestAnimationFrame(tick)
    }
    function fresh() {
      cancelAnimationFrame(frame)
      running = false
      wait = true
      seed = Math.floor(Math.random() * 4294967296)
      game = new HalfCourt(seed)
      motion = new CourtMotion(game, manifest.renderedBodies)
      controls.length = 0
      replay = shot = undefined
      possessionStart = 0
      accumulator = 0
      paint(true)
    }
    function toggle() {
      if (!replay && game.phase === 'final') fresh()
      cancelAnimationFrame(frame)
      running = !running
      if (!replay) wait = false
      if (running) {
        if (!replay && game.phase === 'check') selectPlay()
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
      paint()
    }
    release.onclick = () => control('release')
    replayButton.onclick = toggleReplay
    play.onclick = toggle
    reset.onclick = fresh
    call.onchange = selectPlay
    input('slow').onchange = input('trace').onchange = input('local').onchange = () => paint()
    for (const btn of cameraButtons)
      btn.onclick = () => {
        view.setCamera(btn.textContent as Angle)
        paint(true)
      }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && running) toggle()
    })
    document.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat || e.defaultPrevented) return
      if (
        e.target !== play &&
        e.target !== release &&
        e.target instanceof Element &&
        e.target.closest('input, select, button, textarea, [contenteditable]')
      )
        return
      if (!release.hidden) {
        e.preventDefault()
        control('release')
      } else if (document.activeElement === canvas) {
        e.preventDefault()
        toggle()
      }
    })
    play.disabled = reset.disabled = false
    mountCoach('arena', {
      running: () => running,
      reviewing: () => !!replay,
      call(command) {
        if (command.sport !== 'arena') throw Error('Choose a basketball play.')
        if (game.phase === 'final') fresh()
        call.value = command.play
        selectPlay()
        return command.play + (game.phase === 'check' ? ' called.' : ' on the next possession.')
      },
    })
    paint(true)
  } catch (error) {
    status.dataset.state = 'error'
    status.textContent = error instanceof Error ? error.message : 'Court unavailable.'
  }
}
