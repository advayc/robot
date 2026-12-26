/** Exact original humanoid badminton physical replay contract, no learned claim. */
export type ServeCase = {
  name: string
  speedMps: number
  heightMeters: number
  lateralMeters: number
  delaySeconds: number
  position: number[]
  velocity: number[]
  shuttleQpos: number[]
  shuttleQvel: number[]
  swingCtrl?: number[]
  swingSeconds?: number
}
export type ReturnContract = {
  schemaVersion: 1
  kind: 'g1-badminton-scripted-return'
  modelSha256: string
  timestep: number
  timeoutSeconds: number
  initial: { robotQpos: number[]; robotQvel: number[]; ctrl: number[] }
  controller: {
    swingCtrl: number[]
    recoveryCtrl: number[]
    swingSeconds: number
    recoveryStartSeconds: number
    recoverySeconds: number
    interpolation: 'cubic-smoothstep'
    legKneeCommandDeltaRadians: number
  }
  serveCases: ServeCase[]
  aerodynamics: {
    gravity: number[]
    dragCoefficient: number
    angularDragCoefficient: number
    pressureOffset: number[]
    shuttleMassKg: number
  }
  scoreGate: {
    netTop: number
    conservativeShuttleClearanceRadius: number
    landingMinX: number
    landingMaxX: number
    landingMaxAbsY: number
    activeRacketMinSpeedMps: number
  }
  recovery: { minHeight: number; maxTiltRad: number; maxRootSpeed: number; minFootPads: number }
  scope: string
}
const finite = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x))
const near = (a: number, b: number) => Number.isFinite(a) && Math.abs(a - b) < 1e-8
const bounded = (v: number, a: number, b: number) => Number.isFinite(v) && v >= a && v <= b
export async function verifyBadmintonContract(raw: unknown, xml: Uint8Array): Promise<ReturnContract> {
  if (!raw || typeof raw !== 'object') throw new Error('Missing humanoid badminton return contract.')
  const p = raw as ReturnContract,
    c = p.controller,
    r = p.recovery,
    a = p.aerodynamics,
    g = p.scoreGate
  const sha = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(xml).buffer)),
    (x) => x.toString(16).padStart(2, '0'),
  ).join('')
  if (
    p.schemaVersion !== 1 ||
    p.kind !== 'g1-badminton-scripted-return' ||
    p.modelSha256 !== sha ||
    !near(p.timestep, 0.002) ||
    !near(p.timeoutSeconds, 4.6) ||
    !p.initial ||
    !finite(p.initial.robotQpos, 36) ||
    !finite(p.initial.robotQvel, 35) ||
    !finite(p.initial.ctrl, 29) ||
    !c ||
    !finite(c.swingCtrl, 29) ||
    !finite(c.recoveryCtrl, 29) ||
    c.interpolation !== 'cubic-smoothstep' ||
    !bounded(c.swingSeconds, 0.1, 0.8) ||
    !bounded(c.recoveryStartSeconds, 0.5, 2.5) ||
    !bounded(c.recoverySeconds, 0.2, 2) ||
    !bounded(c.legKneeCommandDeltaRadians, 0, 0.3) ||
    !a ||
    !finite(a.gravity, 3) ||
    !a.gravity.every((x, i) => near(x, [0, 0, -9.81][i])) ||
    !near(a.dragCoefficient, 0.001) ||
    !near(a.angularDragCoefficient, 0.000002) ||
    !finite(a.pressureOffset, 3) ||
    !a.pressureOffset.every((v, i) => near(v, [0, 0, 0.045][i])) ||
    !near(a.shuttleMassKg, 0.005) ||
    !g ||
    !near(g.netTop, 1.524) ||
    !near(g.conservativeShuttleClearanceRadius, 0.075) ||
    !near(g.landingMinX, 0.02) ||
    !near(g.landingMaxX, 6.625) ||
    !near(g.landingMaxAbsY, 2.515) ||
    !near(g.activeRacketMinSpeedMps, 0.3) ||
    !r ||
    !bounded(r.minHeight, 0.65, 0.9) ||
    !bounded(r.maxTiltRad, 0.05, 0.3) ||
    !bounded(r.maxRootSpeed, 0.03, 0.3) ||
    !Number.isInteger(r.minFootPads) ||
    !bounded(r.minFootPads, 4, 8) ||
    !Array.isArray(p.serveCases) ||
    p.serveCases.length < 1 ||
    p.serveCases.length > 24 ||
    p.serveCases.some(
      (s) =>
        typeof s.name !== 'string' ||
        !bounded(s.speedMps, 4, 14) ||
        !bounded(s.heightMeters, 1.8, 4.5) ||
        !bounded(s.lateralMeters, -1.5, 1.5) ||
        !bounded(s.delaySeconds, 0.1, 1.2) ||
        !finite(s.shuttleQpos, 7) ||
        !finite(s.shuttleQvel, 6) ||
        !finite(s.position, 3) ||
        !finite(s.velocity, 3) ||
        (s.swingCtrl !== undefined && !finite(s.swingCtrl, 29)) ||
        (s.swingSeconds !== undefined && !bounded(s.swingSeconds, 0.1, 0.8)),
    ) ||
    typeof p.scope !== 'string'
  )
    throw new Error('Humanoid badminton controller/model/scoring contract mismatch.')
  return p
}
