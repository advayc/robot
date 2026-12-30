// Browser entry for the offline camera. All motion, including recovery after
// each point, is produced by stepping the same games as the interactive courts.
import { MathUtils, Vector3 } from 'three'
import { loadG1Visual, playerLinks } from '../src/arena/humanoid/gym'
import { createView } from '../src/arena/match/view'
import { Court } from '../src/arena/table-tennis/court'
import { closeGrip } from '../src/arena/table-tennis/singles'
import { Match } from '../src/arena/table-tennis/match'
import { dt as tableStep } from '../src/arena/table-tennis/flight'
import { createGame as baseball } from '../src/arena/baseball'
import { createGame as volleyball } from '../src/arena/volleyball'
import { createGame as dodgeball } from '../src/arena/dodgeball'
import { createGame as penalties } from '../src/arena/penalties'

const canvas = document.querySelector('canvas')
const games = { 'table-tennis': (seed) => new Match(1, seed), volleyball, dodgeball, penalties, baseball }
const seeds = { 'table-tennis': 30, volleyball: 20, dodgeball: 147, penalties: 1, baseball: 1 }
const fps = 60
const vector = (p) => new Vector3(p.x, p.y, p.z)
const point = (p, dx, dy, z) => [p.x + dx, p.y + dy, z]
const shot = (name, from, to, speed, fov, eye, aim, endEye = eye, endAim = aim) => ({
  name,
  from,
  to,
  speed,
  fov,
  eye,
  aim,
  endEye,
  endAim,
})

async function asset(part) {
  const [bytes, manifest] = await Promise.all([
    fetch('/embodiments/' + part + '.glb').then((r) => r.arrayBuffer()),
    fetch('/embodiments/' + part + '.json').then((r) => r.json()),
  ])
  return { visual: await loadG1Visual(new Uint8Array(bytes), manifest, part), manifest }
}

async function createCourt() {
  const [body, hands] = await Promise.all([asset('g1'), asset('g1-hands')])
  const parts = playerLinks(body.visual, body.manifest)
  closeGrip(parts, hands.visual)
  const view = new Court(canvas, parts)
  return (game) => view.render(game.rally, false)
}

// Scout contacts first. Times in the edit refer to these events, so the
// camera stays with the play if a controller changes its approach timing.
function scout(sport, seed, hz) {
  const game = games[sport](seed)
  const events = [],
    path = []
  let last = '',
    end = 16
  for (let tick = 0; tick <= Math.ceil(end * hz); tick++) {
    const t = tick / hz
    const ball = vector(game.rally?.ball ?? game.ball)
    path.push(ball)
    const rally = game.rally
    const phase = rally ? (rally.ref.result?.call ?? rally.label) : game.phase
    const key = rally ? rally.ref.hits + phase : phase
    if (key !== last) {
      events.push({ t, phase, ball, detail: rally ? rally.ref.hits : game.detail })
      last = key
      if (rally?.ref.result || phase === 'Point') end = Math.min(end, t + 0.65)
    }
    game.step()
  }
  return { events, path }
}

function tableEdit(events) {
  const hits = events.filter((e) => /^(Serve|Forehand |Backhand )/.test(e.phase))
  const finish = events.at(-1).t
  if (hits.length < 12 || finish < 7.1 || finish > 11.5) return
  const serve = hits[0]
  const attacks = hits.slice(7, -2).filter((e) => e.phase.endsWith('drive'))
  const drive = attacks.find((e) => e.phase === 'Forehand drive') ?? attacks[0] ?? hits.at(-4)
  const side = Math.sign(serve.ball.x)
  const d = Math.sign(drive.ball.x)
  const change = hits[Math.floor(hits.indexOf(drive) * 0.55)].t + 0.23
  return [
    shot(
      'toss and serve',
      serve.t - 0.55,
      serve.t + 0.21,
      0.5,
      35,
      [-0.28 * side, -2.45, 1.38],
      [1.64 * side, 0, 0.92],
      [-0.54 * side, -2.22, 1.46],
      [1.46 * side, 0, 0.93],
    ),
    shot(
      'exchange',
      serve.t + 0.21,
      change,
      1,
      36,
      [-1.3, -4.88, 2.39],
      [0, 0, 0.89],
      [-0.47, -4.75, 2.05],
    ),
    shot(
      'crosscourt',
      change,
      drive.t - 0.27,
      1,
      40,
      [3.98, -2.93, 3.56],
      [0.57, 0, 0.74],
      [3.44, -3.32, 3.29],
    ),
    shot(
      drive.phase,
      drive.t - 0.27,
      drive.t + 0.21,
      0.375,
      36,
      [-0.12 * d, -2.97, 1.72],
      [1.55 * d, drive.ball.y * 0.55, 1.02],
      [-0.44 * d, -2.83, 1.58],
      [1.4 * d, drive.ball.y * 0.55, 1.04],
    ),
    shot(
      'finish',
      drive.t + 0.21,
      finish + 0.21,
      1,
      37,
      [1.05, -4.95, 1.83],
      [0, 0, 0.9],
      [-0.1, -4.87, 1.5],
    ),
  ]
}

