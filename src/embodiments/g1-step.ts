import type { G1Spec } from './g1'

export type SwingSide = 'left' | 'right'
export interface G1StepPlan {
  schema: 1
  kind: 'g1-position-servo-single-step'
  modelSha256: string
  timestep: number
  actuatorNames: string[]
  initialHomeControls: number[]
  settleSeconds: number
  stages: { name: string; steps: number; target: number[] }[]
}

const timeline: [string, number][] = [
  ['lower', 600],
  ['lower-settle', 150],
  ['shift', 500],
  ['shift-settle', 60],
  ['swing-lift', 150],
  ['swing-plant', 210],
  ['center', 325],
  ['recover', 400],
  ['recover-hold', 500],
  ['recovered-hold', 1500],
]
const requireStep: (condition: unknown, detail: string) => asserts condition = (condition, detail) => {
  if (!condition) throw new Error('Incompatible G1 step plan: ' + detail)
}

/** Validate the exact position-actuated embodiment, command contract and bounded trajectory. */
export function validateG1StepPlan(raw: unknown, model: G1Spec): G1StepPlan {
  requireStep(raw && typeof raw === 'object', 'manifest')
  const p = raw as G1StepPlan
  requireStep(p.schema === 1 && p.kind === 'g1-position-servo-single-step', 'controller type')
  requireStep(
    p.modelSha256 === model.xmlSha256 && p.timestep === model.timestep && p.settleSeconds === 3,
    'physics identity',
  )
  requireStep(
    Array.isArray(p.actuatorNames) &&
      p.actuatorNames.length === model.nu &&
      p.actuatorNames.every((n, i) => n === model.actuatorNames[i]),
    'actuator order',
  )
  requireStep(
    Array.isArray(p.initialHomeControls) &&
      p.initialHomeControls.length === model.nu &&
      p.initialHomeControls.every((v, i) => v === model.home[i]),
    'reset target',
  )
  requireStep(Array.isArray(p.stages) && p.stages.length === timeline.length, 'bounded phase count')
  p.stages.forEach((stage, j) => {
    const [name, steps] = timeline[j]
    requireStep(
      stage &&
        stage.name === name &&
        stage.steps === steps &&
        Array.isArray(stage.target) &&
        stage.target.length === model.nu,
      'phase ' + name,
    )
    for (let i = 0; i < model.nu; i++) {
      const v = stage.target[i]
      requireStep(
        Number.isFinite(v) &&
          v >= model.controlMin[i] &&
          v <= model.controlMax[i] &&
          Math.abs(v - model.home[i]) <= 0.81,
        'phase target outside tested envelope',
      )
    }
  })
  return p
}

const negate = new Set([
  'hip_roll',
  'hip_yaw',
  'ankle_roll',
  'shoulder_roll',
  'shoulder_yaw',
  'wrist_roll',
  'wrist_yaw',
])
/** Reflect joint targets across the sagittal plane; the mirrored controller is separately verified. */
export function mirrorG1Target(target: number[], names: string[]) {
  return names.map((name, i) => {
    if (name === 'waist_roll_joint' || name === 'waist_yaw_joint') return -target[i]
    const match = /^(left|right)_(.*)_joint$/.exec(name)
    if (!match) return target[i]
    const other = (match[1] === 'left' ? 'right_' : 'left_') + match[2] + '_joint'
    const j = names.indexOf(other)
    requireStep(j >= 0, 'missing mirrored joint')
    return (negate.has(match[2]) ? -1 : 1) * target[j]
  })
}

export interface G1TwoStepPlan {
  schema: 1
  kind: 'g1-position-servo-two-step'
  modelSha256: string
  firstPlanSha256: string
  timestep: number
  actuatorNames: string[]
  settleSeconds: number
  boundaryTime: number
  firstSide: 'right'
  secondSide: 'left'
  firstStageTicks: number
  secondStageTicks: number
  secondInitialControls: number[]
  secondStages: G1StepPlan['stages']
  nominalBoundaryQpos: number[]
  nominalBoundaryFeet: Record<SwingSide, number[]>
  mirroredQualified: boolean
}

const secondTimeline: [string, number][] = [
  ['lower', 600],
  ['lower-settle', 150],
  ['shift', 500],
  ['shift-settle', 25],
  ['swing-lift', 160],
  ['swing-plant', 175],
  ['center', 325],
  ['recover', 400],
  ['recover-hold', 500],
  ['recovered-hold', 1500],
]

/** The second trajectory was generated from the actual first recovered state,
 * and both frozen trajectories were jointly qualified without a reset. */
export function validateG1TwoStepPlan(raw: unknown, model: G1Spec, first: G1StepPlan): G1TwoStepPlan {
  requireStep(raw && typeof raw === 'object', 'two-step manifest')
  const p = raw as G1TwoStepPlan
  requireStep(
    p.schema === 1 &&
      p.kind === 'g1-position-servo-two-step' &&
      p.modelSha256 === model.xmlSha256 &&
      p.firstPlanSha256 === model.scriptedStepSha256 &&
      p.timestep === model.timestep &&
      p.settleSeconds === 3,
    'two-step model and first trajectory identity',
  )
  requireStep(
    p.firstSide === 'right' &&
      p.secondSide === 'left' &&
      p.mirroredQualified === true &&
      p.boundaryTime === 8.79 &&
      p.firstStageTicks === 4395 &&
      p.secondStageTicks === 4335,
    'verified alternating chain',
  )
  requireStep(
    Array.isArray(p.actuatorNames) &&
      p.actuatorNames.length === model.nu &&
      p.actuatorNames.every((n, i) => n === model.actuatorNames[i]),
    'two-step actuator order',
  )
  requireStep(
    Array.isArray(p.secondInitialControls) &&
      p.secondInitialControls.length === model.nu &&
      p.secondInitialControls.every((v, i) => v === first.stages.at(-1)!.target[i]),
    'continuous position targets at boundary',
  )
  requireStep(
    Array.isArray(p.nominalBoundaryQpos) &&
      p.nominalBoundaryQpos.length === model.nq &&
      p.nominalBoundaryQpos.every(Number.isFinite),
    'boundary physical state',
  )
  requireStep(
    p.nominalBoundaryFeet &&
      ['left', 'right'].every((side) => {
        const v = p.nominalBoundaryFeet[side as SwingSide]
        return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
      }),
    'boundary feet',
  )
  requireStep(
    Array.isArray(p.secondStages) && p.secondStages.length === secondTimeline.length,
    'second-step bounded phase count',
  )
  p.secondStages.forEach((stage, j) => {
    const [name, steps] = secondTimeline[j]
    requireStep(
      stage &&
        stage.name === name &&
        stage.steps === steps &&
        Array.isArray(stage.target) &&
        stage.target.length === model.nu,
      'second phase ' + name,
    )
    for (let i = 0; i < model.nu; i++) {
      const v = stage.target[i]
      requireStep(
        Number.isFinite(v) &&
          v >= model.controlMin[i] &&
          v <= model.controlMax[i] &&
          Math.abs(v - model.home[i]) <= 0.81,
        'second target outside tested envelope',
      )
    }
  })
  return p
}
