/** Independent assembly of pinned MjLab synthetic Spike-G1-Easy actor inputs.
 * Never sets solver pose from the reference or parity fixtures. This module is
 * not enabled in the workbench until actual exported fixtures and physics
 * model reach independent browser/rollout parity.
 */
type V3 = [number, number, number]
type Q = [number, number, number, number] // MuJoCo wxyz
type Term = {
  name: string
  start: number
  length: number
  scale: number | number[]
  clip: number[] | null
}
type ActionTarget = {
  name: string
  jointId: number
  actuatorId: number
  scale: number
  offset: number
  controlRange: number[]
  controlLimited: boolean
  forceRange: number[]
  forceLimited: boolean
  qposIndex: number
  dofIndex: number
  gain: number[]
  bias: number[]
}
export type ReferenceManifest = {
  schemaVersion: 1
  kind: string
  upstreamRevision: string
  physicsDt: number
  decimation: number
  actorHz: number
  actorInput: { name: string; shape: number[] }
  actorOutput: { name: string; shape: number[] }
  observationTerms: Term[]
  actionTargets: ActionTarget[]
  jointNames: string[]
  jointQposIndices: number[]
  jointDofIndices: number[]
  defaultJointPosition: number[]
  defaultJointVelocity: number[]
  encoderBias: number[]
  clipActions: number | null
  anchorBodyId: number
  handBodyId: number
  ballBodyId: number
  ballQposIndex: number
  ballDofIndex: number
  imuSensors: Record<string, { adr: number; dim: number }>
  browserParity: boolean
  rolloutAccepted: boolean
}
export type SyntheticReference = {
  fps: number
  jointNames: string[]
  handOffset: V3
  referenceJointPosition: number[][]
  referenceJointVelocity: number[][]
  referenceAnchorPosition: V3[]
  referenceAnchorQuaternion: Q[]
}
export type Snapshot = {
  qpos: ArrayLike<number>
  qvel: ArrayLike<number>
  sensordata: ArrayLike<number>
  xpos: ArrayLike<number>
  xquat: ArrayLike<number>
}
export type ActorContext = {
  frame: number
  origin: V3
  previousActions: number[]
  ballActive: boolean
  ballHit: boolean
  state: Snapshot
}
const TERMS = [
  ['command', 58],
  ['motion_anchor_pos_b', 3],
  ['motion_anchor_ori_b', 6],
  ['base_lin_vel', 3],
  ['base_ang_vel', 3],
  ['joint_pos', 29],
  ['joint_vel', 29],
  ['actions', 29],
  ['ball_pos', 3],
  ['ball_vel', 3],
  ['hand_to_ball', 3],
  ['ball_flags', 2],
] as const
const numerics = (x: ArrayLike<number>, n: number) =>
  x.length === n && Array.from(x).every(Number.isFinite)
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const qmult = (a: Q, b: Q): Q => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
]
function normalize(q: Q): Q {
  const n = Math.hypot(...q)
  if (!Number.isFinite(n) || n < 0.99 || n > 1.01) throw Error('Invalid source body quaternion')
  return q.map((v) => v / n) as Q
}
const inv = (q: Q): Q => [q[0], -q[1], -q[2], -q[3]]
function rotate(q: Q, v: V3): V3 {
  const p = qmult(qmult(q, [0, ...v]), inv(q))
  return [p[1], p[2], p[3]]
}
function matFirstTwo(q: Q) {
  const [w, x, y, z] = normalize(q)
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
  ]
}
function v3(a: ArrayLike<number>, i: number): V3 {
  const v = [a[i], a[i + 1], a[i + 2]] as V3
  if (!numerics(v, 3)) throw Error('Missing solver vector')
  return v
}
function quat(a: ArrayLike<number>, i: number): Q {
  return normalize([a[i], a[i + 1], a[i + 2], a[i + 3]])
}
export function validateReference(m: ReferenceManifest, ref: SyntheticReference) {
  if (
    m.schemaVersion !== 1 ||
    m.kind !== 'synthetic-g1-reference-policy-contract' ||
    m.upstreamRevision !== 'eddac66d5a1e07e592fed6fb707476c870949a6b' ||
    m.physicsDt !== 0.005 ||
    m.decimation !== 4 ||
    m.actorHz !== 50 ||
    ref.fps !== 50 ||
    m.actorInput.name !== 'obs' ||
    m.actorOutput.name !== 'actions' ||
    JSON.stringify(m.actorInput.shape) !== '[1,171]' ||
    JSON.stringify(m.actorOutput.shape) !== '[1,29]' ||
    m.observationTerms.length !== TERMS.length
  )
    throw Error('Unsupported synthetic reference ABI')
  let start = 0
  for (let i = 0; i < TERMS.length; i++) {
    const t = m.observationTerms[i],
      [name, len] = TERMS[i]
    if (t.name !== name || t.length !== len || t.start !== start || t.scale !== 1 || t.clip !== null)
      throw Error('Unverified observation processing contract')
    start += len
  }
  if (
    !numerics(m.defaultJointPosition, 29) ||
    !numerics(m.defaultJointVelocity, 29) ||
    !numerics(m.encoderBias, 29) ||
    !numerics(m.jointQposIndices, 29) ||
    !numerics(m.jointDofIndices, 29) ||
    m.jointNames.length !== 29 ||
    m.actionTargets.length !== 29 ||
    m.jointNames.join('|') !== ref.jointNames.join('|') ||
    new Set(m.actionTargets.map((t) => t.actuatorId)).size !== 29 ||
    new Set(m.actionTargets.map((t) => t.name)).size !== 29 ||
    m.actionTargets.some(
      (t) =>
        !m.jointNames.includes(t.name) ||
        !Number.isFinite(t.scale) ||
        !Number.isFinite(t.offset) ||
        t.scale === 0,
    )
  )
    throw Error('Unsupported joint action order')
  const n = ref.referenceJointPosition.length
  if (
    n < 2 ||
    n > 3000 ||
    [ref.referenceJointVelocity, ref.referenceAnchorPosition, ref.referenceAnchorQuaternion].some(
      (v) => v.length !== n,
    ) ||
    ref.referenceJointPosition.some((q) => !numerics(q, 29)) ||
    ref.referenceJointVelocity.some((q) => !numerics(q, 29)) ||
    ref.referenceAnchorPosition.some((p) => !numerics(p, 3)) ||
    ref.referenceAnchorQuaternion.some((q) => !numerics(q, 4)) ||
    !numerics(ref.handOffset, 3)
  )
    throw Error('Malformed synthetic reference')
  return { manifest: m, reference: ref }
}
export function actorObservation(
  m: ReferenceManifest,
  ref: SyntheticReference,
  ctx: ActorContext,
): Float32Array {
  const { state: s, frame: i } = ctx
  if (
    !Number.isInteger(i) ||
    i < 0 ||
    i >= ref.referenceJointPosition.length ||
    !numerics(ctx.previousActions, 29)
  )
    throw Error('Invalid reference clock')
  const anchor = v3(s.xpos, m.anchorBodyId * 3),
    aq = quat(s.xquat, m.anchorBodyId * 4),
    ai = inv(aq)
  const refAnchor = add(ref.referenceAnchorPosition[i], ctx.origin),
    refQ = normalize(ref.referenceAnchorQuaternion[i])
  const hand = add(v3(s.xpos, m.handBodyId * 3), rotate(quat(s.xquat, m.handBodyId * 4), ref.handOffset))
  const ball = v3(s.xpos, m.ballBodyId * 3),
    vel = v3(s.qvel, m.ballDofIndex)
  const sens = m.imuSensors
  if (sens.imu_lin_vel.dim !== 3 || sens.imu_ang_vel.dim !== 3) throw Error('Unexpected IMU contract')
  const obs = [
    ...ref.referenceJointPosition[i],
    ...ref.referenceJointVelocity[i],
    ...rotate(ai, sub(refAnchor, anchor)),
    ...matFirstTwo(qmult(ai, refQ)),
    ...v3(s.sensordata, sens.imu_lin_vel.adr),
    ...v3(s.sensordata, sens.imu_ang_vel.adr),
    ...m.jointQposIndices.map((idx, j) => s.qpos[idx] + m.encoderBias[j] - m.defaultJointPosition[j]),
    ...m.jointDofIndices.map((idx, j) => s.qvel[idx] - m.defaultJointVelocity[j]),
    ...ctx.previousActions,
    ...rotate(ai, sub(ball, anchor)),
    ...rotate(ai, vel),
    ...rotate(ai, sub(ball, hand)),
    Number(ctx.ballActive),
    Number(ctx.ballHit),
  ]
  if (!numerics(obs, 171)) throw Error('Nonfinite or malformed actor observation')
  return Float32Array.from(obs)
}
export function targetControls(m: ReferenceManifest, actions: ArrayLike<number>, ctrlCount: number) {
  if (!numerics(actions, 29) || ctrlCount !== 29 || !Number.isInteger(ctrlCount))
    throw Error('Unexpected controller output')
  const controls = new Float64Array(ctrlCount)
  for (let i = 0; i < 29; i++) {
    const t = m.actionTargets[i],
      j = m.jointNames.indexOf(t.name)
    if (j < 0 || !Number.isInteger(t.actuatorId) || t.actuatorId < 0 || t.actuatorId >= ctrlCount)
      throw Error('Invalid actuator mapping')
    const raw =
      m.clipActions === null ? actions[i] : Math.max(-m.clipActions, Math.min(m.clipActions, actions[i]))
    const target = raw * t.scale + t.offset - m.encoderBias[j]
    if (
      !Number.isFinite(target) ||
      (t.controlLimited && (target < t.controlRange[0] || target > t.controlRange[1]))
    )
      throw Error('Unverified actor command outside physical contract')
    controls[t.actuatorId] = target
  }
  return controls
}
export function parityFixture(
  m: ReferenceManifest,
  r: SyntheticReference,
  fixture: ActorContext & { observations: number[] },
) {
  const x = actorObservation(m, r, fixture)
  if (!numerics(fixture.observations, 171)) throw Error('Malformed source parity fixture')
  const max = Math.max(...x.map((v, i) => Math.abs(v - fixture.observations[i])))
  if (max > 5e-4) throw Error('Native/browser observation parity mismatch: ' + max)
  return max
}
