import { pawCount, trickLabel, type Trick } from '../model/tricks'
import { clamp, ease, type World } from './physics'
import { spotStretch, spotTap } from './spot'
import type { Frames } from './motion'

const pulse = (f: number) => Math.sin(Math.PI * clamp(f, 0, 1)) ** 2
const envelope = (f: number) => ease(clamp(4 * Math.min(f, 1 - f), 0, 1))

// On the kits a single raised leg puts the center of mass on the diagonal
// between two feet. Shift onto the supporting tripod before lifting the paw.
export function kitPaw(q: Float64Array, side: number, fore: number, shift: number, lift: number) {
  q.fill(-fore * 0.14 * shift, 0, 4)
  q[(side > 0 ? 2 : 0) + (fore > 0 ? 0 : 1)] -= fore * 0.67 * lift
}

export function* performTrick(
  w: World,
  name: Exclude<Trick, 'crouch'>,
  side: number,
  duration: number,
): Frames {
  // A request to hold both arms up times the high pose, excluding the
  // approach and release, just as on Twin arms.
  const approach = name === 'armsUp' ? 0.5 : 0
  const q = w.ctrl,
    ticks = Math.round((duration + 2 * approach) / w.dt),
    label = trickLabel(name)
  for (let i = 1; i <= ticks; i++) {
    const f = i / ticks,
      hold = envelope(f)
    q.fill(0)
    switch (name) {
      case 'stretch': {
        // Mirror the weight transfer to stretch both ends with minimal drift.
        const front = pulse(f * 2)
        const rear = pulse(f * 2 - 1)
        if (w.kind === 'spot') spotStretch(q, front, rear)
        else {
          q[0] = q[2] = -0.81 * front + 0.08 * rear
          q[1] = q[3] = -0.08 * front + 0.81 * rear
        }
        break
      }
      case 'frontTap':
      case 'rearTap':
      case 'alternate':
      case 'alternateRear':
      case 'fourPaws': {
        const phase = f * pawCount[name]
        const index = Math.min(Math.floor(phase), pawCount[name] - 1)
        const t = phase - index
        // Trace the perimeter: selected front, other front, other rear, selected rear.
        const activeSide = index === 0 || index === 3 ? side : -side
        const fore = name === 'rearTap' || name === 'alternateRear' || index > 1 ? -1 : 1
        if (w.kind === 'spot')
          spotTap(q, activeSide, fore, Math.sin(Math.PI * t), pulse((t - 0.24) / 0.52))
        else kitPaw(q, activeSide, fore, envelope(t), pulse((t - 0.14) / 0.72))
        break
      }
      case 'headShake': {
        const biped = w.kind === 'biped'
        q[biped ? 6 : 4] = (biped ? 1.06 : 0.46) * hold * Math.sin(4 * Math.PI * f)
        break
      }
      case 'armsUp':
        q[4] = q[5] = -2.48 * ease(clamp((Math.min(i, ticks - i) * w.dt) / approach, 0, 1))
        break
      case 'punch':
        q[side > 0 ? 4 : 5] = 0.38 * pulse(f / 0.33) - 1.64 * pulse((f - 0.33) / 0.67)
        q[6] = side * 0.25 * hold
        break
      case 'cheer': {
        const beat = Math.sin(6 * Math.PI * f) * hold
        q[4] = -1.99 * hold + 0.5 * beat
        q[5] = -1.99 * hold - 0.5 * beat
        q[1] = 0.32 * beat ** 2
        q[3] = -q[1]
        break
      }
    }
    if (i === ticks) q.set(w.neutral)
    yield label
  }
}
