// node --import tsx scripts/measure-athlete.ts [new-report.json]
// Full seeded matches. Diagnostics go to stderr, JSON goes to stdout unless a path is given.
import { readFileSync, writeFileSync } from 'node:fs'
import { Group, Line3, Mesh, Quaternion, Vector3 as V } from 'three'
import { Dodgeball } from '../src/arena/dodgeball'
import { loadG1Visual, playerLinks } from '../src/arena/humanoid/gym'
import { MatchAthlete } from '../src/arena/match/athlete'
import type { AthletePose, Point } from '../src/arena/match/contract'
import { Playback } from '../src/arena/match/playback'
import { Shootout } from '../src/arena/penalties'
import { poseStriker } from '../src/arena/table-tennis/court'
import { Match } from '../src/arena/table-tennis/match'
import { PointPlayback, type PointPose } from '../src/arena/table-tennis/playback'
import { Volleyball } from '../src/arena/volleyball'

const manifest = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8'))
const parts = playerLinks(
  await loadG1Visual(readFileSync('public/embodiments/g1.glb'), manifest),
  manifest,
)
const sides = ['left', 'right'] as const
type Side = (typeof sides)[number]
type Striker = PointPose['players'][number]
const point = (p: Point) => new V(p.x, p.y, p.z)
const horizontal = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y)

function athletes(players: AthletePose[]) {
  // The canvas is only used to paint jerseys. All geometry and joint transforms are real.
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const context: object = new Proxy({}, { get: () => () => context })
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { createElement: () => ({ getContext: () => context }) },
    })
    return players.map((p, i) => new MatchAthlete(parts, p.team, i + 1))
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

// Decode the GLB once. Project every boot vertex onto world Z for tilted soles.
// A pitched toe or rolled edge can enter the floor while the sole centre stays above it.
function boot(side: Side) {
  const link = parts.get(side + '_ankle_roll_link')!
  link.updateMatrixWorld()
  const vertices: V[] = []
  link.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return
    const xyz = mesh.geometry.attributes.position
    for (let i = 0; i < xyz.count; i++)
      vertices.push(new V().fromBufferAttribute(xyz, i).applyMatrix4(mesh.matrixWorld))
  })
  const flat = Math.min(...vertices.map((p) => p.z))
  return (ankle: Group) => {
    const up = new V(0, 0, 1).applyQuaternion(ankle.quaternion.clone().invert()).multiply(ankle.scale)
    if (!up.x && !up.y && up.z > 0) return ankle.position.z + flat * up.z
    let low = Infinity
    for (const v of vertices) low = Math.min(low, up.dot(v))
    return ankle.position.z + low
  }
}
const bottom = { left: boot('left'), right: boot('right') }

type Sample = {
  tick: number
  phase: string
  player: number
  pose: AthletePose
  ball: Point
  fraction?: number
}
class Metric {
  samples = 0
  above = 0
  max = 0
  worst?: Sample & { part: string }
  constructor(readonly threshold: number) {}
  add(value: number, sample: Sample, part: string) {
    if (!Number.isFinite(value)) throw new Error('Invalid ' + part + ' at tick ' + sample.tick)
    this.samples++
    if (value > this.threshold) this.above++
    if (value > this.max) {
      this.max = value
      // Capture playback data now. The game reuses mutable vectors between ticks.
      if (value > 1e-9) this.worst = structuredClone({ ...sample, part })
    }
  }
}

const joints = [
  'hip_roll',
  'knee',
  'ankle_roll',
  'shoulder_roll',
  'elbow',
  'wrist_roll',
  'wrist_pitch',
  'wrist_yaw',
]
type Foot = { sole: V; target: V; heel: V; toe: V }
class Audit {
  readonly metrics = {
    soleTargetErrorM: new Metric(0.001),
    plantedVerticalErrorM: new Metric(0.001),
    plantedMeshGapM: new Metric(0.001),
    meshPenetrationM: new Metric(0.001),
    plantedMeshPenetrationM: new Metric(0.001),
    groundTargetTravelM: new Metric(0.001),
    fixedTargetSlipM: new Metric(0.001),
    fixedTargetEdgeSlipM: new Metric(0.001),
    palmTargetErrorM: new Metric(0.001),
    legTurnDeg: new Metric(25),
    armTurnDeg: new Metric(25),
  }
  private previous = new Map<Group, Foot>()
  private rotations = new Map<Group, Quaternion>()
  readonly rigs: MatchAthlete[]
  constructor(players: AthletePose[]) {
    this.rigs = athletes(players)
  }

