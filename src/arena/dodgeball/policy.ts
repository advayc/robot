import { Vector3 as V } from 'three'
import { clamp, gravity, limitY, type Robot } from './physics'

// Bounded parameters of the tactical controller. The same feedback code runs
// for self-play, evaluation and presentation. No trajectory data is loaded.
export const baseline = {
  lead: 0.6, // fraction of the target's lateral velocity to anticipate
  depth: 2.65, // throwing distance behind centre
  pressure: 0.45, // priority for attacking a moving target
  catchWidth: 0.32, // how wide to commit to a two-hand reception
  stride: 1.06, // sidestep goal, metres
  lowRate: 0.3, // proportion of ankle and knee attacks
}
export type Policy = typeof baseline

export type Throw = 'Skimmer' | 'Sidearm' | 'Overhand'
export interface Attack {
  target: Robot
  style: Throw
  height: number
  speed: number
  offset: number
  windup: number
  fake: boolean
}

export function chooseAttack(p: Robot, rivals: Robot[], policy: Policy, random: () => number): Attack {
  let target = rivals[0],
    best = -Infinity
  for (const rival of rivals) {
    const score =
      0.3 * Math.abs(rival.pos.y) +
      policy.pressure * Math.abs(rival.velocity.y) -
      0.28 * p.pos.distanceTo(rival.pos) +
      1.7 * random()
    if (score > best) {
      target = rival
      best = score
    }
  }
  const r = random()
  const style = r < policy.lowRate ? 'Skimmer' : r < policy.lowRate + 0.33 ? 'Sidearm' : 'Overhand'
  const height =
    style === 'Skimmer'
      ? 0.2 + random() * 0.29
      : style === 'Overhand' && random() < 0.36
        ? 1.59 + 0.15 * random()
        : 0.83 + random() * 0.56
  return {
    target,
    style,
    height,
    speed: (style === 'Skimmer' ? 14.1 : 13.8) + random() * 3.25,
    offset: (random() - 0.5) * 0.38,
    windup: 0.43 + random() * 0.16,
    fake: random() < 0.31,
  }
}

export function aim(shot: Attack, policy: Policy, release: V, velocity: V) {
  const { target, speed, height, offset } = shot
  const dx = target.pos.x - release.x
  let dy = target.pos.y - release.y + offset
  // One velocity extrapolation followed by an exact ballistic elevation solve.
  const leadTime = Math.hypot(dx, dy) / speed
  dy += clamp(target.velocity.y * leadTime * policy.lead, -1.1, 1.1)
  const seconds = Math.hypot(dx, dy) / speed
  velocity.set(dx / seconds, dy / seconds, (height - release.z) / seconds + (gravity * seconds) / 2)
}

export function defend(p: Robot, ball: V, v: V, policy: Policy, random: () => number) {
  if (Math.abs(v.x) < 1) return
  const time = (p.pos.x - ball.x) / v.x
  if (time <= 0 || time > 0.56) return
  const y = ball.y + time * v.y
  const z = ball.z + time * v.z - 0.5 * gravity * time ** 2
  if (Math.abs(y - p.pos.y - p.velocity.y * time * 0.4) > 0.88 || z < 0 || z > 2.12) return

  // Aim both palms at the crossing *in front* of the chest. Once committed,
  // the receiver can't instantly switch to a dodge or chase a perturbed ball.
  const arrival = time - 0.5 / Math.hypot(v.x, v.y)
  const side = y - p.pos.y - 0.11 * p.velocity.y
  if (Math.abs(side) < policy.catchWidth && z >= 0.76 && z < 1.52 && arrival > 0.16 && random() < 0.62) {
    p.defense = 'catch'
    p.pocket.set(
      ball.x + v.x * arrival,
      ball.y + v.y * arrival,
      ball.z + v.z * arrival - (gravity * arrival ** 2) / 2,
    )
    p.goal.set(p.pos.x, y, 0)
  } else if (z > 1.5 && time > 0.13) {
    p.defense = 'duck'
    p.goal.copy(p.pos)
  } else if (z < 0.39 && time > 0.16 && random() < 0.72) {
    p.defense = 'jump'
    p.goal.copy(p.pos)
  } else {
    p.defense = 'slip'
    // Keep an existing lateral drive when possible. Reverse at the sideline.
    let side = p.pos.y + p.velocity.y * 0.19 >= y ? 1 : -1
    if (Math.abs(p.pos.y + side * 0.77) > limitY) side *= -1
    p.goal.set(p.pos.x, clamp(p.pos.y + side * policy.stride, -limitY, limitY), 0)
  }
  return p.defense
}
