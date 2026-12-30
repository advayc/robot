import type { AthletePose, Point, Side } from '../match/contract'
import { Euler, Vector3 as V } from 'three'
import { solveArm, unit } from '../match/ik'
import { clamp, dt, facing, gravity, point, radius } from './flight'
import { Footwork, mix, ramp } from './footwork'

export type Stroke = 'Serve' | 'Receive' | 'Set' | 'Spike' | 'Dig' | 'Block'
export type Action = { kind: Stroke; at: number; target: Point }

function blend(a: Point, b: Point, t: number) {
  return point(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))
}

const jumpHeight: Record<Stroke, number> = {
  Serve: 0.52,
  Spike: 0.66,
  Block: 0.55,
  Receive: 0,
  Set: 0,
  Dig: 0,
}
const handRadius = 0.048
// Keep the palm inside the actual G1 arm chain, including the wrist offset.
const arm = (0.1845 + 0.18428) * 1.48 + 0.14 - 0.001

export class Athlete implements AthletePose {
  pos = point()
  leftHand = point()
  rightHand = point()
  previousLeft = point()
  previousRight = point()
  private previousLeftArm?: Point
  private previousRightArm?: Point
  private leftArm?: Point
  private rightArm?: Point
  yaw: number
  torsoYaw: number
  crouch = 0.25
  lean = 0
  roll = 0
  vx = 0
  vy = 0
  aim = point()
  reactAt = 0
  action: Action | null = null
  private jump = { apex: -1, height: 0, attack: false }
  private feet = new Footwork()
  readonly leftFoot = this.feet.left.at
  readonly rightFoot = this.feet.right.at
  get leftFootYaw() {
    return this.feet.left.yaw
  }
  get rightFootYaw() {
    return this.feet.right.yaw
  }
  get leftFootPitch() {
    return this.feet.left.pitch
  }
  get rightFootPitch() {
    return this.feet.right.pitch
  }
  private lastYaw = 0
  private posed = false

  constructor(
    readonly team: Side,
    readonly id: number,
  ) {
    this.yaw = team === 0 ? 0 : Math.PI
    this.torsoYaw = this.yaw
  }

  run(x: number, y: number, reactAt = 0) {
    this.aim = point(-facing(this.team) * clamp(-facing(this.team) * x, 0.46, 7.95), clamp(y, -4.3, 4.3))
    this.reactAt = reactAt
  }

  prepare(kind: Stroke, target: Point, at: number, now: number) {
    const f = facing(this.team)
    const drive = kind === 'Serve' || kind === 'Spike'
    // Finish slightly behind the ball. Overarm swings land above the right shoulder.
    const reach = kind === 'Dig' ? 0.44 : kind === 'Receive' ? 0.47 : kind === 'Set' ? 0.3 : 0.32
    this.run(target.x - f * reach, target.y + (drive ? f * 0.21 : 0), now + (kind === 'Dig' ? 0.135 : 0))
    this.action = { kind, target, at }
    const height = jumpHeight[kind]
    if (height) this.jump = { apex: at, height, attack: drive }
  }

  move(now: number) {
    const dx = this.aim.x - this.pos.x
    const dy = this.aim.y - this.pos.y
    const distance = Math.hypot(dx, dy)
    const accel = 13.5
    const speed = now < this.reactAt ? 0 : Math.min(5.5, Math.sqrt(2 * accel * distance), distance * 10)
    const dvx = (dx * speed) / (distance || 1) - this.vx
    const dvy = (dy * speed) / (distance || 1) - this.vy
    const change = Math.min(1, (accel * dt) / (Math.hypot(dvx, dvy) || 1))
    const j = now - this.jump.apex
    this.pos.z = Math.max(0, this.jump.height - (gravity * j * j) / 2)
    if (this.pos.z === 0) {
      this.vx += dvx * change
      this.vy += dvy * change
    }
    this.pos.x += this.vx * dt
    this.pos.y += this.vy * dt
    this.pos.x = -facing(this.team) * clamp(-facing(this.team) * this.pos.x, 0.38, 8.2)
    this.pos.y = clamp(this.pos.y, -4.45, 4.45)
  }

  // Resolve stance overlap without pushing an airborne attacker off its jump.
  separate(teammate: Athlete) {
    const dx = teammate.pos.x - this.pos.x
    const dy = teammate.pos.y - this.pos.y
    if (Math.abs(dx) >= 0.68 || Math.abs(dy) >= 0.68) return
    const d = Math.hypot(dx, dy)
    if (d >= 0.68 || !d) return
    const shift = (0.68 - d) / d
    const weight = this.pos.z > 0 ? 0 : teammate.pos.z > 0 ? 1 : 0.5
    this.pos.x -= dx * shift * weight
    this.pos.y -= dy * shift * weight
    teammate.pos.x += dx * shift * (1 - weight)
    teammate.pos.y += dy * shift * (1 - weight)
  }

