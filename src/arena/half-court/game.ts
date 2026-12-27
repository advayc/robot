import { Vector3 as V } from 'three'

// Metres, seconds, Z up. The basket is the origin in the floor plane.
export const rim = 3.048
export const ring = 0.237
export const radius = 0.12
export const board = 0.381
export const arc = 7.239
export const dt = 1 / 120
const gravity = 9.81
export const plays = ['Jump shot', 'Three-pointer', 'Layup', 'Dunk'] as const
export type Play = (typeof plays)[number]
type Phase = 'check' | 'swing' | 'drive' | 'gather' | 'flight' | 'rebound' | 'clear' | 'final'
export const clamp = (x: number) => Math.max(0, Math.min(1, x))
export const ease = (x: number) => {
  const u = clamp(x)
  return u * u * (3 - 2 * u)
}
export const forward = (a: number) => new V(Math.cos(a), Math.sin(a), 0)
export const point = (p: Player, x: number, y: number, z: number) =>
  new V(
    p.pos.x + x * Math.cos(p.yaw) - y * Math.sin(p.yaw),
    p.pos.y + x * Math.sin(p.yaw) + y * Math.cos(p.yaw),
    z,
  )
export function beyondArc(p: V) {
  return Math.abs(p.y) > 6.706 || (p.x < 0 && Math.hypot(p.x, p.y) > arc)
}

export class Player {
  pos = new V()
  goal = new V()
  velocity = new V()
  yaw = 0
  stride = 0
  jump = 0
  bend = 0
  contest = 0
  guard = 0
  reach = 0
  drive = 0
  follow = 0
  lift = 0
  dribble = 0
  dunk = 0
  hand = new V()
  readonly team: number
  constructor(readonly id: number) {
    this.team = Math.floor(id / 3)
    this.stride = id * 0.71
    this.guard = this.team
  }
  move(focus: V, speed: number, others: Player[]) {
    const delta = this.goal.clone().sub(this.pos)
    const target = delta
      .clone()
      .normalize()
      .multiplyScalar(Math.min(speed, delta.length() * 5))
    for (const p of others) {
      if (p === this) continue
      const sep = this.pos.clone().sub(p.pos),
        d = sep.length()
      if (d < 0.94) target.addScaledVector(sep, (7 * (0.94 - d)) / Math.max(0.001, d))
    }
    this.velocity.add(target.sub(this.velocity).clampLength(0, 17 * dt))
    const step = this.velocity.length() * dt
    this.pos.addScaledVector(this.velocity, dt)
    this.stride += (step * Math.PI) / (0.76 + this.velocity.length() * 0.126)
    const angle = Math.atan2(focus.y - this.pos.y, focus.x - this.pos.x) - this.yaw
    this.yaw += Math.max(-dt * 6, Math.min(dt * 6, Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.16))
  }
}

// Integrate a free ball. Score only a downward crossing inside the ring.
// Board, steel and floor return impulses along the local contact normal.
export class Ball {
  pos = new V()
  velocity = new V()
  spin = 0
  boardHit = false
  rimHit = false
  bounces = 0
  crossed = false
  launch(play: Play, aim: V) {
    this.crossed = this.boardHit = this.rimHit = false
    this.bounces = 0
    const delta = aim.clone().sub(this.pos)
    if (play === 'Dunk') {
      this.velocity.set(0.08 + aim.x * 12, aim.y * 12, -2.4)
      return
    }
    if (play === 'Layup') delta.x = board - radius - this.pos.x + (board - radius - aim.x) / 0.73
    const time = play === 'Layup' ? 0.61 : play === 'Three-pointer' ? 1.19 : 0.96
    this.velocity.copy(delta).divideScalar(time)
    this.velocity.z += (gravity * time) / 2
  }
  step() {
    const p = this.pos,
      v = this.velocity,
      z = p.z
    p.addScaledVector(v, dt)
    p.z -= (gravity * dt * dt) / 2
    v.z -= gravity * dt
    this.spin -= dt * 12
    if (v.x > 0 && p.x > board - radius && p.x < board && Math.abs(p.y) < 1 && p.z > 2.83 && p.z < 4.06) {
      p.x = board - radius - (p.x - board + radius) * 0.73
      v.x *= -0.73
      this.boardHit = true
    }
    const r = Math.hypot(p.x, p.y)
    if (r > 0 && Math.abs(p.z - rim) < radius + 0.01) {
      const n = new V(p.x - (ring * p.x) / r, p.y - (ring * p.y) / r, p.z - rim)
      const depth = radius + 0.009 - n.length()
      if (depth > 0) {
        n.normalize()
        p.addScaledVector(n, depth)
        if (v.dot(n) < 0) v.addScaledVector(n, -1.62 * v.dot(n))
        this.rimHit = true
      }
    }
    if (z >= rim && p.z < rim && Math.hypot(p.x, p.y) < ring - radius && !this.crossed) {
      this.crossed = true
      v.x *= 0.22
      v.y *= 0.22
    }
    if (p.z < radius && v.z < 0) {
      p.z = radius
      v.z *= -0.76
      v.x *= 0.75
      v.y *= 0.75
      this.bounces++
    }
    // The padded baseline and sidelines bound a loose ball.
    if (p.x > 1.5 && v.x > 0) v.x *= -0.63
    if (Math.abs(p.y) > 7.4 && v.y * p.y > 0) v.y *= -0.63
    if (p.x < -12 && v.x < 0) v.x *= -0.63
  }
}

