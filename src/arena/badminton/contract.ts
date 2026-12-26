/** Matches the native Badminton training task, with no analytic trajectory substitute. */
export const BADMINTON = {
  speed: [6, 9],
  serveHeight: [2.5, 2.9],
  racketHeight: [1.45, 2.5],
  delay: [0.08, 0.42],
  timestep: 0.002,
  steps: 1500,
  strokeStop: 0.4,
  netHeight: 1.55,
  radius: 0.025,
  drag: 0.001,
  landingMin: 0.05,
  landingMax: 4.2,
  landingHalfWidth: 1.475,
  serveOriginX: 0.8,
} as const
export type ReturnAction = { speed: number; serveHeight: number; racketHeight: number; delay: number }
export type ReturnResult = ReturnAction & {
  contact: boolean
  active: boolean
  netHit: boolean
  clearance: number | null
  landing: readonly [number, number] | null
  scored: boolean
}
const finiteBound = (n: number, b: readonly [number, number]) =>
  Number.isFinite(n) && n >= b[0] && n <= b[1]
export function validateAction(a: ReturnAction) {
  if (
    !finiteBound(a.speed, BADMINTON.speed) ||
    !finiteBound(a.serveHeight, BADMINTON.serveHeight) ||
    !finiteBound(a.racketHeight, BADMINTON.racketHeight) ||
    !finiteBound(a.delay, BADMINTON.delay)
  )
    throw new Error('Return setting outside the calibrated task bounds.')
  return a
}
export function legalReturn(
  r: Pick<ReturnResult, 'contact' | 'active' | 'netHit' | 'clearance' | 'landing'>,
) {
  return (
    r.contact &&
    r.active &&
    !r.netHit &&
    r.clearance !== null &&
    r.clearance > 0 &&
    r.landing !== null &&
    r.landing[0] >= BADMINTON.landingMin &&
    r.landing[0] <= BADMINTON.landingMax &&
    Math.abs(r.landing[1]) <= BADMINTON.landingHalfWidth
  )
}
export type Command =
  | { kind: 'serve'; key: keyof ReturnAction; value: number }
  | { kind: 'manual' | 'learned' | 'pause' | 'resume' | 'reset' | 'reset-match' }
export function parseCoach(text: string): Command {
  const v = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
  if (['return', 'return the serve', 'return the shuttle'].includes(v)) return { kind: 'manual' }
  if (['learned return', 'return with learned policy'].includes(v)) return { kind: 'learned' }
  if (v === 'pause' || v === 'resume') return { kind: v }
  if (v === 'reset' || v === 'reset shot' || v === 'reset return') return { kind: 'reset' }
  if (v === 'new match' || v === 'reset match') return { kind: 'reset-match' }
  const options = [
    { regex: /^set (?:serve )?speed to (\d+(?:\.\d+)?)\s*m\/s$/, key: 'speed', bounds: BADMINTON.speed },
    {
      regex: /^set serve height to (\d+(?:\.\d+)?)\s*m$/,
      key: 'serveHeight',
      bounds: BADMINTON.serveHeight,
    },
    {
      regex: /^set racket height to (\d+(?:\.\d+)?)\s*m$/,
      key: 'racketHeight',
      bounds: BADMINTON.racketHeight,
    },
    { regex: /^set stroke delay to (\d+(?:\.\d+)?)\s*s$/, key: 'delay', bounds: BADMINTON.delay },
  ] as const
  for (const o of options) {
    const m = o.regex.exec(v)
    if (m) {
      const value = Number(m[1])
      if (!finiteBound(value, o.bounds))
        throw new Error('Value must be between ' + o.bounds[0] + ' and ' + o.bounds[1] + '.')
      return { kind: 'serve', key: o.key, value }
    }
  }
  throw new Error('Unsupported instruction. Try a return, serve setting, pause or reset command.')
}
export type PolicyField = { name: string; min: number; max: number; center?: number; scale?: number }
export type ReturnPolicy = {
  schemaVersion: 1
  kind: string
  modelSha256: string
  method: string
  coefficients: [[number, number, number], [number, number, number]]
  observation: PolicyField[]
  action: PolicyField[]
  trainingBackend: { backend: string; device: string; mujoco: string }
  physicsContract: Record<string, number>
}
const near = (a: number | undefined, b: number) =>
  a !== undefined && Number.isFinite(a) && Math.abs(a - b) < 1e-10
export function validatePolicy(raw: unknown, hash: string): ReturnPolicy {
  if (typeof raw !== 'object' || raw === null) throw new Error('Missing return policy.')
  const p = raw as ReturnPolicy
  const fields = (a: PolicyField[], expected: PolicyField[]) =>
    Array.isArray(a) &&
    a.length === expected.length &&
    a.every((v, i) => {
      const e = expected[i]
      return (
        v?.name === e.name &&
        near(v.min, e.min) &&
        near(v.max, e.max) &&
        (e.center === undefined || near(v.center, e.center)) &&
        (e.scale === undefined || near(v.scale, e.scale))
      )
    })
  if (
    p.schemaVersion !== 1 ||
    p.kind !== 'badminton-return-policy' ||
    p.method !== 'cross-entropy-contextual-bandit' ||
    !/^[a-f0-9]{64}$/.test(p.modelSha256) ||
    p.modelSha256 !== hash ||
    !Array.isArray(p.coefficients) ||
    p.coefficients.length !== 2 ||
    p.coefficients.some(
      (c) => !Array.isArray(c) || c.length !== 3 || c.some((v) => !Number.isFinite(v)),
    ) ||
    !fields(p.observation, [
      { name: 'incomingSpeedMps', min: 6, max: 9, center: 7.5, scale: 1.5 },
      { name: 'incomingHeightMeters', min: 2.5, max: 2.9, center: 2.7, scale: 0.2 },
    ]) ||
    !fields(p.action, [
      { name: 'racketHeightMeters', min: 1.45, max: 2.5 },
      { name: 'strokeDelaySeconds', min: 0.08, max: 0.42 },
    ]) ||
    !p.physicsContract ||
    !Object.entries({
      timestep: BADMINTON.timestep,
      maxSteps: BADMINTON.steps,
      dragCoefficient: BADMINTON.drag,
      initialX: BADMINTON.serveOriginX,
      initialVerticalVelocity: 0.1,
      netTop: BADMINTON.netHeight,
      shuttleRadius: BADMINTON.radius,
      activeStrokeMinVelocity: 0.15,
      strokeStopPosition: BADMINTON.strokeStop,
      landingMinX: BADMINTON.landingMin,
      landingMaxX: BADMINTON.landingMax,
      landingMaxAbsY: BADMINTON.landingHalfWidth,
    }).every(([key, value]) => near(p.physicsContract[key], value)) ||
    !p.trainingBackend ||
    typeof p.trainingBackend.backend !== 'string' ||
    typeof p.trainingBackend.device !== 'string' ||
    typeof p.trainingBackend.mujoco !== 'string'
  )
    throw new Error('Learned policy does not match this badminton court.')
  return p
}
export function policyAction(p: ReturnPolicy, a: ReturnAction): ReturnAction {
  validateAction(a)
  const x = (a.speed - 7.5) / 1.5,
    z = (a.serveHeight - 2.7) / 0.2
  const clamp = (v: number, b: readonly [number, number]) => Math.max(b[0], Math.min(b[1], v))
  const [h, t] = p.coefficients.map((c) => c[0] + c[1] * x + c[2] * z)
  return { ...a, racketHeight: clamp(h, BADMINTON.racketHeight), delay: clamp(t, BADMINTON.delay) }
}
