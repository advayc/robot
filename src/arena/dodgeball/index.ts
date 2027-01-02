import { BallSpin } from '../match/spin'
import { Vector3 as V } from 'three'
import type { Side, SportGame } from '../match/contract'
import {
  advance,
  clamp,
  contact,
  court,
  deflect,
  dt,
  limitX,
  limitY,
  mass,
  radius,
  randomSource,
  Robot,
  robotMass,
  smooth,
  type Contact,
} from './physics'
import { chooseAttack, defend, type Attack, type Policy, type Throw } from './policy'
import { elbows, exitTime, followTime, Grip, pose } from './poses'
import trained from './controller.json'

const names = ['Blue', 'Coral']
const windup = {
  Overhand: 'raises the ball overhead',
  Sidearm: 'sets for a sidearm throw',
  Skimmer: 'aims low',
}
const escapes = { jump: 'jumps clear', slip: 'sidesteps the throw', duck: 'ducks under the throw' }
const other = (side: Side): Side => (side === 0 ? 1 : 0)
const label = (p: Robot) => names[p.team] + ' ' + (1 + p.id)

function counters() {
  return {
    throws: 0,
    hits: 0,
    catches: 0,
    dodges: 0,
    misses: 0,
    recoveries: 0,
    fakes: 0,
    Skimmer: 0,
    Sidearm: 0,
    Overhand: 0,
    slip: 0,
    jump: 0,
    duck: 0,
    catch: 0,
  }
}

export class Dodgeball implements SportGame {
  readonly court = court
  private readonly spin = new BallSpin(radius, 0.4)
  readonly ballRotation = this.spin.rotation
  readonly radius = radius
  readonly players = Array.from({ length: 6 }, (_, id) => new Robot(id))
  readonly ball = new V()
  readonly velocity = new V()
  readonly score: [number, number] = [0, 0]
  readonly stats = [counters(), counters()]
  winner: Side | null = null
  get decided() {
    return this.score.includes(3)
  }
  phase = ''
  detail = ''
  clock = 0
  mode: 'held' | 'live' | 'loose' | 'break' = 'held'
  thrower!: Robot
  attack!: Attack
  private random: () => number
  private nextThrow?: Throw
  private opener: Side
  private elapsed = 0
  private duration = 0
  private grip = new Grip()
  private gatherTime = 0
  private retriever?: Robot
  private winningCatch?: Robot
  private statusUntil = 0
  private ticks = 0
  private rest = new V()

  constructor(
    seed: number,
    private policies: [Policy, Policy] = [trained, trained],
  ) {
    this.random = randomSource(seed)
    this.opener = this.random() < 0.5 ? 0 : 1
    this.startRound()
  }

  get round() {
    return this.score[0] + this.score[1] + (this.mode === 'break' ? 0 : 1)
  }

  get remaining(): [number, number] {
    const active: [number, number] = [0, 0]
    for (const p of this.players) if (p.active) active[p.team]++
    return active
  }

  private announce(phase: string, detail: string, duration: number) {
    this.phase = phase
    this.detail = detail
    this.statusUntil = this.clock + duration
  }

  private startRound() {
    this.winningCatch = undefined
    for (const p of this.players) {
      Object.assign(p, new Robot(p.id))
      p.lane = ((p.id % 3) - 1) * 2.63
      p.pos.set(-p.sign * (4.1 + this.random() * 1.22), p.lane + this.random() * 0.52 - 0.26, 0)
      p.goal.copy(p.pos)
      p.heading = p.team === 0 ? 0 : Math.PI
      pose(p, null)
      elbows(p)
    }
    const holder = this.players[this.opener * 3 + Math.floor(this.random() * 3)]
    this.opener = other(this.opener)
    holder.local(this.ball, 0.385, -0.09, 1.18)
    holder.local(holder.leftHand, 0.355, 0.001, 1.18)
    holder.local(holder.rightHand, 0.355, -0.181, 1.18)
    elbows(holder)
    this.take(holder)
    this.announce('Round ' + this.round, label(holder) + ' opens play', 0.8)
  }

  callThrow(style: Throw) {
    this.nextThrow = style
    // Replan the opening possession before the first step. Once an approach
    // has begun, the current throw keeps its timing and target.
    if (!this.ticks) this.planAttack(this.thrower)
  }

