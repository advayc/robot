import { Vector3 as V } from 'three'
import { angle, clamp, dt, smooth } from './math'
import { Footwork } from './footwork'
import type { AthletePose, Side } from '../match/contract'

export { angle, clamp, dt, smooth }
export const gravity = 9.81
export const radius = 0.0889
export const mass = 0.14
// D/m = k |v|². A constant effective sphere coefficient approximates this
// foam ball. Assume still air and an indoor air density of 1.2 kg/m³.
export const airDrag = (0.5 * 1.2 * 0.37 * Math.PI * radius ** 2) / mass
export const robotMass = 48
export const court = { length: 16, width: 9 }
export const limitX = court.length / 2 - 0.42
export const limitY = court.width / 2 - 0.42
export function randomSource(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export type Defense = 'guard' | 'slip' | 'catch' | 'duck' | 'jump'
export class Robot implements AthletePose {
  readonly team: Side
  readonly sign: number
  readonly pos = new V()
  readonly velocity = new V()
  readonly goal = new V()
  readonly leftHand = new V()
  readonly rightHand = new V()
  readonly leftTravel = new V()
  readonly rightTravel = new V()
  readonly rightElbow = new V()
  readonly leftElbow = new V()
  readonly rightFoot = new V()
  readonly leftFoot = new V()
  readonly feet = new Footwork()
  readonly releaseHand = new V()
  readonly releaseVelocity = new V()
  // Velocity transferred to the two arms at the instant of a catch.
  readonly catchVelocity = new V()
  catchAge = Infinity
  rightFootPitch = 0
  leftFootPitch = 0
  rightFootYaw = 0
  leftFootYaw = 0
  torsoYaw = 0
  heading = 0
  turnRate = 0
  ready = 0
  evade = 0
  readonly pocket = new V()
  readonly scoopTarget = new V()
  readonly pelvis = new V()
  yaw = 0
  crouch = 0
  lean = 0
  roll = 0
  // Eliminated players remain visible on the sideline through the round.
  out = false
  parked = false
  active = true
  exit = 0
  caughtOut = false
  anticipation = 0
  defense: Defense = 'guard'
  reaction = 0
  vertical = 0
  landing = 0
  follow = 0
  scoop = 0
  nextMove = 0
  lane = 0
  constructor(readonly id: number) {
    this.team = id < 3 ? 0 : 1
    this.sign = this.team === 0 ? 1 : -1
  }

  local(v: V, forward: number, left: number, z: number, yaw = this.heading) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    return v.set(this.pos.x + c * forward - s * left, this.pos.y + s * forward + c * left, this.pos.z + z)
  }

  // Acceleration-limited ground motion. Airborne players cannot change their trajectory.
  move(facing: V, speed: number, accel: number, lock = false) {
    const p = this.pos
    const dx = this.goal.x - p.x,
      dy = this.goal.y - p.y
    // Brake ahead of the goal. The final proportional term approaches a
    // standing position without overshooting into a second corrective step.
    const distance = Math.max(0.001, Math.hypot(dx, dy))
    // A full sprint needs the feet under the line of travel. During a
    // pivot shuffle into position, then lengthen the stride when aligned.
    const alignment = (dx * Math.cos(this.heading) + dy * Math.sin(this.heading)) / distance
    const pace =
      this.defense === 'slip'
        ? speed
        : Math.min(speed, 2.35 + 2 * smooth(alignment) * (1 - smooth(Math.abs(this.turnRate) / 4.9)))
    const gain = Math.min(5.8, pace / distance, Math.sqrt((1.7 * accel) / distance))
    const vx = dx * gain - this.velocity.x,
      vy = dy * gain - this.velocity.y
    const weight = Math.min(1, (dt * accel) / Math.max(0.001, Math.hypot(vx, vy)))
    if (p.z > 0 || this.vertical > 0) {
      p.z += this.vertical * dt - 0.5 * gravity * dt * dt
      this.vertical -= gravity * dt
      if (p.z <= 0) {
        p.z = this.vertical = 0
        this.landing = 0.27
      }
    } else {
      this.velocity.x += vx * weight
      this.velocity.y += vy * weight
    }
    p.addScaledVector(this.velocity, dt)
    this.bound()
    const turn = angle(Math.atan2(facing.y - p.y, facing.x - p.x) - this.heading)
    const desired = lock ? 0 : clamp(turn * 8, -4.9, 4.9)
    this.turnRate += clamp(desired - this.turnRate, -34 * dt, 34 * dt)
    this.heading += this.turnRate * dt
    this.landing = Math.max(0, this.landing - dt)
    this.follow = Math.max(0, this.follow - dt)
    this.catchAge += dt
  }

  shoulder(v: V, side: number) {
    // Scaled G1 shoulder mount, transformed by the same torso and waist as the rig.
    const reach = 0.3625 * Math.sin(this.lean) + 0.00592 * Math.cos(this.lean)
    const up = 0.3625 * Math.cos(this.lean) - 0.00592 * Math.sin(this.lean)
    const y = side * 0.2081 * Math.cos(this.roll) - up * Math.sin(this.roll)
    const z = side * 0.2081 * Math.sin(this.roll) + up * Math.cos(this.roll)
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    const cx = Math.cos(this.torsoYaw),
      sx = Math.sin(this.torsoYaw)
    const tilt = 0.055 * Math.sin(this.roll)
    return v.set(
      this.pelvis.x - c * 0.006 + s * tilt + cx * reach - sx * y,
      this.pelvis.y - s * 0.006 - c * tilt + sx * reach + cx * y,
      this.pelvis.z + 0.055 * Math.cos(this.roll) + z,
    )
  }

  bound() {
    this.pos.x = -this.sign * clamp(-this.sign * this.pos.x, 0.55, limitX)
    if (this.active) this.pos.y = clamp(this.pos.y, -limitY, limitY)
  }
}

