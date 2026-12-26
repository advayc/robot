import { parseLocomotionManifest, sha256 } from '../model/locomotion-contract'
import type { LocomotionManifest } from '../model/locomotion-contract'
import { numeric, object, rewardDefaults, skills } from './config'
import type { Reward } from './config'

export type Point = {
  update: number
  total_steps: number
  mean_step_reward: number
  validation_passed: number
  validation_total: number
}
type Trial = { trials: number; passed: number; qualified: boolean }
type Suite = { seed: number; total_passed: number; total_trials: number; tests: Record<string, Trial> }
export type Evidence = {
  manifest: LocomotionManifest
  checkpoint_update: number
  training_settings: {
    robot: string
    backend: 'cpu' | 'warp'
    seed: number
    worlds: number
    horizon: number
    reward: Reward
    modes: string[]
  }
  training_history: Point[]
  holdout_onnx: Suite
  holdout_pytorch: Suite
  onnx_max_abs_control_error: number
}
const count = (v: unknown, label: string, min = 0) => numeric(v, label, min, 1000000)
function suite(raw: unknown): Suite {
  const s = object(raw)
  const tests: Record<string, Trial> = {}
  for (const [key, v] of Object.entries(object(s.tests))) {
    if (!(skills as readonly string[]).includes(key)) throw Error('Unsupported holdout skill.')
    const row = object(v)
    const trials = count(row.trials, 'Trial count', 1)
    const passed = numeric(row.passed, 'Passed trials', 0, trials)
    if (row.qualified !== (passed === trials)) throw Error('Invalid per-skill qualification.')
    tests[key] = { trials, passed, qualified: passed === trials }
  }
  if (!Object.keys(tests).length) throw Error('Missing holdout skills.')
  const rows = Object.values(tests)
  const total_trials = count(s.total_trials, 'Total trials', 1)
  const total_passed = numeric(s.total_passed, 'Passed trials', 0, total_trials)
  if (
    rows.reduce((a, b) => a + b.passed, 0) !== total_passed ||
    rows.reduce((a, b) => a + b.trials, 0) !== total_trials
  )
    throw Error('Inconsistent holdout counts.')
  return { seed: numeric(s.seed, 'Holdout seed', 0, 2147483647), total_trials, total_passed, tests }
}
export function parseEvidence(raw: unknown): Evidence {
  const e = object(raw)
  const manifest = parseLocomotionManifest(e.manifest)
  const s = object(e.training_settings)
  if (s.robot !== manifest.robot || !['cpu', 'warp'].includes(String(s.backend)))
    throw Error('Report training settings do not match its manifest.')
  const modes = s.modes
  if (
    !Array.isArray(modes) ||
    !modes.length ||
    new Set(modes).size !== modes.length ||
    modes.some((v) => !(skills as readonly string[]).includes(v))
  )
    throw Error('Invalid training modes.')
  const worlds = count(s.worlds, 'Worlds', 1),
    horizon = count(s.horizon, 'Horizon', 1)
  const rewardRaw = s.reward === undefined ? rewardDefaults : object(s.reward)
  const reward = Object.fromEntries(
    Object.keys(rewardDefaults).map((k) => [
      k,
      numeric((rewardRaw as Record<string, unknown>)[k], k, 0, 3, false),
    ]),
  ) as Reward
  if (
    !Array.isArray(e.training_history) ||
    !e.training_history.length ||
    e.training_history.length > 5000
  )
    throw Error('Report must contain recorded training history.')
  const training_history = e.training_history.map((v, i) => {
    const p = object(v)
    const update = count(p.update, 'Update', 1)
    if (update !== i + 1) throw Error('Nonconsecutive training updates.')
    const total_steps = numeric(p.total_steps, 'Transitions', 1, Number.MAX_SAFE_INTEGER)
    if (total_steps !== update * worlds * horizon) throw Error('Inconsistent transition count.')
    const validation_total = count(p.validation_total, 'Validation trials', 1)
    return {
      update,
      total_steps,
      mean_step_reward: numeric(p.mean_step_reward, 'Mean step reward', -1e6, 1e6, false),
      validation_total,
      validation_passed: numeric(p.validation_passed, 'Validation passes', 0, validation_total),
    }
  })
  const checkpoint_update = numeric(e.checkpoint_update, 'Selected update', 1, training_history.length)
  const onnx = suite(e.holdout_onnx),
    pytorch = suite(e.holdout_pytorch)
  if (
    onnx.seed === 913 ||
    onnx.seed !== pytorch.seed ||
    onnx.total_trials !== pytorch.total_trials ||
    manifest.validation.episodes !== onnx.total_trials ||
    Object.keys(onnx.tests).length !== Object.keys(pytorch.tests).length ||
    Object.keys(onnx.tests).some((key) => onnx.tests[key].trials !== pytorch.tests[key]?.trials)
  )
    throw Error('Holdout suites or manifest trial counts do not match.')
  const qualified = Object.keys(onnx.tests).filter(
    (k) => onnx.tests[k].qualified && pytorch.tests[k].qualified,
  )
  if (
    qualified.length !== manifest.supportedSkills.length ||
    qualified.some((k) => !manifest.supportedSkills.includes(k as never))
  )
    throw Error('Manifest claims contradict the two recorded holdout suites.')
  return {
    manifest,
    checkpoint_update,
    training_settings: {
      robot: manifest.robot,
      backend: s.backend as 'cpu' | 'warp',
      seed: numeric(s.seed, 'Training seed', 0, 2147483647),
      worlds,
      horizon,
      reward,
      modes: modes as string[],
    },
    training_history,
    holdout_onnx: onnx,
    holdout_pytorch: pytorch,
    onnx_max_abs_control_error: numeric(e.onnx_max_abs_control_error, 'ONNX error', 0, 2e-5, false),
  }
}
export async function localJson(file: File): Promise<unknown> {
  if (!file.size || file.size > 4 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.json'))
    throw Error('Choose a JSON file under 4 MiB.')
  try {
    return JSON.parse(await file.text())
  } catch {
    throw Error('Invalid JSON file.')
  }
}
export async function verifyFiles(files: File[], released: LocomotionManifest[]) {
  if (files.length !== 2) throw Error('Choose exactly one JSON manifest and its matching ONNX file.')
  const manifestFile = files.find((f) => f.name.toLowerCase().endsWith('.json'))
  const weights = files.find((f) => f.name.toLowerCase().endsWith('.onnx'))
  if (!manifestFile || !weights || weights.size < 1 || weights.size > 32 * 1024 * 1024)
    throw Error('Choose a JSON manifest and an ONNX model under 32 MiB.')
  const manifest = parseLocomotionManifest(await localJson(manifestFile))
  const reference = released.find((r) => r.robot === manifest.robot)
  if (
    !reference ||
    manifest.modelSha256 !== reference.modelSha256 ||
    JSON.stringify(manifest.jointNames) !== JSON.stringify(reference.jointNames) ||
    manifest.observationSize !== reference.observationSize ||
    manifest.nq !== reference.nq ||
    manifest.nv !== reference.nv ||
    manifest.nu !== reference.nu ||
    manifest.timestep !== reference.timestep ||
    JSON.stringify(manifest.qposIndices) !== JSON.stringify(reference.qposIndices) ||
    JSON.stringify(manifest.dofIndices) !== JSON.stringify(reference.dofIndices) ||
    ['controlMin', 'controlMax', 'neutralControls'].some(
      (k) =>
        JSON.stringify(manifest[k as keyof LocomotionManifest]) !==
        JSON.stringify(reference[k as keyof LocomotionManifest]),
    )
  )
    throw Error('The manifest does not match a released robot physics/control contract.')
  if ((await sha256(new Uint8Array(await weights.arrayBuffer()))) !== manifest.onnxSha256)
    throw Error('ONNX SHA-256 mismatch.')
  return { manifest, manifestFile, weights }
}