  private take(p: Robot) {
    this.mode = 'held'
    this.spin.omega.set(0, 0, 0)
    this.retriever = undefined
    this.elapsed = 0
    this.thrower = p
    this.grip.take(p, this.ball)
    this.gatherTime = p.scoop > 0.5 ? 0.29 : 0.07
    this.velocity.set(0, 0, 0)
    this.planAttack(p)
  }

  private planAttack(p: Robot) {
    const policy = this.policies[p.team]
    const foes = this.players.filter((q) => q.team !== p.team && q.active)
    this.attack = chooseAttack(p, foes, policy, this.random, this.nextThrow)
    this.nextThrow = undefined
    const { target, fake, windup } = this.attack
    const depth = clamp(policy.depth + this.random() * 1.16 - 0.58, 1.05, 3.9)
    const lateral = p.pos.y * 0.46 + target.pos.y * 0.54 + 1.5 * (this.random() - 0.5)
    p.goal.set(-p.sign * depth, clamp(lateral, -limitY, limitY), 0)
    const approach = p.goal.distanceTo(p.pos) / 3.8 + 0.66 + this.gatherTime + (fake ? 0.27 : 0)
    this.duration = Math.ceil((windup + Math.max(0.92, approach)) / dt) * dt
    for (const q of this.players) {
      q.defense = 'guard'
      q.nextMove = 0
    }
  }

  private release() {
    const p = this.thrower
    this.mode = 'live'
    // Only the component of the launch impulse off the palm-to-ball
    // axis supplies torque. A straight push through the centre adds none.
    const axis = this.ball.clone().sub(p.rightHand).normalize()
    const push = this.velocity.clone().sub(p.velocity)
    this.spin.strike(axis, push, push.length(), 0.24)
    this.elapsed = 0
    p.follow = followTime
    p.velocity.addScaledVector(this.velocity.clone().sub(p.velocity).setZ(0), -mass / robotMass)
    const stats = this.stats[p.team]
    stats.throws++
    stats[this.attack.style]++
    if (this.attack.fake) stats.fakes++
    for (const q of this.players) {
      if (q.team === p.team || !q.active) continue
      q.reaction = 0.075 + this.random() * 0.115
    }
    this.announce(this.attack.style, label(p) + ' throws at ' + label(this.attack.target), 0.2)
  }

  private eliminate(victim: Robot, caught: boolean) {
    victim.active = false
    victim.exit = exitTime
    victim.caughtOut = caught
    // Walk to the nearest sideline. Reserve a different spot on the apron
    // if another teammate is already walking to this one.
    const side = victim.pos.y >= 0 ? 1 : -1
    const depth = -victim.sign * victim.pos.x
    const apron = side * (court.width / 2 + 1.26)
    for (const shift of [0, 1.15, -1.15, 2.3, -2.3, 3.45, -3.45]) {
      victim.goal.set(-victim.sign * clamp(depth + shift, 0.95, limitX), apron, 0)
      if (
        !this.players.some(
          (other) =>
            !other.active && other !== victim && other.goal.distanceToSquared(victim.goal) < 1.1 ** 2,
        )
      )
        break
    }
    victim.defense = 'guard'
    const team = other(victim.team)
    const alive = this.remaining
    if (alive[victim.team] === 0) {
      this.score[team]++
      this.mode = 'break'
      this.elapsed = 0
      const finish = this.score[team] === 3 ? ' wins the match' : ' wins round ' + this.round
      this.announce(caught ? 'Winning catch' : 'Knockout', names[team] + finish, 1.55)
    } else {
      this.announce(caught ? 'Caught' : 'Hit', label(victim) + ' out · ' + alive.join(' v '), 1.06)
    }
  }

