import * as T from 'three'
import '@fontsource-variable/manrope'
import '@fontsource-variable/public-sans'
import '@fontsource-variable/jetbrains-mono'
import { Stage } from '../src/scene/stage'
import { loadWorld } from '../src/sim/load'
import { Director } from '../src/sim/director'
import { Client } from '../src/model/client'
import { clamp, ease, type World, type Robot } from '../src/sim/physics'
import { tcp } from '../src/sim/arms'

interface Shot {
  id: string
  robot: Robot
  prompt: string
  name: string
  source: string
  caption: string[]
  seconds: number
}
const stage = new Stage(document.querySelector('canvas')!)
const model = new Client()
stage.setTrace(false)
const overlay = document.createElement('canvas'),
  ctx = overlay.getContext('2d')!
const width = 1920,
  height = 1080
overlay.width = width
overlay.height = height
let w: World
let shot: Shot
let targets: Float64Array[] = []
let goal: Float64Array
let start: number
let frameCount = 0
let frameRate = 30
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

async function prepare(info: Shot, fps: number) {
  await Promise.all([
    document.fonts.load('700 58px "Manrope Variable"'),
    document.fonts.load('500 40px "Public Sans Variable"'),
    document.fonts.load('500 24px "JetBrains Mono Variable"'),
  ])
  shot = info
  frameRate = fps
  frameCount = Math.round(shot.seconds * fps)
  targets = []
  const world = await loadWorld(shot.robot)
  await stage.mount(world)
  w?.dispose()
  w = world
  if (w.kind !== 'arms') stage.includeMarkers(w.kind === 'biped' ? ['red'] : [])
  stage.render(performance.now())
  const director = new Director(w, model)
  const decisions: { time: number; task: string; targets: string[]; action: string }[] = []
  const events: { time: number; action: string }[] = []
  const samples: number[][] = []
  const record = (label: string) => {
    if (events.at(-1)?.action !== label) events.push({ time: w.time, action: label })
    targets.push(w.ctrl.slice())
    w.step()
    if (w.fallen) throw new Error('Lost balance at ' + w.time)
    if (w.steps % 4 === 0) {
      const vs = w.d.qvel as Float64Array
      const active = w.kind === 'arms' ? vs.slice(0, 18) : vs.slice(6)
      const v = Math.hypot(...active) / Math.sqrt(active.length)
      const pose = w.pose
      const arms = w.kind === 'arms'
      const point = arms ? tcp(w, 'left') : pose
      samples.push([w.time, v, w.d.ncon, pose.x, pose.y, pose.yaw, point.z, arms ? tcp(w, 'right').z : 0])
    }
  }
  for (let i = 0; i < Math.round(0.2 / w.dt); i++) record('Set')
  start = w.time
  await director.run(info.prompt, {
    camera: () => stage.sense(),
    detail: (crop) => stage.sense(crop),
    onDecision: (d) =>
      decisions.push({ time: w.time, task: d.skill, targets: d.references, action: d.motor }),
    async play(frames) {
      for (const label of frames) record(label)
      stage.sync()
    },
  })
  for (let i = 0; i < Math.round(0.49 / w.dt); i++) record('Rest')
  goal = w.d.qpos.slice()
  const meta = {
    shot,
    start,
    fps,
    frameCount,
    duration: w.time,
    pose: w.pose,
    decisions,
    events,
    samples,
    final: Array.from(goal),
    dt: w.dt,
  }
  w.reset()
  stage.reset()
  return meta
}

/** Replay controller targets through fixed-step physics, independent of the render rate. */
function simulate(i: number) {
  const n = Math.round((i / (frameCount - 1)) * targets.length)
  if (n < w.steps) {
    w.reset()
    stage.reset()
  }
  while (w.steps < n) {
    w.ctrl.set(targets[w.steps])
    w.step()
  }
  stage.sync()
  if (i === frameCount - 1) {
    const residual = Math.max(...goal.map((x, k) => Math.abs(x - w.d.qpos[k])))
    if (residual > 1e-7) throw new Error('Non-deterministic replay. Residual ' + residual)
  }
}

