import '../humanoid/gym.css'
import '../../site/shell'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { HumanoidGym, loadG1Visual, type G1Visual, type GymCamera } from '../humanoid/gym'
import { HumanoidBadmintonWorld } from './world'
import { verifyBadmintonContract, type ReturnContract } from './contract'
const serve = () => document.getElementById('gym-serve') as HTMLSelectElement

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const btn = (id: string) => el<HTMLButtonElement>('gym-' + id)
const checkbox = (id: string) => el<HTMLInputElement>('gym-' + id)
const cmd = el<HTMLInputElement>('gym-command')
let world: HumanoidBadmintonWorld | undefined, gym: HumanoidGym | undefined
let contract: ReturnContract | undefined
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
  btn('shoot').disabled = !ready || running
  btn('pause').disabled = !ready || !running
  btn('pause').textContent = paused ? 'Resume' : 'Pause'
  btn('reset').disabled = !ready
  serve().disabled = !ready || running
  cmd.disabled = btn('command-run').disabled = !ready
}
function score() {
  el('gym-makes').textContent = String(makes)
  el('gym-shots').textContent = String(shots)
  el('gym-points').textContent = String(makes)
}
function readings() {
  if (!world) return
  const r = world.result
  el('gym-time').textContent = world.time.toFixed(2) + ' s'
  el('gym-time-scale').textContent = checkbox('slow').checked ? '½× slow' : '1×'
  el('gym-contact').textContent = 'Racket · ' + (r.active ? 'Active hit' : r.hit ? 'Passive hit' : '—')
  el('gym-rim').textContent =
    'Net · ' + (r.clearance === null ? '—' : (100 * r.clearance).toFixed(1) + ' cm')
  const c = el('gym-canvas')
  c.dataset.activeContact = String(r.active)
  c.dataset.scored = String(r.score)
  c.dataset.upright = String(r.recovered)
  c.dataset.footPads = String(r.finalPads)
  el('gym-stance').textContent =
    'Stance · ' +
    (world.finished ? (r.recovered ? 'Recovered' : 'Not qualified') : running ? 'Active' : 'Ready')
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
  world.reset(contract!.serveCases[Number(serve().value)])
  gym.reset()
  readings()
  if (clear) {
    makes = shots = 0
    score()
  }
  status('ready', 'Ready · incoming serve')
  buttons()
}
function shoot() {
  if (!world || !gym || running) throw new Error('Finish or reset the current return.')
  world.reset(contract!.serveCases[Number(serve().value)])
  gym.reset()
  readings()
  running = true
  paused = recorded = false
  accumulator = 0
  last = performance.now()
  status('running', 'Physical return in progress')
  buttons()
}
function togglePause(want?: boolean) {
  if (!running) throw new Error('No return in progress.')
  paused = want ?? !paused
  accumulator = 0
  last = performance.now()
  status(paused ? 'paused' : 'running', paused ? 'Paused' : 'Physical return in progress')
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
checkbox('slow').addEventListener('change', readings)
document.addEventListener('visibilitychange', () => {
  last = performance.now()
  accumulator = 0
  if (document.hidden && running && !paused) togglePause(true)
})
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
    if (['return', 'return the serve', 'hit the shuttle'].includes(text)) {
      shoot()
      feedback.textContent = 'Practice return started.'
    } else if (text === 'pause' || text === 'resume') {
      togglePause(text === 'pause')
      feedback.textContent = text === 'pause' ? 'Paused.' : 'Resumed.'
    } else if (['reset', 'reset return', 'reset match', 'new match'].includes(text)) {
      reset(text === 'reset match' || text === 'new match')
      feedback.textContent = 'Practice reset.'
    } else
      throw new Error(
        'This practice controller supports return, pause, resume and reset. Walking and rallies are not qualified.',
      )
  } catch (e) {
    feedback.textContent = e instanceof Error ? e.message : String(e)
  }
})
for (const mode of ['wide', 'court', 'close', 'side', 'top'] as GymCamera[]) {
  el('gym-camera-' + mode).addEventListener('click', () => {
    gym?.setCamera(mode)
    for (const m of ['wide', 'court', 'close', 'side', 'top'])
      el('gym-camera-' + m).setAttribute('aria-pressed', String(mode === m))
  })
}
function animate(now: number) {
  const elapsed = Math.max(0, (now - last) / 1000)
  last = now
  if (world && gym && contract && running && !paused && !document.hidden)
    try {
      accumulator += elapsed * (checkbox('slow').checked ? 0.5 : 1)
      while (accumulator >= contract.timestep && !world.finished) {
        world.step()
        accumulator -= contract.timestep
        if (world.finished && !recorded) {
          recorded = true
          shots++
          const r = world.result
          if (r.score) makes++
          score()
          status(r.score ? 'made' : 'miss', r.score ? 'Legal return · +1' : 'Miss · no legal return')
          if (!r.recovered)
            el('gym-feedback').textContent =
              'The shuttle result is measured, but recovery did not pass. Reset to practice again.'
        }
      }
      if (!world.finished && world.result.score && !paused)
        status('made', 'Legal return · recovering stance')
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
      bytes('/arena/g1-badminton.xml'),
      bytes('/arena/g1-badminton.json'),
      bytes('/embodiments/g1.glb'),
      bytes('/embodiments/g1.json'),
    ])
    const manifest = JSON.parse(new TextDecoder().decode(g1)) as G1Visual
    contract = await verifyBadmintonContract(JSON.parse(new TextDecoder().decode(raw)), xml)
    const visual = await loadG1Visual(glb, manifest)
    world = new HumanoidBadmintonWorld(engine, new TextDecoder().decode(xml), contract)
    gym = new HumanoidGym(el<HTMLCanvasElement>('gym-canvas'), engine, world, visual, manifest, {
      players: [{ prefix: '', name: 'G1' }],
      ballGeom: 'shuttle_cork',
      sport: 'badminton',
      equipmentBodies: ['sports_racket', 'sports_shuttle', 'sports_net'],
      cameraTarget: [-0.7, 0, 1.2],
    })
    contract.serveCases.forEach((c, i) => {
      const opt = document.createElement('option')
      opt.value = String(i)
      opt.textContent = c.name
      serve().append(opt)
    })
    serve().addEventListener('change', () => reset())
    reset()
    requestAnimationFrame(animate)
  } catch (e) {
    world?.dispose()
    world = undefined
    error(e)
  }
}
buttons()
void init()
