import { clamp, distance, ease, wrap, type World, type Gait } from './physics'
import { spotPose, trot } from './spot'
import type { Motor, Skill } from '../model/types'

export type Frames = Generator<string, void, void>
export const stride = { biped: 0.03981, quad: 0.07278, spot: 0.24, arms: 0 }
export const stepSize = { biped: 0.01551, quad: 0.02576, spot: 0.09, arms: 0 }
const directionStep = {
  biped: [0.6925, 0.1687, 0.0555],
  quad: [0.5047, 0.1235, 0.0433],
  spot: [0.45, 0.15, 0.05],
  arms: [0, 0, 0],
}

export function* hold(w: World, seconds: number, label = 'Wait'): Frames {
  for (let i = 0; i < Math.round(seconds / w.dt); i++) yield label
}
export function* interpolate(w: World, end: ArrayLike<number>, duration: number, label: string): Frames {
  const from = w.ctrl.slice()
  const steps = Math.ceil(duration / w.dt)
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps)
    for (let j = 0; j < from.length; j++) w.ctrl[j] = from[j] + (end[j] - from[j]) * t
    yield label
  }
}
export function* together(...tasks: Frames[]): Frames {
  while (tasks.length) {
    const labels = []
    for (let i = tasks.length - 1; i >= 0; i--) {
      const result = tasks[i].next()
      if (result.done) tasks.splice(i, 1)
      else labels.push(result.value)
    }
    if (labels.length) yield [...new Set(labels)].join(' / ')
  }
}

export class Locomotion {
  w: World
  private velocity = [0, 0, 0, 0]
  private crouched = false
  constructor(w: World) {
    this.w = w
  }
  get resting() {
    return this.crouched
  }

  *ready(): Frames {
    if (this.crouched) yield* this.stand()
  }
  *stand(): Frames {
    const w = this.w
    yield* interpolate(w, w.kind === 'spot' ? w.m.key_ctrl : new Float64Array(w.m.nu), 0.62, 'Stand')
    yield* hold(w, 0.15, 'Balance')
    this.crouched = false
    this.velocity.fill(0)
  }
  private *spotCycle(vx: number, vy: number, omega: number, lift: number, label: string): Frames {
    const cmd = [vx, vy, omega, lift],
      v = this.velocity,
      w = this.w
    const ticks = Math.round(0.42 / w.dt)
    for (let k = 0; k < ticks; k++) {
      for (let i = 0; i < 4; i++) v[i] += (cmd[i] - v[i]) * 0.042
      trot(w.ctrl, k * w.dt, v[0], v[1] - 0.036 * v[2], v[2], v[3])
      yield label
    }
  }
  *settle(): Frames {
    if (this.w.kind === 'spot' && this.velocity[3] > 0.001) {
      yield* this.spotCycle(0, 0, 0, 0, 'Balance')
      this.velocity.fill(0)
    }
  }

  *chunk(name: Gait, side = 1, back = false): Frames {
    const w = this.w
    const label = back
      ? 'Reverse'
      : name === 'walk'
        ? 'Walk'
        : name === 'creep'
          ? 'Short step'
          : name === 'sidestep'
            ? 'Sidestep'
            : name === 'curve'
              ? 'Curve'
              : side > 0
                ? 'Pivot left'
                : 'Pivot right'
    if (w.kind === 'spot') {
      const straight = back ? -1 : 1
      const velocities: Record<Gait, [number, number, number]> = {
        walk: [0.84 * straight, 0, 0],
        creep: [0.33 * straight, 0, 0],
        sidestep: [0, 0.35 * side, 0],
        turn: [0, 0, 1.55 * side],
        adjust: [0, 0, 0.52 * side],
        trim: [0, 0, 0.18 * side],
        curve: [0.7, 0, 0.56 * side],
      }
      yield* this.spotCycle(...velocities[name], 1, label)
      return
    }
    if (!w.library) throw new Error('The stride library is unavailable.')
    for (const row of w.library[name].ctrl) {
      let q = row
      if (side < 0) {
        // Reflection across the sagittal plane exchanges the feet and negates axial rotations.
        q =
          w.kind === 'biped'
            ? [-q[2], -q[3], -q[0], -q[1], q[5], q[4], -q[6]]
            : [q[2], q[3], q[0], q[1], -q[4], -q[5]]
      }
      if (back)
        q =
          w.kind === 'biped'
            ? [-q[0], q[1], -q[2], q[3], -q[4], -q[5], -q[6]]
            : [-q[1], -q[0], -q[3], -q[2], -q[5], -q[4]]
      w.ctrl.set(q.length === w.m.nu ? q : q.slice(0, w.m.nu))
      yield label
    }
  }

  *motor(action: Motor): Frames {
    if (action === 'hold') return
    const side = action.endsWith('R') ? -1 : 1
    yield* this.chunk(action.replace(/[LR]$/, '') as Gait, side)
  }