  private resolve(p: Robot, result: Contact) {
    const shooter = this.thrower
    if (result === 'catch') {
      this.stats[p.team].catches++
      p.catchAge = 0
      // Two effective forearm masses share the initial impulse. The arms
      // cushion it before the body takes up the full momentum of the ball.
      p.catchVelocity.subVectors(this.velocity, p.velocity).multiplyScalar(mass / (mass + 0.56))
      p.velocity.addScaledVector(this.velocity.clone().sub(p.velocity).setZ(0), mass / (mass + robotMass))
      this.eliminate(shooter, true)
      if (this.mode !== 'break') this.take(p)
      else {
        this.winningCatch = p
        this.spin.omega.set(0, 0, 0)
        this.grip.take(p, this.ball)
        this.velocity.set(0, 0, 0)
      }
    } else {
      this.stats[shooter.team].hits++
      const relative = p.velocity.clone().sub(this.velocity)
      deflect(p, this.velocity, result.normal)
      this.spin.strike(result.normal, relative, Math.max(0, relative.dot(result.normal)), 0.28)
      this.loose()
      this.eliminate(p, false)
    }
  }

  private loose() {
    this.mode = 'loose'
    this.elapsed = 0
    for (const p of this.players) {
      p.defense = 'guard'
      p.nextMove = 0
    }
  }

  private flight() {
    for (let i = 0; i < 4; i++) {
      if (advance(this.ball, this.velocity, dt / 4)) {
        this.stats[this.thrower.team].misses++
        const p = this.attack.target
        if (p.defense !== 'guard' && p.defense !== 'catch') {
          this.stats[p.team].dodges++
          this.announce('Evaded', label(p) + ' ' + escapes[p.defense], 0.72)
        } else this.announce('Miss', label(p) + ' stays in', 0.72)
        this.loose()
        return
      }
      for (const q of this.players) {
        if (!q.active || q.team === this.thrower.team) continue
        const result = contact(q, this.ball, this.velocity)
        if (result) {
          this.resolve(q, result)
          return
        }
      }
    }
  }

  private recover() {
    const side = this.ball.x < 0 ? 0 : 1
    if (!this.retriever || this.retriever.team !== side || this.velocity.lengthSq() > 2.25) {
      // A short lead on rolling balls prevents stuttering between two
      // equally close retrievers as the ball crosses a coverage lane.
      let best = Infinity
      const previous = this.retriever
      this.rest.copy(this.ball).addScaledVector(this.velocity, 0.24)
      for (const p of this.players) {
        if (p.team !== side || !p.active) continue
        const cost = p.pos.distanceToSquared(this.rest) - (previous === p ? 1.2 : 0)
        if (cost < best) {
          this.retriever = p
          best = cost
        }
      }
    }
    const p = this.retriever!
    const sign = Math.abs(this.ball.x) > limitX - 0.35 ? -p.sign : p.sign
    p.goal.set(
      -p.sign * clamp(-p.sign * (this.ball.x - sign * 0.39), 0.55, limitX),
      clamp(this.ball.y, -limitY, limitY),
      0,
    )
    if (this.clock >= this.statusUntil) {
      this.announce('Recovery', label(p) + ' tracks the loose ball', 0.2)
    }
  }

