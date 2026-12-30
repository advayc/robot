import type { Player } from './game'
import type { Vector3 } from 'three'
import type weights from './defense.json'
import { type Ball, rim, ring } from './dynamics'

export type Coverage = typeof weights

// Read the receiver's actual movement. Start inside the arc, then open a hip
// and slide next to the drive instead of backing straight through the hoop.
export function contain(
  guard: Player,
  mark: Player,
  policy: Coverage,
  intensity: number,
  lane: number,
  attacking: boolean,
) {
  const inside = mark.pos.clone().normalize().negate()
  const rimSpeed = mark.velocity.dot(inside)
  const drive = attacking ? 1 : Math.min(1, Math.max(0, rimSpeed / 4))
  const cushion = policy.cushion - 0.39 * intensity
  const shade = policy.shade * (1 - intensity * 0.65)
  const across = shade + (policy.trail - shade - intensity * 0.18) * drive
  guard.goal
    .copy(mark.pos)
    .addScaledVector(mark.velocity, policy.lead)
    .addScaledVector(inside, cushion * (1 - drive) + 0.18 * drive)
  guard.goal.x -= inside.y * lane * across
  guard.goal.y += inside.x * lane * across
}

// Keep both the ball and the off-ball assignment in view. Normalizing the
// sight lines prevents a distant player from dominating the facing angle.
export function splitVision(guard: Player, mark: Player, ball: Vector3) {
  const toMark = mark.pos.clone().sub(guard.pos).normalize()
  return ball.clone().sub(guard.pos).setZ(0).normalize().addScaledVector(toMark, 0.83).add(guard.pos)
}

// Sprint over the long part of a rotation, then shorten the last steps.
// The same bounded acceleration and body contacts apply to both teams.
export function closeoutSpeed(guard: Player, policy: Coverage) {
  const d = guard.goal.distanceTo(guard.pos)
  const approach = Math.min(1, d / policy.brake)
  return 2.9 + (policy.sprint - 2.9) * approach
}

// Common local palm target for the contact solver and the rendered wrist.
export function raisedHand(guard: Player, side: number): [number, number, number] {
  const z = 1.26 + guard.contest * 1.06 + guard.jump
  // A rotating helper can travel underneath the hoop after committing to
  // a jump. Fan the arms out around the net, yielding at the elbows when
  // the outward reach would otherwise require an overextended shoulder.
  const c = Math.cos(guard.yaw),
    s = Math.sin(guard.yaw)
  const x = guard.pos.x * c + guard.pos.y * s + 0.23
  const y = (guard.pos.y * c - guard.pos.x * s) * side + 0.26
  const near = Math.max(0, Math.min(1, (z - (rim - 0.72)) / 0.25))
  const spread = near * Math.min(0.245, Math.max(0, ring + 0.12 - Math.hypot(x, y)))
  return [0.23 + 0.52 * spread, side * (0.26 + spread), z - 0.63 * spread]
}

// Withdraw the hands after a bank, above the cylinder, or on the descent
// above rim height. The game doesn't model a separate goaltending whistle.
export function protectedShot({ pos, velocity, crossed, boardHit }: Ball) {
  return crossed || boardHit || (pos.z >= rim && (Math.hypot(pos.x, pos.y) <= ring || velocity.z < 0))
}
