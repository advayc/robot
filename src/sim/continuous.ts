import type { Clause } from '../model/commands'
import { angleOf, handedness, lengthOf } from '../model/commands'
import {
  observationFor,
  validateControls,
  type Command,
  type LocomotionManifest,
} from '../model/locomotion-contract'
import type { Decision } from '../model/types'
import type { Output } from './director'
import { interpolate, stepSize, stride, type Frames } from './motion'
import { wrap, type World } from './physics'

export interface ContinuousController {
  readonly manifest: LocomotionManifest
  predict(observation: Float32Array): Promise<Float32Array>
  label(): string
}
type IO = Pick<Output, 'play' | 'check'>
type Sample = { command: Command; controls: Float32Array; position: number[]; velocity: number[] }

function* targets(
  w: World,
  m: LocomotionManifest,
  ctrl: Float32Array,
  steps: number,
  label: string,
): Frames {
  if (w.fallen) throw new Error('The learned controller lost balance.')
  // Only the bounded policy's measured output is assigned; no position/velocity changes.
  w.ctrl.set(validateControls(m, ctrl, [1, m.nu]))
  for (let i = 0; i < steps; i++) yield label
}

/** Per-control-interval feedback, not a replay. Each action is held for the trained decimation. */
export class ContinuousMotion {
  private readonly start: number
  constructor(
    private readonly world: World,
    private readonly controller: ContinuousController,
    private readonly io: IO,
    private readonly sample?: (row: Sample) => void,
  ) {
    this.start = world.time
  }
  private get elapsed() {
    return this.world.time - this.start
  }
  async step(command: Command, steps = this.controller.manifest.controlIntervalSteps) {
    const { world: w, controller, io } = this
    const m = controller.manifest
    io.check?.()
    if (w.fallen) throw new Error('The learned controller lost balance. Reset before continuing.')
    const obs = observationFor(m, w.d.qpos, w.d.qvel, command, this.elapsed)
    const actions = await controller.predict(obs)
    io.check?.() // The user can cancel or change body while inference is in progress.
    const ctrl = validateControls(m, actions, [1, m.nu])
    this.sample?.({
      command,
      controls: ctrl,
      position: Array.from(w.d.qpos),
      velocity: Array.from(w.d.qvel),
    })
    await io.play(targets(w, m, ctrl, steps, controller.label()))
    io.check?.()
  }
  async duration(command: Command, seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 30)
      throw new Error('Use a bounded controller duration.')
    const m = this.controller.manifest
    const n = Math.max(1, Math.round(seconds / m.timestep))
    for (let k = 0; k < n; k += m.controlIntervalSteps)
      await this.step(command, Math.min(m.controlIntervalSteps, n - k))
  }
  private async settle() {
    // A qualified stationary controller may hold balance; otherwise use the existing
    // neutral joint targets, clearly labelled as a scripted settling phase.
    if (this.controller.manifest.supportedSkills.includes('stand')) await this.duration([0, 0, 0], 0.24)
    else
      await this.io.play(interpolate(this.world, this.world.neutral, 0.18, 'Neutral targets · scripted'))
  }
  async travel(length: number, command: Command, localHeading: number) {
    const w = this.world
    const origin = w.pose
    const angle = origin.yaw + localHeading
    const ux = Math.cos(angle),
      uy = Math.sin(angle)
    const m = this.controller.manifest
    const speed = Math.hypot(command[0], command[1])
    if (!speed) throw new Error('No qualified velocity for this learned movement.')
    const tol = Math.min(length * 0.18, Math.max(stepSize[w.kind] * 0.85, 0.004))
    const deadline = this.elapsed + Math.min(25, Math.max(2.5, (3 * length) / speed + 1))
    const progress = () => {
      const x = w.pose.x - origin.x,
        y = w.pose.y - origin.y
      return { along: x * ux + y * uy, cross: -x * uy + y * ux }
    }
    let completed = false
    const maxUpdates = Math.ceil((deadline - this.elapsed) / (m.timestep * m.controlIntervalSteps)) + 2
    for (let updates = 0; updates < maxUpdates && this.elapsed <= deadline; updates++) {
      const { along, cross } = progress()
      if (
        Math.abs(cross) > Math.max(length * 0.4, 4 * tol) ||
        Math.abs(wrap(w.pose.yaw - origin.yaw)) > 0.45
      )
        throw new Error(
          'The learned controller drifted from the requested path. Reset or disable it to use the original gait.',
        )
      if (along >= length - tol) {
        completed = true
        break
      }
      await this.step(command)
    }
    if (!completed)
      throw new Error(
        'The learned controller did not reach the requested distance before its time limit.',
      )
    await this.settle()
    const finish = progress()
    if (
      Math.abs(finish.along - length) > Math.max(length * 0.2, 2 * tol) ||
      Math.abs(finish.cross) > Math.max(length * 0.25, 3 * tol)
    )
      throw new Error('The learned controller moved, but missed the final distance tolerance.')
  }
  async turn(angle: number, command: Command) {
    const w = this.world
    const speed = Math.abs(command[2])
    if (!speed) throw new Error('No qualified turning speed.')
    const tolerance = Math.min(Math.abs(angle) * 0.18, 0.065)
    const deadline = this.elapsed + Math.min(25, Math.max(2.5, (3 * Math.abs(angle)) / speed + 1))
    const origin = w.pose
    let rotated = 0,
      previous = origin.yaw
    while (this.elapsed <= deadline) {
      if (Math.abs(angle - rotated) <= tolerance) {
        await this.settle()
        rotated += wrap(w.pose.yaw - previous)
        if (Math.abs(angle - rotated) > Math.max(Math.abs(angle) * 0.2, 2 * tolerance))
          throw new Error('The learned controller missed the final heading tolerance.')
        return
      }
      if (Math.sign(angle) * rotated > Math.abs(angle) + tolerance) break
      await this.step(command)
      rotated += wrap(w.pose.yaw - previous)
      previous = w.pose.yaw
      if (Math.hypot(w.pose.x - origin.x, w.pose.y - origin.y) > Math.max(0.06, stride[w.kind] * 3))
        throw new Error('The learned controller drifted while turning.')
    }
    throw new Error('The learned controller did not reach the requested heading before its time limit.')
  }
}

