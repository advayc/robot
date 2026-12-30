import { Group, MathUtils, Quaternion, Vector3 } from 'three'
import { angle } from '../match/playback'
import { dt, Player, type HalfCourt } from './game'
import { Athlete } from './rig'

export type CourtPose = Pick<
  HalfCourt,
  'players' | 'handler' | 'shooter' | 'rebounder' | 'clock' | 'time' | 'phase' | 'madeAt' | 'score'
> & {
  ball: Pick<HalfCourt['ball'], 'pos' | 'velocity' | 'spin' | 'boardHit' | 'rimHit' | 'crossed'>
}

// Foot plants and arm limits depend on the last solved joints. Keep those
// rigs separate from the meshes that a redraw or a replay can move at will.
export class CourtMotion {
  private readonly rigs: Athlete[]
  private readonly frames: Float32Array[] = []
  private first: number

  constructor(
    private readonly game: HalfCourt,
    private readonly bodies: readonly string[],
  ) {
    const parts = new Map(bodies.map((name) => [name, new Group()]))
    this.rigs = game.players.map(() => new Athlete(parts))
    this.first = Math.round(game.clock / dt)
    this.record()
  }

  step() {
    if (this.game.phase === 'final') return
    this.game.step()
    this.record()
  }

  private record() {
    const { players, clock, ball } = this.game
    // Pack local position and quaternion only. CourtPlayback already
    // interpolates the root position and yaw alongside the ball.
    const frame = new Float32Array(players.length * this.bodies.length * 7)
    let offset = 0
    for (const player of players) {
      const rig = this.rigs[player.id]
      rig.pose(player, clock, ball.pos)
      for (const link of rig.links.values()) {
        link.position.toArray(frame, offset)
        link.quaternion.toArray(frame, offset + 3)
        offset += 7
      }
    }
    this.frames.push(frame)
  }

  // Once a shot replaces the previous replay, its lead-in is the earliest
  // pose we can still visit, including a putback that starts on the rebound.
  discardBefore(clock: number) {
    const count = MathUtils.clamp(Math.round(clock / dt) - this.first, 0, this.frames.length - 1)
    this.frames.splice(0, count)
    this.first += count
  }

  apply({ clock, players }: CourtPose, athletes: Athlete[]) {
    const tick = MathUtils.clamp(clock / dt - this.first, 0, this.frames.length - 1)
    const index = Math.floor(tick)
    const a = this.frames[index]
    const b = this.frames[index + 1] ?? a
    const fraction = tick - index
    const position = new Vector3()
    const rotation = new Quaternion()
    let offset = 0
    for (const player of players) {
      const athlete = athletes[player.id]
      athlete.group.position.copy(player.pos)
      athlete.group.rotation.z = player.yaw
      for (const name of this.bodies) {
        const link = athlete.links.get(name)!
        link.position.fromArray(a, offset).lerp(position.fromArray(b, offset), fraction)
        link.quaternion
          .fromArray(a, offset + 3)
          .normalize()
          .slerp(rotation.fromArray(b, offset + 3).normalize(), fraction)
        offset += 7
      }
    }
  }
}

// Blend the final pair of physical steps only. Keep references used by the
// camera (handler, shooter and rebounder) in the same coordinate frame.
function capture(game: HalfCourt): CourtPose {
  const players = game.players.map((p) =>
    Object.assign(new Player(p.id), p, {
      pos: p.pos.clone(),
      velocity: p.velocity.clone(),
      acceleration: p.acceleration.clone(),
      goal: p.goal.clone(),
      hand: p.hand.clone(),
    }),
  )
  const { ball, clock, time, phase, madeAt, score } = game
  return {
    players,
    clock,
    time,
    phase,
    madeAt,
    score,
    handler: players[game.handler.id],
    shooter: players[game.shooter.id],
    rebounder: players[game.rebounder.id],
    ball: {
      pos: ball.pos.clone(),
      velocity: ball.velocity.clone(),
      spin: ball.spin,
      boardHit: ball.boardHit,
      rimHit: ball.rimHit,
      crossed: ball.crossed,
    },
  }
}

const weights = [
  'jump',
  'vertical',
  'landing',
  'bend',
  'contest',
  'closeout',
  'guard',
  'reach',
  'drive',
  'follow',
  'lift',
  'board',
  'runningGather',
  'dribble',
  'dribbleWrist',
  'passLoad',
  'passFollow',
  'receiving',
  'openSide',
  'dunk',
] as const

export class CourtPlayback {
  private source?: HalfCourt
  private previous?: CourtPose

  remember(game: HalfCourt) {
    this.source = game
    this.previous = capture(game)
  }

  sample(game: HalfCourt, fraction: number): CourtPose {
    const prev = this.previous
    if (
      !prev ||
      this.source !== game ||
      fraction >= 1 ||
      game.ball.pos.distanceToSquared(prev.ball.pos) > 1
    )
      return game
    const pose = capture(game)
    const mix = (a: number, b: number) => MathUtils.lerp(a, b, fraction)
    const blend = (a: Vector3, b: Vector3) => b.lerp(a, 1 - fraction)
    pose.clock = mix(prev.clock, game.clock)
    if (game.phase === prev.phase) pose.time = mix(prev.time, game.time)
    blend(prev.ball.pos, pose.ball.pos)
    blend(prev.ball.velocity, pose.ball.velocity)
    pose.ball.spin = mix(prev.ball.spin, game.ball.spin)
    pose.players.forEach((p, i) => {
      const a = prev.players[i]
      blend(a.pos, p.pos)
      blend(a.hand, p.hand)
      blend(a.velocity, p.velocity)
      blend(a.acceleration, p.acceleration)
      p.yaw = angle(a.yaw, p.yaw, fraction)
      for (const key of weights) p[key] = mix(a[key], p[key])
    })
    return pose
  }
}
