import { Vector3 as V } from 'three'
import { BallSpin } from '../match/spin'
import type { Point, Side, SportGame } from '../match/contract'
import {
  advance,
  clamp,
  court,
  descent,
  dt,
  facing,
  landing,
  launch,
  netFault,
  other,
  point,
  predict,
  radius,
  timeAtX,
  won,
} from './flight'
import { mix, ramp } from './footwork'
import { Athlete, atPalm, type Stroke } from './motion'
import trained from './policy.json'

export type Policy = typeof trained
type Attempt = { player: Athlete; kind: Stroke; tick: number }
type Contact = {
  kind: Stroke
  player: number
  tick: number
  fraction: number
  position: Point
  velocity: Point
}
const teams = ['Blue', 'Coral']
const seconds = (t: number) => Math.round(t / dt)

export function createGame(seed: number) {
  return new Volleyball(seed)
}

export class Volleyball implements SportGame {
  private readonly spin = new BallSpin(radius)
  readonly ballRotation = this.spin.rotation
  readonly court = court
  readonly radius = radius
  readonly players = Array.from({ length: 6 }, (_, id) => new Athlete(id < 3 ? 0 : 1, id))
  readonly score: [number, number] = [0, 0]
  ball = point()
  velocity = point()
  winner: Side | null = null
  get decided() {
    return won(this.score, this.serving)
  }
  phase = 'Service'
  detail = ''
  tick = 0
  serving: Side = 0
  lastContact: Contact | null = null
  readonly stats = {
    Serve: 0,
    Receive: 0,
    Set: 0,
    Spike: 0,
    Block: 0,
    Dig: 0,
    out: 0,
    net: 0,
    longest: 0,
  }
  private rotation = [0, 0]
  private previous = point()
  private attempt: Attempt | null = null
  private blocker: Athlete | null = null
  private touchesInRally = 0
  private readyAt = 0
  private tossAt = 0
  private liftFrom = point()
  private liftTo = point()
  private lastTeam: Side = 0
  private rng: number
  // One call per contact. Keep the trained policy in charge of every other touch.
  nextServe?: { depth?: 'short' | 'deep'; side?: 'left' | 'right' | 'middle' }
  nextSpike?: 'line' | 'cross'

  constructor(
    seed: number,
    readonly policy: Policy = trained,
  ) {
    this.rng = seed >>> 0
    this.serving = this.random() < 0.5 ? 0 : 1
    this.formation()
    for (const p of this.players) Object.assign(p.pos, p.aim)
    this.hold()
    this.animate()
  }

  get clock() {
    return this.tick * dt
  }

