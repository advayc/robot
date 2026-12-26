/** Versioned deterministic trainer parameters shared with the native sports training task. */
export const BASKETBALL = {
  minRange: 2.2,
  maxRange: 3,
  initialRange: 2.6,
  initialPower: 0.5,
  timestep: 0.002,
  steps: 1500,
  hoopHeight: 2.15,
  rimRadius: 0.29,
  rimTube: 0.013,
  ballRadius: 0.12,
  releaseAt: 0.38,
  points: 2,
} as const

export type Vec3 = readonly [number, number, number]
export type ShotAction = { distance: number; power: number }
export type ScoreCrossing = { x: number; y: number; offset: number; made: boolean }
export type ShotResult = ShotAction & { made: boolean; contact: boolean; crossing: ScoreCrossing | null }

export function validateAction(action: ShotAction) {
  if (
    !Number.isFinite(action.distance) ||
    action.distance < BASKETBALL.minRange ||
    action.distance > BASKETBALL.maxRange
  )
    throw new Error(
      'Hoop distance must be within ' + BASKETBALL.minRange + '–' + BASKETBALL.maxRange + ' m.',
    )
  if (!Number.isFinite(action.power) || action.power < 0 || action.power > 1)
    throw new Error('Power must be between 0 and 100%.')
  return action
}

/** Interpolate the center of a descending free ball at the opening plane.
 * The gate is intentionally conservative: the full ball fits inside the hoop.
 * Only the first downward crossing is considered. */
export function scoreCrossing(
  before: Vec3,
  after: Vec3,
  hoopX: number,
  contact: boolean,
): ScoreCrossing | null {
  const height = BASKETBALL.hoopHeight
  if (!(before[2] > height && after[2] <= height)) return null
  const t = (before[2] - height) / (before[2] - after[2])
  const x = before[0] + t * (after[0] - before[0])
  const y = before[1] + t * (after[1] - before[1])
  const offset = Math.hypot(x - hoopX, y)
  const clearance = BASKETBALL.rimRadius - BASKETBALL.rimTube - BASKETBALL.ballRadius
  return { x, y, offset, made: contact && offset <= clearance }
}

export type CoachCommand =
  | { kind: 'shoot'; power?: number }
  | { kind: 'distance'; distance: number }
  | { kind: 'learned-shot' | 'pause' | 'resume' | 'reset-shot' | 'reset-match' }

/** Local, narrow command grammar. Unsupported requests never move a robot. */
export function parseCoach(text: string): CoachCommand {
  const instruction = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
  if (
    ['learned shot', 'shoot with learned policy', 'shoot using the learned policy'].includes(instruction)
  )
    return { kind: 'learned-shot' }
  if (['shoot', 'take a shot', 'shoot the ball'].includes(instruction)) return { kind: 'shoot' }
  const power = /^(?:shoot|take a shot)(?: at| with) (\d+(?:\.\d+)?)%?(?: power)?$/.exec(instruction)
  if (power) {
    const value = Number(power[1]) / 100
    validateAction({ distance: BASKETBALL.initialRange, power: value })
    return { kind: 'shoot', power: value }
  }
  const distance =
    /^(?:set|change) (?:the )?(?:hoop )?distance to (\d+(?:\.\d+)?)\s*(?:m|metres|meters)$/.exec(
      instruction,
    )
  if (distance) {
    const value = Number(distance[1])
    validateAction({ distance: value, power: 0 })
    return { kind: 'distance', distance: value }
  }
  if (instruction === 'pause' || instruction === 'resume') return { kind: instruction }
  if (instruction === 'reset shot') return { kind: 'reset-shot' }
  if (instruction === 'reset match' || instruction === 'new match') return { kind: 'reset-match' }
  throw new Error('Unsupported instruction. Try a shooting, distance, pause or reset command.')
}

/** This exact small exported polynomial is the policy learned by the CEM sports
 * training task. It takes one observation and returns a bounded motor action,
 * not VLA or whole-body control. */
export type ShotPolicy = {
  schemaVersion: 1
  kind: 'basketball-shot-policy'
  modelSha256: string
  method: 'cross-entropy-contextual-bandit'
  coefficients: [number, number, number]
  observation: { name: 'hoopDistanceMeters'; min: number; max: number; center: number; scale: number }
  action: { name: 'shot_motor'; min: number; max: number }
  scoringRadiusMeters: number
  trainingBackend: { backend: string; device: string; mujoco: string }
}
export function validatePolicy(raw: unknown, modelSha256: string): ShotPolicy {
  if (typeof raw !== 'object' || raw === null) throw new Error('Missing learned shot policy.')
  const p = raw as ShotPolicy
  const near = (a: number, b: number) => Number.isFinite(a) && Math.abs(a - b) < 1e-10
  if (
    p.schemaVersion !== 1 ||
    p.kind !== 'basketball-shot-policy' ||
    p.method !== 'cross-entropy-contextual-bandit' ||
    !/^[a-f0-9]{64}$/.test(p.modelSha256) ||
    p.modelSha256 !== modelSha256 ||
    !Array.isArray(p.coefficients) ||
    p.coefficients.length !== 3 ||
    p.coefficients.some((v) => !Number.isFinite(v)) ||
    p.observation?.name !== 'hoopDistanceMeters' ||
    !near(p.observation.min, BASKETBALL.minRange) ||
    !near(p.observation.max, BASKETBALL.maxRange) ||
    !near(p.observation.center, 2.6) ||
    !near(p.observation.scale, 0.4) ||
    p.action?.name !== 'shot_motor' ||
    !near(p.action.min, 0) ||
    !near(p.action.max, 1) ||
    !near(p.scoringRadiusMeters, BASKETBALL.rimRadius - BASKETBALL.rimTube - BASKETBALL.ballRadius) ||
    typeof p.trainingBackend?.backend !== 'string' ||
    typeof p.trainingBackend?.device !== 'string' ||
    typeof p.trainingBackend?.mujoco !== 'string'
  )
    throw new Error('Learned policy does not match this court and action contract.')
  return p
}
export function policyPower(policy: ShotPolicy, distance: number) {
  validateAction({ distance, power: 0 })
  const x = (distance - policy.observation.center) / policy.observation.scale
  const [a, b, c] = policy.coefficients
  return Math.max(0, Math.min(1, a + b * x + c * x * x))
}