  observe(sample: Sample, time: number, reset: boolean, striker?: Striker) {
    const { pose: p, player } = sample
    const rig = this.rigs[player]
    const m = this.metrics
    const continuous = !reset && rig.group.visible
    if (striker) poseStriker(rig, striker, time)
    else rig.pose(p, time)
    if (p.out) return rig
    for (const side of sides) {
      const ankle = rig.links.get(side + '_ankle_roll_link')!
      const soleAt = (x: number) =>
        new V(x, 0, -0.0355).multiply(ankle.scale).applyQuaternion(ankle.quaternion).add(ankle.position)
      const sole = soleAt(0.031)
      const target = point(p[`${side}Foot`]!)
      const gap = bottom[side](ankle)
      m.soleTargetErrorM.add(sole.distanceTo(target), sample, side)
      m.meshPenetrationM.add(Math.max(0, -gap), sample, side)
      if (Math.abs(target.z) < 1e-8) {
        m.plantedVerticalErrorM.add(Math.abs(sole.z - target.z), sample, side)
        m.plantedMeshGapM.add(Math.max(0, gap), sample, side)
        m.plantedMeshPenetrationM.add(Math.max(0, -gap), sample, side)
        // G1 heel/toe stations. Use the smaller displacement to allow a pivot.
        const heel = soleAt(-0.05),
          toe = soleAt(0.12)
        const last = this.previous.get(ankle)
        if (continuous && last) {
          const travel = horizontal(target, last.target)
          m.groundTargetTravelM.add(travel, sample, side)
          if (travel < 1e-8) {
            m.fixedTargetSlipM.add(horizontal(sole, last.sole), sample, side)
            m.fixedTargetEdgeSlipM.add(
              Math.min(horizontal(heel, last.heel), horizontal(toe, last.toe)),
              sample,
              side,
            )
          }
        }
        this.previous.set(ankle, { target, sole, heel, toe })
      } else this.previous.delete(ankle)
      const goal = p[`${side}Hand`]
      // The handle and the virtual palm during the toss use wrist targets instead.
      if (goal && !(striker && (side === 'right' || striker.presenting)))
        m.palmTargetErrorM.add(rig.palm(side).distanceTo(point(goal)), sample, side)
      for (const [i, joint] of joints.entries()) {
        const name = side + '_' + joint + '_link'
        const link = rig.links.get(name)!
        const prev = this.rotations.get(link)
        if (prev && continuous) {
          const metric = i < 3 ? m.legTurnDeg : m.armTurnDeg
          metric.add((prev.angleTo(link.quaternion) * 180) / Math.PI, sample, name)
        }
        if (prev) prev.copy(link.quaternion)
        else this.rotations.set(link, link.quaternion.clone())
      }
    }
    return rig
  }
}

// Read the solved endpoints before and after the tick. The contact position
// already includes the ball's motion to the reported fraction of this tick.
type Hit = NonNullable<Volleyball['lastContact']>
function surface(rig: MatchAthlete, kind: Hit['kind']) {
  const hands = kind === 'Spike' || kind === 'Serve' ? (['right'] as const) : sides
  return hands.map((side) => {
    const palm = rig.palm(side)
    const end = palm.clone()
    if (kind === 'Dig' || kind === 'Receive' || kind === 'Block') {
      const elbow = rig.links.get(side + '_elbow_link')!.position
      end.add(elbow.clone().sub(palm).clampLength(0, 0.28))
    }
    return new Line3(palm, end)
  })
}

function contactDistance(before: Line3[], after: Line3[], hit: Hit) {
  const { fraction = 1 } = hit
  if (!(fraction >= 0 && fraction <= 1)) throw new Error('Invalid contact fraction at tick ' + hit.tick)
  const ball = point(hit.position)
  return Math.min(
    ...before.map((segment, i) => {
      segment.start.lerp(after[i].start, fraction)
      segment.end.lerp(after[i].end, fraction)
      if (!segment.distanceSq()) return segment.start.distanceTo(ball)
      return segment.closestPointToPoint(ball, true, new V()).distanceTo(ball)
    }),
  )
}