  private local(x: number, y: number, z: number) {
    const c = Math.cos(this.torsoYaw),
      s = Math.sin(this.torsoYaw)
    return point(
      this.pos.x + c * x - s * y,
      this.pos.y + s * x + c * y,
      this.pos.z + z - 0.32 * this.crouch,
    )
  }

  shoulder(side: number) {
    // Same mount as MatchAthlete, transformed by torso pitch, roll and yaw.
    const width = 1.48 * (0.10021 + 0.0404) * side
    const height = 1.48 * (0.24778 - 0.00285)
    const forward = 1.48 * 0.004
    const z = height * Math.cos(this.lean) - forward * Math.sin(this.lean)
    const mount = this.local(
      -0.006 + forward * Math.cos(this.lean) + height * Math.sin(this.lean),
      width * Math.cos(this.roll) - z * Math.sin(this.roll),
      1.155 + z * Math.cos(this.roll) + width * Math.sin(this.roll),
    )
    // The waist offset follows the pelvis even when the trunk unwinds.
    mount.x += 0.006 * (Math.cos(this.torsoYaw) - Math.cos(this.yaw))
    mount.y += 0.006 * (Math.sin(this.torsoYaw) - Math.sin(this.yaw))
    return mount
  }

  private reach(side: number, goal: Point) {
    const origin = this.shoulder(side)
    const length = Math.hypot(origin.x - goal.x, origin.y - goal.y, origin.z - goal.z)
    return length <= arm ? goal : blend(origin, goal, arm / length)
  }

  // Use the rig's two-link arm and elbow guide. Only the distal 28 cm of
  // the palm-to-elbow segment forms the active receiving surface.
  private forearm(side: number, hand: Point) {
    const p = this.shoulder(side)
    const origin = new V(p.x, p.y, p.z)
    const target = new V(hand.x, hand.y, hand.z)
    const lateral = new V(0, 1, 0).applyEuler(new Euler(this.roll, this.lean, this.torsoYaw, 'ZXY'))
    const pole = unit(lateral, target.clone().sub(origin)).addScaledVector(lateral, side * 0.29 * 1.48)
    const { elbow } = solveArm(origin, target, pole, 1.48, side)
    return target.add(elbow.sub(target).clampLength(0, 0.28))
  }

  intercept(before: Point, ball: Point) {
    return Math.min(
      sweep(before, ball, this.previousLeft, this.leftHand, this.previousLeftArm, this.leftArm),
      sweep(before, ball, this.previousRight, this.rightHand, this.previousRightArm, this.rightArm),
    )
  }

  private attackHand(side: number, guard: Point, a: Action, t: number) {
    const serve = a.kind === 'Serve'
    const lift = Math.sqrt((2 * jumpHeight[a.kind]) / gravity)
    const rise = ramp((t + lift + 0.075) / (lift - 0.075))
    const load = ramp((t + lift + 0.32) / 0.22)
    const recover = ramp((0.4 - t) / 0.21)
    const backswing = this.local(-0.34, 0.325 * side, 1.02)
    if (side === 1) {
      // The tossing arm stays up. A spiker swings both arms back to jump.
      const f = facing(this.team)
      const release = point(this.pos.x + f * 0.41, this.pos.y + f * 0.16, 1.34 - 0.13)
      const lead = this.local(0.36, 0.24, 1.98)
      // Lift in an arc in front of the chest. A straight chord from
      // backswing to high guard folds the palm through the shoulder.
      const arc = 4 * rise * (1 - rise)
      const raised = serve
        ? blend(release, lead, ramp((t + 0.79) / 0.38))
        : blend(blend(guard, backswing, load), lead, rise)
      if (!serve) {
        raised.x += 0.38 * Math.cos(this.torsoYaw) * arc
        raised.y += 0.38 * Math.sin(this.torsoYaw) * arc
        raised.z -= 0.13 * arc
      }
      const tuck = this.local(0.22, 0.14, 1.12)
      return blend(guard, blend(raised, tuck, ramp((t + 0.19) / 0.24)), recover)
    }

    // The elbow leads a high cock. Accelerate late, cross the hit with
    // nonzero speed, then brake down and across the body on the descent.
    const cock = this.local(-0.23, -0.352, 1.91)
    const strike = point(a.target.x - facing(this.team) * 0.135, a.target.y, a.target.z - 0.01)
    const finish = this.local(0.37, 0.135, 1.14)
    const duration = t < 0 ? (serve ? 0.15 : 0.13) : 0.205
    const u = clamp(t < 0 ? 1 + t / duration : t / duration, 0, 1)
    const hand = t < 0 ? blend(cock, strike, ramp(u)) : blend(strike, finish, ramp(u))
    const tangent = duration * (t < 0 ? -u * u * (1 - u) : u * (1 - u) ** 2)
    hand.x += facing(this.team) * (serve ? 7.6 : 9.1) * tangent
    hand.z -= (serve ? 1.25 : 2.3) * tangent
    return blend(guard, blend(blend(guard, backswing, load), hand, rise), recover)
  }

