import { Vector3 as V } from 'three'
import { randomSource } from '../match/random'
import type { AthletePose, Side, SportGame } from '../match/contract'
import { batter, pitcher } from './motion'
import { aim, Baseball, radius, type Bat } from './physics'

const releaseTick = 192
type Pitch = 'fastball' | 'changeup'
type Swing = 'early' | 'late' | 'take' | 'on-time'
const swings = { early: -0.039, late: 0.04, take: 0, 'on-time': 0 }
const speeds = { fastball: 31, changeup: 26 }
const mph = (speed: number) => Math.round(2.237 * speed) + ' mph'

export class Practice implements SportGame {
  readonly court = { length: 21, width: 5 }
  readonly radius = radius
  readonly players: AthletePose[] = []
  readonly score: [number, number] = [0, 0]
  winner: Side | null = null
  get decided() {
    return this.score.includes(3)
  }
  clock = 0
  phase = ''
  detail = ''
  flight = new Baseball()
  get ball() {
    return this.flight.position
  }
  get contact() {
    return this.flight.contactPoint
  }
  get ballRotation() {
    return this.flight.rotation
  }
  private ticks = 0
  private turn = 0
  private result = 0
  private travel = 0
  private speed = 0
  private offset = 0
  private pitch: Pitch = 'fastball'
  private take = false
  private previous!: Bat
  private pitchChoice = ''
  private swingChoice = ''

  constructor(private seed: number) {
    this.prepare()
  }

  configure(pitch: string, swing: string) {
    this.pitchChoice = pitch
    this.swingChoice = swing
    if (!this.turn) this.prepare()
  }

  private prepare() {
    const n = this.score[0] + this.score[1]
    // Pick the intent before the windup. "Auto" mixes pitch and timing
    // errors. No point is assigned until the pitch passes the batter.
    const random = randomSource(this.seed + 307 * n)
    const change = random() < 0.5
    this.pitch =
      this.pitchChoice === 'fastball' || this.pitchChoice === 'changeup'
        ? this.pitchChoice
        : change
          ? 'changeup'
          : 'fastball'
    const timing = this.swingChoice
    this.take = timing === 'take'
    const release = pitcher(0).ball
    const speed = speeds[this.pitch] + (random() - 0.5) * 1.2
    this.travel = ((-0.188 - release.x) / speed) * 1.055
    const target = new V(-0.188, (random() - 0.5) * 0.12, 0.931 + (random() - 0.5) * 0.012)
    const spin = new V(0, this.pitch === 'fastball' ? -192 : -126, (random() - 0.5) * 53)
    this.flight = new Baseball()
    this.flight.velocity.copy(aim(release, target, spin, this.travel))
    this.speed = this.flight.velocity.length()
    this.flight.omega.copy(spin)
    const error = random() - 0.5
    const spread = timing === 'early' || timing === 'late' ? 0.025 : 0
    this.offset = Object.hasOwn(swings, timing)
      ? swings[timing as Swing] + error * spread
      : error * (n === 0 ? 0.007 : 0.132)
    this.result = 0
    this.phase = 'Set'
    this.detail = 'Pitch ' + (n + 1) + ' · ' + (this.pitch === 'fastball' ? 'Fastball' : 'Changeup')
    this.previous = this.pose()
  }

  private pose() {
    const t = (this.turn - releaseTick) / 120
    // Keep the same preparation on the changeup. Ease the last part of
    // the arm circle so the hand leaves at the selected pitch speed.
    const delivery = t * (1 + (this.speed / 31 - 1) * Math.exp(-((t / 0.12) ** 2)))
    const thrower = pitcher(delivery)
    const hitter = batter(this.take ? Math.min(t - this.travel, -0.5) : t - this.travel - this.offset)
    this.players[0] = thrower.pose
    this.players[1] = hitter.pose
    if (this.turn <= releaseTick) this.ball.copy(thrower.ball)
    return hitter
  }

  step() {
    if (this.winner !== null) return
    this.clock = ++this.ticks / 120
    this.turn++
    const bat = this.pose()
    if (this.turn === 48) this.phase = 'Windup'
    if (this.turn === 156) this.phase = 'Stride'
    if (this.turn === releaseTick) {
      this.phase = this.pitch === 'fastball' ? 'Fastball' : 'Changeup'
      this.detail += ' · ' + mph(this.speed)
    }
    if (this.turn > releaseTick) {
      this.flight.step(this.previous, bat)
      if (!this.result) {
        const hit = this.flight.impact
        const v = this.flight.velocity
        if (hit || this.ball.x > 1.1) {
          this.result = this.turn
          const fair = hit && -v.x >= Math.abs(v.y)
          this.score[fair ? 1 : 0]++
          this.phase = hit ? (fair ? 'Fair hit' : 'Foul') : this.take ? 'Taken' : 'Swing and miss'
          const result = hit
            ? mph(hit.exit) + ' exit · ' + Math.round(hit.angle) + '° launch'
            : this.take
              ? 'No swing'
              : this.offset > 0
                ? 'Late swing'
                : 'Early swing'
          this.detail = mph(this.speed) + ' pitch · ' + result
        }
      } else if (this.turn - this.result >= (this.flight.impact ? 180 : 126)) {
        if (this.decided) this.winner = this.score[0] === 3 ? 0 : 1
        else {
          this.turn = 0
          this.prepare()
          return
        }
      }
    }
    this.previous = bat
  }
}

export const createGame = (seed = 1) => new Practice(seed)
