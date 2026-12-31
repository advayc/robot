import './gym.css'
import '../../site/shell'
import '../coach'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { HumanoidGym, loadG1Visual, type G1Visual, type GymCamera } from './gym'
import { HumanoidShotWorld, verifyShotContract, type ShotStyle } from './world'
import { makeTrainedWorld } from './trained'

const query = new URLSearchParams(location.search)
const mode = query.get('mode')
const lab = mode === 'contact'
const longRange = query.get('range') === 'long'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const btn = (id: string) => el<HTMLButtonElement>('gym-' + id)
const checkbox = (id: string) => el<HTMLInputElement>('gym-' + id)
const cmd = el<HTMLInputElement>('gym-command')
const style = el<HTMLSelectElement>('gym-style')
const range = el<HTMLSelectElement>('gym-range')
const shotStyle = (): ShotStyle => (lab ? (style.value === 'arc' ? 'arc' : 'set') : 'trained')
let world: HumanoidShotWorld | undefined, gym: HumanoidGym | undefined
let running = false,
  paused = false,
  replaying = false,
  counted = false,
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
  range.disabled = !ready || running
  style.disabled = !ready || running
  checkbox('slow').disabled = !ready || (running && replaying)
  checkbox('trail').disabled = !ready
  for (const camera of document.querySelectorAll<HTMLButtonElement>('#contact-lab .gym-camera button'))
    camera.disabled = !ready
  btn('shoot').disabled = !ready || running
  btn('replay').disabled = !ready || running || !world?.finished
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
  el('gym-time-scale').textContent = replaying || checkbox('slow').checked ? '½× slow' : '1×'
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
    (lab ? 'Rim · ' : 'Offset · ') + (r.crossing === null ? '—' : (100 * r.crossing).toFixed(1) + ' cm')
  const c = el('gym-canvas')
  c.dataset.actualSolverTime = String(world.time)
  c.dataset.peakHeight = String(r.maxBallHeight)
  c.dataset.handContact = String(r.left && r.right)
  c.dataset.scored = String(r.scored)
  c.dataset.finished = String(world.finished)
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
  running = paused = replaying = false
  accumulator = 0
  el('gym-error').hidden = true
  world.reset(shotStyle())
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
function shoot(replay = false) {
  if (!world || !gym || running) throw new Error('Finish or reset the current shot.')
  world.reset(shotStyle())
  gym.reset()
  el('gym-feedback').textContent = ''
  running = true
  paused = false
  replaying = replay
  counted = false
  readings()
  accumulator = 0
  last = performance.now()
  status('running', replaying ? 'Slow replay' : 'Taking the shot')
  buttons()
}
function togglePause(want?: boolean) {
  if (!running) throw new Error('No shot in progress.')
  paused = want ?? !paused
  accumulator = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : replaying ? 'Slow replay' : 'Taking the shot')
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
btn('replay').addEventListener('click', () => safely(() => shoot(true)))
btn('pause').addEventListener('click', () => safely(() => togglePause()))
btn('reset').addEventListener('click', () => safely(() => reset()))
style.addEventListener('change', () => safely(() => reset()))
range.addEventListener('change', () => {
  location.assign(range.value === 'long' ? '/arena?range=long' : '/arena?mode=shot')
})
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
const cameras: GymCamera[] = lab
  ? ['wide', 'court', 'close', 'grip', 'side', 'top']
  : ['court', 'follow', 'close', 'grip', 'rim']
for (const camera of cameras) {
  el('gym-camera-' + camera).addEventListener('click', () => {
    gym?.setCamera(camera)
    for (const m of cameras) el('gym-camera-' + m).setAttribute('aria-pressed', String(camera === m))
  })
}
function animate(now: number) {
  const elapsed = Math.max(0, Math.min(0.12, (now - last) / 1000))
  last = now
  if (world && gym && running && !paused)
    try {
      const dt = world.m.opt.timestep
      accumulator += elapsed * (replaying || checkbox('slow').checked ? 0.5 : 1)
      while (accumulator >= dt && !world.finished) {
        world.step()
        accumulator -= dt
        if (!lab) gym.sampleFlight()
      }
      const result = world.result
      if (!replaying && !counted && (world.finished || (!lab && result.scored))) {
        counted = true
        shots++
        if (result.scored) makes++
        score()
      }
      if (!replaying && result.scored) {
        status('made', lab && !world.finished ? 'Basket · recovering' : 'Basket · +2')
      }
      if (world.finished) {
        running = false
        if (replaying) status('finished', 'Replay complete')
        else if (!result.scored)
          status('miss', result.crossing !== null ? 'Miss · outside rim' : 'Missed shot')
        if (!result.upright) el('gym-feedback').textContent = 'The G1 did not recover its stance.'
        buttons()
      }
      gym.sync(lab)
      readings()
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
      bytes(lab ? '/arena/g1-basketball.xml' : '/arena/g1-basketball-dribble.xml'),
      lab ? bytes('/arena/g1-basketball.json') : null,
      bytes('/embodiments/g1.glb'),
      bytes('/embodiments/g1.json'),
    ])
    const manifest = JSON.parse(new TextDecoder().decode(g1)) as G1Visual
    const visual = await loadG1Visual(glb, manifest)
    world = raw
      ? new HumanoidShotWorld(
          engine,
          new TextDecoder().decode(xml),
          await verifyShotContract(JSON.parse(new TextDecoder().decode(raw)), xml),
        )
      : await makeTrainedWorld(engine, xml, longRange ? 'long' : undefined)
    const canvas = el<HTMLCanvasElement>('gym-canvas')
    canvas.dataset.controller = lab ? 'contact' : 'trained'
    gym = new HumanoidGym(canvas, engine, world, visual, manifest, {
      players: [{ prefix: '', name: 'G1' }],
      ballGeom: 'sports_ball',
      hoopBody: 'sports_hoop',
      singleShot: true,
      trackShot: !lab,
    })
    reset()
    requestAnimationFrame(animate)
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
if (!lab && mode !== 'shot' && !query.has('range')) {
  void import('../half-court/main').then(({ start }) => start())
} else {
  el('match').hidden = el('match-help').hidden = true
  el('main').classList.add('practice-lab')
  el('contact-lab').hidden = el('shot-help').hidden = false
  el('lab-modes').hidden = false
  el('game-link').removeAttribute('aria-current')
  el('shot-link').setAttribute('aria-current', 'page')
  if (lab) {
    el('match-title').textContent = 'G1 contact lab'
    el('shot-link').removeAttribute('aria-current')
    el('shot-help').hidden = btn('replay').hidden = range.hidden = true
    el('lab-help').hidden = style.hidden = el('gym-coach').hidden = false
    btn('camera-follow').hidden = btn('camera-rim').hidden = true
    btn('camera-wide').hidden = btn('camera-side').hidden = btn('camera-top').hidden = false
  }
  range.value = longRange ? 'long' : 'short'
  buttons()
  void init()
}