  private coverHand(side: number, guard: Point, a: Action, t: number, ready: number) {
    const f = facing(this.team)
    const p = a.target
    if (a.kind === 'Block') {
      // Raise both arms before reaching forward. Pull back from the tape
      // before lowering the hands to avoid sweeping across the net.
      const up = ramp((t + 0.44) / 0.28) * ramp((0.38 - t) / 0.19)
      const press = ramp((t + 0.235) / 0.145) * ramp((0.225 - t) / 0.13)
      const high = this.local(0.1, side * 0.205, 2.05)
      const close = point(p.x, p.y + side * f * 0.135, p.z)
      return blend(guard, blend(high, close, press), up)
    }
    // No rescue behind the hips. Position the whole platform in front of
    // the torso, then constrain each arm independently to its real length.
    const x = this.pos.x + f * Math.max(0.18, f * (p.x - this.pos.x) - 0.016)
    if (a.kind === 'Set') {
      // Receive above the forehead, yield briefly and push up from bent
      // knees. The fingers separate as both elbows finish extending.
      const yieldToBall = ramp((t + 0.19) / 0.13)
      const push = ramp((t + 0.06) / 0.155)
      const through = push - ramp(0.06 / 0.155)
      const gap = 0.088 + 0.064 * (1 - yieldToBall) + 0.05 * ramp(t / 0.115)
      const z = p.z - 0.11 + 0.094 * (1 - yieldToBall) + 0.28 * through
      return blend(guard, point(x + f * 0.105 * through, p.y + side * f * gap, z), ready)
    }
    // A dig absorbs a hard spike with a quiet platform. There is more
    // time on serve receive to carry the joined forearms up and forward.
    const dig = a.kind === 'Dig'
    const reach = ramp((t + 0.185) / 0.185)
    const extension = ramp(t / 0.19)
    const arc = (dig ? 0.035 : 0.112) * Math.tanh(t / 0.125)
    const gap = 0.064 + (1 - reach) * 0.11 + 0.058 * ramp((t - 0.105) / 0.14)
    const carry = (dig ? -0.03 : 0.075) * extension
    return blend(guard, point(x + f * carry, p.y + side * f * gap, p.z - 0.13 + arc), ready)
  }

