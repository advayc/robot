import { Vector3 as V } from 'three'
import { TABLE } from './contract'

export const dt = 1 / 480
export const surface = TABLE.height + TABLE.ballRadius
export const half = TABLE.length / 2
export const edge = TABLE.width / 2
export const tape = surface + TABLE.netHeight
export const face = TABLE.ballRadius + 0.006
export const blade = 0.078

// Reduced-order flight, SI units. Effective quadratic drag for a 40 mm,
// 2.7 g ball. The contact coefficients are simulation parameters.
// Magnus coefficient per unit mass (Gossard et al., TT3D, §5.1).
const magnus = 4.86e-6 / TABLE.ballMass
export function fly(position: V, v: V, spin?: V) {
  const { x, y, z } = v
  v.multiplyScalar(1 - 0.103 * v.length() * dt)
  if (spin) {
    v.x += magnus * dt * (spin.y * z - spin.z * y)
    v.y += magnus * dt * (spin.z * x - spin.x * z)
    v.z += magnus * dt * (spin.x * y - spin.y * x)
  }
  v.z += TABLE.gravity * dt
  position.addScaledVector(v, dt)
}

// For a hollow sphere I = 2mr²/3. A tangential impulse per unit mass
// changes surface speed by (1 + 3/2) times its magnitude. Stop at rolling
// contact or at the Coulomb limit, whichever requires the smaller impulse.
const angular = 1.5 / TABLE.ballRadius
const grip = 1 / 2.5
function friction(v: V, spin: V, n: V, slip: V, limit: number) {
  const delta = slip.multiplyScalar(-grip).clampLength(0, limit)
  v.add(delta)
  spin.addScaledVector(delta.cross(n), angular)
}

const up = new V(0, 0, 1)
export function bounce(p: V, v: V, spin: V) {
  p.z = surface + (surface - p.z) * 0.9
  const slip = new V(v.x - TABLE.ballRadius * spin.y, v.y + TABLE.ballRadius * spin.x, 0)
  friction(v, spin, up, slip, 0.118 * 1.9 * Math.abs(v.z))
  v.z *= -0.9
}

export function onTable(p: V, v: V) {
  if (v.z >= 0 || p.z > surface || p.z - v.z * dt <= surface) return false
  const f = (p.z - surface) / v.z
  return Math.abs(p.x - f * v.x) <= half && Math.abs(p.y - f * v.y) <= edge
}

// Drag-free vertical launch velocity is the baseline. Learn its residual
// from simulated flights. Polynomial terms account for drag and gravity.
export function inputs(distance: number, speed: number, height: number) {
  const t = distance / speed
  const drop = height - surface
  return {
    baseline: -drop / t - (TABLE.gravity * t) / 2,
    features: [
      1,
      distance * t,
      speed * drop,
      distance * distance * t,
      distance * speed * drop,
      t * t * t,
    ],
  }
}

export function launch(distance: number, speed: number, height: number, weights: number[], topspin = 0) {
  const { baseline, features } = inputs(distance, speed, height)
  // First-order Magnus drop over the target range, on top of the
  // existing trained drag correction. Never correct the ball in flight.
  return (
    features.reduce((sum, x, i) => sum + x * weights[i], baseline) + 0.5 * magnus * topspin * distance
  )
}

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Solve for a blade angle and brush velocity that would produce the
// desired impulse. Spin parallel to the face normal cannot be changed.
const e = 0.8
export function stroke(incoming: V, desired: V, spin: V, target: V) {
  const impulse = desired.clone().sub(incoming)
  const normal = impulse.clone().normalize()
  const torque = target.clone().sub(spin).divideScalar(angular)
  const brush = new V()
  for (let i = 0; i < 4; i++) {
    brush.crossVectors(normal, torque)
    normal.copy(impulse).sub(brush).normalize()
  }
  brush.copy(impulse).addScaledVector(normal, -impulse.dot(normal))
  const velocity = incoming
    .clone()
    .addScaledVector(normal, impulse.dot(normal) / (1 + e))
    .addScaledVector(new V().crossVectors(normal, spin), TABLE.ballRadius)
    .addScaledVector(brush, 1 / grip)
  return { normal, velocity }
}

export function hit(v: V, n: V, paddle: V, spin: V) {
  const slip = v.clone().sub(paddle)
  const closing = -slip.dot(n)
  if (closing <= 0) return
  slip.addScaledVector(n, closing).addScaledVector(new V().crossVectors(n, spin), TABLE.ballRadius)
  const impulse = (1 + e) * closing
  v.addScaledVector(n, impulse)
  friction(v, spin, n, slip, 0.72 * impulse)
}
