import './gym.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { HumanoidGym, loadG1Visual, type G1Visual, type GymCamera } from './gym'
import { HumanoidShotWorld, verifyShotContract, type ShotContract } from './world'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const btn = (id: string) => el<HTMLButtonElement>('gym-' + id)
const checkbox = (id: string) => el<HTMLInputElement>('gym-' + id)
const cmd = el<HTMLInputElement>('gym-command')
const style = el<HTMLSelectElement>('gym-style')
let world: HumanoidShotWorld | undefined, gym: HumanoidGym | undefined
let contract: ShotContract | undefined
let running = false,
  paused = false,
  recorded = false,
  accumulator = 0,
  last = performance.now()
let makes = 0,
  shots = 0
function status(state: string, text: string) {
  const s = el('arena-status')
  s.dataset.state = state
  if (s.textContent !== text) s.textContent = text
}
function buttons() {
  const ready = !!world && !!gym
  style.disabled = !ready || running
  checkbox('trail').disabled = !ready
  for (const camera of document.querySelectorAll<HTMLButtonElement>('#contact-lab .gym-camera button'))
    camera.disabled = !ready
  btn('shoot').disabled = !ready || running
  btn('pause').disabled = !ready || !running
  btn('pause').textContent = paused ? 'Resume' : 'Pause'
  btn('reset').disabled = !ready
  cmd.disabled = btn('command-run').disabled = !ready
}
function score() {
  el('gym-makes').textContent = String(makes)
  el('gym-shots').textContent = String(shots)
  el('gym-points').textContent = String(makes * 2)
}
function readings() {
  if (!world) return
  const r = world.result
  el('gym-time').textContent = world.time.toFixed(2) + ' s'
  el('gym-time-scale').textContent = checkbox('slow').checked ? '½× slow' : '1×'
  el('gym-contact').textContent =
    'Hands · ' +
    (r.touchingLeft && r.touchingRight
      ? 'Both'
      : r.touchingLeft
        ? 'Left'
        : r.touchingRight
          ? 'Right'
          : 'Free')
  el('gym-rim').textContent =
    'Rim · ' + (r.crossing === null ? '—' : (100 * r.crossing).toFixed(1) + ' cm')
  const c = el('gym-canvas')
  c.dataset.handContact = String(r.left && r.right)
  c.dataset.scored = String(r.scored)
  c.dataset.upright = String(r.upright)
  c.dataset.footPads = String(r.finalFootPads)
  el('gym-stance').textContent =
    'Stance · ' +
    (world.finished ? (r.upright ? 'Recovered' : 'Not qualified') : running ? 'Active' : 'Ready')
}
function error(e: unknown) {
  running = paused = false
  const notice = el('gym-error')
  notice.hidden = false
  notice.textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Simulation stopped')
  buttons()
}
function reset(clear = false) {
  if (!world || !gym) return
  running = paused = recorded = false
  accumulator = 0
  el('gym-error').hidden = true
  world.reset(style.value === 'arc' ? 'arc' : 'set')
  gym.reset()
  el('gym-feedback').textContent = ''
  readings()
  if (clear) {
    makes = shots = 0
    score()
  }
  status('ready', 'Ready to shoot')
  buttons()
}
function shoot() {
  if (!world || !gym || running) throw new Error('Finish or reset the current shot.')
  world.reset(style.value === 'arc' ? 'arc' : 'set')
  gym.reset()
  el('gym-feedback').textContent = ''
  readings()
  running = true
  paused = recorded = false
  accumulator = 0
  last = performance.now()
  status('running', 'Taking the shot')
  buttons()
}
function togglePause(want?: boolean) {
  if (!running) throw new Error('No shot in progress.')
  paused = want ?? !paused
  accumulator = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Taking the shot')
  buttons()
}
function safely(fn: () => void) {
  try {
    fn()
  } catch (e) {
    error(e)
  }
}
btn('shoot').addEventListener('click', () => safely(shoot))
btn('pause').addEventListener('click', () => safely(() => togglePause()))
btn('reset').addEventListener('click', () => safely(() => reset()))
style.addEventListener('change', () => safely(() => reset()))
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) togglePause(true)
})
checkbox('slow').addEventListener('change', readings)
checkbox('trail').addEventListener('change', () => gym?.setTrail(checkbox('trail').checked))
el('gym-coach').addEventListener('submit', (ev) => {
  ev.preventDefault()
  const feedback = el('gym-feedback')
  try {
    const text = cmd.value
      .trim()
      .toLowerCase()
      .replace(/[.!?]+$/, '')
      .replace(/\s+/g, ' ')
    if (['shoot', 'shoot the ball', 'take a shot', 'set shot', 'high arc'].includes(text)) {
      if (!running && (text === 'set shot' || text === 'high arc'))
        style.value = text === 'set shot' ? 'set' : 'arc'
      shoot()
      feedback.textContent = ''
    } else if (text === 'pause' || text === 'resume') {
      togglePause(text === 'pause')
      feedback.textContent = text === 'pause' ? 'Paused.' : 'Resumed.'
    } else if (['reset', 'reset shot', 'reset match', 'new match'].includes(text)) {
      reset(text === 'reset match' || text === 'new match')
      feedback.textContent = 'Practice reset.'
    } else
      throw new Error(
        'This practice controller supports shoot, pause, resume and reset. Passing, walking and team play are not enabled.',
      )
  } catch (e) {
    feedback.textContent = e instanceof Error ? e.message : String(e)
  }
})
const cameras: GymCamera[] = ['wide', 'court', 'close', 'grip', 'side', 'top']
for (const mode of cameras) {
  el('gym-camera-' + mode).addEventListener('click', () => {
    gym?.setCamera(mode)
    for (const m of cameras) el('gym-camera-' + m).setAttribute('aria-pressed', String(mode === m))
  })
}
function animate(now: number) {
  const elapsed = Math.max(0, Math.min(0.12, (now - last) / 1000))
  last = now
  if (world && gym && contract && running && !paused)
    try {
      accumulator += elapsed * (checkbox('slow').checked ? 0.5 : 1)
      while (accumulator >= contract.timestep && !world.finished) {
        world.step()
        accumulator -= contract.timestep
        if (world.finished && !recorded) {
          recorded = true
          shots++
          const r = world.result
          if (r.scored) makes++
          score()
          status(
            r.scored ? 'made' : 'miss',
            r.scored
              ? 'Basket · +2 points'
              : r.crossing !== null
                ? 'Miss · outside rim'
                : 'Miss · no legal basket',
          )
          if (!r.upright)
            el('gym-feedback').textContent =
              'The ball result is measured, but recovery did not pass. Reset to practice again.'
        }
      }
      if (!world.finished && world.result.scored && !paused) status('made', 'Basket · recovering')
      gym.sync(true)
      readings()
      if (world.finished) {
        running = false
        buttons()
      }
    } catch (e) {
      error(e)
    }
  gym?.render(now)
  requestAnimationFrame(animate)
}
async function bytes(path: string) {
  const response = await fetch(path)
  if (!response.ok) throw new Error('Could not load ' + path + '.')
  return new Uint8Array(await response.arrayBuffer())
}
async function init() {
  try {
    const [engine, xml, raw, glb, g1] = await Promise.all([
      load({ locateFile: () => binary }),
      bytes('/arena/g1-basketball.xml'),
      bytes('/arena/g1-basketball.json'),
      bytes('/embodiments/g1.glb'),
      bytes('/embodiments/g1.json'),
    ])
    const manifest = JSON.parse(new TextDecoder().decode(g1)) as G1Visual
    contract = await verifyShotContract(JSON.parse(new TextDecoder().decode(raw)), xml)
    const visual = await loadG1Visual(glb, manifest)
    world = new HumanoidShotWorld(engine, new TextDecoder().decode(xml), contract)
    gym = new HumanoidGym(el<HTMLCanvasElement>('gym-canvas'), engine, world, visual, manifest, {
      players: [{ prefix: '', name: 'G1' }],
      ballGeom: 'sports_ball',
      hoopBody: 'sports_hoop',
      singleShot: true,
    })
    reset()
    requestAnimationFrame(animate)
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
if (new URLSearchParams(location.search).get('mode') === 'contact') {
  el('match').hidden = el('match-help').hidden = true
  el('contact-lab').hidden = el('lab-help').hidden = false
  el('match-title').textContent = 'G1 contact lab'
  buttons()
  void init()
} else {
  void import('../half-court/main').then(({ start }) => start())
}
