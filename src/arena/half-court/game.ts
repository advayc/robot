import { Vector3 as V } from 'three'
import { Ball, arc, dt, gravity, mass, palmForce, playerMass, rim } from './dynamics'
import { choosePlay, finishSpot, plays, type Play, steer } from './team'
import motor from './finish.json'
export { Ball, arc, board, dt, radius, rim, ring } from './dynamics'
export { plays, type Play }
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
  vertical = 0
  landing = 0
  // Root translation and the jump share the same physical clock. A player
  // cannot change course in the air or push off again before landing.
  move(focus: V, a: V) {
    if (this.jump === 0) this.velocity.addScaledVector(a, dt)
    this.pos.addScaledVector(this.velocity, dt)
    const step = this.velocity.length() * dt
    this.stride += (step * Math.PI) / (0.76 + this.velocity.length() * 0.126)
    if (this.jump > 0) return
    const angle = Math.atan2(focus.y - this.pos.y, focus.x - this.pos.x) - this.yaw
    this.yaw += Math.max(-dt * 6, Math.min(dt * 6, Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.16))
  }

  rise() {
    if (this.vertical !== 0 || this.jump > 0) {
      this.jump += this.vertical * dt - (gravity * dt * dt) / 2
      this.vertical -= gravity * dt
      if (this.jump < 0) {
        this.jump = this.vertical = 0
        this.landing = 0.26
      }
    }
    if (this.landing > 0) {
      this.bend = Math.sin((Math.PI * this.landing) / 0.26) * 0.73
      this.landing = Math.max(0, this.landing - dt)
    }
  }
}

