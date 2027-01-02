import type { AthletePose, Side, SportGame } from '../match/contract'
import { control, randomSource } from './controller'
import { keeperPose, kickerPose, plantTime, readShot, toe, type Read, type Gait } from './motion'
import { Ball, dt, height, radius, type Crossing } from './physics'
import motor from './motor.json'

type Score = [number, number]
type Result = 'Goal' | 'Saved' | 'Wide' | 'Over' | 'Post' | 'Crossbar' | 'Miss'
export type Attempt = {
  team: Side
  result: Result
  frame: Ball['frame']
  blocked: boolean
  crossing: Crossing | null
  launchSpeed: number
}

// The second side is always entitled to its reply in sudden death. During
// regulation, count how many opportunities each trailing side still has.
export function winnerAfter(score: Score, kicks: number): Side | null {
  if (kicks >= 10) {
    if (kicks % 2 || score[0] === score[1]) return null
    return score[0] > score[1] ? 0 : 1
  }
  if (score[0] > score[1] + 5 - Math.floor(kicks / 2)) return 0
  if (score[1] > score[0] + 5 - Math.ceil(kicks / 2)) return 1
  return null
}

export type Placement = { side: 'left' | 'right' | 'middle'; height?: 'high' | 'low' }

function plan(random: () => number, aim?: Placement) {
  // Aim selection and execution scatter are separate. Small motor errors on
  // corner attempts can hit the frame, clear the bar or stray outside a post.
  const jitter = () => (random() + random() + random() + random() - 2) * Math.sqrt(3)
  const wide = random() < 0.78
  const target = {
    y: (random() < 0.5 ? -1 : 1) * (wide ? 1.8 + random() * 1.6 : random() * 1.8),
    z: random() < 0.34 ? 1.65 + random() * 0.57 : 0.31 + random() * 1.17,
    speed: 16.3 + random() * 3.9,
  }
  if (aim) {
    // From the striker's perspective, +Y is left. Keep motor error and the
    // keeper's reaction, so asking for a corner never guarantees a goal.
    target.y = { left: 2.8, middle: 0, right: -2.8 }[aim.side]
    if (aim.height) target.z = aim.height === 'high' ? 1.95 : 0.5
  }
  const swing = control(target, motor)
  swing.yaw += 0.038 * jitter()
  swing.lift = Math.max(0.065, Math.min(0.39, swing.lift + 0.034 * jitter()))
  swing.speed += 0.42 * jitter()
  return {
    swing,
    reaction: 0.08 + 0.1 * random(),
    errorY: 0.51 * jitter(),
    errorZ: 0.39 * jitter(),
  }
}

function outcome(ball: Ball, time: number): Result | null {
  if (!ball.kicked) return time > 0.15 ? 'Miss' : null
  const { crossing, velocity, pos } = ball
  if (crossing?.goal) return 'Goal'
  const goingAway = pos.x < -1.9 && velocity.x < 0
  const resting = pos.z <= radius && velocity.length() < 0.1
  if (!crossing && !goingAway && !resting && Math.abs(pos.y) < 7) return null
  if (ball.blocked) return 'Saved'
  if (ball.frame) return ball.frame
  if (crossing && crossing.z + radius > height) return 'Over'
  return crossing ? 'Wide' : 'Miss'
}

const names = ['Blue', 'Coral']
const approachTicks = 210
const recoveryTicks = 132

export class Shootout implements SportGame {
  readonly court = { length: 16.5, width: 40.32 }
  readonly players: AthletePose[] = []
  readonly radius = radius
  readonly history: Attempt[] = []
  readonly score: Score = [0, 0]
  winner: Side | null = null
  get decided() {
    return winnerAfter(this.score, this.history.length) !== null
  }
  clock = 0
  phase = 'Set'
  detail = ''
  kicker: Side = 0
  football = new Ball()
  private random: () => number
  private command: ReturnType<typeof plan>
  private nextAim?: Placement
  private tick = -approachTicks
  private hold = 0
  private launchSpeed = 0
  private read?: Read
  private keeper = keeperPose(1, -approachTicks * dt)
  private striker: ReturnType<typeof kickerPose>

  constructor(
    seed: number,
    private readonly gait?: Gait,
  ) {
    this.random = randomSource(seed)
    this.command = plan(this.random)
    this.striker = kickerPose(0, this.tick * dt, this.command.swing, this.gait)
    this.place()
  }

