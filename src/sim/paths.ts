import { handedness, lengthOf, type Clause } from '../model/commands'
import { isPath, type Path } from '../model/routines'
import { halfSpan } from '../model/types'
import type { Output } from './director'
import { stepSize, stride, type Locomotion } from './motion'
import { direction, distance, wrap, type Point, type Robot } from './physics'

// Check the whole instruction before the first step, including a path after
// another action. A loop's measurement is its radius, a zigzag's its advance.
export function planPath(clause: Clause, robot: Robot) {
  const { routine, text, measure } = clause
  if (routine?.kind === 'wagWalk') {
    const length = lengthOf(clause, stride[robot], robot, false)
    if (length < 0.04) throw Error('Walk at least 4 cm to wag the tail.')
    return { shape: routine.kind, length, side: 1, back: routine.skill === 'back' } as const
  }
  if (!routine || !isPath(routine.kind)) return
  const shape = routine.kind
  const loop = shape === 'circle' || shape === 'semicircle' || shape === 'eight'
  const zig = shape === 'zigzag'
  const span = halfSpan[robot]
  const scale = /\b(?:small|little)\b/.test(text) ? 0.16 : /\b(?:large|big)\b/.test(text) ? 0.4 : 0.24
  const length =
    measure === undefined ? span * (zig ? 0.6 : scale) : lengthOf(clause, stride[robot], robot, false)
  const min = stepSize[robot] * (zig ? 6 : loop ? 2.5 : 1.5)
  const max = loop ? span / 2 : span
  if (length < min || length > max) {
    const what = loop ? 'radius' : 'path distance'
    throw Error(
      'Choose a ' + what + ' between ' + Math.ceil(min * 100) + ' and ' + Math.round(max * 100) + ' cm.',
    )
  }
  return { shape, length, side: handedness(text, 1), back: routine.skill === 'back' }
}

// Unit coordinates in the starting body frame. Mirror the second lobe of
// the eight about the forward axis to cross the origin with the same tangent.
function vertices(shape: Path, length: number, smooth: boolean, back: boolean) {
  if (shape === 'square' || shape === 'triangle') {
    const count = shape === 'square' ? 4 : 3
    let x = 0,
      y = 0
    return Array.from({ length: count }, (_, i) => {
      const angle = (2 * Math.PI * i) / count
      x += Math.cos(angle)
      y += Math.sin(angle)
      return { x, y, yaw: 0 }
    })
  }
  if (shape === 'zigzag' || shape === 'diagonal') {
    const points =
      shape === 'zigzag'
        ? [
            [0.25, 0.18],
            [0.5, -0.18],
            [0.75, 0.18],
            [1, 0],
          ]
        : [[(back ? -1 : 1) * Math.SQRT1_2, Math.SQRT1_2]]
    return points.flatMap(([x, y], index) => {
      const [a, b] = points[index - 1] ?? [0, 0]
      const steps = smooth ? Math.ceil((length * Math.hypot(x - a, y - b)) / 0.14) : 1
      return Array.from({ length: steps }, (_, i) => ({
        x: a + ((x - a) * (i + 1)) / steps,
        y: b + ((y - b) * (i + 1)) / steps,
        yaw: 0,
      }))
    })
  }
  const n = smooth ? Math.max(22, 2 * Math.ceil((Math.PI * length) / 0.14)) : 8
  const count = shape === 'eight' ? n * 2 : shape === 'semicircle' ? n / 2 : n
  return Array.from({ length: count }, (_, i) => {
    const a = (2 * Math.PI * (i + 1)) / n,
      sign = i < n ? 1 : -1
    return { x: Math.sin(a), y: sign * (1 - Math.cos(a)), yaw: sign * a }
  })
}

// A change of instruction can take effect after either committed movement.
export async function toPoint(leg: Locomotion, goal: Point, io: Pick<Output, 'play'>) {
  const w = leg.w
  await io.play(leg.turn(wrap(direction(w.pose, goal) - w.pose.yaw)))
  await io.play(leg.travel(distance(w.pose, goal)))
}

export async function trace(
  leg: Locomotion,
  { shape, length, side, back }: NonNullable<ReturnType<typeof planPath>>,
  io: Pick<Output, 'play' | 'check'>,
) {
  const w = leg.w
  if (shape === 'wagWalk') return io.play(leg.travel(length, back, 0, true))
  await io.play(leg.ready())
  const start = w.pose
  const c = length * Math.cos(start.yaw),
    s = length * Math.sin(start.yaw)
  const smooth = w.kind === 'spot' && shape !== 'square' && shape !== 'triangle'
  const path = vertices(shape, length, smooth, back)
  let goal: Point & { yaw: number } = start
  for (const v of path) {
    io.check?.()
    goal = {
      x: start.x + v.x * c - side * v.y * s,
      y: start.y + v.x * s + side * v.y * c,
      yaw: start.yaw + side * v.yaw,
    }
    if (smooth) await io.play(leg.steer(goal, v === path.at(-1)))
    else if (shape === 'diagonal') await io.play(leg.diagonal(goal))
    else {
      await toPoint(leg, goal, io)
      // Correct residual sideways drift on long polygon edges before pivoting.
      if (w.kind === 'spot' && distance(w.pose, goal) > 0.04)
        await io.play(leg.steer({ ...goal, yaw: w.pose.yaw }, true))
    }
  }
  if (!smooth) {
    await io.play(leg.turn(wrap(goal.yaw - w.pose.yaw)))
    if (w.kind === 'spot') await io.play(leg.steer(goal, true))
  }
  if (distance(w.pose, goal) > stepSize[w.kind] * 1.6 || Math.abs(wrap(goal.yaw - w.pose.yaw)) > 0.2)
    throw Error('I missed the end of the path. Try a shorter distance.')
}
