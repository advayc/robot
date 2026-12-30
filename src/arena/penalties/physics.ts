import { BallSpin } from '../match/spin'
import { Vector3 as V } from 'three'

export const dt = 1 / 120
export const radius = 0.11
export const spot = -11
export const halfWidth = 3.66
export const height = 2.44
export const tube = 0.06
export const netDepth = 1.8
const ballMass = 0.43
const bootMass = 3.2
const keeperMass = 4.5
const gravity = 9.81
const drag = 0.014
export const toeRadius = 0.042

export type Segment = { a: V; b: V; radius: number; arm?: -1 | 1 }
export type Parry = { side: -1 | 0 | 1; recoil: V; elapsed: number }
export type Crossing = { y: number; z: number; goal: boolean }

// Judge the trailing edge, interpolating between physics samples. Only the first
// forward crossing counts. A ricochet can still go in after a block or post.
export function goalLine(from: V, to: V): Crossing | null {
  if (from.x > radius || to.x <= radius) return null
  const t = (radius - from.x) / (to.x - from.x)
  const y = from.y + (to.y - from.y) * t
  const z = from.z + (to.z - from.z) * t
  return { y, z, goal: Math.abs(y) + radius <= halfWidth && z + radius <= height && z >= radius }
}

const frame = [
  ...[-1, 1].map((side) => {
    const y = side * (halfWidth + tube)
    return { a: new V(0, y, 0), b: new V(0, y, height + tube), radius: tube }
  }),
  {
    a: new V(0, -halfWidth - tube, height + tube),
    b: new V(0, halfWidth + tube, height + tube),
    radius: tube,
  },
]

function separation(point: V, a: V, b: V) {
  const axis = b.clone().sub(a)
  const offset = point.clone().sub(a)
  const t = Math.max(0, Math.min(1, offset.dot(axis) / (axis.lengthSq() || 1)))
  return { offset: offset.addScaledVector(axis, -t), t }
}

export class Ball {
  readonly spin = new BallSpin(radius)
  readonly pos = new V(spot, 0, radius)
  readonly velocity = new V()
  kicked = false
  readonly bootRecoil = new V()
  parry?: Parry
  blocked = false
  frame: 'Post' | 'Crossbar' | null = null
  crossing: Crossing | null = null
  bounced = false

  // Restitution along the contact normal, using the effective striking mass
  // of the limb. The motor moves the boot. It cannot assign a ball velocity.
  private impulse(normal: V, motion: V, mass: number, restitution: number) {
    const closing = motion.dot(normal) - this.velocity.dot(normal)
    if (closing <= 0) return false
    const impulse = ((1 + restitution) * closing) / (1 + ballMass / mass)
    this.spin.strike(normal, motion.clone().sub(this.velocity), impulse, 0.32)
    this.velocity.addScaledVector(normal, impulse)
    return true
  }

  // Sweep the instep sphere so even a fast swing at 120 Hz has a precise
  // contact point. A displaced ball may be clipped or missed altogether.
  strike(from: V, to: V) {
    if (this.kicked) return
    const displacement = to.clone().sub(from)
    const length = displacement.length()
    if (!length) return
    const direction = displacement.clone().divideScalar(length)
    const offset = this.pos.clone().sub(from)
    const along = offset.dot(direction)
    const discriminant = (radius + toeRadius) ** 2 - (offset.lengthSq() - along ** 2)
    if (discriminant < 0) return
    const distance = along - Math.sqrt(discriminant)
    if (distance < -1e-9 || distance > length + 1e-9) return
    const normal = offset.addScaledVector(direction, -distance).normalize()
    const before = this.velocity.clone()
    this.kicked = this.impulse(normal, displacement.divideScalar(dt), bootMass, 0.61)
    if (this.kicked) this.bootRecoil.subVectors(before, this.velocity).multiplyScalar(ballMass / bootMass)
    if (this.kicked) {
      const flight = dt * Math.max(0, 1 - distance / length)
      this.spin.step(flight)
      this.pos.addScaledVector(this.velocity, flight)
    }
  }

  // A shot grazing the frame can be outside the tube at both ends of a
  // substep. Sweep in the plane normal to the tube, then advance the rebound
  // for the unused fraction, instead of reflecting from inside the post.
  private woodwork(start: V, part: Segment, h: number) {
    const n = separation(start, part.a, part.b).offset
    const sweep = separation(this.pos, part.a, part.b).offset.sub(n)
    const approach = -n.dot(sweep)
    if (approach <= 0) return false
    const gap = n.lengthSq() - (radius + part.radius) ** 2
    const discriminant = approach * approach - sweep.lengthSq() * gap
    if (discriminant <= 0) return false
    const fraction = Math.max(0, (approach - Math.sqrt(discriminant)) / sweep.lengthSq())
    if (fraction > 1) return false
    n.addScaledVector(sweep, fraction).normalize()
    if (!this.impulse(n, new V(), Infinity, 0.7)) return false
    this.pos.lerp(start, 1 - fraction).addScaledVector(this.velocity, h * (1 - fraction))
    return true
  }