function volleyEdit(events) {
  const serve = events.find((e) => e.phase === 'Jump serve')
  const spikes = events.filter((e) => e.phase === 'Spike')
  const finish = events.find((e) => e.phase === 'Point')
  if (!serve || spikes.length !== 3 || !finish || finish.t > 12.05) return
  const [first, second, third] = spikes
  const block = events.find((e) => e.phase === 'Block' && e.t > second.t && e.t < second.t + 0.4)
  if (!block) return
  const s = Math.sign(serve.ball.x)
  const y = second.ball.y
  return [
    shot(
      'jump serve',
      serve.t - 0.89,
      serve.t + 0.14,
      0.5,
      35,
      point(serve.ball, s * 3.27, -4.77, 1.51),
      point(serve.ball, 0, 0, 1.45),
      point(serve.ball, s * 2.42, -4.91, 1.72),
      point(serve.ball, -s * 0.55, 0, 1.62),
    ),
    shot(
      'receive and set',
      serve.t + 0.14,
      first.t - 0.69,
      1,
      36,
      [-4.78 * s, -11.45, 5.38],
      [0, 0, 1.52],
      [-3.35 * s, -9.3, 4.12],
      [-1.83 * s, 0, 1.79],
    ),
    shot(
      'attack and dig',
      first.t - 0.69,
      second.t - 0.68,
      1,
      37,
      [4.38 * s, -8.41, 3.13],
      [1.35 * s, -0.5, 1.72],
      [3.18 * s, -7.84, 2.85],
      [1.6 * s, 0, 1.73],
    ),
    shot(
      'block',
      second.t - 0.68,
      second.t + 0.77,
      0.5,
      39,
      [5.41 * s, -4.43, 2.57],
      [0.21 * s, y, 1.93],
      [5.31 * s, -4.38, 2.66],
      [0.79 * s, y + 0.5, 1.63],
    ),
    shot(
      'last point',
      second.t + 0.77,
      finish.t + 0.38,
      1,
      35,
      [5.53 * s, -8.03, 5.77],
      [0.54 * s, third.ball.y * 0.55, 1.68],
      [4.16 * s, -8.24, 4.61],
      [1.72 * s, third.ball.y * 0.55, 1.54],
    ),
  ]
}

function dodgeEdit(events) {
  const throws = events.filter((e) => ['Overhand', 'Sidearm', 'Skimmer'].includes(e.phase))
  const ends = events.filter((e) => ['Evaded', 'Caught', 'Hit', 'Miss'].includes(e.phase))
  const plays = ends.slice(0, 3).map((e) => e.phase)
  if (!['Caught', 'Evaded', 'Hit'].every((e) => plays.includes(e))) return
  if (ends.slice(0, 3).some((e, i) => !throws[i] || e.t - throws[i].t > 0.8)) return
  const cuts = []
  for (let i = 0; i < 3; i++) {
    const release = throws[i],
      result = ends[i]
    const p = release.ball,
      q = result.ball
    const dir = Math.sign(q.x - p.x)
    const start = Math.max(cuts.at(-1)?.to ?? 0, release.t - [2.18, 1.28, 1.55][i])
    const cut = release.t + 0.1
    const offsets = [3.0, 1.25, 1.3]
    const from = point(p, -dir * offsets[i], 0, 1.03)
    const to = point(p, -dir * 0.22, 0, 1.06)
    cuts.push(
      shot(
        release.phase,
        start,
        cut,
        i === 1 ? 0.5 : 1,
        35,
        [
          point(p, dir * 0.65, -6.34, 1.96),
          point(p, dir * 3.8, -4.33, 2.19),
          point(p, -dir * 3.83, -5.12, 2.77),
        ][i],
        from,
        [
          point(p, dir * 2.17, -4.62, 1.47),
          point(p, dir * 2.87, -3.48, 1.36),
          point(p, -dir * 2.43, -3.97, 1.21),
        ][i],
        to,
      ),
    )
    const center = p.clone().lerp(q, result.phase === 'Caught' ? 0.77 : 0.65)
    cuts.push(
      shot(
        result.phase,
        cut,
        result.t + [1.46, 0.62, 0.73][i],
        i === 0 ? 1 : 0.5,
        36,
        [
          point(center, -dir * 3.74, -7.42, 4.03),
          point(center, -dir * 2.23, -4.51, 1.8),
          point(center, dir * 2.77, -7.8, 3.06),
        ][i],
        point(center, 0, 0, 1.04),
        [
          point(center, -dir * 2.43, -6.25, 2.1),
          point(center, -dir * 1.24, -3.89, 1.5),
          point(center, dir * 2.27, -6.65, 2.36),
        ][i],
        point(center, dir * 0.66, 0, 1.01),
      ),
    )
  }
  return cuts
}