function camera(i: number) {
  const f = i / (frameCount - 1),
    p = w.pose,
    t = ease(f)
  const target = new T.Vector3(p.x, p.y, 0)
  let az = 0,
    el = 0,
    dist = 1,
    offset = 0.11
  if (shot.robot === 'biped') {
    target.z = 0.122
    az = -0.325 + 0.6 * (0.68 * t + 0.32 * f)
    el = 0.255 + 0.1 * t
    dist = 0.785 - 0.038 * t
    offset = 0.125
  } else if (shot.robot === 'quad') {
    target.z = 0.062
    az = -0.82 - 0.6 * t
    el = 0.58 - 0.225 * f
    dist = 0.698 + 0.037 * t
    offset = 0.108
  } else if (shot.robot === 'spot') {
    target.z = 0.286 + 0.018 * (1 - t)
    az = 1.27 - 0.72 * t
    el = 0.26 + 0.092 * t
    dist = 2.41 - 0.19 * t
    offset = 0.11
  } else {
    const focus = ease(clamp((f - 0.38) / 0.27, 0, 1)),
      back = ease(clamp((f - 0.82) / 0.17, 0, 1))
    const detail = focus * (1 - back)
    target.set(lerp(-0.138, 0.044, detail), lerp(0, 0.004, detail), lerp(0.337, 0.122, detail))
    dist = lerp(2.69, 1.22, detail)
    az = -0.264 + 0.55 * f + 0.28 * detail
    el = 0.49 + 0.085 * t + 0.062 * detail
    offset = 0.104 - 0.022 * detail
  }
  target.addScaledVector(new T.Vector3(-Math.sin(az), Math.cos(az), 0), -dist * offset)
  stage.controls.target.copy(target)
  stage.camera.position
    .set(Math.cos(az) * Math.cos(el), Math.sin(az) * Math.cos(el), Math.sin(el))
    .multiplyScalar(dist)
    .add(target)
  stage.camera.lookAt(target)
  stage.camera.updateMatrixWorld()
  stage.dirty = true
  stage.render((i * 1000) / frameRate)
}

function title(i: number) {
  const ratio = i / (frameCount - 1)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#1a222a'
  ctx.font = '800 49px "Manrope Variable"'
  ctx.letterSpacing = '-1.8px'
  ctx.fillText('robot', 83, 104)
  ctx.letterSpacing = '0px'
  ctx.font = '500 23px "JetBrains Mono Variable"'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#202933'
  ctx.font = '760 78px "Manrope Variable"'
  ctx.letterSpacing = '-2.8px'
  ctx.fillText(shot.name, 80, 470)
  ctx.letterSpacing = '0px'
  ctx.font = '510 30px "Public Sans Variable"'
  ctx.fillStyle = '#435463'
  ctx.fillText(shot.source, 84, 524)
  ctx.fillStyle = '#d83612'
  ctx.fillRect(84, 588, 74, 6)
  ctx.fillStyle = '#1b2530'
  ctx.font = '530 42px "Public Sans Variable"'
  ctx.letterSpacing = '-.72px'
  for (const [j, text] of shot.caption.entries()) ctx.fillText(text, 82, 672 + j * 56)
  ctx.letterSpacing = '0px'
  ctx.font = '500 22px "JetBrains Mono Variable"'
  ctx.fillStyle = '#435463'
  ctx.fillText(
    'MuJoCo   /   ' +
      ((targets.length * w.dt) / shot.seconds).toFixed(2) +
      '×   /   ' +
      (targets.length * w.dt * ratio).toFixed(2) +
      ' s',
    84,
    1006,
  )
  ctx.fillStyle = '#abb6be'
  ctx.fillRect(84, 1030, 1752, 3)
  ctx.fillStyle = '#d83612'
  ctx.fillRect(84, 1030, 1752 * ratio, 3)
}
const composite = document.createElement('canvas')
function capture(i: number, mode: 'clean' | 'composite' | 'titles' = 'clean') {
  if (mode !== 'titles') {
    simulate(i)
    camera(i)
  }
  if (mode !== 'clean') title(i)
  if (mode === 'titles') return overlay.toDataURL('image/png').split(',')[1]
  const canvas = stage.renderer.domElement
  const out = mode === 'clean' ? canvas : composite
  if (mode === 'composite') {
    composite.width = canvas.width
    composite.height = canvas.height
    const c = composite.getContext('2d')!
    c.drawImage(canvas, 0, 0)
    c.drawImage(overlay, 0, 0, canvas.width, canvas.height)
  }
  return out.toDataURL('image/jpeg', 0.975).split(',')[1]
}
Object.assign(window, { prepare, capture })