  // Use the same material point at the previous sample to account for a
  // moving hand or a rotating limb.
  private contact(now: Segment, before: Segment, fraction: number) {
    const a = before.a.clone().lerp(now.a, fraction)
    const b = before.b.clone().lerp(now.b, fraction)
    const { offset: n, t } = separation(this.pos, a, b)
    const depth = radius + now.radius - n.length()
    if (depth <= 0) return false
    n.normalize()
    this.pos.addScaledVector(n, depth)
    const motion = now.a.clone().lerp(now.b, t).sub(before.a.clone().lerp(before.b, t)).divideScalar(dt)
    const incoming = this.velocity.clone()
    if (!this.impulse(n, motion, keeperMass, 0.38)) return false
    if (!this.parry) {
      // A body contact displaces the trunk. A hand contact also bends the arm.
      const recoil = incoming.sub(this.velocity).multiplyScalar(ballMass / keeperMass)
      this.parry = { side: now.arm ?? 0, recoil, elapsed: 0 }
    }
    return true
  }

  private turf(h: number) {
    const v = this.velocity
    if (this.pos.z > radius) return
    this.pos.z = radius
    if (v.z >= 0) return
    if (v.z < -0.35) {
      this.bounced = true
      v.z *= -0.55
      v.x *= 0.86
      v.y *= 0.86
    } else {
      v.z = 0
      const friction = Math.max(0, 1 - (1.15 * h) / (Math.hypot(v.x, v.y) || 1))
      v.x *= friction
      v.y *= friction
    }
    this.spin.ground(v, v.z)
  }

  // After a legal crossing the net can stretch behind, beside or above
  // the ball. A strand can push the ball back, never pull it toward the
  // net after separation. Each panel removes energy only while loaded.
  private net(h: number) {
    const p = this.pos,
      v = this.velocity
    const resist = (stretch: number, speed: number) =>
      stretch > 0 ? Math.max(0, 245 * stretch + 33 * speed) * h : 0
    const rear = resist(p.x + radius - netDepth, v.x)
    const side = resist(Math.abs(p.y) + radius - halfWidth - tube, Math.sign(p.y) * v.y)
    const roof = resist(p.z + radius - height - tube, v.z)
    if (rear + side + roof === 0) return
    // Sliding along the mesh also loses speed. Scale friction by the
    // normal impulse, so a glancing touch leaves the flight mostly intact.
    v.x = (v.x - rear) * Math.exp(-0.05 * (side + roof))
    v.y = (v.y - Math.sign(p.y) * side) * Math.exp(-0.05 * (rear + roof))
    v.z = (v.z - roof) * Math.exp(-0.05 * (rear + side))
  }

  advance(keeper?: Segment[], previous?: Segment[], openGoal = false) {
    if (!this.kicked) return
    const p = this.pos,
      v = this.velocity
    // Four substeps near the mouth keep travel much smaller than a ball radius.
    const count = p.x > -2 ? 4 : 1
    const h = dt / count
    const start = new V()
    for (let i = 1; i <= count; i++) {
      this.spin.step(h)
      start.copy(p)
      const decay = drag * v.length() * h
      p.addScaledVector(v, h * (1 - decay / 2))
      p.z -= (gravity * h * h) / 2
      v.multiplyScalar(1 - decay)
      v.z -= gravity * h
      this.turf(h)
      if (!this.crossing) {
        if (
          !openGoal &&
          Math.min(start.x, p.x) < radius + tube &&
          Math.max(start.x, p.x) > -radius - tube
        ) {
          for (const [index, part] of frame.entries()) {
            if (this.woodwork(start, part, h)) this.frame = index === 2 ? 'Crossbar' : 'Post'
          }
        }
        if (keeper && previous && p.x > -1.8) {
          for (let j = 0; j < keeper.length; j++) {
            if (this.contact(keeper[j], previous[j], i / count)) this.blocked = true
          }
        }
        this.turf(0)
        this.crossing = goalLine(start, p)
      }
      if (this.crossing?.goal && !openGoal) this.net(h)
    }
  }
}
