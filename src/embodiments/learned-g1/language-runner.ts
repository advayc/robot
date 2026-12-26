import {
  type Action,
  type ApproachAction,
  type DistanceAction,
  type Instruction,
  type VerifiedCommand,
  actionSeconds,
  RECOVERY_SECONDS,
  STEP_DT,
} from './language'
import {
  type SceneReading,
  type Marker,
  answerQuery,
  evaluatePredicate,
  markerFor,
} from './marker-sensor'

export type GroundedPose = { x: number; y: number; yaw: number; linearSpeed: number }
export type ObserveMarkers = () => SceneReading
export type Accepted =
  | { kind: 'answer'; text: string }
  | { kind: 'stop'; text: string }
  | { kind: 'run'; runner: LanguageRun; text: string }
const ticksFor = (seconds: number) => Math.ceil(seconds / STEP_DT - 1e-9)
const RECOVERY_TICKS = ticksFor(RECOVERY_SECONDS)
const maxMotionTicks = (a: Action) =>
  a.kind === 'timed' ? ticksFor(a.seconds) : ticksFor(actionSeconds(a) - RECOVERY_SECONDS)
function initialGoal(a: ApproachAction, reading: SceneReading): Marker {
  const marker = markerFor(reading, a.color)
  if (!marker) throw new Error('The ' + a.color + ' marker is not visible. No approach selected.')
  if (
    marker.range < 0.28 ||
    marker.range > 1.85 ||
    marker.forward < 0.28 ||
    Math.abs(marker.left) > 0.23 ||
    Math.abs(marker.left) > marker.forward * 0.38
  )
    throw new Error(
      'The ' +
        a.color +
        ' marker is outside the tested straight-ahead approach envelope. Use an explicit verified movement to line up first.',
    )
  return marker
}
export function acceptInstruction(
  instruction: Instruction,
  observe: ObserveMarkers,
  pose: GroundedPose,
  remainingSeconds: number,
): Accepted {
  if (instruction.kind === 'stop')
    return { kind: 'stop', text: 'Standing controller requested; no reset or teleport.' }
  if (instruction.kind === 'query')
    return { kind: 'answer', text: answerQuery(instruction.query, observe()) }
  let actions: Action[],
    text = ''
  if (instruction.kind === 'condition') {
    const p = evaluatePredicate(instruction.predicate, observe())
    actions = p.yes ? instruction.yes : instruction.no
    text = p.message + ' ' + (p.yes ? 'True branch.' : 'False branch.')
    if (!actions.length) return { kind: 'answer', text: text + ' No action requested.' }
  } else actions = instruction.actions
  const budget = actions.reduce((n, a) => n + actionSeconds(a), 0) + RECOVERY_SECONDS
  if (budget > remainingSeconds + 1e-9)
    throw new Error(
      'Not enough simulation time remains for this bounded plan and standing recovery. Reset first.',
    )
  if (actions[0]?.kind === 'approach') initialGoal(actions[0], observe())
  return {
    kind: 'run',
    runner: new LanguageRun(actions, pose, budget),
    text:
      (text ? text + ' ' : '') +
      'Accepted ' +
      actions.length +
      ' bounded action' +
      (actions.length === 1 ? '' : 's') +
      '.',
  }
}
type Phase = 'motion' | 'settle' | 'final' | 'done'
export class LanguageRun {
  private phase: Phase = 'motion'
  private index = 0
  private count = 0
  private ticks = 0
  private startPose?: GroundedPose
  private lastGoal?: Marker
  private failure?: string
  private settleReason = ''
  private measured: string[] = []
  private issued?: VerifiedCommand
  readonly initial: GroundedPose
  message = 'Preparing first action.'
  constructor(
    readonly actions: Action[],
    initial: GroundedPose,
    readonly secondsBudget: number,
  ) {
    if (!actions.length || actions.length > 3 || secondsBudget > 15 + 1e-9)
      throw new Error('Invalid bounded language run.')
    this.initial = { ...initial }
  }
  get done() {
    return this.phase === 'done'
  }
  get failed() {
    return this.done && !!this.failure
  }
  get elapsed() {
    return this.ticks * STEP_DT
  }
  private stage() {
    return this.actions[this.index]
  }
  private change(phase: Phase, why: string) {
    this.phase = phase
    this.count = 0
    this.message = why
  }
  private stopFor(reason: string, failed = false) {
    if (failed) this.failure = reason
    this.settleReason = reason
    this.change('settle', reason + ' Standing recovery.')
  }
  private axis(a: DistanceAction, pose: GroundedPose) {
    const yaw = this.startPose!.yaw,
      dx = pose.x - this.startPose!.x,
      dy = pose.y - this.startPose!.y
    const f = dx * Math.cos(yaw) + dy * Math.sin(yaw),
      l = -dx * Math.sin(yaw) + dy * Math.cos(yaw)
    return a.command === 'forward' ? [f, l] : a.command === 'reverse' ? [-f, l] : [l, f]
  }
  private nextAction() {
    this.index++
    this.startPose = undefined
    this.lastGoal = undefined
    this.count = 0
    if (this.index >= this.actions.length) this.change('final', 'Final standing recovery.')
    else this.change('motion', 'Next bounded action.')
  }
  private describeEnd(pose: GroundedPose) {
    const displacement = Math.hypot(pose.x - this.initial.x, pose.y - this.initial.y)
    const detail = this.measured.length ? ' ' + this.measured.join(' ') : ''
    return this.failure
      ? 'Stopped: ' +
          this.failure +
          detail +
          ' Actual root displacement ' +
          displacement.toFixed(2) +
          ' m.'
      : 'Plan complete after ' +
          this.elapsed.toFixed(2) +
          ' simulated seconds. Actual root displacement ' +
          displacement.toFixed(2) +
          ' m.' +
          detail
  }
  /** Select before stepping, then call committed only if the real solver
   * completed that policy step. Pauses, cancelled inference and device lag do
   * not consume a tick or complete a movement. */
  command(pose: GroundedPose, observe: ObserveMarkers): VerifiedCommand | undefined {
    if (this.issued !== undefined)
      throw new Error('The pending policy step has not been committed or cancelled.')
    while (!this.done) {
      if (this.ticks > ticksFor(this.secondsBudget) + 2)
        throw new Error('Language controller exceeded its bounded tick budget.')
      const a = this.stage()
      if (this.phase === 'final') {
        if (this.count >= RECOVERY_TICKS) {
          if (pose.linearSpeed > 0.1 && !this.failure)
            this.failure = 'Standing recovery remained above the measured velocity tolerance.'
          this.change('done', this.describeEnd(pose))
          return
        }
        return (this.issued = 'stand')
      }
      if (this.phase === 'settle') {
        if (this.count >= RECOVERY_TICKS) {
          if (pose.linearSpeed > 0.1 && !this.failure)
            this.failure = 'Standing recovery remained above the measured velocity tolerance.'
          if (a.kind === 'distance' && !this.failure) {
            const [progress, cross] = this.axis(a, pose)
            const tolerance = Math.max(0.2, a.meters * 0.18)
            this.measured.push(
              'Measured ' +
                a.command +
                ' displacement ' +
                progress.toFixed(2) +
                ' m (requested ' +
                a.meters.toFixed(2) +
                ' m).',
            )
            if (Math.abs(progress - a.meters) > tolerance || Math.abs(cross) > 0.35)
              this.failure = 'The measured travel ended outside the distance tolerance.'
          }
          if (a.kind === 'approach' && !this.failure) {
            try {
              const m = markerFor(observe(), a.color)
              if (!m || m.range < 0.28 || m.range > 0.8 || Math.abs(m.left) > 0.3)
                this.failure =
                  'The marker was not within the measured arrival envelope after standing recovery.'
              else
                this.measured.push(
                  'Stopped near the ' + a.color + ' marker; measured range ' + m.range.toFixed(2) + ' m.',
                )
            } catch (e) {
              this.failure = e instanceof Error ? e.message : String(e)
            }
          }
          if (this.failure) {
            this.change('done', this.describeEnd(pose))
            return
          }
          this.measured.push(this.settleReason + '.')
          this.nextAction()
          continue
        }
        return (this.issued = 'stand')
      }
      if (!this.startPose) {
        this.startPose = { ...pose }
        if (a.kind === 'approach') {
          try {
            this.lastGoal = initialGoal(a, observe())
          } catch (e) {
            this.stopFor(e instanceof Error ? e.message : String(e), true)
            continue
          }
        }
      }
      if (a.kind === 'timed') {
        if (this.count >= maxMotionTicks(a)) {
          this.measured.push(a.command + ' for ' + (this.count * STEP_DT).toFixed(2) + ' s.')
          this.nextAction()
          continue
        }
        this.message =
          'Action ' +
          (this.index + 1) +
          '/' +
          this.actions.length +
          ' · ' +
          a.command +
          ' ' +
          (this.count * STEP_DT).toFixed(2) +
          ' / ' +
          a.seconds +
          ' s.'
        return (this.issued = a.command)
      }
      if (a.kind === 'distance') {
        const [progress, cross] = this.axis(a, pose)
        if (progress < -0.12 || Math.abs(cross) > 0.35) {
          this.stopFor('Measured travel deviated outside its bounded axis.', true)
          continue
        }
        if (progress >= Math.max(0.12, a.meters - 0.08)) {
          this.stopFor('Measured distance threshold reached')
          continue
        }
        if (this.count >= maxMotionTicks(a)) {
          this.stopFor('Distance goal was not reached before its time limit.', true)
          continue
        }
        this.message =
          'Action ' +
          (this.index + 1) +
          '/' +
          this.actions.length +
          ' · measured ' +
          progress.toFixed(2) +
          ' / ' +
          a.meters.toFixed(2) +
          ' m.'
        return (this.issued = a.command)
      }
      // Fresh pixel-based feedback on the actual rendered marker scene. Only
      // the verified forward vector is issued; no unknown steering extrapolation.
      if (this.count % 5 === 0) {
        try {
          const m = markerFor(observe(), a.color)
          if (!m) throw new Error('The ' + a.color + ' marker left the planar camera.')
          if (m.forward < 0.2 || Math.abs(m.left) > 0.28 || m.range > 1.95)
            throw new Error('The marker left the tested straight-ahead approach envelope.')
          this.lastGoal = m
          if (m.forward <= 0.58 && m.range <= 0.66) {
            this.stopFor('Measured marker standoff reached')
            continue
          }
        } catch (e) {
          this.stopFor(e instanceof Error ? e.message : String(e), true)
          continue
        }
      }
      if (this.count >= maxMotionTicks(a)) {
        this.stopFor('Marker approach timed out before measured standoff.', true)
        continue
      }
      this.message =
        'Action ' +
        (this.index + 1) +
        '/' +
        this.actions.length +
        ' · ' +
        a.color +
        ' marker range ' +
        (this.lastGoal?.range.toFixed(2) ?? '—') +
        ' m.'
      return (this.issued = 'forward')
    }
  }
  committed() {
    if (this.issued === undefined) throw new Error('No issued step to commit.')
    this.issued = undefined
    this.count++
    this.ticks++
  }
  cancelled() {
    this.issued = undefined
  }
}