function field(game: Volleyball | Dodgeball | Shootout, seed: number) {
  const replay = new Playback(),
    audit = new Audit(game.players)
  const contactMissM = new Metric(0.001),
    heldBallGapM = new Metric(0.05)
  let tick = 0,
    reset = true
  for (;;) {
    replay.record(game)
    const frame = replay.sample(replay.length - 1)
    frame.players.forEach((pose, player) => {
      const sample = { tick, phase: frame.phase, ball: frame.ball, player, pose }
      const hit =
        game instanceof Volleyball &&
        game.lastContact?.tick === tick &&
        game.lastContact.player === player
          ? game.lastContact
          : null
      const before = hit && surface(audit.rigs[player], hit.kind)
      const rig = audit.observe(sample, frame.clock, reset)
      if (hit && before) {
        const nearest = contactDistance(before, surface(rig, hit.kind), hit)
        contactMissM.add(
          Math.max(0, nearest - game.radius - 0.048),
          { ...sample, ball: hit.position, fraction: hit.fraction },
          hit.kind,
        )
      }
      if (game instanceof Dodgeball && game.mode === 'held' && game.thrower.id === player) {
        // Distance from palm centre to surface, including the initial two-hand catch.
        // The 50 mm diagnostic threshold is inside the 71 mm catch allowance.
        const gap = rig.palm('right').distanceTo(point(frame.ball)) - game.radius
        heldBallGapM.add(Math.max(0, gap), sample, 'right')
      }
    })
    if (game.winner !== null) break
    const wasBreak = game instanceof Dodgeball && game.mode === 'break'
    const kicker = game instanceof Shootout && game.kicker
    game.step()
    reset =
      (wasBreak && game instanceof Dodgeball && game.mode !== 'break') ||
      (game instanceof Shootout && game.kicker !== kicker)
    if (++tick > 120 * 1800) throw new Error('Unfinished match')
  }
  const extra =
    game instanceof Volleyball ? { contactMissM } : game instanceof Dodgeball ? { heldBallGapM } : {}
  return {
    seed,
    tickHz: 120,
    tick,
    score: game.score,
    winner: game.winner,
    metrics: { ...audit.metrics, ...extra },
  }
}

function tableTennis(seed: number) {
  const game = new Match(1, seed),
    replay = new PointPlayback(),
    audit = new Audit(game.rally.players)
  const gripErrorM = new Metric(0.001)
  let tick = 0
  for (;;) {
    const previous = game.rally
    if (tick) {
      replay.remember(game.rally)
      game.step()
    }
    const reset = previous !== game.rally
    if (tick % 4 === 0 || game.winner !== null || reset) {
      const { players, ball, time } = replay.sample(game.rally, 0.5)
      players.forEach((pose, player) => {
        const sample = { tick, phase: game.rally.label, ball, player, pose }
        const rig = audit.observe(sample, time, reset, pose)
        const wrist = rig.links.get('right_wrist_yaw_link')!
        const hand = new V(0.099, 0.031, 0)
          .multiply(wrist.scale)
          .applyQuaternion(wrist.quaternion)
          .add(wrist.position)
        gripErrorM.add(
          hand.distanceTo(pose.paddle.clone().addScaledVector(pose.axis, -0.15)),
          sample,
          'right',
        )
      })
    }
    if (game.winner !== null) break
    if (++tick > 480 * 1800) throw new Error('Unfinished table tennis')
  }
  return {
    seed,
    tickHz: 480,
    tick,
    score: game.score.points,
    winner: game.winner,
    metrics: { ...audit.metrics, gripErrorM },
  }
}

const matches = {
  volleyball: field(new Volleyball(20), 20),
  dodgeball: field(new Dodgeball(1), 1),
  penalties: field(new Shootout(1), 1),
  tableTennis: tableTennis(5),
}
for (const [sport, match] of Object.entries(matches)) {
  console.error(sport, match.score)
  for (const [name, metric] of Object.entries(match.metrics))
    console.error(
      name,
      metric.max.toPrecision(4),
      metric.above,
      '/',
      metric.samples,
      metric.worst?.tick,
      metric.worst?.part,
    )
}
const json = JSON.stringify({ sampleHz: 120, matches }, null, 2) + '\n'
if (process.argv[2]) writeFileSync(process.argv[2], json, { flag: 'wx' })
else process.stdout.write(json)
