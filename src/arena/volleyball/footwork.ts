import { clamp, dt, point } from './flight'
import type { Athlete } from './motion'

export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function ramp(t: number) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

// The two feet retain their court coordinates and heading between steps.
// Only the travelling shoe is retargeted when a defender changes direction.
class Shoe {
  at = point()
  yaw = 0
  pitch = 0
  from = point()
  startYaw = 0
  goal = point()
  endYaw = 0

  constructor(readonly side: number) {}

  start() {
    Object.assign(this.from, this.at)
    this.startYaw = this.yaw
  }
}

export class Footwork {
  left = new Shoe(1)
  right = new Shoe(-1)
  private swing = this.left
  private ticks = 0
  private duration = 0
  private airborne = false
  private started = false
  counter = 0

  // A sudden cut can leave the planted ankle outside the leg's reach.
  // Lower the pelvis to keep the IK solver from dragging that shoe.
  private load(p: Athlete, shoe: Shoe, c: number, s: number) {
    const hip = shoe.side * 0.17235
    const x = shoe.at.x - p.pos.x + s * hip
    const y = shoe.at.y - p.pos.y - c * hip
    if (x * x + y * y < 0.1) return 0
    const dx = x - 0.04588 * Math.cos(shoe.yaw)
    const dy = y - 0.04588 * Math.sin(shoe.yaw)
    const height = Math.sqrt(Math.max(0, 0.915 ** 2 - dx * dx - dy * dy))
    return (0.85037 - shoe.at.z - height) / 0.32
  }

  update(p: Athlete, untilLift: number, half: number, attack: boolean) {
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw)
    const lateral = p.vy * c - p.vx * s
    const speed = Math.hypot(p.vx, p.vy)
    const width = 0.2 + 0.066 * p.crouch + 0.034 * Math.abs(lateral)
    const stagger = 0.045 + (attack ? 0.082 * ramp((0.47 - untilLift) / 0.27) : 0)
    const home = (shoe: Shoe) =>
      point(
        p.pos.x + shoe.side * (c * stagger - s * width),
        p.pos.y + shoe.side * (s * stagger + c * width),
      )
    const left = home(this.left),
      right = home(this.right)
    if (!this.started) {
      this.started = true
      Object.assign(this.left.at, left)
      Object.assign(this.right.at, right)
      this.left.yaw = p.yaw + 0.09
      this.right.yaw = p.yaw - 0.09
    }
    if (p.pos.z > 0 || this.airborne) {
      // Leave the last actual plants in place on liftoff. Fold the trailing
      // shin more on a swing, then reach for a wider two-foot landing.
      const remaining = 2 * half + untilLift
      const rise = ramp(-untilLift / 0.23)
      const settle = ramp(remaining / 0.24)
      const tuck = rise * settle
      for (const shoe of [this.left, this.right]) {
        if (!this.airborne) shoe.start()
        const side = shoe.side
        const back = attack ? -0.21 + 0.105 * side : -0.09
        const lift = attack ? 0.15 - side * 0.065 : 0.075
        const x = mix(side * 0.055, back, settle)
        const y = side * mix(0.248, 0.18, settle)
        shoe.at.x = mix(shoe.from.x, p.pos.x + c * x - s * y, rise)
        shoe.at.y = mix(shoe.from.y, p.pos.y + s * x + c * y, rise)
        shoe.at.z = p.pos.z + lift * tuck
        shoe.yaw = mix(shoe.startYaw, p.yaw + side * 0.09, rise)
        shoe.pitch = tuck * (attack ? 0.46 - side * 0.12 : 0.27)
      }
      this.airborne = p.pos.z > 0
      this.ticks = 0
    } else {
      if (!this.ticks && untilLift > 0.105) {
        const error = (shoe: Shoe, target: typeof left) =>
          Math.hypot(target.x - shoe.at.x, target.y - shoe.at.y) +
          0.13 * Math.abs(p.yaw + shoe.side * 0.09 - shoe.yaw)
        const dl = error(this.left, left),
          dr = error(this.right, right)
        if (speed > 0.4 || Math.max(dl, dr) > 0.108) {
          const stepLeft = speed > 1 ? this.swing !== this.left : dl > dr
          this.swing = stepLeft ? this.left : this.right
          this.swing.start()
          const duration = clamp(0.201 - 0.025 * speed - 0.009 * Math.abs(lateral), 0.108, 0.2)
          this.duration = Math.round(Math.min(duration, untilLift - 0.02) / dt)
          this.ticks = 1
        }
      }
      if (this.ticks) {
        const shoe = this.swing
        const u = this.ticks / this.duration
        const to = shoe === this.left ? left : right
        const lead = Math.min(untilLift, (1.47 - u) * this.duration * dt)
        // Close the trailing leg without crossing the support boot. Fade
        // steering before touchdown so the plant starts at zero velocity.
        const support = shoe === this.left ? this.right.at : this.left.at
        to.x += lead * p.vx
        to.y += lead * p.vy
        const gap = shoe.side * (c * (to.y - support.y) - s * (to.x - support.x))
        const space = shoe.side * Math.max(0, 0.21 - gap)
        const steer = ramp((1 - u) / 0.65)
        shoe.goal.x = mix(shoe.goal.x, to.x - s * space, steer)
        shoe.goal.y = mix(shoe.goal.y, to.y + c * space, steer)
        shoe.endYaw = mix(shoe.endYaw, p.yaw + shoe.side * 0.09 + lateral * 0.085, steer)
        const arc = 16 * u * u * (1 - u) * (1 - u)
        const lift = 0.058 + 0.021 * speed
        const stride = ramp(u) + (arc * (1 - 2 * u)) / 8
        shoe.at.x = mix(shoe.from.x, shoe.goal.x, stride)
        shoe.at.y = mix(shoe.from.y, shoe.goal.y, stride)
        shoe.at.z = arc * lift
        shoe.pitch = arc * lift * (3.8 - 6.5 * u)
        shoe.yaw = mix(shoe.startYaw, shoe.endYaw, ramp(u))
        this.ticks = u === 1 ? 0 : this.ticks + 1
      }
    }
    if (p.pos.z === 0) {
      p.crouch = clamp(
        Math.max(p.crouch, this.load(p, this.left, c, s), this.load(p, this.right, c, s)),
        0,
        1,
      )
    }
    const forward = c * (this.right.at.x - this.left.at.x) + s * (this.right.at.y - this.left.at.y)
    this.counter += 0.2 * (clamp(1.8 * forward, -1, 1) * Math.min(1, speed / 2) - this.counter)
  }
}