  *turn(amount: number): Frames {
    yield* this.ready()
    const w = this.w,
      [large, medium, small] = directionStep[w.kind]
    let remaining = amount
    for (let i = 0; i < 36 && Math.abs(remaining) > small * 0.58; i++) {
      const a = Math.abs(remaining),
        from = w.pose.yaw
      yield* this.chunk(
        a > (large + medium) / 2 ? 'turn' : a > (medium + small) / 2 ? 'adjust' : 'trim',
        Math.sign(remaining),
      )
      remaining -= wrap(w.pose.yaw - from)
    }
    yield* this.settle()
  }

  *travel(length: number, back = false, lateral = 0): Frames {
    yield* this.ready()
    const w = this.w,
      from = w.pose,
      regular = stride[w.kind],
      small = stepSize[w.kind]
    for (let i = 0; i < 120; i++) {
      const d = length - distance(w.pose, from)
      if (w.kind === 'spot' && !lateral) {
        // Account for motion remaining during the low-pass command ramp.
        const coast = Math.abs(this.velocity[0]) * (back ? 0.102 : 0.069)
        const rest = d - coast
        if (rest < 0.026) break
        const v = clamp(rest / (back ? 0.314 : 0.267), 0.105, 0.84)
        yield* this.spotCycle(
          back ? -v : v,
          0,
          clamp(wrap(from.yaw - w.pose.yaw) * 2.4, -0.45, 0.45),
          1,
          back ? 'Reverse' : 'Walk',
        )
        continue
      }
      const threshold = lateral ? (w.kind === 'spot' ? 0.067 : 0.011) : small * 0.54
      if (d < threshold) break
      const yaw = wrap(w.pose.yaw - from.yaw)
      if (Math.abs(yaw) > 0.082) {
        yield* this.chunk('adjust', -Math.sign(yaw))
      } else if (lateral) yield* this.chunk('sidestep', lateral)
      else yield* this.chunk(d > (regular + small) / 2 ? 'walk' : 'creep', 1, back)
    }
    yield* this.settle()
  }

  // Keep the fitted foot trajectories and add upper-body commands on the
  // same simulation ticks. The arm load therefore also affects the walk.
  *waveWhile(frames: Frames, start: number, side: number, both: boolean): Frames {
    const w = this.w
    for (const _ of frames) {
      const t = w.time - start + w.dt
      const lift = ease(Math.min(1, t / 0.42))
      const wave = -(1.99 + 0.36 * Math.sin(t * 9)) * lift
      if (both || side > 0) w.ctrl[4] = wave
      if (both || side < 0) w.ctrl[5] = wave
      w.ctrl[6] = (both ? 0 : side) * 0.34 * lift
      yield 'Walk and wave'
    }
  }

  *lowerArms(): Frames {
    yield* interpolate(this.w, this.w.neutral, 0.45, 'Lower arms')
    yield* hold(this.w, 0.15, 'Balance')
  }

  *inspect(): Frames {
    if (this.w.kind !== 'spot') return yield* this.gesture('look', 1, false)
    yield* this.settle()
    const w = this.w
    yield* interpolate(w, spotPose('inspect', 0), 0.28, 'Brace')
    const ticks = Math.round(2.3 / w.dt)
    for (let i = 1; i <= ticks; i++) {
      w.ctrl.set(spotPose('inspect', i / ticks))
      yield 'Inspect'
    }
    yield* this.stand()
  }

