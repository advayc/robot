import { MathUtils, Quaternion, Vector3 as V } from 'three'

export const radius = 0.0366
const mass = 0.145
const air = (0.5 * 1.21 * Math.PI * radius ** 2) / mass
const inertia = 0.4
const dt = 1 / 120
export type Bat = { knob: V; tip: V }

// Forces are evaluated in world coordinates. Only spin across the flight
// direction can bend the path. The lift saturates as the ball slows.
function flight(p: V, v: V, spin: V, h: number) {
  const speed = v.length()
  const drag = 0.48 - 0.16 * MathUtils.smoothstep(speed, 19, 40)
  const lift = new V().crossVectors(spin, v)
  const ratio = (radius * lift.length()) / Math.max(1, speed ** 2)
  const cl = Math.min(0.34, 1.5 * ratio, 0.09 + 0.6 * ratio)
  const a = lift.setLength(air * cl * speed ** 2).addScaledVector(v, -air * drag * speed)
  a.z -= 9.81
  p.addScaledVector(v, h).addScaledVector(a, 0.5 * h ** 2)
  v.addScaledVector(a, h)
}

// Solve the throw before release. Once airborne no code steers the ball
// toward a target, and changing the hitter's decision cannot move the pitch.
export function aim(origin: V, target: V, spin: V, seconds: number) {
  const launch = target.clone().sub(origin).divideScalar(seconds)
  const ticks = Math.ceil(seconds / dt)
  for (let i = 0; i < 5; i++) {
    const p = origin.clone()
    const v = launch.clone()
    for (let j = 0; j < ticks; j++) flight(p, v, spin, seconds / ticks)
    launch.addScaledVector(p.sub(target), -1 / seconds)
  }
  return launch
}

export class Baseball {
  readonly position = new V()
  readonly velocity = new V()
  readonly omega = new V()
  readonly rotation = new Quaternion()
  impact: { exit: number; angle: number; along: number } | null = null
  contactPoint?: { fraction: number; position: V }

  private contact(from: Bat, to: Bat, f: number) {
    const a = new V().lerpVectors(from.knob, to.knob, f)
    const shaft = new V().lerpVectors(from.tip, to.tip, f).sub(a)
    const r = this.position.clone().sub(a)
    const along = MathUtils.clamp(r.dot(shaft) / shaft.lengthSq(), 0, 1)
    const normal = r.addScaledVector(shaft, -along)
    const contactDistance = radius + 0.013 + 0.02 * MathUtils.smoothstep(along, 0.32, 0.74)
    const gap = normal.length() - contactDistance
    if (gap > 0) return
    normal.normalize()
    const batSpeed = new V()
      .lerpVectors(to.knob, to.tip, along)
      .sub(new V().lerpVectors(from.knob, from.tip, along))
      .divideScalar(dt)
    const relative = this.velocity.clone().sub(batSpeed)
    const closing = -relative.dot(normal)
    if (closing <= 0) return
    // A rigid barrel has its greatest effective mass near the sweet spot.
    // The handle and end cap give up energy in bending and vibration.
    const sweet = 1 - MathUtils.smoothstep(Math.abs(along - 0.82), 0.03, 0.27)
    const recoil = 0.25 + 0.28 * (1 - sweet)
    const restitution = 0.27 + 0.23 * sweet
    const impulse = ((1 + restitution) * closing) / (1 + recoil)
    const slip = relative
      .addScaledVector(normal, closing)
      .addScaledVector(new V().crossVectors(this.omega, normal), -radius)
    const friction = Math.min(0.24 * impulse, slip.length() / (1 + recoil + 1 / inertia))
    slip.setLength(-friction)
    this.position.addScaledVector(normal, -gap)
    this.velocity.addScaledVector(normal, impulse).add(slip)
    this.omega.addScaledVector(normal.cross(slip), -1 / (inertia * radius))
    this.contactPoint = { fraction: f, position: this.position.clone() }
    this.impact = {
      exit: this.velocity.length(),
      angle: MathUtils.radToDeg(
        Math.atan2(this.velocity.z, Math.hypot(this.velocity.x, this.velocity.y)),
      ),
      along,
    }
  }

  step(from?: Bat, to?: Bat) {
    this.contactPoint = undefined
    // At a combined 60 m/s, ball and barrel can pass through one another
    // between two frames. Subdivide only near the plate, to about 2 mm per step.
    const check = !this.impact && Math.abs(this.position.x) < 1.8 && from && to
    const steps = check ? 256 : 1
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      if (check && !this.impact) this.contact(from, to, i / steps)
      flight(this.position, this.velocity, this.omega, h)
      const turn = new Quaternion().setFromAxisAngle(
        this.omega.clone().normalize(),
        this.omega.length() * h,
      )
      this.rotation.premultiply(turn).normalize()
      if (this.position.z < radius) {
        this.position.z = radius
        this.velocity.z = this.velocity.z < -0.6 ? -0.43 * this.velocity.z : 0
        const rolling = this.velocity.z === 0
        const drag = rolling ? Math.exp(-1.1 * h) : 0.78
        this.velocity.x *= drag
        this.velocity.y *= drag
        this.omega.set(-this.velocity.y / radius, this.velocity.x / radius, 0)
      }
      // The backstop collects a pitch that goes through untouched.
      if (this.position.x > 4.8 - radius && this.velocity.x > 0) {
        this.position.x = 4.8 - radius
        this.velocity.multiplyScalar(0.1)
        this.velocity.x *= -1
        this.omega.multiplyScalar(0.1)
      }
    }
  }
}