const hoop = new V(0, 0, rim)
const setTime = 0.57
export class HalfCourt {
  readonly players = Array.from({ length: 6 }, (_, id) => new Player(id))
  readonly ball = new Ball()
  score = [0, 0]
  team = 0
  handler = this.players[0]
  shooter = this.players[1]
  rebounder = this.players[3]
  phase: Phase = 'check'
  time = 0
  clock = 0
  possession = 0
  play: Play = 'Jump shot'
  next: Play | null = null
  timing: number | null = null
  get meter() {
    return clamp(this.time / setTime)
  }
  releaseShot() {
    if (this.phase !== 'gather' || this.timing !== null) return
    this.timing = this.meter - 0.81
  }
  points = 0
  madeAt = -10
  shotAt = -10
  shotFrom = new V()
  release = new V()
  private lane = 1
  private passStart = new V()
  private catchPoint = new V()
  private passTime = 0
  private seed: number
  private takeoff = new V()
  private dir = new V()
  private gatherStart = new V()
  private elapsedBounce = 0
  private turn = 0
  private startYaw = 0
  private checkSpot = new V(-7.95, 0, 0)

  constructor(seed = 711) {
    this.seed = seed
    for (const p of this.players) {
      p.pos.copy(this.spot(p))
      p.goal.copy(p.pos)
      p.yaw = p.team ? Math.PI : Math.atan2(-p.pos.y, -p.pos.x)
    }
    this.handler.reach = 1
    this.ball.pos.copy(point(this.handler, 0.42, -0.08, 1.36))
    this.handler.hand.copy(this.ball.pos)
  }
  private random() {
    this.seed = (1664525 * this.seed + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  private spot(p: Player) {
    const slot = p.id % 3
    const base = slot === 0 ? this.checkSpot.clone() : new V(-5.66, (slot === 1 ? 1 : -1) * 5.48, 0)
    return p.team === this.team ? base : base.multiplyScalar(0.74)
  }
  private enter(phase: Phase) {
    this.phase = phase
    this.time = 0
  }
  private open() {
    const wings = this.players.filter((p) => p.team === this.team && p !== this.handler)
    const receiver = wings[this.possession % 2]
    this.shooter = receiver
    this.lane = receiver.pos.y >= 0 ? 1 : -1
    this.play = this.next ?? plays[[0, 2, 1, 3, 2, 0, 3, 1][this.possession % 8]]
    this.next = null
    this.points = 0
    this.timing = null
    this.enter('swing')
  }
  private get driving() {
    return this.play === 'Dunk' || this.play === 'Layup'
  }
  private target() {
    const d =
      this.play === 'Three-pointer'
        ? 7.84
        : this.play === 'Jump shot'
          ? 4.35
          : this.play === 'Dunk'
            ? 1.42
            : 2.06
    const a = this.lane * (this.driving ? 0.54 : 0.67)
    return new V(-Math.cos(a) * d, Math.sin(a) * d, 0)
  }
  private routes() {
    const live = this.phase === 'drive' || this.phase === 'gather' || this.phase === 'flight'
    const pickup = this.phase === 'rebound'
    for (const p of this.players) {
      p.goal.copy(this.spot(p))
      if (pickup && p === this.rebounder) {
        p.goal.copy(this.ball.pos).addScaledVector(this.ball.velocity, 0.12)
        p.goal.z = 0
        p.goal.x = Math.min(1.25, p.goal.x)
      } else if (this.phase === 'clear' && p === this.handler) p.goal.copy(this.checkSpot)
      else if (this.phase === 'check' || this.phase === 'swing' || this.phase === 'clear') {
        if (p === this.handler) p.goal.copy(this.checkSpot)
        else if (p.team === this.team) {
          const wing = this.players.find((a) => a.team === this.team && a !== this.handler)
          p.goal.set(-5.66, wing === p ? 5.48 : -5.48, 0)
        }
      } else if (live && p.team === this.team) {
        if (p === this.shooter) p.goal.copy(this.target())
        else if (p === this.players[this.team * 3]) p.goal.set(-6.6, -this.lane * 2.6, 0)
        else p.goal.set(-1.62, -this.lane * 4.56, 0)
      }
    }
    for (const p of this.players) {
      if (p.team === this.team || pickup) continue
      const mark = this.players[this.team * 3 + (p.id % 3)]
      if (live && mark === this.shooter) {
        // Close out from the side, leaving a lane to the board.
        const near = this.driving ? 0.38 : 1.44
        p.goal.copy(mark.pos).addScaledVector(forward(mark.yaw), near)
        p.goal.y += this.lane * (this.driving ? 1.23 : 0.68)
      } else p.goal.copy(mark.goal).multiplyScalar(0.73)
    }
    for (const p of this.players) {
      if (
        p === this.shooter &&
        (this.phase === 'gather' || (this.phase === 'flight' && this.time <= 0.76))
      )
        continue
      let focus = p.team === this.team ? hoop : this.handler.pos
      if (p.team !== this.team && live) focus = this.shooter.pos
      if (this.phase === 'swing' && p === this.handler) focus = this.shooter.pos
      if (pickup || this.phase === 'flight') focus = this.ball.pos
      if (this.phase === 'clear' && p === this.handler && p.pos.distanceTo(this.checkSpot) > 0.85)
        focus = this.checkSpot
      if (
        this.phase === 'drive' &&
        p === this.shooter &&
        this.driving &&
        p.pos.distanceTo(this.target()) > 1
      )
        focus = this.target()
      const pace =
        p === this.shooter && this.phase === 'drive'
          ? this.driving
            ? 4.85
            : 3.52
          : p.team !== this.team
            ? 3.95
            : 3.58
      p.move(focus, pace, this.players)
    }
    // Resolve crossing cuts without displacing a player in a planted shot.
    for (let i = 1; i < this.players.length; i++)
      for (let j = 0; j < i; j++) {
        const a = this.players[i],
          b = this.players[j]
        const separation = a.pos.clone().sub(b.pos)
        const overlap = 0.745 - separation.length()
        if (overlap <= 0) continue
        const share = a === this.handler ? 0 : b === this.handler ? 1 : 0.5
        separation.normalize().multiplyScalar(overlap)
        a.pos.addScaledVector(separation, share)
        b.pos.addScaledVector(separation, share - 1)
      }
  }
  private pass() {
    const t = this.time,
      from = this.handler,
      to = this.shooter
    from.reach = 1 - ease((t - 0.34) / 0.28)
    to.reach = ease((t - 0.26) / 0.38)
    if (t < 0.34) {
      this.ball.pos.copy(point(from, 0.42, -0.08, 1.36)).lerp(point(from, 0.68, 0, 1.51), ease(t / 0.34))
      this.passStart.copy(this.ball.pos)
      this.catchPoint.copy(point(to, 0.44, -0.08, 1.36))
      this.passTime = this.passStart.distanceTo(this.catchPoint) / 10.4
      from.hand.copy(this.ball.pos)
      to.hand.copy(this.catchPoint)
      return
    }
    const u = clamp((t - 0.34) / this.passTime)
    this.ball.pos.lerpVectors(this.passStart, this.catchPoint, u)
    this.ball.pos.z += 0.5 * gravity * this.passTime ** 2 * u * (1 - u)
    this.ball.spin -= dt * 9
    to.hand.copy(this.catchPoint)
    if (u === 1) {
      this.handler = to
      this.elapsedBounce = 0
      this.enter('drive')
    }
  }
  private dribble(p: Player) {
    this.elapsedBounce += dt
    const u = (this.elapsedBounce % 0.52) / 0.52
    // Accelerate down off the palm, reverse at the floor, return to the hand.
    const t = Math.abs(2 * u - 1)
    const weight = ease(this.elapsedBounce / 0.24)
    const high = 1.13 - 0.12 * clamp(p.velocity.length() / 4)
    const b = point(p, 0.42, -0.425, radius + (high - radius) * (1.43 * t - 0.43 * t * t))
    this.ball.pos.lerpVectors(this.catchPoint, b, weight)
    this.ball.spin -= dt * 3
    p.dribble = weight
    p.bend = (1 - weight) * clamp(1.2 - this.catchPoint.z)
    p.reach = 1
    p.hand.copy(point(p, 0.42, -0.425, 0.83 + (high - 0.83) * ease(t))).lerp(this.catchPoint, 1 - weight)
  }
  private plant() {
    const p = this.shooter
    this.gatherStart.copy(this.ball.pos)
    this.takeoff.copy(p.pos)
    this.dir.copy(p.pos).negate().normalize()
    this.shotFrom.copy(p.pos)
    this.startYaw = p.yaw
    const turn = Math.atan2(this.dir.y, this.dir.x) - p.yaw
    this.turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    this.enter('gather')
  }
  private shotPose(t: number) {
    const p = this.shooter,
      dunk = this.play === 'Dunk',
      lay = this.play === 'Layup'
    const rise = dunk ? 1.045 : lay ? 0.595 : 0.32
    const flight = Math.sqrt((8 * rise) / gravity)
    const u = clamp((t - setTime) / flight + 0.5)
    const move = dunk ? this.takeoff.length() - 0.53 : lay ? 0.99 : 0.115
    const travel = t <= setTime ? ease(t / setTime) : 1
    const coast = dunk ? 0.145 : lay ? 0.64 : 0.12
    const landing = ease((t - setTime) / (0.5 * flight + 0.14))
    p.pos.copy(this.takeoff).addScaledVector(this.dir, move * travel + coast * landing)
    p.velocity.multiplyScalar(0.86)
    p.yaw = this.startYaw + this.turn * ease(t / 0.19)
    p.jump = rise * 4 * u * (1 - u)
    const load = ease(t / 0.17) - ease((t - 0.17) / 0.19)
    p.bend = load + 0.78 * (ease((u - 0.78) / 0.22) - ease((t - setTime - flight * 0.5) / 0.31))
    p.drive = this.driving ? Math.sin(Math.PI * u) : 0
    p.lift = ease((t - 0.085) / 0.49) * (1 - ease((t - setTime - 0.21) / 0.49))
    p.dribble = 1 - ease(t / 0.17)
    p.dunk = dunk ? ease((t - 0.21) / 0.22) : 0
    p.follow = ease((t - setTime) / 0.14) * (1 - ease((t - setTime - 0.31) / 0.43))
    p.reach = 1 - ease((t - setTime - 0.26) / 0.5)
    if (t <= setTime) {
      const pocket = point(p, 0.44, -0.15, 1.15 - 0.21 * load)
      const set = point(p, 0.39, -0.126, 1.95)
      const end = point(p, lay ? 0.46 : 0.39, -0.14, lay ? 2.21 : 2.3)
      const target = pocket.lerp(set, ease((t - 0.13) / 0.3)).lerp(end, ease((t - 0.39) / 0.18))
      if (dunk) {
        // Raise the ball on the near side before reaching across the front rim.
        const above = point(p, 0.295, -0.15, 2.309)
        const down = point(p, 0.53, 0, 2.203)
        target.copy(pocket).lerp(above, ease((t - 0.018) / 0.393))
        target.x += this.dir.x * 0.13 * Math.sin(clamp(t / 0.41) * Math.PI)
        target.y += this.dir.y * 0.13 * Math.sin(clamp(t / 0.41) * Math.PI)
        target.lerp(down, ease((t - 0.41) / 0.16))
      }
      target.z += p.jump
      this.ball.pos.lerpVectors(this.gatherStart, target, ease(t / 0.14))
      p.hand.copy(this.ball.pos)
    } else {
      p.hand.copy(
        dunk
          ? point(p, 0.53, 0, 2.203 + p.jump)
          : point(p, lay ? 0.46 : 0.39, -0.14, (lay ? 2.21 : 2.3) + p.jump),
      )
    }
  }
  private shoot() {
    this.shotPose(setTime)
    this.shotAt = this.clock
    this.release.copy(this.ball.pos)
    const defender = this.players[(1 - this.team) * 3 + (this.shooter.id % 3)]
    const pressure = clamp((2.1 - defender.pos.distanceTo(this.shooter.pos)) / 1.3)
    const spread =
      this.play === 'Three-pointer'
        ? 0.198
        : this.play === 'Jump shot'
          ? 0.154
          : this.play === 'Layup'
            ? 0.113
            : 0
    const aimError = (this.random() - 0.5) * spread * (1 + 0.8 * pressure)
    const target = hoop.clone().add(new V(aimError, (this.random() - 0.5) * spread, 0))
    if (this.timing !== null) {
      const miss = Math.sign(this.timing) * Math.max(0, Math.abs(this.timing) - 0.08)
      target.lerp(hoop, 0.84).addScaledVector(this.dir, 0.98 * miss)
    }
    this.ball.launch(this.play, target)
    this.enter('flight')
  }
  private recover() {
    const other = 1 - this.team
    const p = this.players
      .filter((p) => p.team === other)
      .sort((a, b) => a.pos.distanceToSquared(this.ball.pos) - b.pos.distanceToSquared(this.ball.pos))[0]
    this.rebounder = p
    this.enter('rebound')
  }
  step() {
    if (this.phase === 'final') return
    this.time += dt
    this.clock += dt
    for (const p of this.players) {
      p.guard += ((p.team === this.team ? 0 : 1) - p.guard) * 0.09
      p.reach = p.drive = p.lift = p.follow = p.jump = p.bend = p.dribble = p.dunk = 0
      const contest = p.team !== this.team && p.id % 3 === this.shooter.id % 3
      const close =
        this.phase === 'gather' ? this.time : this.phase === 'flight' ? setTime + this.time : 0
      p.contest = contest ? ease((close - 0.14) / 0.36) * (1 - ease((close - 0.72) / 0.48)) : 0
      p.jump = 0.29 * Math.sin(Math.PI * clamp((close - 0.36) / 0.49)) * p.contest
    }
    this.routes()
    const p = this.handler
    switch (this.phase) {
      case 'check':
        p.reach = 1
        p.hand.copy(point(p, 0.42, -0.08, 1.36))
        if (this.possession > 0) {
          p.dribble = 1 - ease(this.time / 0.24)
          p.hand.lerp(this.catchPoint, p.dribble)
        }
        this.ball.pos.copy(p.hand)
        if (
          this.time > 0.52 &&
          this.players.filter((q) => q.team === this.team).every((q) => q.pos.distanceTo(q.goal) < 0.15)
        )
          this.open()
        break
      case 'swing':
        this.pass()
        break
      case 'drive':
        this.dribble(p)
        if (this.time > 0.3 && p.pos.distanceTo(this.target()) < 0.19 && this.ball.pos.z > 0.84)
          this.plant()
        break
      case 'gather':
        if (this.time >= setTime) this.shoot()
        else this.shotPose(this.time)
        break
      case 'flight':
        if (this.time <= 0.76) this.shotPose(setTime + this.time)
        this.ball.step()
        if (this.ball.crossed && this.points === 0) {
          this.points = beyondArc(this.shotFrom) ? 3 : 2
          this.score[this.team] += this.points
          this.madeAt = this.clock
        }
        if (this.time > 0.76 && (this.ball.pos.z < 2.4 || this.time > 2.5)) this.recover()
        break
      case 'rebound': {
        this.ball.step()
        const q = this.rebounder,
          b = this.ball.pos,
          dist = Math.hypot(q.pos.x - b.x, q.pos.y - b.y)
        q.reach = clamp((1.2 - dist) * 1.55)
        q.hand.copy(b)
        q.bend = q.reach * clamp(1.2 - b.z)
        if ((dist < 0.66 && b.z < 1.68 && b.z > 0.57) || (dist < 0.55 && this.ball.bounces > 1)) {
          if (this.score[this.team] >= 11) {
            this.enter('final')
            break
          }
          this.team = 1 - this.team
          this.handler = q
          this.possession++
          this.catchPoint.copy(b)
          this.elapsedBounce = 0
          this.enter('clear')
        }
        break
      }
      case 'clear':
        this.dribble(p)
        if (p.pos.distanceTo(this.checkSpot) < 0.15 && this.ball.pos.z > 0.96) {
          this.catchPoint.copy(this.ball.pos)
          this.enter('check')
        }
        break
    }
  }
}