const hoop = new V(0, 0, rim)
export class HalfCourt {
  readonly players = Array.from({ length: 6 }, (_, id) => new Player(id))
  readonly ball = new Ball()
  score = [0, 0]
  team = 0
  handler = this.players[0]
  private passer = this.handler
  shooter = this.players[1]
  rebounder = this.players[3]
  phase: Phase = 'check'
  time = 0
  clock = 0
  possession = 0
  play: Play = 'Jump shot'
  next: Play | null = null
  timing: number | null = null
  get canRelease() {
    return this.phase === 'gather' && this.tick <= motor.release[this.style] - motor.contact
  }
  get meter() {
    return clamp(this.tick / (motor.release[this.style] - motor.contact))
  }
  releaseShot() {
    if (!this.canRelease || this.timing !== null) return
    this.timing = this.meter - 0.81
  }
  points = 0
  madeAt = -10
  shotAt = -10
  shotFrom = new V()
  release = new V()
  private lane = 1
  blocked = false
  private coverage = 0
  private wing = this.players[1]
  private attack = new V()
  private wingSpread = 0
  private catchPoint = new V()
  private gripTarget = new V()
  private force = new V()
  private seed: number
  private checkSpot = new V(-7.95, 0, 0)
  private tick = 0
  private usage: Partial<Record<Play, number>> = {}
  private pushTicks = 0
  private freeDribble = false
  private carryTime = 0
  private get style() {
    return plays.indexOf(this.play)
  }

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
    this.gripTarget.copy(this.ball.pos)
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
    this.tick = 0
    this.phase = phase
    this.time = 0
  }
  private open() {
    const { receiver, play } = choosePlay(
      this.players,
      this.handler,
      () => this.random(),
      this.next,
      this.usage,
    )
    this.passer = this.handler
    this.shooter = receiver
    this.lane = receiver.pos.y >= 0 ? 1 : -1
    this.play = play
    this.coverage = this.random()
    this.attack
      .copy(finishSpot(play, this.lane))
      .applyAxisAngle(new V(0, 0, 1), (this.random() - 0.5) * 0.18)
    this.next = null
    this.points = 0
    this.blocked = false
    this.timing = null
    this.enter('swing')
  }
  private get driving() {
    return this.play === 'Dunk' || this.play === 'Layup'
  }
  private target() {
    return this.attack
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
          p.goal.set(-5.66 + this.wingSpread, this.wing === p ? 5.48 : -5.48, 0)
        }
      } else if (live && p.team === this.team) {
        if (p === this.shooter) p.goal.copy(this.target())
        else if (p === this.passer) p.goal.set(-6.6, -this.lane * 2.6, 0)
        else p.goal.set(-1.62, -this.lane * 4.56, 0)
      }
    }
    for (const p of this.players) {
      if (p.team === this.team || pickup) continue
      const mark = this.players[this.team * 3 + (p.id % 3)]
      if (this.phase === 'clear' && mark === this.handler) {
        p.goal.copy(mark.goal).multiplyScalar(0.73)
        p.goal.y += this.lane * 1.65
      } else if (live && mark === this.shooter) {
        // Close out from the side, leaving a lane to the board.
        const near = this.driving ? 0.16 : 1.47 - 0.48 * this.coverage
        p.goal.copy(mark.pos).addScaledVector(forward(mark.yaw), near)
        p.goal.y += this.lane * (this.driving ? 1.54 - this.coverage * 0.53 : 1.03 - this.coverage * 0.91)
      } else p.goal.copy(mark.goal).multiplyScalar(0.73)
    }
    const accelerations = this.players.map((p) => {
      if (p === this.shooter && this.phase === 'gather') {
        // Brake into a plant, or stride through the restricted area. Aerial
        // motion consumes momentum built on the floor.
        const target = p.pos.clone().negate()
        const left = (motor.release[this.style] - this.tick + 1) * dt
        const v = this.driving ? (target.length() - (this.play === 'Dunk' ? 0.49 : 1.46)) / left : 0.25
        return target.setLength(Math.max(0, v)).sub(p.velocity).multiplyScalar(32).clampLength(0, 17)
      }
      const pace =
        p === this.shooter && this.phase === 'drive'
          ? this.driving
            ? 4.85
            : 3.52
          : p.team !== this.team
            ? 3.95
            : 3.58
      return steer(p, this.players, pace)
    })
    for (const p of this.players) {
      let focus = p.team === this.team ? hoop : this.handler.pos
      if (p.team !== this.team && live) focus = this.shooter.pos
      if (this.phase === 'swing' && p === this.handler) focus = this.shooter.pos
      if (pickup || (this.phase === 'flight' && p !== this.shooter)) focus = this.ball.pos
      if (this.phase === 'clear' && p === this.handler && p.pos.distanceTo(this.checkSpot) > 0.85)
        focus = this.checkSpot
      if (
        this.phase === 'drive' &&
        p === this.shooter &&
        this.driving &&
        p.pos.distanceTo(this.target()) > 1
      )
        focus = this.target()
      p.move(focus, accelerations[p.id])
    }
    for (let i = 1; i < this.players.length; i++)
      for (let j = 0; j < i; j++) {
        const a = this.players[i],
          b = this.players[j]
        const normal = a.pos.clone().sub(b.pos)
        const overlap = 0.745 - normal.length()
        if (overlap <= 0) continue
        normal.normalize()
        const closing = Math.min(0, a.velocity.dot(normal) - b.velocity.dot(normal))
        a.velocity.addScaledVector(normal, -0.5 * closing)
        b.velocity.addScaledVector(normal, 0.5 * closing)
        a.pos.addScaledVector(normal, 0.5 * overlap)
        b.pos.addScaledVector(normal, -0.5 * overlap)
      }
  }

  // The ball remains a free mass. All transfers use bounded hand forces
  // and impart the opposite impulse to the player's centre of mass.
  private push(p: Player, f: V) {
    this.ball.step(f)
    p.velocity.x -= (f.x * dt) / playerMass
    p.velocity.y -= (f.y * dt) / playerMass
    if (p.jump > 0) p.vertical -= (f.z * dt) / playerMass
    p.hand.copy(this.ball.pos)
    this.gripTarget.copy(p.hand)
  }
  private hold(p: Player, target: V) {
    const velocity = target.clone().sub(this.gripTarget).divideScalar(dt).clampLength(0, 7.2)
    this.push(p, this.ball.grip(target, velocity))
    this.gripTarget.copy(target)
    this.ball.omega *= 0.88
  }

  private pass() {
    const t = this.time,
      from = this.handler,
      to = this.shooter
    from.reach = 1 - ease((t - 0.32) / 0.25)
    to.reach = ease((t - 0.24) / 0.35)
    this.catchPoint.copy(point(to, 0.44, -0.08, 1.36))
    to.hand.copy(this.catchPoint)
    if (this.tick <= 30) {
      this.hold(from, point(from, 0.38, -0.06, 1.36))
    } else if (this.tick <= 38) {
      if (this.tick === 31) {
        const delta = this.catchPoint.clone().sub(this.ball.pos)
        const contact = 8 * dt,
          flight = delta.length() / 10.1
        const elapsed = contact + flight
        this.force.copy(delta).addScaledVector(this.ball.velocity, -elapsed)
        this.force.z += (gravity * elapsed * elapsed) / 2
        this.force.multiplyScalar(mass / (contact * (flight + contact / 2))).clampLength(0, 110)
      }
      this.push(from, this.force)
    } else {
      this.ball.step()
      this.contactBodies(from, to)
      if (this.ball.pos.distanceTo(this.catchPoint) < 0.066) {
        this.handler = to
        this.catch(to)
        this.enter('drive')
      } else if (this.time > 1.45) this.recover()
    }
  }

  private catch(p: Player) {
    p.hand.copy(this.ball.pos)
    this.gripTarget.copy(this.ball.pos)
    this.catchPoint.copy(this.ball.pos)
    this.freeDribble = false
    this.pushTicks = 0
    this.carryTime = 0
    this.ball.bounces = 0
    this.ball.crossed = false
  }
  private dribble(p: Player) {
    const b = this.ball,
      dist = p.pos.distanceTo(p.goal)
    const target = point(p, 0.39, -0.385, 1.075)
    p.reach = 1
    p.dribble = ease(this.time / 0.22)
    if (this.freeDribble) {
      b.step()
      this.contactBodies(p)
      p.hand.copy(target)
      p.hand.z -= 0.23 * clamp(1.11 - b.pos.z)
      const close = Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y)
      if (b.bounces) {
        const catchAt = b.pos.clone().setZ(Math.max(0.82, b.pos.z))
        p.hand.lerp(catchAt, ease((b.pos.z - 0.27) / 0.53))
      }
      if (b.bounces && b.pos.z > 0.82 && close < 0.93) {
        this.catch(p)
      } else if (b.bounces > 1 || close > 1.48) this.recover()
      return
    }
    this.carryTime += dt
    if (!this.pushTicks && this.carryTime > 0.22 && dist > 1.12 && p.velocity.length() > 1.2) {
      this.pushTicks = 6
      // Aim the bounce ahead of the running hand. Once off the palm the
      // only horizontal impulse available is friction from the floor.
      const ahead = p.goal
        .clone()
        .sub(p.pos)
        .clampLength(0, p.velocity.length() * (this.phase === 'clear' || !this.driving ? 0.419 : 0.477))
      this.force.copy(target).sub(b.pos).add(ahead).divideScalar(0.457)
      this.force.z = -3.48
      this.force.sub(b.velocity).multiplyScalar(mass / (dt * this.pushTicks))
      this.force.z += mass * gravity
      this.force.clampLength(0, 100)
    }
    if (this.pushTicks) {
      this.push(p, this.force)
      if (--this.pushTicks === 0) this.freeDribble = true
    } else {
      this.hold(p, this.catchPoint.clone().lerp(target, ease(this.carryTime / 0.17)))
      p.bend = (1 - ease(this.time / 0.22)) * clamp(1.2 - this.catchPoint.z)
    }
  }

  private plant() {
    this.shotFrom.copy(this.shooter.pos)
    this.catchPoint.copy(this.ball.pos)
    this.ball.resetContacts()
    this.enter('gather')
  }

  private gather() {
    const p = this.shooter,
      i = this.style,
      n = this.tick
    const load = motor.load[i],
      stance = motor.pushTicks[i],
      end = motor.release[i],
      start = end - motor.contact
    const dunk = this.play === 'Dunk',
      lay = this.play === 'Layup'
    if (n <= load) p.bend = ease(n / load)
    else if (n <= load + stance) {
      // The knee extends against the floor over a finite stance.
      p.bend = 1 - ((n - load) / stance) ** 2
      p.vertical += (motor.pushN[i] / playerMass - gravity) * dt
    } else p.rise()
    p.reach = 1
    p.drive = this.driving ? ease((n - load) / 24) : 0
    p.dribble = 1 - ease(n / 15)
    p.lift = ease((n - load * 0.65) / (end - load * 0.65))
    p.dunk = dunk ? ease((n - 24) / 25) : 0
    if (n <= start) {
      const low = point(p, 0.425, -0.154, 1.12 - 0.15 * p.bend)
      // Blend from the last live catch to the shooting pocket. Maintain
      // upward hand speed through the set point in one uninterrupted lift.
      const top = point(
        p,
        dunk ? 0.34 : lay ? 0.39 : 0.267,
        dunk ? -0.055 : -0.15,
        dunk ? 2.29 : lay ? 2.08 : 2.03,
      )
      const u = clamp((n - load * 0.76) / (start - load * 0.76))
      const path = low.lerp(top, ease(u) * (dunk ? 1 : 0.75) + u * (dunk ? 0 : 0.25))
      path.z += p.jump
      this.hold(p, this.catchPoint.clone().lerp(path, ease(n / 14)))
    } else {
      if (n === start + 1) {
        this.force = palmForce(this.ball, i, this.lane)
        const offset = this.timing ?? 0
        const miss = Math.sign(offset) * Math.max(0, Math.abs(offset) - 0.08)
        // Variations in hand loading under a closing guard change the
        // actual impulse. Timing input reduces that variability.
        const marker = this.players[3 * (1 - this.team) + (p.id % 3)]
        const pressure = clamp((2 - marker.pos.distanceTo(p.pos)) / 0.97)
        const noise = (this.timing === null ? 1 : 0.12) * (0.005 + 0.023 * pressure)
        const jitter = () => (this.random() + this.random() + this.random() - 1.5) * 0.79
        this.force.multiplyScalar(1 + miss * 0.32 + noise * jitter())
        this.force.applyAxisAngle(new V(0, 0, 1), noise * jitter())
      }
      // Tangential loading on the fingertips spins a thin spherical shell.
      const torque = dunk ? 0.18 : lay ? -0.72 : -1.25
      this.ball.omega += (torque * dt) / ((2 * mass * 0.12 ** 2) / 3)
      this.push(p, this.force)
    }
    if (n === end) {
      this.release.copy(this.ball.pos)
      this.shotAt = this.clock
      this.usage[this.play] = (this.usage[this.play] ?? 0) + 1
      this.enter('flight')
    }
  }
  private recover() {
    // After a make the defending team checks. On a miss the closest
    // available player can win the loose ball, including an attacker.
    const near = this.ball.pos.clone().addScaledVector(this.ball.velocity, 0.22).setZ(0)
    this.rebounder = this.players
      .filter((p) => this.points === 0 || p.team !== this.team)
      .sort((a, b) => a.pos.distanceToSquared(near) - b.pos.distanceToSquared(near))[0]
    this.enter('rebound')
  }
  private contactBodies(ignore?: Player, receiver?: Player) {
    const b = this.ball
    for (const p of this.players) {
      if (
        p === ignore ||
        p === receiver ||
        Math.abs(p.pos.x - b.pos.x) > 0.43 ||
        Math.abs(p.pos.y - b.pos.y) > 0.43
      )
        continue
      const centre = p.pos.clone().setZ(p.jump + 1.45 - 0.15 * p.bend)
      centre.z += Math.max(-0.23, Math.min(0.22, b.pos.z - centre.z))
      const motion = p.velocity.clone().setZ(p.vertical)
      if (b.deflect(centre, 0.165, motion, 1 / playerMass)) {
        p.velocity.copy(motion).setZ(0)
        if (p.jump > 0) p.vertical = motion.z
      }
    }
  }

  private flight() {
    const p = this.shooter,
      t = this.time
    p.reach = 1 - ease((t - 0.24) / 0.42)
    p.lift = 1 - ease((t - 0.21) / 0.42)
    p.follow = ease(t / 0.12) * (1 - ease((t - 0.3) / 0.36))
    if (this.driving) p.drive = 1 - ease(t / 0.31)
    if (this.play === 'Dunk') p.dunk = 1 - ease((t - 0.48) / 0.18)
    this.ball.step()
    this.contactBodies()
    if (!this.ball.crossed) {
      for (const other of this.players) {
        if (other.team === p.team || !other.contest) continue
        const hand = point(other, 0.23, -0.26, 1.26 + other.contest * 1.06 + other.jump)
        const velocity = other.velocity.clone().setZ(other.vertical)
        if (this.ball.deflect(hand, 0.095, velocity, 1 / playerMass)) {
          this.blocked = true
          other.vertical = velocity.z
          other.velocity.copy(velocity).setZ(0)
        }
      }
    }
    if (this.ball.crossed && this.points === 0) {
      this.points = beyondArc(this.shotFrom) ? 3 : 2
      this.score[this.team] += this.points
      this.madeAt = this.clock
    }
    if (t > 0.76 && (this.ball.pos.z < 2.4 || t > 2.5)) this.recover()
  }

  step() {
    if (this.phase === 'final') return
    this.time = ++this.tick * dt
    this.clock += dt
    for (const p of this.players) {
      p.guard += ((p.team === this.team ? 0 : 1) - p.guard) * 0.09
      p.reach = p.drive = p.lift = p.follow = p.bend = p.dribble = p.dunk = 0
      const contest = p.team !== this.team && p.id % 3 === this.shooter.id % 3
      const close =
        this.phase === 'gather'
          ? this.time
          : this.phase === 'flight'
            ? motor.release[this.style] * dt + this.time
            : 0
      p.contest = contest ? ease((close - 0.12) / 0.29) * (1 - ease((close - 0.72) / 0.48)) : 0
      if (p === this.shooter && this.phase === 'gather') continue
      if (contest && this.phase === 'gather' && this.tick === motor.release[this.style] - 18)
        p.vertical += 2.1 + this.coverage * 1.2
      p.rise()
    }
    this.routes()
    const p = this.handler
    const attached =
      this.phase === 'check' ||
      this.phase === 'gather' ||
      ((this.phase === 'drive' || this.phase === 'clear') && !this.freeDribble)
    if (attached && p.hand.distanceTo(this.ball.pos) > 0.31) {
      this.recover()
    }
    switch (this.phase) {
      case 'check':
        p.reach = 1
        p.dribble = this.possession > 0 ? 1 - ease(this.time / 0.24) : 0
        this.hold(p, point(p, 0.42, -0.08, 1.36).lerp(this.catchPoint, p.dribble))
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
        if (
          this.phase === 'drive' &&
          !this.freeDribble &&
          this.pushTicks === 0 &&
          this.carryTime > 0.12 &&
          this.time > 0.3 &&
          p.pos.distanceTo(this.target()) < 0.19 &&
          this.ball.pos.z > 0.84
        )
          this.plant()
        break
      case 'gather':
        this.gather()
        break
      case 'flight':
        this.flight()
        break
      case 'rebound': {
        this.ball.step()
        this.contactBodies(this.rebounder)
        const q = this.rebounder,
          b = this.ball.pos,
          dist = Math.hypot(q.pos.x - b.x, q.pos.y - b.y)
        q.reach = clamp((1.2 - dist) * 1.55)
        q.hand.copy(b)
        q.bend = q.reach * clamp(1.2 - b.z)
        if (dist < 0.66 && b.z < 1.68 && (b.z > 0.57 || this.ball.bounces > 1)) {
          if (this.score[this.team] >= 11) {
            this.enter('final')
            break
          }
          this.team = q.team
          this.points = 0
          this.handler = q
          this.wing = this.players
            .filter((a) => a.team === this.team && a !== q)
            .sort((a, b) => b.pos.y - a.pos.y)[0]
          this.wingSpread = (this.random() - 0.5) * 1.15
          this.possession++
          this.catch(q)
          this.enter('clear')
        }
        break
      }
      case 'clear':
        this.dribble(p)
        if (
          !this.freeDribble &&
          !this.pushTicks &&
          p.pos.distanceTo(this.checkSpot) < 0.15 &&
          this.ball.pos.z > 0.96
        ) {
          this.catchPoint.copy(this.ball.pos)
          this.enter('check')
        }
        break
    }
  }
}