  private random() {
    this.rng = (this.rng + 0x6d2b79f5) >>> 0
    let x = Math.imul(this.rng ^ (this.rng >>> 15), this.rng | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }

  private between(lo: number, hi: number) {
    return lo + this.random() * (hi - lo)
  }

  private slot(team: Side, index: number) {
    return this.players[team * 3 + ((this.rotation[team] + index) % 3)]
  }

  private formation() {
    const s = this.serving,
      r = other(s),
      f = facing(s)
    const { receiveDepth, receiveWidth } = this.policy
    this.slot(s, 0).run(-f * 1.25, 0)
    this.slot(s, 1).run(-f * 7.68, -f * 1.72)
    this.slot(s, 2).run(-f * 4.4, f * 1.92)
    this.slot(r, 0).run(f * 1.55, 0)
    this.slot(r, 1).run(f * receiveDepth, f * receiveWidth)
    this.slot(r, 2).run(f * receiveDepth, -f * receiveWidth)
  }

  private hold() {
    this.spin.omega.set(0, 0, 0)
    this.ballRotation.identity()
    const server = this.slot(this.serving, 1)
    const f = facing(this.serving)
    // Retire the dead ball where it stopped. The replacement arrives on the
    // open palm and rises with it to the same release point as the first serve.
    this.liftTo = point(server.pos.x + 0.41 * f, server.pos.y + 0.16 * f, 1.34)
    const palm = server.leftHand
    this.liftFrom = this.tick ? point(palm.x, palm.y, palm.z + 0.13) : this.liftTo
    this.ball = { ...this.liftFrom }
    this.velocity = point()
    this.lastTeam = this.serving
    this.tossAt = this.tick + seconds(0.5)
    this.phase = 'Service'
    const max = Math.max(...this.score)
    const state = max < 14 ? 'First to 15' : this.score[0] === this.score[1] ? 'Deuce' : 'Match point'
    this.detail = `${state} · ${teams[this.serving]} to serve`
  }

  private queue(player: Athlete, kind: Stroke, ticks: number) {
    const tick = this.tick + ticks
    player.prepare(kind, predict(this.ball, this.velocity, ticks * dt), tick * dt, this.clock)
    this.attempt = { player, kind, tick }
  }

  private toss() {
    const server = this.slot(this.serving, 1)
    const f = facing(this.serving)
    const target = point(server.pos.x + f * 0.32, server.pos.y - f * 0.21, 2.575)
    const ticks = seconds(0.79)
    this.velocity = launch(this.ball, target, ticks * dt)
    this.queue(server, 'Serve', ticks)
    this.phase = 'Toss'
    this.detail = `${teams[this.serving]} · Jump serve`
  }

  private defend(team: Side, lane: number) {
    const { digDepth, digWidth, shade } = this.policy
    const f = facing(team)
    this.slot(team, 0).run(-f * 0.98, lane * 0.44)
    this.slot(team, 1).run(-f * digDepth, -f * digWidth + lane * shade)
    this.slot(team, 2).run(-f * digDepth, f * digWidth + lane * shade)
  }

  private receive(team: Side, kind: 'Receive' | 'Dig') {
    const t = descent(this.ball, this.velocity, kind === 'Receive' ? 1.05 : 0.83)
    const p = predict(this.ball, this.velocity, t)
    const distance = (bot: Athlete) => Math.hypot(bot.pos.x - p.x + facing(team) * 0.5, bot.pos.y - p.y)
    const a = this.slot(team, 1),
      b = this.slot(team, 2)
    const player = distance(a) < distance(b) ? a : b
    this.queue(player, kind, seconds(t))
    if (kind === 'Receive') player.reactAt = this.clock + timeAtX(this.ball, this.velocity, 0) - 0.19
    // A short deflection can be taken by the middle robot. In that case
    // one of the wings must take the second ball.
    const middle = this.slot(team, 0)
    if (this.lastContact?.kind === 'Block' && distance(middle) < distance(player)) {
      player.action = null
      player.run(-facing(team) * 2.95, player.pos.y)
      this.queue(middle, kind, seconds(t))
    } else {
      middle.run(-facing(team) * 1.74, p.y * 0.18)
    }
  }

  private serve(player: Athlete) {
    const f = facing(player.team)
    const { depth, side } = this.nextServe ?? {}
    this.nextServe = undefined
    const distance = depth === 'deep' ? 6.5 : depth === 'short' ? 3.5 : this.between(3.45, 7.22)
    const lane = side ? f * { left: 3, middle: 0, right: -3 }[side] : this.between(-3.93, 3.93)
    const destination = point(f * distance, lane, radius)
    let time = this.between(0.99, 1.19)
    // A short serve needs a little more loft to clear the tape.
    this.velocity = launch(this.ball, destination, time)
    while (
      predict(this.ball, this.velocity, timeAtX(this.ball, this.velocity, 0)).z <
      court.netHeight + radius + 0.025
    ) {
      time += 0.035
      this.velocity = launch(this.ball, destination, time)
    }
    this.defend(player.team, destination.y)
    this.receive(other(player.team), 'Receive')
  }

  private pass(player: Athlete) {
    const team = player.team,
      f = facing(team)
    const middle = this.slot(team, 0)
    const setter = middle === player ? this.slot(team, 1) : middle
    const hitter =
      this.slot(team, 1) === player || setter === this.slot(team, 1)
        ? this.slot(team, 2)
        : this.slot(team, 1)
    const lane = (hitter === this.slot(team, 1) ? -f : f) * this.between(1.65, 2.86)
    const target = point(
      -f * this.between(1.15, 1.68),
      clamp(this.ball.y * 0.22 + this.between(-0.28, 0.28), -1.2, 1.2),
      1.97,
    )
    const ticks = seconds(this.between(1.23, 1.48))
    this.velocity = launch(this.ball, target, ticks * dt)
    this.queue(setter, 'Set', ticks)
    hitter.run(-3.05 * f, lane)
    player.run(-f * 3.75, -lane * 0.62)
    this.defend(other(team), lane)
  }

  private set(player: Athlete, passer: number) {
    const team = player.team,
      f = facing(team)
    const hitter = this.players.find((p) => p.team === team && p !== player && p.id !== passer)!
    const target = point(-f * this.between(0.68, 1.02), hitter.aim.y + this.between(-0.39, 0.39), 2.72)
    const ticks = seconds(this.between(1.12, 1.35))
    this.velocity = launch(this.ball, target, ticks * dt)
    this.queue(hitter, 'Spike', ticks)
    player.run(-f * 2.1, target.y * 0.51)
    this.players[passer].run(-f * 3.52, -target.y * 0.58)
    this.defend(other(team), target.y)
    const blocker = this.slot(other(team), 0)
    // The middle reads the set before the hitter has chosen the final angle.
    const read = this.policy.blockRead * target.y + this.between(-0.44, 0.44)
    blocker.prepare(
      'Block',
      point(f * 0.255, read, 2.56),
      (this.tick + ticks + seconds(0.09)) * dt,
      this.clock,
    )
    this.blocker = blocker
  }

  private spike(player: Athlete) {
    const f = facing(player.team)
    // Show line, then cut cross-court if the block closed the sideline.
    const wall = this.blocker!
    const sealed = Math.abs(wall.pos.y - this.ball.y) < 0.34
    const line = this.nextSpike ? this.nextSpike === 'line' : this.random() < (sealed ? 0.17 : 0.48)
    this.nextSpike = undefined
    const angle = Math.sign(this.ball.y) * (line ? 1 : -1)
    const destination = point(f * this.between(3.8, 7.28), angle * this.between(0.26, 4.16), radius)
    const distance = Math.hypot(destination.x - this.ball.x, destination.y - this.ball.y)
    this.velocity = launch(
      this.ball,
      destination,
      clamp(distance / this.between(12.2, 17.5), 0.405, 0.68),
    )
    this.receive(other(player.team), 'Dig')
  }

  private block(player: Athlete) {
    const f = facing(player.team)
    const destination = point(f * this.between(1.55, 4.1), this.ball.y * this.between(0.28, 1.21), radius)
    this.velocity = launch(this.ball, destination, this.between(0.455, 0.695))
    this.receive(other(player.team), 'Dig')
  }

  private hit(player: Athlete, kind: Stroke, fraction = 1) {
    if (fraction < 1) {
      const before = this.previous,
        ball = this.ball
      ball.x = before.x + (ball.x - before.x) * fraction
      ball.y = before.y + (ball.y - before.y) * fraction
      ball.z = before.z + (ball.z - before.z) * fraction
    }
    this.attempt = null
    if (kind !== 'Spike') this.blocker = null
    const incoming = new V().copy(this.velocity)
    const previous = this.lastContact
    this.lastTeam = player.team
    this.lastContact = {
      kind,
      player: player.id,
      tick: this.tick,
      fraction,
      position: { ...this.ball },
      velocity: point(),
    }
    this.stats[kind]++
    ++this.touchesInRally
    this.stats.longest = Math.max(this.stats.longest, this.touchesInRally)
    this.phase = kind === 'Serve' ? 'Jump serve' : kind
    this.detail = `${teams[player.team]} · ${this.touchesInRally} ${this.touchesInRally === 1 ? 'contact' : 'contacts'}`
    switch (kind) {
      case 'Serve':
        this.serve(player)
        break
      case 'Receive':
      case 'Dig':
        this.pass(player)
        break
      case 'Set':
        this.set(player, previous!.player)
        break
      case 'Spike':
        this.spike(player)
        break
      case 'Block':
        this.block(player)
        break
    }
    this.lastContact.velocity = { ...this.velocity }
    // A single hand brushes the ball during the overhead swing. The
    // two-handed pass and set instead use the centre of the platform.
    const drive = kind === 'Serve' || kind === 'Spike'
    const hand = new V().copy(player.rightHand)
    const before = new V().copy(player.previousRight)
    if (!drive) {
      hand.lerp(player.leftHand, 0.5)
      before.lerp(player.previousLeft, 0.5)
    }
    const surface = hand.clone().sub(before).divideScalar(dt)
    const normal = new V().copy(this.ball).sub(before.lerp(hand, fraction)).normalize()
    const impulse = incoming.distanceTo(this.velocity)
    this.spin.strike(normal, surface.sub(incoming), impulse, drive ? 0.32 : 0.12)
  }

  private award(team: Side, reason: string) {
    this.score[team]++
    this.phase = 'Point'
    this.detail = `${teams[team]} · ${reason}`
    this.attempt = null
    this.blocker = null
    this.touchesInRally = 0
    if (this.serving !== team) this.rotation[team] = (this.rotation[team] + 1) % 3
    this.serving = team
    if (this.decided) {
      // Brake on the ground, retaining the current jump and follow-through.
      for (const p of this.players) p.reactAt = Infinity
      return
    }
    this.readyAt = this.tick + seconds(2.42)
    this.formation()
  }

  private liveBall() {
    const before = this.previous,
      ball = this.ball
    Object.assign(before, ball)
    advance(ball, this.velocity)
    const fault = netFault(before, ball)
    if (fault) {
      this.stats.net++
      if (fault === 'Net') {
        ball.x = Math.sign(before.x) * radius
        this.velocity.x *= -0.25
        this.velocity.y *= 0.52
        this.velocity.z *= 0.52
      }
      this.award(other(this.lastTeam), fault)
      return
    }
    if (ball.z <= radius) {
      const t = (radius - before.z) / (ball.z - before.z)
      ball.x = before.x + (ball.x - before.x) * t
      ball.y = before.y + (ball.y - before.y) * t
      ball.z = radius
      const { winner, out } = landing(ball, this.lastTeam)
      if (out) this.stats.out++
      const kind = this.lastContact?.kind
      this.award(
        winner,
        out
          ? 'Out'
          : kind === 'Serve'
            ? 'Ace'
            : kind === 'Block'
              ? 'Stuff block'
              : kind === 'Spike'
                ? 'Kill'
                : 'Ball down',
      )
      this.bounce()
      return
    }
    const b = this.blocker
    if (b && this.lastContact?.kind === 'Spike' && ball.x * facing(b.team) < 0) {
      const fraction = b.intercept(before, ball)
      if (fraction <= 1) {
        if (this.attempt) this.attempt.player.action = null
        this.hit(b, 'Block', fraction)
        return
      }
      if (Math.abs(ball.x) > 1.05) this.blocker = null
    }
    const pending = this.attempt
    if (pending && (pending.kind === 'Receive' || pending.kind === 'Dig')) {
      // Keep the platform live either side of the planned instant. A
      // moving forearm can meet a fast spike between two 120 Hz samples.
      const offset = this.tick - pending.tick
      if (offset > seconds(0.12)) this.attempt = null
      else if (offset >= -seconds(0.12)) {
        const t = pending.player.intercept(before, ball)
        if (t <= 1) this.hit(pending.player, pending.kind, t)
      }
      return
    }
    if (pending && this.tick === pending.tick) {
      const { player, kind } = pending
      const right = atPalm(ball, player.rightHand)
      const left = atPalm(ball, player.leftHand)
      this.attempt = null
      if (right || (kind !== 'Serve' && kind !== 'Spike' && left)) this.hit(player, kind)
    }
  }

  private bounce() {
    this.ball.z = radius
    this.velocity.z = Math.abs(this.velocity.z) * 0.49
    this.velocity.x *= 0.26
    this.velocity.y *= 0.26
    // A rebound below 2 mm would otherwise repeat indefinitely at 120 Hz.
    if (this.velocity.z <= 0.18) this.velocity = point()
    this.spin.ground(this.velocity, this.velocity.z)
  }

  private recover() {
    if (this.ball.z > radius || this.velocity.z !== 0) {
      advance(this.ball, this.velocity)
      if (this.ball.z <= radius) this.bounce()
    }
    if (!this.decided || this.ball.z > radius || this.velocity.z !== 0) return
    if (this.players.some((p) => p.action || p.leftFoot.z || p.rightFoot.z || p.vx || p.vy)) return
    this.phase = 'Match won'
    this.winner = this.serving
  }

  private animate() {
    const server = this.tick < this.tossAt ? this.slot(this.serving, 1) : null
    if (server) {
      const t = ramp((this.tick - this.readyAt) / seconds(0.3))
      this.ball.x = mix(this.liftFrom.x, this.liftTo.x, t)
      this.ball.y = mix(this.liftFrom.y, this.liftTo.y, t)
      this.ball.z = mix(this.liftFrom.z, this.liftTo.z, t)
    }
    for (const p of this.players) p.pose(this.clock, this.ball, p === server)
    if (server) {
      // Follow the reachable hand even if a turning shoulder limits the lift.
      const palm = server.leftHand
      Object.assign(this.ball, point(palm.x, palm.y, palm.z + 0.13))
    }
  }

  step() {
    if (this.winner !== null) return
    this.spin.step(dt)
    ++this.tick
    for (const p of this.players) p.move(this.clock)
    for (let i = 0; i < 6; i += 3) {
      this.players[i].separate(this.players[i + 1])
      this.players[i].separate(this.players[i + 2])
      this.players[i + 1].separate(this.players[i + 2])
    }
    if (this.tick === this.readyAt) this.hold()
    if (this.tick === this.tossAt) this.toss()
    this.animate()
    if (this.phase === 'Point') this.recover()
    else if (this.tick > this.tossAt) this.liveBall()
  }
}