function penaltyEdit(events) {
  const kicks = events.filter((e) => e.phase === 'Strike')
  const ends = events.filter((e) =>
    ['Goal', 'Saved', 'Wide', 'Post', 'Over', 'Miss', 'Crossbar'].includes(e.phase),
  )
  if (ends[0]?.phase !== 'Saved' || ends[1]?.phase !== 'Goal') return
  const [a, b] = kicks
  const save = events.find((e) => e.phase === 'Parry') ?? ends[0]
  const goal = ends[1]
  const sign = Math.sign(save.ball.y)
  return [
    shot(
      'run-up',
      a.t - 1.49,
      a.t + 0.21,
      1,
      34,
      [-21.25, -2.34, 2.26],
      [-9.8, 1.48, 0.86],
      [-17.25, -2.72, 2.26],
      [-6.49, 0.28, 0.85],
    ),
    shot(
      'parry',
      a.t + 0.21,
      a.t + 1.05,
      0.5,
      31,
      [-11.48, sign * 1.04, 1.6],
      [-1.66, save.ball.y * 0.46, 0.92],
      [-7.52, sign * 2.26, 1.42],
      [-1.16, save.ball.y * 1.49, 0.83],
    ),
    shot(
      'plant and strike',
      b.t - 1.15,
      b.t + 0.085,
      0.5,
      34,
      [-10.53, -5.05, 1.44],
      [-12.45, 0.25, 0.94],
      [-9.62, -4.19, 0.81],
      [-11.06, 0.14, 0.85],
    ),
    shot(
      'net',
      b.t + 0.085,
      b.t + 1.34,
      0.5,
      33,
      [-13.67, Math.sign(goal.ball.y) * 2.87, 1.41],
      [-0.82, goal.ball.y * 0.2, 0.95],
      [-6.86, Math.sign(goal.ball.y) * 1.78, 1.59],
      [0.16, goal.ball.y * 0.53, 1.03],
    ),
  ]
}

function baseballEdit(events) {
  const deliveries = events.filter((e) => ['Fastball', 'Changeup'].includes(e.phase))
  const hits = events.filter((e) => e.phase === 'Fair hit')
  if (deliveries.length < 3 || hits.length !== 3 || deliveries[2].phase !== 'Changeup') return
  const [first, second, third] = deliveries
  const [a, b, c] = hits
  return [
    shot(
      'windup',
      first.t - 1.34,
      first.t + 0.075,
      0.5,
      35,
      [-14.25, -4.43, 1.96],
      [-18.02, 0, 1.16],
      [-16.7, -4.5, 1.33],
      [-17.13, 0, 1.19],
    ),
    shot(
      'barrel',
      first.t + 0.075,
      a.t + 0.43,
      0.5,
      36,
      [4.18, 1.45, 1.78],
      [-0.61, -0.41, 1.22],
      [3.91, 2.22, 1.25],
      [-0.56, -0.47, 1.17],
    ),
    shot(
      'over the shoulder',
      second.t - 0.91,
      second.t + 0.44,
      1,
      32,
      [-23.23, -1.91, 2.24],
      [-17.65, 0.31, 1.11],
      [-21.36, -1.57, 1.95],
      [-15.68, 0.37, 1.15],
    ),
    shot(
      'opposite field',
      second.t + 0.44,
      b.t + 0.32,
      0.5,
      34,
      [3.32, -3.71, 2.04],
      [-0.52, -0.46, 1.09],
      [3.47, -3.17, 1.87],
      [-0.41, -0.32, 1.11],
    ),
    shot(
      'changeup',
      third.t - 0.83,
      third.t + 0.025,
      0.5,
      35,
      [-14.91, -3.45, 1.73],
      [-17.83, 0, 1.12],
      [-15.74, -3.98, 1.04],
      [-17.43, 0, 1.07],
    ),
    shot(
      'drive',
      third.t + 0.025,
      c.t + 0.66,
      0.5,
      35,
      [4.38, 0.62, 2.81],
      [-0.68, -0.56, 1.11],
      [3.91, 2.96, 1.43],
      [-1.15, -0.61, 1.11],
    ),
  ]
}

