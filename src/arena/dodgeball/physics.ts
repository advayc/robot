import { Vector3 as V } from 'three'
import type { AthletePose, Side } from '../match/contract'

export const dt = 1 / 120
export const gravity = 9.81
export const radius = 0.0889
export const mass = 0.14
export const robotMass = 48
export const court = { length: 16, width: 9 }
export const limitX = court.length / 2 - 0.42
export const limitY = court.width / 2 - 0.42
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
export const smooth = (v: number) => {
  v = clamp(v, 0, 1)
  return v * v * (3 - 2 * v)
}
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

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
  readonly pocket = new V()
  readonly pelvis = new V()
  yaw = 0
  crouch = 0
  lean = 0
  roll = 0
  out = false
  active = true
  exit = 0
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

  local(v: V, forward: number, left: number, z: number) {
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    return v.set(this.pos.x + c * forward - s * left, this.pos.y + s * forward + c * left, this.pos.z + z)
  }

  // Acceleration-limited ground motion. Airborne players cannot change their trajectory.
  move(facing: V, speed: number, accel: number) {
    const p = this.pos
    const dx = this.goal.x - p.x,
      dy = this.goal.y - p.y
    const gain = Math.min(7, speed / Math.max(0.001, Math.hypot(dx, dy)))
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
    const turn = angle(Math.atan2(facing.y - p.y, facing.x - p.x) - this.yaw)
    this.yaw += clamp(turn, -6.2 * dt, 6.2 * dt)
    this.landing = Math.max(0, this.landing - dt)
    this.follow = Math.max(0, this.follow - dt)
  }

  shoulder(v: V, side: number) {
    // Scaled G1 shoulder mount, transformed by the same torso and waist as the rig.
    const reach = 0.3625 * Math.sin(this.lean) + 0.00592 * Math.cos(this.lean)
    const up = 0.3625 * Math.cos(this.lean) - 0.00592 * Math.sin(this.lean)
    const y = side * 0.2081 * Math.cos(this.roll) - up * Math.sin(this.roll)
    const z = side * 0.2081 * Math.sin(this.roll) + up * Math.cos(this.roll)
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    return v.set(
      this.pelvis.x + c * (reach - 0.006) - s * y,
      this.pelvis.y + s * (reach - 0.006) + c * y,
      this.pelvis.z + 0.055 + z,
    )
  }

  bound() {
    this.pos.x = -this.sign * clamp(-this.sign * this.pos.x, 0.55, limitX)
    this.pos.y = clamp(this.pos.y, -limitY, limitY)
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
    velocity.distanceToSquared(p.velocity) < 17.6 ** 2 &&
    velocity.x * Math.cos(p.yaw) + velocity.y * Math.sin(p.yaw) < -2
  )
    return 'catch'

  const height = p.pelvis.z - p.pos.z
  const lateral = -Math.sin(p.roll),
    lean = Math.sin(p.lean),
    up = Math.cos(p.lean) * Math.cos(p.roll)
  const torso = (v: V, dz: number) => p.local(v, dz * lean, dz * lateral, height + dz * up)
  if (intersects(ball, p.pelvis, torso(a, 0.385), 0.206)) return { part: 'body', normal: normal.clone() }
  if (intersects(ball, torso(a, 0.47), torso(b, 0.68), 0.152))
    return { part: 'head', normal: normal.clone() }
  for (const side of [-1, 1]) {
    const hand = side < 0 ? p.rightHand : p.leftHand
    if (intersects(ball, p.shoulder(a, side), hand, 0.051))
      return { part: 'hand', normal: normal.clone() }
    p.local(a, 0, side * 0.14, height - 0.13)
    p.local(b, 0.055 + 0.24 * p.crouch, side * 0.19, height * 0.48)
    if (intersects(ball, a, b, 0.094)) return { part: 'leg', normal: normal.clone() }
    p.local(a, -0.04, side * 0.21, 0.084)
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
  ball.addScaledVector(velocity, seconds)
  ball.z -= 0.5 * gravity * seconds ** 2
  velocity.z -= gravity * seconds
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