/** User opt-in plus evidence gate. All other decisions remain with the original simulator. */
export async function executeLearnedMovement(
  w: World,
  d: Decision,
  clause: Clause,
  controller: ContinuousController,
  io: IO,
) {
  const m = controller.manifest
  if (!m.validation.qualified || !m.supportedSkills.some((skill) => skill === d.skill)) return false
  const motion = new ContinuousMotion(w, controller, io)
  if (d.skill === 'stand') {
    await motion.duration([0, 0, 0], 1)
    return true
  }
  const requested = m.recommendedCommand
  const limit = m.commandLimits
  const velocity = (index: number) => Math.min(limit[index], Math.abs(requested[index]) || limit[index])
  if (['forward', 'back', 'slideLeft', 'slideRight'].includes(d.skill)) {
    const isLateral = d.skill === 'slideLeft' || d.skill === 'slideRight'
    // Do not reinterpret forward/backward or explicit side directions.
    const lateral = isLateral ? handedness(clause.text, d.skill === 'slideLeft' ? 1 : -1) : 0
    const backward = d.skill === 'back'
    const step = lateral ? (w.kind === 'spot' ? 0.114 : 0.0215) : stride[w.kind]
    const command: Command = lateral
      ? [0, lateral * velocity(1), 0]
      : [velocity(0) * (backward ? -1 : 1), 0, 0]
    await motion.travel(
      lengthOf(clause, step, w.kind, !!lateral),
      command,
      lateral ? (lateral * Math.PI) / 2 : backward ? Math.PI : 0,
    )
    return true
  }
  if (['left', 'right', 'spin'].includes(d.skill)) {
    const a = angleOf(clause, d.skill)
    await motion.turn(a, [0, 0, Math.sign(a) * velocity(2)])
    return true
  }
  return false
}
