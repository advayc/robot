import { lengthOf, type Clause } from '../model/commands'
import { halfSpan, type Decision, type Motor } from '../model/types'
import type { Tracking } from '../model/tracking'
import type { Output } from './director'
import { hold, stepSize, stride, type Locomotion } from './motion'
import { direction, distance, wrap, type World } from './physics'

const cm = (n: number) => Math.round(n * 100) + ' cm'

/** Track a single camera identity. The policy's ordinary “go” motor aims for
 * the center, so the gait choice here also accounts for the requested gap. */
export async function track(
  w: World,
  leg: Locomotion,
  { mode, seconds, measuredGap }: Tracking,
  clause: Clause,
  first: Decision,
  io: Output,
  predict: (text: string) => Promise<Decision>,
) {
  const initial = first.targets[0]
  if (!initial || first.skill !== 'go' || first.confidence < 0.5)
    throw Error('Choose a visible marker to follow.')

  const color = initial.color
  const span = halfSpan[w.kind]
  const strideLength = stride[w.kind]
  const shortStep = stepSize[w.kind]
  const tolerance = 0.7 * shortStep
  const gap = measuredGap ? lengthOf(clause, strideLength, w.kind, false) : 0.2 * span
  if (gap < strideLength || gap > span)
    throw Error(`Choose a distance between ${Math.ceil(strideLength * 100)} cm and ${cm(span)}.`)
  if (clause.text.startsWith('back ') && distance(w.pose, initial) > gap + tolerance)
    throw Error(
      `The marker is already farther away. Try “stand ${cm(gap)} from ${color}” to move closer.`,
    )

  // Resolve “nearest” only once. Do not walk towards a substitute or an old
  // coordinate if the named marker disappears while the scene is changing.
  const read = async () => {
    for (let i = 0; i < 3; i++) {
      io.check?.()
      const next = await predict('go to the ' + color + ' marker')
      io.check?.()
      if (next.skill === 'go' && next.confidence >= 0.5 && next.targets[0]?.color === color) return next
    }
    await io.play(leg.settle())
    throw Error('Lost visual tracking of the ' + color + ' marker. Stopped.')
  }
  const start = w.steps
  if (leg.resting) await io.play(leg.ready())
  else if (w.kind === 'spot') await io.play(leg.settle())
  let seen = start === w.steps ? first : await read()
  if (seconds !== undefined) {
    const action = mode === 'watch' ? 'Watching' : 'Following'
    const from = measuredGap ? ' from ' + cm(gap) + ' away' : ''
    io.answer?.(`${action} ${color}${from} for ${seconds} s. Drag the marker to guide me.`)
  }

  // End on a whole gait. Spot needs one more cycle to coast to rest.
  const gait = w.library?.walk.ctrl.length ?? Math.round(0.42 / w.dt)
  const budget = w.kind === 'spot' ? 2 * gait : gait
  const end = seconds === undefined ? Infinity : w.steps + Math.round(seconds / w.dt)
  let coast = false
  for (let i = 0; i < (seconds === undefined ? 100 : 160); i++) {
    io.check?.()
    const point = seen.targets[0]!
    const range = distance(w.pose, point)
    // Directly underfoot the bearing is undefined. Back up without turning.
    const turn = range < shortStep * 0.5 ? 0 : wrap(direction(w.pose, point) - w.pose.yaw)
    const error = mode === 'watch' ? 0 : range - gap
    const aligned = Math.abs(turn) < 0.09
    const arrived = aligned && Math.abs(error) < tolerance
    const left = end - w.steps
    if ((mode === 'approach' && arrived && !coast) || left <= 0) {
      io.motor?.(seen, 'hold')
      io.answer?.('The ' + color + ' marker is now ' + cm(range) + ' away.')
      return
    }
    if (arrived || left < budget) {
      io.motor?.(seen, 'hold')
      if (coast) {
        await io.play(leg.settle())
        coast = false
      } else {
        await io.play(hold(w, Math.min(0.25, left * w.dt), 'Tracking ' + color))
      }
    } else {
      const side = turn > 0 ? 'L' : 'R'
      const step = Math.abs(error) > strideLength * 0.9 ? 'walk' : 'creep'
      const action: Motor = aligned
        ? step
        : Math.abs(turn) > 0.4
          ? `turn${side}`
          : Math.abs(turn) > 0.13
            ? `adjust${side}`
            : `trim${side}`
      if (aligned && error < 0) {
        // Reverse is a reflected gait, not one of the network's motor labels.
        await io.play(leg.chunk(step, 1, true))
      } else {
        io.motor?.(seen, action)
        await io.play(leg.motor(action))
      }
      coast = w.kind === 'spot'
    }
    seen = await read()
  }
  await io.play(leg.settle())
  throw Error('I couldn’t settle at that distance. Try a closer marker or hold it still.')
}
