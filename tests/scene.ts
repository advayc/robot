import { checkSeparation } from './contact'
import { Stage } from '../src/scene/stage'
import { loadWorld } from '../src/sim/load'
import { Client } from '../src/model/client'
import { Director } from '../src/sim/director'
import { cubeColors, type Color, type Decision } from '../src/model/types'
import { distance, direction, wrap, type Robot, type World, type Point } from '../src/sim/physics'

const client = new Client()
const stage = new Stage(document.querySelector('canvas')!)
let world: World
let driver: Director
let randomState = 0
type Located = Point & { color: Color }
const random = () => {
  randomState = (1664525 * randomState + 1013904223) >>> 0
  return randomState / 4294967296
}
function reset(seed: number) {
  const w = world
  const lanes = [-0.145, 0, 0.145]
  randomState = seed
  const locations = lanes.slice().map(() => {
    const y = lanes.splice(Math.floor(random() * lanes.length), 1)[0]
    return { x: -0.105 + 0.041 * (random() - 0.5), y: y + 0.018 * (random() - 0.5) }
  })
  w.reset(seed ? locations : undefined)
  const prior = Math.random
  try {
    Math.random = random
    stage.reset(!!seed)
  } finally {
    Math.random = prior
  }
  stage.render(performance.now())
  driver = new Director(w, client)
}
function positions(): Located[] {
  const points = stage.markers
  if (world.kind === 'arms') for (const color of cubeColors) points.push({ ...world.body(color), color })
  return points
}
async function sceneFor(kind: Robot, servos: 4 | 6 = 4) {
  const w = await loadWorld(kind, servos)
  await stage.mount(w)
  world?.dispose()
  world = w
  reset(0)
  const d = await client.predict({
    text: kind === 'arms' ? 'move red to purple' : 'go to red',
    robot: kind,
    pixels: stage.sense(),
    pose: w.pose,
  })
  const errors = d.objects.map((p) => [
    p.color,
    distance(
      p,
      positions().find((o) => p.color === o.color)!,
    ) * 1000,
    p.area,
  ])
  return {
    kind,
    errors,
    decision: d.skill,
    ref: d.references,
    position: w.pose,
    draws: stage.renderer.info.render.calls,
  }
}
async function run(prompt: string) {
  const w = world
  const actions: string[] = []
  const stops: Point[] = []
  let peak = 0,
    tilt = 0
  await driver.run(prompt, {
    camera: () => stage.sense(),
    detail: (crop) => stage.sense(crop),
    onDecision(d: Decision) {
      actions.push(d.skill + '/' + d.motor)
    },
    async play(frames) {
      for (const _ of frames) {
        w.step()
        if (w.steps % 5 === 0) checkSeparation(w)
        if (w.fallen) throw Error('Fall')
        tilt = Math.max(tilt, w.pose.tilt)
        if (w.kind === 'arms') peak = Math.max(peak, w.d.qpos[20], w.d.qpos[27], w.d.qpos[34])
      }
      stage.sync()
      stops.push(w.pose)
    },
  })
  stage.render(performance.now())
  return {
    calls: actions.length,
    actions,
    peak,
    stops,
    pose: w.pose,
    tilt,
    time: w.time,
    positions: positions(),
  }
}
async function measure(seed: number, index: number) {
  reset(seed)
  const w = world,
    pts = positions()
  const get = (color: Color) => pts.find((p) => p.color === color)!
  const sorted = pts.slice().sort((a, b) => distance(w.pose, a) - distance(w.pose, b))
  const green = get('green'),
    blue = get('blue'),
    red = get('red')
  const center = { x: (green.x + blue.x) / 2, y: (green.y + blue.y) / 2 }
  const [near, far] = [red, blue].sort((a, b) => distance(a, w.pose) - distance(b, w.pose))
  const left = pts.reduce((a, b) => (a.y > b.y ? a : b))
  const adjacent = pts.filter((p) => p !== blue).sort((a, b) => distance(a, blue) - distance(b, blue))[0]
  const blocks = [red, green, blue].sort((a, b) => a.y - b.y)
  const closest = [...blocks].sort((a, b) => distance(a, w.pose) - distance(b, w.pose))[0]
  const lastPad = pts.filter((p) => !cubeColors.includes(p.color)).sort((a, b) => b.y - a.y)[0]
  const nav = [
    ['visit the blue circle', blue],
    ['walk over to the red marker', red],
    ['go to the closest target', sorted[0]],
    ['walk to the farthest marker', sorted.at(-1)!],
    ['stand between green and blue', center],
    ['face the yellow marker', get('yellow')],
    ['walk to the closer of red and blue', near],
    ['face the farther of red and blue', far],
    ['go to the leftmost marker', left],
    [
      'if red is closer than blue, walk to yellow, otherwise walk to green',
      near === red ? get('yellow') : green,
    ],
    ['go to the marker nearest to blue', adjacent],
    ['visit every marker', blue],
  ] as const
  const manip = [
    ['move red to yellow', get('yellow'), 'red'],
    ['place blue on orange', get('orange'), 'blue'],
    ['stack red on blue', blue, 'red'],
    ['pick up green then put it on purple', get('purple'), 'green'],
    ['sort all three cubes', get('yellow'), 'red'],
    ['move green to orange then stack blue on green', get('orange'), 'blue'],
    ['build a tower of blocks', blocks[1], blocks[2].color],
    ['build a tower then sort all three cubes', get('yellow'), 'red'],
    ['move the nearest cube to orange', get('orange'), closest.color],
    ['take the leftmost cube to the rightmost pad', lastPad, blocks[0].color],
    ['stack red on blue then move red to yellow', get('yellow'), 'red'],
    ['if you see green, move green to orange, otherwise move blue to yellow', get('orange'), 'green'],
  ] as const
  const arm = w.kind === 'arms'
  const [command, goal] = arm ? manip[index] : nav[index]
  const res = await run(command)
  const source = arm ? manip[index][2] : null
  const point = source ? w.body(source) : w.pose
  const aim = !arm && (index === 5 || index === 7)
  const errMm =
    !arm && index === 11
      ? 1000 * Math.max(...pts.map((p) => Math.min(...res.stops.map((q) => distance(q, p)))))
      : distance(point, goal) * 1000
  const delta = (wrap(direction(w.pose, goal) - w.pose.yaw) * 180) / Math.PI
  const height = index === 6 ? 0.1125 : index === 2 || index === 5 ? 0.0675 : 0.0225
  let ok = aim
    ? Math.abs(delta) < 6 && Math.hypot(w.pose.x, w.pose.y) < (w.kind === 'spot' ? 0.325 : 0.062)
    : errMm < { biped: 28, quad: 50, spot: 175, arms: 22 }[w.kind]
  if (arm && source) {
    ok = ok && res.peak > 0.1 && Math.abs(w.body(source).z - height) < 0.01
    if (index === 4 || index === 7)
      ok =
        ok &&
        distance(w.body('green'), get('purple')) < 0.022 &&
        distance(w.body('blue'), get('orange')) < 0.022 &&
        cubeColors.every((c) => Math.abs(w.body(c).z - 0.0225) < 0.01)
    if (index === 6)
      ok =
        ok &&
        Math.abs(w.body(blocks[0].color).z - 0.0675) < 0.01 &&
        blocks.every((o) => distance(w.body(o.color), goal) < 0.022)
  }
  return {
    seed,
    command,
    ok,
    calls: res.calls,
    seconds: +res.time.toFixed(3),
    ...(aim ? { errorDegrees: +delta.toFixed(2) } : { missMm: +errMm.toFixed(2) }),
  }
}
Object.assign(window, { stage, sceneFor, run, measure })