  get ball() {
    return this.football.pos
  }

  get ballRotation() {
    return this.football.spin.rotation
  }

  get netted() {
    return !!this.football.crossing?.goal
  }

  aim(placement: Placement) {
    if (this.tick !== -approachTicks) {
      this.nextAim = placement
      return
    }
    this.command = plan(this.random, placement)
    this.striker = kickerPose(this.kicker, this.tick * dt, this.command.swing, this.gait)
    this.place()
  }

  private place() {
    this.players[this.kicker] = this.striker
    this.players[1 - this.kicker] = this.keeper.pose
    const round = Math.floor(this.history.length / 2) + 1
    const stage = round > 5 ? 'Sudden death ' + (round - 5) : 'Round ' + round + ' of 5'
    this.detail = stage + ' · ' + names[this.kicker] + ' to kick'
  }

  private next() {
    this.winner = winnerAfter(this.score, this.history.length)
    if (this.winner !== null) {
      this.phase = 'Final'
      const count = this.history.length
      this.detail = (count > 10 ? 'Sudden death' : 'Full time') + ' · ' + count + ' kicks'
      return
    }
    this.kicker = this.kicker === 0 ? 1 : 0
    this.tick = -approachTicks
    this.football = new Ball()
    this.phase = 'Set'
    this.command = plan(this.random, this.nextAim)
    this.nextAim = undefined
    this.launchSpeed = 0
    this.read = undefined
    this.striker = kickerPose(this.kicker, this.tick * dt, this.command.swing, this.gait)
    this.keeper = keeperPose(this.kicker === 0 ? 1 : 0, this.tick * dt)
    this.place()
  }

  private finish(result: Result) {
    const { frame, crossing, blocked } = this.football
    if (result === 'Goal') this.score[this.kicker]++
    this.history.push({
      team: this.kicker,
      result,
      crossing,
      frame,
      blocked,
      launchSpeed: this.launchSpeed,
    })
    this.hold = recoveryTicks
    this.phase = result
    const play =
      result === 'Goal' && frame
        ? 'Off the ' + frame.toLowerCase()
        : result === 'Goal' && blocked
          ? 'Deflected in'
          : 'Kick ' + Math.ceil(this.history.length / 2)
    const speed = Math.round(this.launchSpeed * 3.6)
    this.detail = names[this.kicker] + ' · ' + play + (speed ? ' · ' + speed + ' km/h' : '')
  }

  step() {
    if (this.winner !== null) return
    this.clock += dt
    const t = ++this.tick * dt
    const { swing, reaction, errorY, errorZ } = this.command
    const ball = this.football
    const previous = this.striker
    const reactionState = this.hold
      ? {
          elapsed: (recoveryTicks - this.hold + 1) * dt,
          scored: this.netted,
        }
      : undefined
    this.striker = kickerPose(this.kicker, t, swing, this.gait, reactionState, ball.bootRecoil)
    this.players[this.kicker] = this.striker
    if (ball.kicked && !this.read && t >= reaction)
      this.read = readShot(ball.pos, ball.velocity, t, errorY, errorZ)
    const last = this.keeper
    if (ball.parry) ball.parry.elapsed += dt
    this.keeper = keeperPose(last.pose.team, t, this.read, reactionState, ball.parry)
    this.players[last.pose.team] = this.keeper.pose
    if (!ball.kicked && !this.hold) {
      ball.strike(toe(previous), toe(this.striker))
      if (ball.kicked) this.launchSpeed = ball.velocity.length()
    } else ball.advance(this.keeper.parts, last.parts)
    if (this.hold) {
      if (--this.hold === 0) this.next()
      return
    }
    const result = outcome(ball, t)
    if (result) this.finish(result)
    else if (!ball.kicked) this.phase = t < -1.52 ? 'Set' : t < plantTime ? 'Run-up' : 'Plant'
    else {
      this.phase = ball.blocked
        ? 'Parry'
        : ball.frame
          ? 'Rebound'
          : t < 0.09
            ? 'Strike'
            : this.read && Math.abs(this.read.y) > 0.7
              ? 'Dive'
              : 'Shot'
      this.detail = names[this.kicker] + ' · ' + Math.round(this.launchSpeed * 3.6) + ' km/h'
    }
  }
}

export function createGame(seed: number) {
  return new Shootout(seed)
}