const edits = {
  baseball: baseballEdit,
  'table-tennis': tableEdit,
  volleyball: volleyEdit,
  dodgeball: dodgeEdit,
  penalties: penaltyEdit,
}
function select(sport, hz) {
  for (const seed of new Set([seeds[sport], ...Array.from({ length: 128 }, (_, i) => i + 1)])) {
    const { events, path } = scout(sport, seed, hz)
    const shots = edits[sport](events)
    if (!shots) continue
    return { shots, seed, events, path }
  }
  throw Error('No matching play for ' + sport + ' in the seed bank. Review the current game events.')
}

function compose(lens, cut, u) {
  const f = u * (2 - u)
  lens.position.fromArray(cut.eye).lerp(new Vector3(...cut.endEye), f)
  lens.lookAt(new Vector3(...cut.aim).lerp(new Vector3(...cut.endAim), f))
  lens.updateMatrixWorld()
}

// Fit the entire flight before rolling. A fixed lens per cut avoids zoom
// pumping at every bounce. A discontinuity inside a cut is a failed take.
function plan(shots, events, path, hz, lens) {
  const frames = [],
    board = []
  for (const cut of shots) {
    const stride = (hz * cut.speed) / fps
    const first = Math.round(cut.from * hz)
    const start = frames.length
    const count = Math.ceil((Math.round(cut.to * hz) - first) / stride)
    if (!Number.isInteger(stride) || count < 2 || first <= (frames.at(-1)?.tick ?? -1))
      throw Error('Invalid edit at ' + cut.name)
    let tan = Math.tan(MathUtils.degToRad(cut.fov / 2))
    for (let j = 0; j < count; j++) {
      const tick = first + j * stride
      const u = j / (count - 1)
      const ball = path[tick]
      if (!ball || (j > 0 && ball.distanceTo(path[tick - stride]) > 0.85))
        throw Error('Reset in ' + cut.name)
      compose(lens, cut, u)
      const p = ball.clone().applyMatrix4(lens.matrixWorldInverse)
      if (p.z >= -lens.near) throw Error('Ball behind camera in ' + cut.name)
      tan = Math.max(tan, Math.max(Math.abs(p.x) / lens.aspect, Math.abs(p.y)) / (-p.z * 0.88))
      frames.push({ tick, cut, u })
    }
    const fov = MathUtils.radToDeg(2 * Math.atan(tan))
    if (!Number.isFinite(fov) || fov > 70)
      throw Error('Unusable field of view in ' + cut.name + ' ' + fov)
    Object.assign(cut, { start, count, fov })
    const samples = new Set([0, count - 1])
    for (const e of events) {
      const j = Math.round((e.t * hz - first) / stride)
      if (j < 0 || j >= count) continue
      e.frame = start + j
      if (!['Approach', 'Recovery', 'Shot', 'Dive', 'Run-up', 'Toss'].includes(e.phase)) samples.add(j)
    }
    for (const f of [0.5, 0.25, 0.75, 0.125, 0.875]) {
      if (samples.size >= 5) break
      samples.add(Math.round(f * (count - 1)))
    }
    const sorted = [...samples].sort((a, b) => a - b)
    for (let i = 0; i < 5; i++) board.push(start + sorted[Math.round((i * (sorted.length - 1)) / 4)])
  }
  if (frames.length < 8 * fps || frames.length > 15 * fps)
    throw Error('Invalid duration ' + frames.length / fps)
  return { frames, board }
}

window.setup = async (sport) => {
  const hz = sport === 'table-tennis' ? 1 / tableStep : 120
  const { shots, seed, events, path } = select(sport, hz)
  const game = games[sport](seed)
  const render = game.rally ? await createCourt() : await createView(canvas, sport, game)
  const lens = window.matchLens
  const { frames, board } = plan(shots, events, path, hz, lens)
  const gl = canvas.getContext('webgl2')
  let tick = 0
  window.take = (index) => {
    const frame = frames[index]
    while (tick < frame.tick) {
      game.step()
      tick++
    }
    if (tick !== frame.tick || !vector(game.rally?.ball ?? game.ball).equals(path[tick]))
      throw Error('Simulation diverged at frame ' + index)
    lens.fov = frame.cut.fov
    lens.updateProjectionMatrix()
    compose(lens, frame.cut, frame.u)
    render(game, false)
    if (gl.isContextLost()) throw Error('WebGL context lost at frame ' + index)
    return canvas.toDataURL('image/jpeg', 0.985).split(',')[1]
  }
  return {
    sport,
    seed,
    hz,
    fps,
    frames: frames.length,
    shots,
    board,
    events: events.filter((e) => e.t <= shots.at(-1).to),
    size: [canvas.width, canvas.height],
    samples: gl.getParameter(gl.SAMPLES),
  }
}
