import { Vector3 as V } from 'three'
import { Ball, arc, dt, gravity, mass, maxGripForce, palmForce, playerMass, rim } from './dynamics'
import { choosePlay, finishSpot, plays, type Play, steer } from './team'
import motor from './finish.json'
import defense from './defense.json'
import { closeoutSpeed, contain, protectedShot, raisedHand, splitVision, type Coverage } from './defense'
import { planRebound, descent, plantTicks, reachHeight, type Jump } from './rebound'
export { Ball, arc, board, dt, radius, rim, ring } from './dynamics'
export { plays, type Play }
export type PlayCall = Play | 'Drive & kick'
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
  // Low-pass the ground reaction in court coordinates. A change in facing
  // alone must never look like a change in momentum.
  acceleration = new V()
  yaw = 0
  jump = 0
  bend = 0
  contest = 0
  closeout = 0
  challenge = false
  // 0 means both arms vertical at the rim. Otherwise contest with the hand
  // nearest the ball as it comes up from the shooting pocket.
  blockSide: -1 | 0 | 1 = -1
  guard = 0
  reach = 0
  drive = 0
  follow = 0
  lift = 0
  board = 0
  runningGather = 0
  spring: Jump
  dribble = 0
  dribbleWrist = 0
  passLoad = 0
  passFollow = 0
  receiving = 0
  openSide = 0
  dunk = 0
  hand = new V()
  readonly team: number
  constructor(readonly id: number) {
    this.team = Math.floor(id / 3)
    this.guard = this.team
  }
  vertical = 0
  landing = 0
  landingSpeed = 0
  // Root translation and the jump share the same physical clock. A player
  // cannot change course in the air or push off again before landing.
  move(focus: V, a: V, clearing = false) {
    let facing = 0
    if (clearing && !this.jump) {
      facing = Math.atan2(focus.y - this.pos.y, focus.x - this.pos.x)
      // Open up to run back to the wing, keeping the ball in peripheral
      // vision. Near a half turn, continue on the side already opened.
      const speed = this.velocity.length()
      const heading = Math.atan2(this.velocity.y, this.velocity.x) - facing
      const gap = Math.abs(Math.atan2(Math.sin(heading), Math.cos(heading)))
      const open = Math.sin(this.yaw - facing)
      const side = gap > 2.55 && Math.abs(open) > 0.2 ? open : Math.sin(heading)
      facing += Math.sign(side) * ease((speed - 0.45) / 2.3) * Math.max(0, gap - 0.84)
    }
    this.acceleration.multiplyScalar(0.88)
    if (!this.jump) this.acceleration.addScaledVector(a, 0.12)
    if (this.jump === 0) this.velocity.addScaledVector(a, dt)
    this.pos.addScaledVector(this.velocity, dt)
    if (this.jump > 0) return
    const angle = (clearing ? facing : Math.atan2(focus.y - this.pos.y, focus.x - this.pos.x)) - this.yaw
    const limit = dt * (clearing ? 4 : 6)
    this.yaw += Math.max(-limit, Math.min(limit, Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.16))
  }

  get landingBend() {
    // Continue down at touchdown speed, then stop and extend. The first
    // derivative is zero when the legs return to their normal height.
    const left = this.landing / 0.26
    return Math.min(0.91, (this.landingSpeed * 0.26 * (1 - left) * left ** 2) / 0.245)
  }

  rise() {
    if (this.vertical !== 0 || this.jump > 0) {
      this.jump += this.vertical * dt - (gravity * dt * dt) / 2
      this.vertical -= gravity * dt
      if (this.jump < 0) {
        this.landingSpeed = Math.sqrt(Math.max(0, this.vertical ** 2 + 2 * gravity * this.jump))
        this.jump = this.vertical = 0
        this.landing = 0.26
      }
    }
    if (this.landing > 0) {
      this.bend = this.landingBend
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
  passes = 0
  reboundJump = false
  secondChance = false
  private liveShot = false
  private call: PlayCall | null = null
  private support = this.players[5]
  private crash = this.players[2]
  private challenger?: Player
  private chase = new V()
  private helper = false
  private exchange = false
  private outlet = new V()
  private landingTarget = new V()
  private secured = new V()
  private wonInAir = false
  play: Play = 'Jump shot'
  next: PlayCall | null = null
  timing: number | null = null
  get decided() {
    return this.score[this.team] >= 11
  }
  get playName() {
    // The opening drive uses layup footwork until the weak-side defender helps.
    if (
      this.call === 'Drive & kick' &&
      !this.secondChance &&
      this.passes < 2 &&
      (this.phase === 'swing' || this.phase === 'drive')
    )
      return this.call
    return this.play
  }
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

  constructor(
    seed = 711,
    private readonly policy: Coverage = defense,
  ) {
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
    // Draw the weak-side defender into the lane. The driver still has to
    // complete a dribble and find a clear outlet before making a second pass.
    const call = this.next
    const kick = call === 'Drive & kick'
    const { receiver, play } = choosePlay(
      this.players,
      this.handler,
      () => this.random(),
      kick ? 'Layup' : call,
      this.usage,
    )
    this.passes = 0
    this.secondChance = false
    this.call = call
    this.passer = this.handler
    this.shooter = receiver
    this.lane = receiver.pos.y >= 0 ? 1 : -1
    this.play = play
    this.coverage = this.random()
    this.crash = this.players.find((p) => p.team === this.team && p !== this.passer && p !== receiver)!
    this.support = this.players[(1 - this.team) * 3 + (this.crash.id % 3)]
    this.helper = kick || (this.driving && this.coverage > 0.62)
    // Space the far side for a kick-out. A player steps inside the arc
    // when the on-ball defender has already taken away the outside lane.
    this.outlet.copy(finishSpot('Three-pointer', -this.lane))
    this.attack
      .copy(finishSpot(play, this.lane))
      .applyAxisAngle(new V(0, 0, 1), (this.random() - 0.5) * (this.driving ? 0.42 : 0.34))
    this.next = null
    this.points = 0
    this.blocked = false
    this.timing = null
    this.enter('swing')
  }
  private get driving() {
    return this.play === 'Dunk' || this.play === 'Layup'
  }
  private get rotateInside() {
    return this.driving && this.coverage < 0.58
  }
  // The two defenders away from a drive can trade marks on the skip pass.
  // The high guard closes out and the low helper recovers to the vacated man.
  private matchup(p: Player) {
    let slot = p.id % 3
    if (this.exchange) {
      if (slot === this.shooter.id % 3) slot = this.crash.id % 3
      else if (slot === this.crash.id % 3) slot = this.shooter.id % 3
    }
    return this.players[3 * (1 - p.team) + slot]
  }
  private routes() {
    const live = this.phase === 'drive' || this.phase === 'gather' || this.phase === 'flight'
    const pickup = this.phase === 'rebound'
    const extra = this.phase === 'swing' && this.passes > 0
    const passing = this.phase === 'swing' && this.tick > 38
    const rotate = this.phase === 'flight' && this.time > 0.025
    const crashing = rotate || this.phase === 'gather'
    for (const p of this.players) {
      p.goal.copy(this.spot(p))
      if (pickup && (p === this.rebounder || p === this.challenger)) {
        p.goal.copy(this.chase)
        if (p === this.challenger)
          p.goal.addScaledVector(p.pos.clone().sub(this.chase).setLength(1), 0.36)
      } else if (extra) {
        if (p === this.shooter) p.goal.copy(this.outlet)
        else if (p === this.passer) p.goal.copy(p.pos)
        else if (p.team === this.team) p.goal.set(-6.5, -3.87 * this.lane, 0)
      } else if (this.phase === 'check' || this.phase === 'swing' || this.phase === 'clear') {
        if (p === this.handler) p.goal.copy(this.checkSpot)
        else if (p.team === this.team) {
          p.goal.set(-5.66 + this.wingSpread, this.wing === p ? 5.48 : -5.48, 0)
        }
      } else if (live && p.team === this.team) {
        if (p === this.shooter) p.goal.copy(this.attack)
        else if (p === this.passer) p.goal.set(-6.6, -this.lane * 2.6, 0)
        else if (this.helper && !crashing) p.goal.copy(this.outlet)
        else if (crashing) p.goal.set(-1.51, -this.lane * 0.95, 0)
        else p.goal.set(-1.62, -this.lane * 4.56, 0)
      }
    }
    for (const p of this.players) {
      if (p.team === this.team || pickup) continue
      const mark = this.matchup(p)
      if (this.phase === 'clear' && mark === this.handler) {
        p.goal.copy(mark.goal).multiplyScalar(0.73)
        p.goal.y += this.lane * 1.65
      } else if ((live || passing) && mark === this.shooter) {
        contain(p, mark, this.policy, this.coverage, this.lane, live && this.driving)
      } else if (live && p === this.support) {
        // Sink from the weak side as the handler turns the corner. Commit
        // only on penetration; on a jumper stay inside the cutter to box out.
        p.goal.copy(mark.pos).multiplyScalar(0.73)
        const depth = ease((7.75 - this.shooter.pos.length()) / 3.6)
        if (this.rotateInside || this.helper) {
          const dunk = this.play === 'Dunk'
          const tag = this.rotateInside
            ? new V(
                dunk ? this.policy.dunkDrop : this.policy.layupDrop,
                this.lane * (dunk ? 0.045 : 0.57),
                0,
              )
            : new V(-0.75, -this.lane * 0.42, 0)
          p.goal.lerp(tag, this.policy.sink + (1 - this.policy.sink) * depth)
        } else if (crashing) p.goal.set(-0.75, -this.lane * 0.75, 0)
      } else if (live && this.driving) {
        // Show help near the free-throw line, keeping a short route to
        // either outside shooter if the low defender has to take the drive.
        p.goal.copy(mark.pos).multiplyScalar(0.79)
        p.goal.lerp(new V(-4.1, 0, 0), this.policy.stunt * ease((7.8 - this.shooter.pos.length()) / 3))
      } else if (extra && !passing) p.goal.copy(p.pos)
      else p.goal.copy(mark.goal).multiplyScalar(0.73)
    }
    const accelerations = this.players.map((p) => {
      if (p.spring && p.spring.ticks <= plantTicks) return p.spring.a
      if (p === this.shooter && this.phase === 'gather') {
        // Brake into a plant, or stride through the restricted area. Aerial
        // motion consumes momentum built on the floor.
        const target = p.pos.clone().negate()
        const left = (motor.release[this.style] - this.tick + 1) * dt
        const v = this.driving ? (target.length() - (this.play === 'Dunk' ? 0.49 : 1.46)) / left : 0.25
        return target.setLength(Math.max(0, v)).sub(p.velocity).multiplyScalar(32).clampLength(0, 17)
      }
      if (this.wonInAir && p === this.handler)
        return p.velocity.clone().multiplyScalar(-16).clampLength(0, 17)
      if (extra && p === this.passer) return p.velocity.clone().multiplyScalar(-19).clampLength(0, 17)
      // Chop the last steps on a pull-up. Chasing the receiver's original
      // speed through a stop carries the defender right past the shot.
      if (
        this.phase === 'gather' &&
        !this.driving &&
        this.matchup(p) === this.shooter &&
        p.pos.distanceToSquared(this.shooter.pos) < 1.6 ** 2
      )
        return steer(p, this.players, 1.5)
      const pace =
        p === this.shooter && this.phase === 'drive'
          ? this.driving
            ? 4.85
            : 3.52
          : p.team !== this.team
            ? live || passing
              ? closeoutSpeed(p, this.policy)
              : 3.95
            : 3.58
      return steer(p, this.players, pace)
    })
    for (const p of this.players) {
      let focus = p.team === this.team ? hoop : this.handler.pos
      const defending = p.team !== this.team && (live || passing)
      const onBall = defending && this.matchup(p) === this.shooter
      if (defending) {
        focus =
          onBall || (p === this.support && (this.helper || this.rotateInside))
            ? this.shooter.pos
            : splitVision(p, this.matchup(p), this.ball.pos)
      }
      const handUp = onBall && (passing || (this.phase === 'drive' && !this.driving))
      p.closeout += ((handUp ? 1 : 0) - p.closeout) * 0.085
      if (this.phase === 'swing' && p === this.handler) focus = this.shooter.pos
      if (extra && p === this.shooter) focus = this.handler.pos
      if (pickup || (this.phase === 'flight' && p !== this.shooter)) focus = this.ball.pos
      if (this.phase === 'clear' && p === this.handler && p.pos.distanceTo(this.checkSpot) > 0.85)
        focus = this.checkSpot
      if (
        this.phase === 'drive' &&
        p === this.shooter &&
        this.driving &&
        p.pos.distanceTo(this.attack) > 1
      )
        focus = this.attack
      p.move(focus, accelerations[p.id], this.phase === 'clear' && p !== this.handler)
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
    // After a loose rebound the hand may trail the runner. Limit the
    // target displacement as well as feed-forward speed while securing it.
    if (this.phase === 'drive' || this.phase === 'clear') {
      target
        .sub(this.gripTarget)
        .clampLength(0, 7.2 * dt)
        .add(this.gripTarget)
    }
    const velocity = target.clone().sub(this.gripTarget).divideScalar(dt).clampLength(0, 7.2)
    this.push(p, this.ball.grip(target, velocity))
    this.gripTarget.copy(target)
    this.ball.omega *= 0.88
  }

  private kickOut() {
    // Read actual closing distance after a live dribble. A called finish
    // always stays with the designated shooter.
    if (
      (this.call !== null && this.call !== 'Drive & kick') ||
      !this.helper ||
      !this.driving ||
      this.passes !== 1 ||
      this.freeDribble ||
      this.pushTicks ||
      this.time < 0.69 ||
      this.carryTime < 0.04
    )
      return
    const driver = this.handler
    const space = this.support.pos.distanceTo(driver.pos)
    if (
      space > 3.8 ||
      this.crash.pos.distanceTo(this.outlet) > 0.36 ||
      this.support.pos.distanceTo(this.crash.pos) < 3.1
    )
      return
    const to = this.crash
    this.landingTarget.copy(this.ball.pos)
    this.passer = driver
    this.crash = this.players.find((q) => q.team === this.team && q !== driver && q !== to)!
    this.shooter = to
    const high = this.matchup(this.crash)
    this.exchange = high.pos.distanceTo(to.pos) + 0.4 < this.support.pos.distanceTo(to.pos)
    this.support = this.matchup(this.crash)
    this.attack.copy(this.outlet)
    this.play = 'Three-pointer'
    this.lane *= -1
    this.helper = false
    this.enter('swing')
  }
  private pass() {
    const t = this.time,
      from = this.handler,
      to = this.shooter
    // Load into the throw before the eight contact ticks, then let both
    // hands travel beyond the release while the ball flies independently.
    from.passLoad = ease(t / 0.2) * (1 - ease((t - 0.23) / 0.15))
    from.passFollow = ease((t - 38 * dt) / 0.098) * (1 - ease((t - 0.49) / 0.19))
    from.reach = 1 - ease((t - 0.41) / 0.27)
    from.dribble = this.passes > 0 ? 1 - ease(t / 0.18) : 0
    const bearing = Math.atan2(from.pos.y - to.pos.y, from.pos.x - to.pos.x) - to.yaw
    to.openSide = Math.atan2(Math.sin(bearing), Math.cos(bearing))
    to.receiving = ease((t - 0.08) / 0.33)
    to.reach = ease((t - 0.16) / 0.36)
    this.catchPoint.copy(point(to, 0.44, -0.08, 1.36))
    to.hand.copy(this.catchPoint)
    if (this.tick <= 30) {
      const target = point(from, 0.38, -0.06, 1.36)
      if (this.passes) target.lerp(this.landingTarget, from.dribble)
      this.hold(from, target)
    } else if (this.tick <= 38) {
      if (this.tick === 31) {
        const delta = this.catchPoint.clone().sub(this.ball.pos)
        // A skip pass races the high guard to the wing. Load the palms
        // harder, still subject to the force cap and real deflections.
        const contact = 8 * dt,
          flight = delta.length() / (this.passes ? 10.95 : 10.1)
        const elapsed = contact + flight
        this.force.copy(delta).addScaledVector(this.ball.velocity, -elapsed)
        this.force.z += (gravity * elapsed * elapsed) / 2
        this.force.multiplyScalar(mass / (contact * (flight + contact / 2))).clampLength(0, maxGripForce)
      }
      this.push(from, this.force)
    } else {
      this.ball.step()
      this.contactBodies(from, to)
      if (this.ball.pos.distanceTo(this.catchPoint) < 0.066) {
        this.handler = to
        this.passes++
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
    if (this.wonInAir && (p.jump || this.time < 0.4)) {
      // Secure the ball above the head and tuck it on descent before
      // taking a dribble. The ball remains subject to the bounded grip.
      p.board = 1 - ease(this.time / 0.34)
      p.dribble = 0
      const high = point(p, 0.31, -0.08, 1.36 + p.jump)
      // Carry the catch with the body in flight, then guide it in front
      // of the visor on the way to the chest.
      const above = p.pos.clone().add(this.secured)
      above.z += p.jump
      high.lerp(above, p.board)
      const facing = forward(p.yaw)
      const fromBody = high.clone().sub(p.pos).dot(facing)
      const arc = 0.31 * Math.sin(Math.PI * clamp(this.time / 0.34))
      high.addScaledVector(facing, Math.max(0, arc + 0.18 * (1 - p.board) - fromBody))
      this.hold(p, high)
      return
    }
    if (this.wonInAir) {
      this.wonInAir = false
      this.catchPoint.copy(b.pos)
    }
    if (this.freeDribble) {
      b.step()
      this.contactBodies(p)
      // Follow through below the release and reverse the hand ahead of
      // the rising ball. No grip force acts during this interval.
      const follow = ease((1.02 - b.pos.z) / 0.61)
      target.z = 0.97 - 0.128 * follow
      p.hand.lerp(target, 0.15)
      p.dribbleWrist = 0.6 * (1 - ease((0.94 - b.pos.z) / 0.81))
      const close = Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y)
      if (b.bounces) {
        p.dribbleWrist = -0.14 * ease((b.pos.z - 0.12) / 0.48)
        const catchAt = b.pos.clone().setZ(Math.max(0.82, b.pos.z))
        p.hand.lerp(catchAt, ease((b.pos.z - 0.27) / 0.53))
      }
      if (b.bounces && b.pos.z > 0.82 && close < 0.93) {
        this.catch(p)
      } else if (b.bounces > 1 || close > 1.48) this.recover()
      return
    }
    this.carryTime += dt
    if (
      !this.pushTicks &&
      this.carryTime > (this.phase === 'clear' || this.secondChance ? 0.28 : 0.22) &&
      dist > 1.12 &&
      p.velocity.length() > 1.2
    ) {
      this.pushTicks = 6
      // Aim the bounce ahead of the running hand. Once off the palm the
      // only horizontal impulse available is friction from the floor.
      const ahead = p.goal
        .clone()
        .sub(p.pos)
        .clampLength(
          0,
          this.phase === 'clear' || this.secondChance
            ? Math.max(this.phase === 'drive' ? 3.5 : 2.95, p.velocity.length()) * 0.461
            : p.velocity.length() * (!this.driving ? 0.419 : 0.477),
        )
      this.force.copy(target).sub(b.pos).add(ahead).divideScalar(0.457)
      this.force.z = -3.48
      this.force.sub(b.velocity).multiplyScalar(mass / (dt * this.pushTicks))
      this.force.z += mass * gravity
      this.force.clampLength(0, 100)
    }
    if (this.pushTicks) {
      p.dribbleWrist = 0.6 * ease((7 - this.pushTicks) / 6)
      this.push(p, this.force)
      if (--this.pushTicks === 0) this.freeDribble = true
    } else {
      p.dribbleWrist = -0.14 * (1 - ease(this.carryTime / 0.19))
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
    if (this.driving) p.runningGather = 1 - p.drive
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
        dunk ? 2.37 : lay ? 2.08 : 2.03,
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
        let pressure = 0
        for (const guard of this.players) {
          if (guard.team === this.team) continue
          const gap = guard.pos.distanceTo(p.pos)
          const proximity = clamp((2 - gap) / 0.97)
          const elevation = clamp(guard.jump / 0.22)
          pressure = Math.max(pressure, guard.contest * proximity * (1 + 0.36 * elevation))
        }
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
    // Contest the rising finish only after the ball clears the shooting
    // pocket. A strip at the waist is outside the modeled shot sequence.
    const smothered =
      n > load + stance && this.ball.pos.z > 2.5 && this.rotateInside && this.tryBlock(this.support)
    if (n === end || smothered) {
      this.release.copy(this.ball.pos)
      this.shotAt = this.clock
      this.usage[this.play] = (this.usage[this.play] ?? 0) + 1
      this.enter('flight')
    }
  }
  private recover() {
    this.exchange = false
    // The nearest eligible player on each team can chase a live miss.
    // Only the defending team takes the ball after a made basket.
    const near = this.ball.pos.clone().addScaledVector(this.ball.velocity, 0.24).setZ(0)
    const order = [...this.players].sort(
      (a, b) => a.pos.distanceToSquared(near) - b.pos.distanceToSquared(near),
    )
    this.rebounder = order.find((p) => !this.points || p.team !== this.team)!
    this.challenger = this.points ? undefined : order.find((p) => p.team !== this.rebounder.team)
    this.liveShot = this.phase === 'flight' || (this.phase === 'rebound' && this.liveShot)
    this.reboundJump = false
    this.wonInAir = false
    this.enter('rebound')
  }

  private readGlass() {
    const b = this.ball
    const forecast = descent(b, 1.42)
    const lead = Math.max(0.06, Math.min(0.52, forecast?.time ?? 0.12))
    this.chase.copy(b.pos).addScaledVector(b.velocity, lead).setZ(0)
    this.chase.x = Math.min(1.3, this.chase.x)
    if (this.points || this.time > 1.1 || this.decided) return
    // Take the ball high when both players arrive in time. Lower the
    // meeting point if the rebound lacks height or the approach is late.
    for (const rise of [0.59, 0.45, 0.29]) {
      const contact = descent(b, reachHeight + rise)
      if (!contact || contact.time > 0.46 || contact.time < 0.25) continue
      const { time, at } = contact
      if (at.x > 1.32 || at.x < -11.7 || Math.abs(at.y) > 7.1) continue
      this.chase.copy(at).setZ(0)
      for (const p of [this.rebounder, this.challenger]) {
        if (!p || p.spring || p.vertical || p.jump || p.landing || p.pos.distanceTo(this.chase) > 2.1)
          continue
        p.spring = planRebound(at, p.pos, p.velocity, time)
        if (p.spring) this.reboundJump = true
      }
      break
    }
  }

  private contestBoard() {
    const b = this.ball
    if (this.liveShot && this.clock - this.shotAt < 0.68) this.followThrough()
    b.step()
    this.contactBodies(this.rebounder, this.challenger)
    if (b.crossed && !this.points && this.liveShot) {
      this.checkScore()
      this.recover()
      return
    }
    let best = Infinity
    let winner: Player | undefined
    for (const q of [this.rebounder, this.challenger]) {
      if (!q) continue
      const gap = Math.hypot(q.pos.x - b.pos.x, q.pos.y - b.pos.y)
      if (q.spring) {
        q.board = ease(q.spring.ticks / 26)
        q.reach = q.board
        q.hand.copy(q.spring.point)
        // Limit the overhead reach. The player cannot chase a deflection
        // with their hands after the point of takeoff has been chosen.
        // Use the farther shoulder. Requiring both palms at the catch
        // prevents the ball being secured above or behind the fingertips.
        const center = q.pos.clone().setZ(1.7 + q.jump)
        const dir = forward(q.yaw)
        const delta = q.hand.lerp(b.pos, ease(q.spring.ticks / 28)).sub(center)
        const ahead = delta.dot(dir)
        const across = Math.abs(dir.x * delta.y - dir.y * delta.x)
        const span = Math.hypot(ahead, across + 0.09, delta.z)
        delta.multiplyScalar(Math.min(1, 0.75 / span))
        delta.z = Math.min(0.71, delta.z)
        q.hand.add(center)
        if (
          q.jump < 0.07 ||
          b.velocity.z > 0 ||
          ahead < -0.065 ||
          span > 0.75 ||
          b.pos.z > center.z + 0.71 ||
          q.hand.distanceTo(b.pos) > 0.055
        )
          continue
      } else {
        if (q.jump > 0 || q.vertical > 0) continue
        // Get both hands out before the catch. A low, fast descending
        // ball can cross the entire reachable span while a bounded palm
        // force brakes it. In that case wait for the bounce instead of
        // dragging the held ball through the shins.
        q.reach = ease((1.44 - gap) / 0.78)
        q.hand.copy(b.pos)
        const stop = Math.min(0, b.velocity.z) ** 2 / (2 * (maxGripForce / mass - gravity))
        const low = b.bounces > 1 ? 0.13 : 0.71
        q.hand.z = Math.max(low, Math.min(1.71, b.pos.z))
        q.bend = q.reach * clamp(1.34 - q.hand.z + stop)
        const ahead = b.pos.clone().sub(q.pos).dot(forward(q.yaw))
        if (
          gap >= 0.66 ||
          b.pos.z > 1.68 ||
          (b.bounces <= 1 && b.pos.z - stop < low) ||
          (gap > 0.21 && ahead < gap * 0.53) ||
          this.time < 0.125
        )
          continue
      }
      if (gap < best) {
        best = gap
        winner = q
      }
    }
    if (!winner) return
    this.rebounder = winner
    if (this.decided) {
      this.enter('final')
      return
    }
    const putback =
      this.liveShot && !this.points && winner.team === this.team && winner.pos.length() < 4.7
    this.wonInAir = !!winner.spring
    if (this.wonInAir) {
      this.secured.copy(b.pos).sub(winner.pos)
      this.secured.z -= winner.jump
    }
    this.team = winner.team
    this.points = 0
    this.handler = winner
    this.wing = this.players
      .filter((p) => p.team === this.team && p !== winner)
      .sort((a, b) => b.pos.y - a.pos.y)[0]
    this.wingSpread = (this.random() - 0.5) * 1.15
    this.possession++
    this.catch(winner)
    this.passes = 0
    if (putback) {
      // Retaining the ball in the paint keeps the play live. The rebounder
      // must still secure it, land and collect a new plant before shooting.
      this.secondChance = true
      this.shooter = winner
      this.passer = this.players.find((p) => p.team === this.team && p !== winner && p !== this.wing)!
      this.crash = this.wing
      this.support = this.players[(1 - this.team) * 3 + (this.crash.id % 3)]
      this.lane = winner.pos.y >= 0 ? 1 : -1
      this.play = winner.pos.length() < 1.77 ? 'Dunk' : winner.pos.length() < 3.35 ? 'Layup' : 'Jump shot'
      this.attack.copy(finishSpot(this.play, this.lane))
      this.coverage = this.random()
      this.helper = false
      this.timing = null
      this.blocked = false
      this.enter('drive')
    } else this.enter('clear')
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

  private tryBlock(other: Player) {
    if (other.team === this.team || other.contest < 0.75 || protectedShot(this.ball)) return false
    for (const side of other.blockSide ? [other.blockSide] : [-1, 1]) {
      const hand = point(other, ...raisedHand(other, side))
      const velocity = other.velocity.clone().setZ(other.vertical)
      if (!this.ball.deflect(hand, 0.095, velocity, 1 / playerMass)) continue
      this.blocked = true
      if (other.jump > 0) other.vertical = velocity.z
      other.velocity.copy(velocity).setZ(0)
      return true
    }
    return false
  }

  private flight() {
    const t = this.time
    this.followThrough()
    this.ball.step()
    this.contactBodies()
    for (const other of this.players) this.tryBlock(other)
    this.checkScore()
    // React to a rim carom while the ball is still above the players.
    // A shot still on course for the rim stays live until it crosses.
    if (!this.points && (this.ball.rimHit || this.blocked || t > 0.38)) {
      const landing = descent(this.ball, rim)
      const wide = landing && landing.time < 0.55 && Math.hypot(landing.at.x, landing.at.y) > 0.48
      if (wide && landing.at.x < 0.18 && !this.ball.crossed) return this.recover()
    }
    if (t > 0.76 && (this.ball.pos.z < 2.4 || t > 2.5)) this.recover()
  }
  private followThrough() {
    const p = this.shooter,
      t = this.clock - this.shotAt
    p.reach = 1 - ease((t - 0.24) / 0.42)
    p.lift = 1 - ease((t - 0.21) / 0.42)
    p.follow = ease(t / 0.12) * (1 - ease((t - 0.3) / 0.36))
    if (this.driving) p.drive = 1 - ease(t / 0.31)
    if (this.play === 'Dunk') p.dunk = 1 - ease((t - 0.48) / 0.18)
  }
  private checkScore() {
    if (this.ball.crossed && this.points === 0) {
      this.points = beyondArc(this.shotFrom) ? 3 : 2
      this.score[this.team] += this.points
      this.madeAt = this.clock
    }
  }

  step() {
    if (this.phase === 'final') return
    this.time = ++this.tick * dt
    this.clock += dt
    if (this.phase === 'rebound') this.readGlass()
    for (const p of this.players) {
      p.runningGather =
        p === this.shooter && this.phase === 'drive' && this.driving
          ? ease((0.54 - p.pos.distanceTo(this.attack)) / 0.35)
          : 0
      p.board = Math.max(0, p.board - dt * 6)
      p.receiving = Math.max(0, p.receiving - dt * 5)
      p.passLoad = p.passFollow = 0
      p.guard += ((p.team === this.team ? 0 : 1) - p.guard) * 0.09
      p.reach = p.drive = p.lift = p.follow = p.bend = p.dribble = p.dribbleWrist = p.dunk = 0
      const low = this.rotateInside && p === this.support
      const contest = p.team !== this.team && (low || this.matchup(p) === this.shooter)
      const close =
        this.phase === 'gather'
          ? this.time
          : this.phase === 'flight'
            ? motor.release[this.style] * dt + this.time
            : 0
      p.contest = contest ? ease((close - 0.12) / 0.29) * (1 - ease((close - 0.72) / 0.48)) : 0
      if (p === this.shooter && this.phase === 'gather') continue
      if (contest && this.phase === 'gather') {
        const off = motor.release[this.style] - (low ? 39 : 25)
        if (this.tick === 1) {
          const across = this.ball.pos
            .clone()
            .sub(p.pos)
            .dot(forward(p.yaw + Math.PI / 2))
          p.blockSide = low ? 0 : across > 0 ? 1 : -1
        }
        // Commit only at the start of a reachable plant. A late closeout
        // stays on the floor rather than jumping past the shooter.
        if (this.tick === off - plantTicks + 1) {
          const gap = p.pos.distanceTo(this.shooter.pos)
          const planted = p.velocity.length() < 2.6
          const runway = gap > 1.02 && gap < this.policy.jumpGap
          p.challenge = !p.landing && !p.jump && planted && (low ? p.pos.length() < 1.6 : runway)
        }
        // A defender loads both legs and extends over the same number of
        // floor contacts as a rebounder. Takeoff speed builds during stance.
        if (p.challenge && this.tick > off - plantTicks && this.tick <= off && p.jump === 0) {
          p.bend = 0.69 * Math.sin((Math.PI * (off - this.tick)) / plantTicks)
          p.vertical += (low ? 4.19 - this.coverage * 2.3 : 2.1 + this.coverage * 1.2) / plantTicks
          continue
        }
      }
      if (p.spring && ++p.spring.ticks <= plantTicks) {
        p.bend = Math.sin((Math.PI * p.spring.ticks) / plantTicks) * 0.77
        p.vertical += (p.spring.normal / playerMass - gravity) * dt
      } else {
        p.rise()
        if (p.spring && !p.jump) p.spring = undefined
      }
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
        if (this.phase === 'drive' && !this.secondChance) this.kickOut()
        if (
          this.phase === 'drive' &&
          !this.wonInAir &&
          !p.jump &&
          !p.landing &&
          !this.freeDribble &&
          this.pushTicks === 0 &&
          this.carryTime > 0.12 &&
          this.time > 0.3 &&
          p.pos.distanceTo(this.attack) < 0.19 &&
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
      case 'rebound':
        this.contestBoard()
        break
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
