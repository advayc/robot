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
export function fly(position: V, v: V) {
  v.multiplyScalar(1 - 0.103 * v.length() * dt)
  v.z += TABLE.gravity * dt
  position.addScaledVector(v, dt)
}

export function bounce(p: V, v: V) {
  p.z = surface + (surface - p.z) * 0.9
  v.z *= -0.9
  v.x *= 0.95
  v.y *= 0.95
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

export function launch(distance: number, speed: number, height: number, weights: number[]) {
  const { baseline, features } = inputs(distance, speed, height)
  return features.reduce((sum, x, i) => sum + x * weights[i], baseline)
}

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Invert the normal restitution and tangential loss to choose a moving
// paddle. The live shot is resolved from measured blade travel below.
const e = 0.8,
  tangent = 0.94
export function stroke(incoming: V, desired: V) {
  const normal = desired.clone().addScaledVector(incoming, -tangent).normalize()
  const speed = (desired.dot(normal) + e * incoming.dot(normal)) / (1 + e)
  return { normal, speed }
}

export function hit(v: V, n: V, speed: number) {
  const impulse = (1 + e) * speed - (tangent + e) * v.dot(n)
  v.multiplyScalar(tangent).addScaledVector(n, impulse)
}
