import { MathUtils, Vector3 } from 'three'
import { angle } from '../match/playback'
import { Player, type HalfCourt } from './game'

export type CourtPose = Pick<
  HalfCourt,
  'players' | 'handler' | 'shooter' | 'rebounder' | 'clock' | 'time' | 'phase' | 'madeAt' | 'score'
> & {
  ball: Pick<HalfCourt['ball'], 'pos' | 'velocity' | 'spin' | 'boardHit' | 'rimHit' | 'crossed'>
}

// Blend the final pair of physical steps only. Keep references used by the
// camera (handler, shooter and rebounder) in the same coordinate frame.
function capture(game: HalfCourt): CourtPose {
  const players = game.players.map((p) =>
    Object.assign(new Player(p.id), p, {
      pos: p.pos.clone(),
      velocity: p.velocity.clone(),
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
      p.yaw = angle(a.yaw, p.yaw, fraction)
      for (const key of weights) p[key] = mix(a[key], p[key])
    })
    return pose
  }
}
