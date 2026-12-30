import type { Swing } from './motion'

export { randomSource } from '../match/random'

export type Target = { y: number; z: number; speed: number }
export type Motor = { yaw: number[]; lift: number[] }

// The inverse model maps desired placement and boot speed to joint targets.
// Normalize metre and speed ranges to keep the least-squares fit conditioned.
export function features(target: Target) {
  const y = target.y / 3,
    z = target.z - 1.2,
    s = (target.speed - 17) / 2
  // All monomials through degree four, including lift/speed coupling.
  const basis: number[] = []
  for (let degree = 0; degree <= 4; degree++)
    for (let i = 0; i <= degree; i++)
      for (let j = 0; j <= degree - i; j++) basis.push(y ** i * z ** j * s ** (degree - i - j))
  return basis
}

export function control(target: Target, motor: Motor): Swing {
  const x = features(target)
  const dot = (w: number[]) => w.reduce((sum, value, i) => sum + value * x[i], 0)
  return { yaw: dot(motor.yaw), lift: dot(motor.lift), speed: target.speed }
}