  pose(now: number, ball: Point, holding: boolean) {
    const f = facing(this.team)
    const speed = Math.hypot(this.vx, this.vy)
    const a = this.action
    const time = a ? now - a.at : 10
    const passing = a?.kind === 'Dig' || a?.kind === 'Receive'
    const drive = a?.kind === 'Spike' || a?.kind === 'Serve'
    const ready = ramp((time + 0.37) / 0.29) * ramp((0.34 - time) / 0.25)
    const half = Math.sqrt((2 * this.jump.height) / gravity)
    const land = Math.abs(now - this.jump.apex) - half
    const direction = Math.atan2(f * (ball.y - this.pos.y), Math.max(0.6, f * (ball.x - this.pos.x)))
    const turn = clamp(direction, -1.3, 1.3) * (1 - ready * (passing ? 0.45 : 1))
    this.lastYaw += clamp(turn - this.lastYaw, -8 * dt, 8 * dt)
    this.yaw = (f === 1 ? 0 : Math.PI) + this.lastYaw
    // Keep the feet under the hips as the right shoulder loads behind
    // the left and then overtakes it. A serve needs less cross-body turn.
    const coil = drive ? ramp((time + 0.49) / 0.28) * ramp((0.036 - time) / 0.186) : 0
    const unwind = drive ? ramp((time + 0.048) / 0.145) * ramp((0.39 - time) / 0.21) : 0
    this.torsoYaw = this.yaw + (a?.kind === 'Serve' ? 0.78 : 1) * (0.35 * unwind - 0.49 * coil)
    const stance = 0.18 + (0.11 * Math.min(speed, 2)) / 2 + 0.19 * ramp((speed - 3) / 2.5)
    const grounded = mix(stance, passing ? (a?.kind === 'Dig' ? 1 : 0.8) : 0.36, ready)
    // Match pelvis speed on either side of the ballistic arc. The knees
    // finish extending at liftoff and absorb the landing over the next 130 ms.
    const compression = 0.72
    this.crouch = a ? grounded : Math.max(grounded, this.crouch - 0.045)
    if (a?.kind === 'Set') {
      // Push through the floor as the ball leaves, keeping the same
      // height at the solver's contact instant.
      this.crouch -= 0.19 * Math.tanh(time / 0.085) * ready
    } else if (passing && time > 0) {
      this.crouch -= (a?.kind === 'Dig' ? 0.085 : 0.24) * ramp(time / 0.185) * ready
    }
    if (half && land < 0.34) {
      const bendTime = (2 * compression * 0.32) / (gravity * half)
      const bend = 1 - clamp(land / bendTime, 0, 1)
      this.crouch = mix(compression * (1 - bend * bend), grounded, ramp((land - bendTime) / 0.18))
    }
    const untilLift = half && now <= this.jump.apex + half + dt ? this.jump.apex - half - now : Infinity
    this.feet.update(this, untilLift, half, this.jump.attack)
    this.lean = mix(0.12 + 0.02 * speed, passing ? 0.49 : drive ? 0.22 * Math.sin(9 * time) : 0.02, ready)
    this.roll =
      passing && a ? -0.32 * ready * clamp(f * (a.target.y - this.pos.y), -1, 1) : -0.024 * f * this.vy
    this.roll -= 0.125 * unwind
    this.previousLeft = this.leftHand
    this.previousRight = this.rightHand
    for (const side of [1, -1]) {
      const swing = side * 0.2 * this.feet.counter
      let hand = this.local(0.36 + swing, 0.27 * side, 1.04 + 0.065 * Math.cos(now * 5 + this.id))
      if (holding && side === 1) {
        hand = point(ball.x, ball.y, ball.z - 0.13)
      } else if (drive && a && time < 0.4) {
        hand = this.attackHand(side, hand, a, time)
      } else if (a && time >= -0.58 && time < 0.4) {
        hand = this.coverHand(side, hand, a, time, ready)
      }
      // Interrupting a dig or converting a block to coverage must not
      // teleport the arms back to guard. Cap the commanded hand speed.
      const previous = side === 1 ? this.leftHand : this.rightHand
      if (this.posed) {
        const d = Math.hypot(hand.x - previous.x, hand.y - previous.y, hand.z - previous.z)
        if (d > 12 * dt) hand = blend(previous, hand, (12 * dt) / d)
      }
      if (side === 1) this.leftHand = this.reach(side, hand)
      else this.rightHand = this.reach(side, hand)
    }
    this.previousLeftArm = this.leftArm
    this.previousRightArm = this.rightArm
    const cover = (passing || a?.kind === 'Block') && Math.abs(time) < 0.16
    this.leftArm = cover ? this.forearm(1, this.leftHand) : undefined
    this.rightArm = cover ? this.forearm(-1, this.rightHand) : undefined
    this.posed = true
    if (time > 0.4) this.action = null
  }
}

// Timed swings and passes are tested at the instant the platform closes.
export function atPalm(ball: Point, palm: Point) {
  return (
    (ball.x - palm.x) ** 2 + (ball.y - palm.y) ** 2 + (ball.z - palm.z) ** 2 <= (radius + handRadius) ** 2
  )
}

// First impact on the swept segment. A result above one is a miss this tick.
export function contactFraction(before: Point, after: Point, palm: Point) {
  const x = after.x - before.x,
    y = after.y - before.y,
    z = after.z - before.z
  const a = palm.x - before.x,
    b = palm.y - before.y,
    c = palm.z - before.z
  const length2 = x * x + y * y + z * z
  const dot = x * a + y * b + z * c
  const gap2 = a * a + b * b + c * c - (radius + handRadius) ** 2
  if (gap2 <= 0) return 0
  const discriminant = dot * dot - length2 * gap2
  if (discriminant < 0 || dot <= 0) return Infinity
  return (dot - Math.sqrt(discriminant)) / length2
}

// Continuous sphere versus moving capsule. In the ball's frame the maximum
// endpoint travel bounds how quickly the gap can close, even as the arm
// rotates. Advance conservatively to avoid tunnelling between sample times.
export function sweep(
  before: Point,
  after: Point,
  palm0: Point,
  palm1: Point,
  arm0: Point = palm0,
  arm1: Point = palm1,
) {
  const relative = (a: Point, b: Point) => new V(a.x - b.x, a.y - b.y, a.z - b.z)
  const origin = relative(palm0, before)
  const tip = relative(arm0, before)
  const v = relative(palm1, after).sub(origin)
  const w = relative(arm1, after).sub(tip)
  const speed = Math.max(v.length(), w.length())
  const start = new V(),
    axis = new V()
  let t = 0
  for (let i = 0; i < 24 && t <= 1; i++) {
    start.copy(origin).addScaledVector(v, t)
    axis.copy(tip).addScaledVector(w, t).sub(start)
    const u = clamp(-start.dot(axis) / (axis.lengthSq() || 1), 0, 1)
    const gap = start.addScaledVector(axis, u).length() - (radius + handRadius)
    if (gap <= 1e-9) return t
    if (gap > speed * (1 - t)) break
    t += gap / speed
  }
  return Infinity
}
