import type { World } from '../sim/physics'

export const controllerRobots = ['biped', 'quad4', 'quad', 'spot'] as const
export const controllerSkills = [
  'stand',
  'forward',
  'back',
  'slideLeft',
  'slideRight',
  'left',
  'right',
  'spin',
] as const
type ControllerRobot = (typeof controllerRobots)[number]
export type ControllerSkill = (typeof controllerSkills)[number]
export type Command = readonly [vx: number, vy: number, yawRate: number]

/** The portable policy contract is distinct from the four-body VLA classifier. */
export interface LocomotionManifest {
  schemaVersion: 1
  kind: 'robot-locomotion-policy'
  robot: ControllerRobot
  modelSha256: string
  onnxSha256: string
  modelFile: string
  nq: number
  nv: number
  nu: number
  jointNames: string[]
  qposIndices: number[]
  dofIndices: number[]
  neutralHeight: number
  neutralControls: number[]
  actionScales: number[]
  controlMin: number[]
  controlMax: number[]
  controlIntervalSteps: number
  timestep: number
  period: number
  speedScale: number
  observationSize: number
  inputName: 'observation'
  outputName: 'controls'
  commandLimits: Command
  recommendedCommand: Command
  supportedSkills: ControllerSkill[]
  validation: { qualified: boolean; episodes: number; summary: string }
}

const fail = (field: string): never => {
  throw new Error('Invalid locomotion manifest: ' + field)
}
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : fail('object')
const num = (v: unknown, key: string, min: number, max: number, integer = false) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v))
    ? v
    : fail(key)
const list = (v: unknown, key: string, n: number, min: number, max: number, integer = false) => {
  if (!Array.isArray(v) || v.length !== n) fail(key)
  return (v as unknown[]).map((x) => num(x, key, min, max, integer))
}
const checksum = (v: unknown, key: string) =>
  typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : fail(key)

export function parseLocomotionManifest(raw: unknown): LocomotionManifest {
  const m = record(raw)
  if (m.schemaVersion !== 1 || m.kind !== 'robot-locomotion-policy') fail('schemaVersion/kind')
  const robot = controllerRobots.find((k) => k === m.robot) ?? fail('robot')
  const nq = num(m.nq, 'nq', 7, 128, true),
    nv = num(m.nv, 'nv', 6, 128, true),
    nu = num(m.nu, 'nu', 1, 64, true)
  if (nq !== nv + 1 || nu !== nv - 6) fail('floating-base dimensions')
  const qposIndices = list(m.qposIndices, 'qposIndices', nu, 7, nq - 1, true)
  const dofIndices = list(m.dofIndices, 'dofIndices', nu, 6, nv - 1, true)
  if (new Set(qposIndices).size !== nu || new Set(dofIndices).size !== nu) fail('duplicate joint indices')
  if (
    !Array.isArray(m.jointNames) ||
    m.jointNames.length !== nu ||
    m.jointNames.some((n) => typeof n !== 'string' || !n || n.length > 80) ||
    new Set(m.jointNames).size !== nu
  )
    fail('jointNames')
  const controlMin = list(m.controlMin, 'controlMin', nu, -30, 30)
  const controlMax = list(m.controlMax, 'controlMax', nu, -30, 30)
  const neutralControls = list(m.neutralControls, 'neutralControls', nu, -30, 30)
  const actionScales = list(m.actionScales, 'actionScales', nu, 0.00001, 30)
  controlMin.forEach((min, i) => {
    if (
      min >= controlMax[i] ||
      neutralControls[i] < min - 1e-6 ||
      neutralControls[i] > controlMax[i] + 1e-6
    )
      fail('control bounds')
  })
  const commandLimits = list(m.commandLimits, 'commandLimits', 3, 0, 10) as unknown as Command
  const recommendedCommand = list(
    m.recommendedCommand,
    'recommendedCommand',
    3,
    -10,
    10,
  ) as unknown as Command
  if (recommendedCommand.some((v, i) => Math.abs(v) > commandLimits[i] + 1e-6)) fail('recommendedCommand')
  const validation = record(m.validation)
  if (typeof validation.qualified !== 'boolean') fail('validation.qualified')
  if (typeof validation.summary !== 'string' || validation.summary.length > 1000)
    fail('validation.summary')
  const episodes = num(validation.episodes, 'validation.episodes', 0, 1000000, true)
  if (!Array.isArray(m.supportedSkills)) fail('supportedSkills')
  const supportedSkills = (m.supportedSkills as unknown[]).map(
    (skill) => controllerSkills.find((v) => v === skill) ?? fail('supportedSkills'),
  )
  if (new Set(supportedSkills).size !== supportedSkills.length) fail('duplicate skills')
  if (validation.qualified !== supportedSkills.length > 0 || (validation.qualified && !episodes))
    fail('skill qualification')
  if (typeof m.modelFile !== 'string' || !/^[a-zA-Z0-9_-]+\.onnx$/.test(m.modelFile)) fail('modelFile')
  if (m.observationSize !== 15 + 2 * nu || m.inputName !== 'observation' || m.outputName !== 'controls')
    fail('tensor contract')
  const timestep = num(m.timestep, 'timestep', 0.0001, 0.02)
  const controlIntervalSteps = num(m.controlIntervalSteps, 'controlIntervalSteps', 1, 64, true)
  if (timestep * controlIntervalSteps > 0.12) fail('control period')
  return {
    schemaVersion: 1,
    kind: 'robot-locomotion-policy',
    robot,
    modelFile: m.modelFile as string,
    modelSha256: checksum(m.modelSha256, 'modelSha256'),
    onnxSha256: checksum(m.onnxSha256, 'onnxSha256'),
    nq,
    nv,
    nu,
    jointNames: m.jointNames as string[],
    qposIndices,
    dofIndices,
    neutralHeight: num(m.neutralHeight, 'neutralHeight', 0.005, 5),
    neutralControls,
    actionScales,
    controlMin,
    controlMax,
    controlIntervalSteps,
    timestep,
    period: num(m.period, 'period', 0.05, 10),
    speedScale: num(m.speedScale, 'speedScale', 0.001, 10),
    observationSize: 15 + 2 * nu,
    inputName: 'observation',
    outputName: 'controls',
    commandLimits,
    recommendedCommand,
    supportedSkills,
    validation: {
      qualified: validation.qualified as boolean,
      episodes,
      summary: validation.summary as string,
    },
  }
}