// A contact capsule returns the normal from the closest point on the segment to the ball.
const normal = new V(),
  a = new V(),
  b = new V(),
  axis = new V()
function intersects(ball: V, start: V, end: V, thickness: number) {
  axis.subVectors(end, start)
  normal.subVectors(ball, start)
  const t = clamp(normal.dot(axis) / Math.max(1e-9, axis.lengthSq()), 0, 1)
  normal.addScaledVector(axis, -t)
  return normal.lengthSq() <= (radius + thickness) ** 2
}

export type Contact = 'catch' | { part: 'body' | 'hand' | 'leg' | 'head'; normal: V }

// The collision skeleton follows the same root, jump, trunk tilt and world palms as the rig.
// The small flight substeps keep travel below a palm radius even on the fastest throws.
export function contact(p: Robot, ball: V, velocity: V): Contact | null {
  if (Math.abs(ball.x - p.pos.x) > 1.15 || Math.abs(ball.y - p.pos.y) > 1.15) return null
  const left = p.leftHand.distanceToSquared(ball),
    right = p.rightHand.distanceToSquared(ball)
  if (
    p.defense === 'catch' &&
    Math.max(left, right) <= (radius + 0.071) ** 2 &&
    velocity.distanceToSquared(p.velocity) < 20.65 ** 2 &&
    velocity.x * Math.cos(p.yaw) + velocity.y * Math.sin(p.yaw) < -2
  )
    return 'catch'

  const lateral = -Math.sin(p.roll),
    lean = Math.sin(p.lean),
    up = Math.cos(p.lean) * Math.cos(p.roll)
  const torso = (v: V, dz: number) => {
    const c = Math.cos(p.torsoYaw),
      s = Math.sin(p.torsoYaw)
    const side = lateral * Math.cos(p.lean)
    return v.set(
      p.pelvis.x + dz * (c * lean - s * side),
      p.pelvis.y + dz * (s * lean + c * side),
      p.pelvis.z + dz * up,
    )
  }
  if (intersects(ball, p.pelvis, torso(a, 0.385), 0.206)) return { part: 'body', normal: normal.clone() }
  if (intersects(ball, torso(a, 0.47), torso(b, 0.68), 0.152))
    return { part: 'head', normal: normal.clone() }
  for (const side of [-1, 1]) {
    const hand = side < 0 ? p.rightHand : p.leftHand
    const elbow = side < 0 ? p.rightElbow : p.leftElbow
    const bend = elbow.lengthSq() ? elbow : hand
    if (intersects(ball, p.shoulder(a, side), bend, 0.051) || intersects(ball, bend, hand, 0.051))
      return { part: 'hand', normal: normal.clone() }
    const foot = side < 0 ? p.rightFoot : p.leftFoot
    p.local(a, 0, side * 0.16, p.pelvis.z - p.pos.z - 0.13, p.yaw)
    b.lerpVectors(a, foot, 0.5)
    const bendKnee = 0.075 + 0.21 * p.crouch
    b.x += Math.cos(p.yaw) * bendKnee
    b.y += Math.sin(p.yaw) * bendKnee
    if (intersects(ball, a, b, 0.094)) return { part: 'leg', normal: normal.clone() }
    a.copy(foot).z += 0.084
    if (intersects(ball, a, b, 0.077)) return { part: 'leg', normal: normal.clone() }
  }
  return null
}

export function deflect(p: Robot, velocity: V, normal: V) {
  const before = velocity.clone()
  if (normal.lengthSq() < 1e-9) normal.copy(velocity).negate()
  normal.normalize()
  velocity.sub(p.velocity)
  const closing = Math.min(0, normal.dot(velocity))
  velocity
    .addScaledVector(normal, -1.36 * closing)
    .multiplyScalar(0.53)
    .add(p.velocity)
  p.velocity.addScaledVector(before.sub(velocity).setZ(0), mass / robotMass)
}

// A floor or boundary-net touch makes a throw dead. Bounces and retrieval continue in play.
export function advance(ball: V, velocity: V, seconds: number) {
  // Split gravity symmetrically around the exact quadratic-drag flow.
  // Integrate distance as well as velocity so a hard throw cannot tunnel
  // through a palm before its drag has been applied.
  velocity.z -= 0.5 * gravity * seconds
  const drag = airDrag * velocity.length() * seconds
  ball.addScaledVector(velocity, drag ? seconds * (Math.log1p(drag) / drag) : seconds)
  velocity.divideScalar(1 + drag)
  velocity.z -= 0.5 * gravity * seconds
  let dead = false
  if (ball.z <= radius) {
    ball.z = radius
    const rolling = velocity.z > -0.33
    velocity.z = rolling ? 0 : -0.28 * velocity.z
    const speed = Math.max(0.001, Math.hypot(velocity.x, velocity.y))
    const drag = rolling ? Math.max(0, 1 - (2.8 * seconds) / speed) : 0.69
    velocity.x *= drag
    velocity.y *= drag
    dead = true
  }
  for (const dim of ['x', 'y'] as const) {
    const limit = (dim === 'x' ? court.length : court.width) / 2 - radius
    if (Math.abs(ball[dim]) > limit) {
      ball[dim] = Math.sign(ball[dim]) * limit
      velocity[dim] *= -0.32
      dead = true
    }
  }
  return dead
}