  private steer(p: Robot) {
    if (!p.active) {
      p.exit -= dt
      const pause = p.exit > exitTime - 0.31
      const arrived = p.pos.distanceToSquared(p.goal) < 0.08 ** 2
      const watch = this.rest.set(0, 0, 0)
      const direction = Math.atan2(p.goal.y - p.pos.y, p.goal.x - p.pos.x)
      const walk = 0.49 + 1.73 * smooth(Math.cos(direction - p.heading))
      p.move(arrived ? watch : p.goal, pause || arrived ? 0 : walk, 8, pause)
      if (
        arrived &&
        p.exit < -1 &&
        p.velocity.lengthSq() === 0 &&
        Math.abs(p.turnRate) < 0.01 &&
        p.leftFoot.z === 0 &&
        p.rightFoot.z === 0
      )
        p.parked = true
      return
    }
    if (this.mode === 'held' && p === this.thrower) {
      const remaining = this.duration - this.elapsed
      const running = smooth((this.elapsed - this.gatherTime) / 0.16)
      const speed = remaining < 0.6 ? 0 : running * 3.8
      const aim = this.attack.target
      this.rest.copy(aim.pos).addScaledVector(aim.velocity, 0.12)
      p.move(this.rest, speed, 11, remaining < 0.28)
      return
    }
    if (p.follow > 0.33) {
      p.move(this.ball, 0, 9, true)
      return
    }
    if (this.mode === 'loose' && p === this.retriever) {
      p.move(this.ball, 4.35, 13.4)
      return
    }
    if (this.mode === 'live' && p.team !== this.thrower.team && this.elapsed >= p.reaction) {
      if (p.defense === 'guard') {
        const action = defend(p, this.ball, this.velocity, this.policies[p.team], this.random)
        if (action) this.stats[p.team][action]++
      }
      if (p.defense !== 'guard') {
        if (
          p.defense === 'jump' &&
          p.pos.z === 0 &&
          !p.landing &&
          (p.pos.x - this.ball.x) / this.velocity.x < 0.32
        ) {
          p.vertical = 3.16
        }
        p.move(this.thrower.pos, 4.15, 14.7)
        return
      }
    }
    if (
      this.mode === 'held' &&
      this.attack.fake &&
      p === this.attack.target &&
      this.elapsed >= 0.55 &&
      this.elapsed < 0.55 + dt
    ) {
      // A false pump can draw the mark into an early cut. The thrower sees
      // the new velocity before committing to the actual ballistic release.
      const side = p.pos.y > this.thrower.pos.y ? 1 : -1
      p.goal.set(p.pos.x, clamp(p.pos.y + side * 1.12, -limitY, limitY), 0)
      p.nextMove = this.clock + 0.63
    }
    if (this.clock >= p.nextMove) {
      const defending = this.mode !== 'loose' && p.team !== this.thrower.team
      const lane = this.remaining[p.team] === 1 ? 0 : p.lane
      const shade = clamp((this.ball.y - lane) * (defending ? 0.18 : 0.1), -0.78, 0.78)
      const side = (this.random() - 0.5) * (defending ? 2.42 : 1.7)
      const depth = (defending ? 4.25 : 3.24) + this.random() * 1.7
      p.goal.set(-p.sign * depth, clamp(lane + shade + side, -limitY, limitY), 0)
      p.nextMove = this.clock + 0.82 + 0.82 * this.random()
    }
    // Off-ball players shade the carrier while keeping a buffer for the run-up.
    const focus =
      p.team === this.thrower.team ? this.rest.set(p.sign * 4, this.ball.y * 0.5, 0) : this.thrower.pos
    if (this.mode === 'loose') {
      // Track a loose ball while staying open to play across the court.
      this.rest.set(p.pos.x + p.sign * Math.max(1.25, p.sign * (this.ball.x - p.pos.x)), this.ball.y, 0)
      p.move(this.rest, 2.1, 7.3)
    } else p.move(focus, 2.42, 8)
  }

  private separate() {
    for (const p of this.players) {
      if (!p.active) continue
      for (const q of this.players) {
        if (!q.active || q.team !== p.team || q.id <= p.id) continue
        const delta = this.rest.subVectors(p.pos, q.pos).setZ(0)
        const d = delta.length()
        if (d >= 0.83) continue
        if (d === 0) delta.set(0, 1, 0)
        delta.normalize()
        const weight = this.retriever === p ? 0 : this.retriever === q ? 1 : 0.5
        p.pos.addScaledVector(delta, (0.83 - d) * weight)
        q.pos.addScaledVector(delta, (d - 0.83) * (1 - weight))
        p.bound()
        q.bound()
      }
    }
    // Players leaving play yield to live players, including the retriever.
    // They cannot shift a thrower's plant or displace a defender mid-dodge.
    for (const p of this.players) {
      if (p.active || p.parked) continue
      for (const q of this.players) {
        if (q.team !== p.team || q === p || (!q.active && !q.parked && p.id > q.id)) continue
        const delta = this.rest.subVectors(p.pos, q.pos).setZ(0)
        const d = delta.length()
        if (d >= 0.83) continue
        if (d < 1e-8) delta.set(0, Math.sign(p.goal.y), 0)
        delta.normalize()
        const yieldBoth = !q.active && !q.parked
        const shift = (0.83 - d) * (yieldBoth ? 0.5 : 1)
        p.pos.addScaledVector(delta, shift)
        // Carry the correction into the next footfall. Otherwise the
        // stepping controller thinks it is stationary while being displaced.
        p.velocity.addScaledVector(delta, shift / dt).clampLength(0, 4.35)
        p.bound()
        if (yieldBoth) {
          q.pos.addScaledVector(delta, -shift)
          q.velocity.addScaledVector(delta, -shift / dt).clampLength(0, 4.35)
          q.bound()
        }
      }
    }
  }