export async function sha256(bytes: Uint8Array) {
  if (!globalThis.crypto?.subtle)
    throw new Error('Policy verification requires localhost or a secure HTTPS origin.')
  const data = new Uint8Array(bytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data.buffer)
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}

export function robotVariant(w: World): ControllerRobot | undefined {
  if (w.kind === 'arms') return
  if (w.kind === 'quad') return w.m.nu === 4 ? 'quad4' : 'quad'
  return w.kind
}

const close = (x: number, y: number) => Math.abs(x - y) <= 1e-5 * Math.max(1, Math.abs(x), Math.abs(y))

/** Do not let a merely shape-compatible policy command a different body. */
export async function verifyCompatibility(w: World, m: LocomotionManifest) {
  if (
    m.robot !== robotVariant(w) ||
    m.nq !== w.m.nq ||
    m.nv !== w.m.nv ||
    m.nu !== w.m.nu ||
    !close(m.timestep, w.dt) ||
    m.jointNames.some((name, i) => name !== w.jointNames[i])
  ) {
    throw new Error('This locomotion export belongs to a different robot configuration.')
  }
  for (let i = 0; i < m.nu; i++) {
    const joint = w.m.actuator_trnid[i * 2]
    if (
      w.m.jnt_qposadr[joint] !== m.qposIndices[i] ||
      w.m.jnt_dofadr[joint] !== m.dofIndices[i] ||
      !w.m.actuator_ctrllimited[i] ||
      !close(w.m.actuator_ctrlrange[i * 2], m.controlMin[i]) ||
      !close(w.m.actuator_ctrlrange[i * 2 + 1], m.controlMax[i]) ||
      !close(w.neutral[i], m.neutralControls[i])
    )
      throw new Error('The locomotion export does not match this model’s actuator ordering or limits.')
  }
  if ((await w.modelFingerprint()) !== m.modelSha256)
    throw new Error('The locomotion export was trained on different MuJoCo physics.')
}

/** Shared with the Python PPO exporter; body-local state plus bounded velocity command. */
export function observationFor(
  m: LocomotionManifest,
  qpos: ArrayLike<number>,
  qvel: ArrayLike<number>,
  command: Command,
  seconds: number,
) {
  if (
    qpos.length !== m.nq ||
    qvel.length !== m.nv ||
    !Number.isFinite(seconds) ||
    command.some((v, i) => !Number.isFinite(v) || Math.abs(v) > m.commandLimits[i] + 1e-6)
  )
    throw new Error('Invalid locomotion observation or command.')
  const [, , z, qw, qx, qy, qz] = Array.from(qpos)
  const yaw = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz))
  const phase = (2 * Math.PI * seconds) / m.period
  const s = m.speedScale
  const values = [
    (z - m.neutralHeight) / m.neutralHeight,
    2 * (qw * qy - qx * qz),
    -2 * (qy * qz + qw * qx),
    -1 + 2 * (qx * qx + qy * qy),
    (Math.cos(yaw) * qvel[0] + Math.sin(yaw) * qvel[1]) / s,
    (-Math.sin(yaw) * qvel[0] + Math.cos(yaw) * qvel[1]) / s,
    qvel[2] / s,
    qvel[3] / 3,
    qvel[4] / 3,
    qvel[5] / 3,
    ...m.qposIndices.map((i, j) => (qpos[i] - m.neutralControls[j]) / m.actionScales[j]),
    ...m.dofIndices.map((i) => qvel[i] / 10),
    command[0] / s,
    command[1] / s,
    command[2] / 2,
    Math.sin(phase),
    Math.cos(phase),
  ]
  if (values.length !== m.observationSize || values.some((v) => !Number.isFinite(v)))
    throw new Error('The robot state contains non-finite values.')
  return Float32Array.from(values, (v) => Math.max(-10, Math.min(10, v)))
}

export function validateControls(m: LocomotionManifest, controls: unknown, dims: readonly number[]) {
  if (
    !(controls instanceof Float32Array) ||
    dims.length !== 2 ||
    dims[0] !== 1 ||
    dims[1] !== m.nu ||
    controls.length !== m.nu
  )
    throw new Error('Unexpected locomotion output tensor.')
  for (let i = 0; i < controls.length; i++) {
    if (
      !Number.isFinite(controls[i]) ||
      controls[i] < m.controlMin[i] - 1e-5 ||
      controls[i] > m.controlMax[i] + 1e-5
    )
      throw new Error('The controller returned a target outside the verified actuator limits.')
  }
  // Only correct floating-point round-off at the boundary, never clip a broken model into operation.
  return Float32Array.from(controls, (v, i) => Math.max(m.controlMin[i], Math.min(m.controlMax[i], v)))
}
