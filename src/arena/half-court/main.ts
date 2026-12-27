import { loadG1Visual, type G1Visual } from '../humanoid/gym'
import { HalfCourt, dt, type Play } from './game'
import { CourtView, type Angle } from './view'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const status = el('match-state')
const play = el<HTMLButtonElement>('play'),
  reset = el<HTMLButtonElement>('new-game')
const call = el<HTMLSelectElement>('play-call')
const canvas = el<HTMLCanvasElement>('court')
const release = el<HTMLButtonElement>('release')
const teams = ['Blue', 'Coral']
export async function start() {
  try {
    const [bytes, manifest] = await Promise.all([
      fetch('/embodiments/g1.glb').then((r) => r.arrayBuffer()),
      fetch('/embodiments/g1.json').then((r) => r.json() as Promise<G1Visual>),
    ])
    const visual = await loadG1Visual(new Uint8Array(bytes), manifest)
    let game = new HalfCourt(),
      running = false,
      last = 0,
      accumulator = 0,
      wait = true,
      frame = 0
    const view = new CourtView(canvas, visual, manifest, game)
    canvas.dataset.controller = 'trained-3v3'
    canvas.dataset.physicsHz = String(1 / dt)
    const cameraButtons = document.querySelectorAll<HTMLButtonElement>('#match .gym-camera button')
    function paint(snap = false) {
      release.hidden = !input('local').checked || !running || !game.canRelease
      release.style.setProperty(
        '--aim',
        (game.timing === null ? game.meter : game.timing + 0.81) * 100 + '%',
      )
      view.render(game, input('trace').checked, snap)
      canvas.dataset.phase = game.phase
      canvas.dataset.play = game.play
      canvas.dataset.blocked = String(game.blocked)
      canvas.dataset.releaseHeight = game.release.z.toFixed(3)
      canvas.dataset.team = String(game.team)
      canvas.dataset.time = game.clock.toFixed(3)
      el('blue-score').textContent = String(game.score[0])
      el('coral-score').textContent = String(game.score[1])
      const final = game.phase === 'final'
      const team = teams[game.team]
      const choosing = game.phase === 'clear' || game.phase === 'check'
      const message = final
        ? team + ' wins'
        : !running && !wait
          ? 'Paused'
          : choosing
            ? team + (input('local').checked ? ' · Call a play' : ' · Possession')
            : game.points
              ? team + ' +' + game.points
              : team + ' · ' + game.play
      if (status.textContent !== message) status.textContent = message
      const info =
        game.phase === 'rebound'
          ? 'Rebound'
          : game.phase === 'clear'
            ? 'Clear the ball'
            : game.phase === 'swing'
              ? 'Wing pass'
              : game.phase === 'gather'
                ? 'Gather'
                : game.phase === 'flight'
                  ? game.blocked
                    ? 'Blocked'
                    : 'Release'
                  : game.phase === 'drive'
                    ? 'Drive'
                    : 'First to 11'
      el('play-readout').textContent = info + ' · ' + (input('slow').checked ? '½×' : '1×')
      const label = running ? 'Pause' : final ? 'Replay' : wait ? 'Play' : 'Resume'
      if (play.textContent !== label) play.textContent = label
      status.dataset.state = final ? 'finished' : running ? 'running' : wait ? 'ready' : 'paused'
    }
    function tick(now: number) {
      if (!running) return
      accumulator += Math.min(0.18, (now - last) / 1000) * (input('slow').checked ? 0.5 : 1)
      last = now
      while (accumulator >= dt) {
        const prev = game.phase
        game.step()
        if (prev === 'check' && game.phase === 'swing') call.value = ''
        accumulator -= dt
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
      paint()
      if (running) frame = requestAnimationFrame(tick)
    }
    function fresh() {
      cancelAnimationFrame(frame)
      running = false
      wait = true
      game = new HalfCourt(Math.floor(Math.random() * 4294967296))
      accumulator = 0
      paint(true)
    }
    function toggle() {
      if (game.phase === 'final') fresh()
      cancelAnimationFrame(frame)
      running = !running
      wait = false
      if (running) {
        if (game.phase === 'check') game.next = (call.value || null) as Play | null
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
      paint()
    }
    release.onclick = () => game.releaseShot()
    play.onclick = toggle
    reset.onclick = fresh
    call.onchange = () => {
      game.next = (call.value || null) as Play | null
    }
    input('slow').onchange = input('trace').onchange = input('local').onchange = () => paint()
    for (const btn of cameraButtons)
      btn.onclick = () => {
        view.setCamera(btn.textContent as Angle)
        for (const b of cameraButtons) b.setAttribute('aria-pressed', String(btn === b))
        paint(true)
      }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && running) toggle()
    })
    document.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat) return
      if (!release.hidden) {
        e.preventDefault()
        game.releaseShot()
      } else if (document.activeElement === canvas) {
        e.preventDefault()
        toggle()
      }
    })
    play.disabled = reset.disabled = false
    paint(true)
  } catch (error) {
    status.dataset.state = 'error'
    status.textContent = error instanceof Error ? error.message : 'Court unavailable.'
  }
}