  // The round has already been scored. Finish jumps, braking steps and
  // follow-throughs without running tactics or drawing the next random seed.
  private settleRound() {
    if (!this.winningCatch) advance(this.ball, this.velocity, dt)
    for (const p of this.players) {
      if (p.parked) continue
      p.defense = 'guard'
      if (p.active) p.move(this.ball, 0, 8, true)
      else this.steer(p)
    }
    this.separate()
    for (const p of this.players) {
      if (p.parked) continue
      pose(p, null)
      if (p === this.winningCatch)
        this.grip.carry(
          p,
          this.attack,
          this.policies[p.team],
          this.ball,
          this.velocity,
          this.elapsed,
          Infinity,
        )
      else elbows(p, smooth((p.follow - 0.42) / 0.12))
    }
  }

  step() {
    if (this.winner !== null) return
    if (this.ball.z <= radius && this.mode !== 'held') this.spin.ground(this.velocity, this.velocity.z)
    this.spin.step(dt)
    this.clock = ++this.ticks * dt
    this.elapsed += dt
    if (this.mode === 'break') {
      // Let the final ball and the last player reach rest before playback
      // freezes. Bound the extra time in case an exit lane is obstructed.
      const walking = this.players.some((p) => !p.active && !p.parked)
      const moving = !this.winningCatch && this.velocity.lengthSq() > 0.01
      if (this.clock < this.statusUntil || (this.decided && this.elapsed < 6 && (walking || moving)))
        this.settleRound()
      else if (this.decided) this.winner = this.score[0] === 3 ? 0 : 1
      else this.startRound()
      return
    }
    if (this.mode === 'loose') {
      advance(this.ball, this.velocity, dt)
      this.recover()
    }
    for (const p of this.players) if (!p.parked) this.steer(p)
    this.separate()
    const remaining = Math.max(0, Math.round((this.duration - this.elapsed) / dt) * dt)
    for (const p of this.players) {
      if (p.parked) continue
      const scoop =
        p === this.retriever && p.pos.distanceToSquared(this.ball) < 0.86 && this.velocity.length() < 2.5
      const winding = p === this.thrower && this.mode === 'held'
      const prepare =
        p.active && this.mode === 'held' && p.team !== this.thrower.team
          ? smooth((this.attack.windup + 0.22 - remaining) / 0.55)
          : 0
      pose(p, scoop ? this.ball : null, winding ? remaining : Infinity, prepare)
      if (!winding) elbows(p, smooth((p.follow - 0.42) / 0.12))
    }
    if (this.mode === 'held') {
      const p = this.thrower
      this.grip.carry(
        p,
        this.attack,
        this.policies[p.team],
        this.ball,
        this.velocity,
        this.elapsed,
        remaining,
      )
      if (remaining <= 0) this.release()
      else if (remaining <= this.attack.windup && this.phase !== 'Windup') {
        this.announce('Windup', label(p) + ' ' + windup[this.attack.style], remaining)
      } else if (this.clock >= this.statusUntil) {
        const faking = this.attack.fake && this.elapsed < 0.89
        this.announce(
          faking ? 'Pump fake' : 'Approach',
          label(p) + ' in possession · ' + this.remaining.join(' v '),
          0.18,
        )
      }
    } else if (this.mode === 'live') {
      this.flight()
    } else {
      const p = this.retriever!
      if (p.scoop >= 0.9 && p.pos.distanceToSquared(p.goal) < 0.024) {
        const reach = this.ball.distanceTo(p.pos)
        const angle = Math.atan2(this.ball.y - p.pos.y, this.ball.x - p.pos.x)
        if (reach < 0.62 && Math.cos(p.yaw - angle) > 0.96) {
          if (
            this.velocity.length() < 0.95 &&
            p.rightHand.distanceTo(this.ball) < 0.135 &&
            p.leftHand.distanceTo(this.ball) < 0.135
          ) {
            this.stats[p.team].recoveries++
            this.take(p)
          }
        }
      }
    }
  }
}

export function createGame(seed: number) {
  return new Dodgeball(seed)
}
