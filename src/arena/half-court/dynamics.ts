import { Vector3 as V } from 'three'
import weights from './finish.json'

// SI units, Z up. The rim is centred over the origin.
export const rim = 3.048,
  ring = 0.237,
  radius = 0.12,
  board = 0.381,
  arc = 7.239
export const dt = 1 / 120,
  gravity = 9.81
export const { mass, playerMass } = weights
export const maxGripForce = 110

// Mirror the observing player's half of the floor into the training frame.
// The network commands newtons during palm contact. It never writes velocity.
export function palmForce(ball: Ball, style: number, lane: number) {
  const { pos, velocity } = ball
  const x = [pos.x, pos.y * lane, pos.z, velocity.x, velocity.y * lane, velocity.z]
  for (let i = 0; i < x.length; i++) x[i] = (x[i] - weights.center[style][i]) / weights.width[style][i]
  x.push(1)
  const transform = (input: number[], mat: number[][]) =>
    mat[0].map((_, j) => input.reduce((sum, val, i) => sum + val * mat[i][j], 0))
  const skip = transform(x, weights.affine[style])
  const hidden = transform(x, weights.down[style]).map(Math.tanh)
  const force = transform(hidden, weights.up[style]).map((f, i) => 55 * (skip[i] + 0.04 * f))
  return new V(force[0], lane * force[1], force[2]).clampLength(0, 84)
}

export class Ball {
  pos = new V()
  velocity = new V()
  spin = 0
  omega = 0
  contacts = 0
  boardHit = false
  rimHit = false
  bounces = 0
  crossed = false

  resetContacts() {
    this.crossed = this.boardHit = this.rimHit = false
    this.bounces = 0
  }

  // Reaction of a compliant grip with finite load and critical damping.
  grip(target: V, speed: V) {
    const force = target
      .clone()
      .sub(this.pos)
      .multiplyScalar(2450)
      .addScaledVector(speed.clone().sub(this.velocity), 78)
    force.z += mass * gravity
    return force.clampLength(0, maxGripForce)
  }

  // Frictionless normal impulse against a moving body. Both receive momentum.
  deflect(center: V, size: number, motion: V, inverseMass: number) {
    const n = this.pos.clone().sub(center)
    const depth = radius + size - n.length()
    if (depth <= 0) return false
    n.normalize()
    const closing = this.velocity.dot(n) - motion.dot(n)
    if (closing >= 0) return false
    const impulse = (-1.56 * closing) / (1 / mass + inverseMass)
    this.velocity.addScaledVector(n, impulse / mass)
    motion.addScaledVector(n, -impulse * inverseMass)
    this.contacts++
    return true
  }

  step(force = new V()) {
    const p = this.pos,
      v = this.velocity
    const a = force.clone().divideScalar(mass)
    a.z -= gravity
    const z = p.z
    // A compliant net only resists lateral motion below the hoop.
    if (this.crossed && z < rim && z > rim - 0.39 && Math.hypot(p.x, p.y) < 0.3) {
      a.x -= 38 * v.x + 160 * p.x
      a.y -= 38 * v.y + 160 * p.y
    }
    p.addScaledVector(v, dt).addScaledVector(a, (dt * dt) / 2)
    v.addScaledVector(a, dt)
    this.spin += dt * this.omega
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
    if (z >= rim && p.z < rim && Math.hypot(p.x, p.y) < ring - radius) this.crossed = true
    if (p.z < radius && v.z < 0) {
      p.z = radius
      v.z *= -0.76
      v.x *= 0.91
      v.y *= 0.91
      this.omega *= 0.75
      this.bounces++
    }
    if (p.x > 1.5 && v.x > 0) v.x *= -0.63
    if (Math.abs(p.y) > 7.4 && v.y * p.y > 0) v.y *= -0.63
    if (p.x < -12 && v.x < 0) v.x *= -0.63
  }
}