  *gesture(
    skill: Skill | 'highFive' | 'wag',
    side: number,
    both: boolean,
    seconds?: number,
    steps?: number,
  ): Frames {
    const w = this.w
    if (skill === 'stand') {
      yield* this.stand()
      if (seconds) yield* hold(w, seconds, 'Stand')
      return
    }
    if (skill === 'sit' && this.crouched) return yield* hold(w, seconds ?? 0.15, 'Sit')
    yield* this.ready()
    if (w.kind === 'spot') {
      if (skill === 'march') {
        const count = steps ?? (seconds ? Math.max(1, Math.round(seconds / 0.42)) : 5)
        for (let i = 0; i < count; i++) yield* this.spotCycle(0, 0, 0, 1, 'March')
        yield* this.settle()
        return
      }
      const pose = skill === 'wave' || skill === 'tap' ? 'shake' : skill
      if (
        pose !== 'sit' &&
        pose !== 'bow' &&
        pose !== 'shake' &&
        pose !== 'look' &&
        pose !== 'dance' &&
        pose !== 'pushup'
      )
        throw new Error('Spot cannot do that motion.')
      const name =
        skill === 'pushup' ? 'Press' : pose === 'shake' ? 'Paw' : pose[0].toUpperCase() + pose.slice(1)
      yield* interpolate(w, spotPose(pose, 0, side), 0.65, name)
      if (skill === 'sit') {
        this.crouched = true
        if (seconds) yield* hold(w, seconds, 'Sit')
        return
      }
      const frames = Math.ceil(
        (seconds ?? (skill === 'pushup' ? 1.2 : pose === 'bow' ? 0.52 : 2.2)) / w.dt,
      )
      for (let i = 0; i < frames; i++) {
        w.ctrl.set(spotPose(pose, (i / frames) * (pose === 'dance' ? 2 : 1), side))
        yield name
      }
      yield* this.stand()
      return
    }
    if (w.kind === 'quad' && skill === 'sit') {
      yield* interpolate(w, [0.12, 0.84, 0.12, 0.84, 0, 0].slice(0, w.m.nu), 0.7, 'Crouch')
      this.crouched = true
      if (seconds) yield* hold(w, seconds, 'Sit')
      return
    }
    if (w.kind === 'quad' && w.m.nu === 4 && skill === 'look') {
      yield* this.turn(0.49)
      yield* this.turn(-0.98)
      yield* this.turn(0.49)
      return
    }
    const duration =
      seconds ?? (steps ? steps * 0.325 : skill === 'dance' ? 3 : skill === 'tap' ? 1.25 : 1.95)
    const ticks = Math.round(duration / w.dt)
    for (let i = 1; i <= ticks; i++) {
      const f = i / ticks
      const envelope = ease(clamp(Math.min(f, 1 - f) * 4, 0, 1))
      const swing = Math.sin(4 * Math.PI * f),
        beat = Math.sin((steps ?? 6) * Math.PI * f)
      const pulse = Math.sin(Math.PI * f) ** 2
      const q = w.ctrl
      q.fill(0)
      if (w.kind === 'biped') {
        switch (skill) {
          case 'highFive': {
            const up = -envelope * (2.25 - 0.63 * Math.sin(Math.PI * f) ** 8)
            q[4] = side > 0 || both ? up : 0.32 * envelope
            q[5] = side < 0 || both ? up : 0.32 * envelope
            q[6] = both ? 0 : side * 0.26 * envelope
            break
          }
          case 'salute': {
            q[4] = side > 0 || both ? -2.43 * envelope : 0
            q[5] = side < 0 || both ? -2.43 * envelope : 0
            q[6] = 0.32 * side * envelope
            break
          }
          case 'pushup': {
            // Push_Ups.ino starts with opposite 40-degree hand commands, then
            // alternates both horns by 20 degrees. The mounts are mirrored.
            q[4] = q[5] = ((-(40 - 20 * pulse) * Math.PI) / 180) * envelope
            break
          }
          case 'wave': {
            const high = -envelope * (2.02 + 0.35 * beat)
            q[4] = side > 0 || both ? high : -0.1 * envelope
            q[5] = side < 0 || both ? high : -0.1 * envelope
            q[6] = 0.27 * swing * envelope
            break
          }
          case 'march':
            q[1] = 0.29 * Math.max(beat, 0)
            q[3] = 0.29 * Math.min(beat, 0)
            q[4] = -0.46 * beat
            q[5] = 0.46 * beat
            break
          case 'shake':
          case 'tap':
            q[side < 0 ? 1 : 3] = 0.31 * pulse * side
            break
          case 'tiptoe':
            q[1] = 0.62 * envelope
            q[3] = -q[1]
            break
          case 'look':
            q[6] = 1.04 * swing * envelope
            break
          case 'dance':
            q[1] = q[3] = 0.118 * beat
            q[4] = -envelope * (1.1 + 0.91 * swing)
            q[5] = -envelope * (1.1 - 0.91 * swing)
            q[6] = 0.72 * beat
            break
          default:
            throw new Error('The biped has no knees or bending waist. Try marching or a wave.')
        }
      } else {
        switch (skill) {
          case 'wag':
            q[5] = 0.57 * beat * envelope
            q[4] = -0.12 * beat * envelope
            break
          case 'look':
            q[4] = 0.49 * swing
            q[5] = -0.23 * swing
            break
          case 'dance':
            if (q.length === 6) {
              q[4] = 0.28 * beat
              q[5] = -0.28 * beat
            }
            q[0] = q[2] = 0.34 * swing
            q[1] = q[3] = -0.34 * swing
            break
          case 'tap':
          case 'wave':
          case 'shake':
            q[side < 0 ? 0 : 2] = -0.68 * pulse
            break
          case 'march':
            q[0] = q[3] = 0.2 * beat
            q[1] = q[2] = -0.2 * beat
            break
          case 'bow':
          case 'pushup':
            q[0] = q[2] = -0.76 * envelope
            q[1] = q[3] = (skill === 'pushup' ? 0.76 : 0.12) * envelope
            break
          default:
            throw new Error('The quadruped can bow, crouch or raise a front leg.')
        }
      }
      yield skill === 'highFive' ? 'High five' : skill[0].toUpperCase() + skill.slice(1)
    }
    yield* hold(w, 0.18, 'Balance')
  }
}
