export const robots = ['biped', 'quad', 'quad4', 'spot'] as const
export const skills = ['stand', 'forward', 'back', 'slideLeft', 'slideRight', 'left', 'right'] as const
export type Robot = (typeof robots)[number]
export type Skill = (typeof skills)[number]
export const rewardDefaults = {
  linear: 1.15,
  yaw: 0.55,
  upright: 0.8,
  height: 0.12,
  smoothness: 0.04,
  vertical: 0.015,
}
export type Reward = typeof rewardDefaults
export type RunConfig = {
  schemaVersion: 1
  kind: 'robot-training-config'
  robot: Robot
  backend: 'cpu' | 'warp'
  device: 'cpu' | 'cuda:0'
  worlds: number
  horizon: number
  updates: number
  controlSteps: number
  seed: number
  skills: Skill[]
  scratch: boolean
  reward: Reward
}
export const defaultConfig: RunConfig = {
  schemaVersion: 1,
  kind: 'robot-training-config',
  robot: 'quad',
  backend: 'warp',
  device: 'cuda:0',
  worlds: 16,
  horizon: 128,
  updates: 2,
  controlSteps: 4,
  seed: 42,
  skills: ['forward', 'stand'],
  scratch: false,
  reward: { ...rewardDefaults },
}
export function object(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Expected an object.')
  return raw as Record<string, unknown>
}
export function numeric(value: unknown, name: string, min: number, max: number, integer = true): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (integer && !Number.isInteger(value)) ||
    value < min ||
    value > max
  )
    throw Error(`${name} must be ${integer ? 'an integer' : 'a number'} in ${min}–${max}.`)
  return value
}
export function parseConfig(raw: unknown): RunConfig {
  const c = object(raw)
  if (c.schemaVersion !== 1 || c.kind !== 'robot-training-config')
    throw Error('Unsupported training config.')
  const robot = robots.find((r) => r === c.robot)
  if (
    !robot ||
    (c.backend !== 'cpu' && c.backend !== 'warp') ||
    (c.device !== 'cpu' && c.device !== 'cuda:0')
  )
    throw Error('Unsupported robot or compute backend.')
  if (c.backend === 'warp' && c.device !== 'cuda:0') throw Error('Warp requires CUDA.')
  if (typeof c.scratch !== 'boolean') throw Error('Invalid initialization setting.')
  const requested = c.skills
  if (
    !Array.isArray(requested) ||
    !requested.length ||
    requested.length > skills.length ||
    new Set(requested).size !== requested.length ||
    requested.some((s) => !skills.includes(s))
  )
    throw Error('Choose one or more valid, unique skills.')
  const worlds = numeric(c.worlds, 'Worlds', 1, c.backend === 'cpu' ? 64 : 2048)
  const horizon = numeric(c.horizon, 'Horizon', 16, 1024)
  const updates = numeric(c.updates, 'Updates', 1, 200)
  if (worlds * horizon * updates > 4_000_000)
    throw Error('Limit each run to 4 million transitions; resume separately.')
  const r = object(c.reward)
  if (Object.keys(r).length !== Object.keys(rewardDefaults).length) throw Error('Invalid reward keys.')
  const reward = Object.fromEntries(
    Object.keys(rewardDefaults).map((k) => [k, numeric(r[k], k, 0, 3, false)]),
  ) as Reward
  if (!(reward.linear || reward.yaw || reward.upright))
    throw Error('At least one tracking or upright reward must be positive.')
  return {
    schemaVersion: 1,
    kind: 'robot-training-config',
    robot,
    backend: c.backend,
    device: c.device,
    worlds,
    horizon,
    updates,
    controlSteps: numeric(c.controlSteps, 'Control interval', 1, 16),
    seed: numeric(c.seed, 'Seed', 0, 2147483647),
    skills: requested as Skill[],
    scratch: c.scratch,
    reward,
  }
}
export function trainArgs(raw: RunConfig) {
  const c = parseConfig(raw)
  return [
    '-m',
    'locomotion.cli',
    'train',
    '--robot',
    c.robot,
    '--backend',
    c.backend,
    '--device',
    c.device,
    '--worlds',
    String(c.worlds),
    '--horizon',
    String(c.horizon),
    '--updates',
    String(c.updates),
    '--control-steps',
    String(c.controlSteps),
    '--seed',
    String(c.seed),
    '--modes',
    ...c.skills,
    ...Object.entries(c.reward).flatMap(([key, value]) => ['--reward-' + key, String(value)]),
    ...(c.scratch ? ['--scratch'] : []),
  ]
}
export type Notebook = {
  cells: { cell_type: string; source: string[]; [key: string]: unknown }[]
  [key: string]: unknown
}
export function configuredNotebook(template: Notebook, raw: RunConfig): Notebook {
  const config = parseConfig(raw)
  const notebook = structuredClone(template)
  const compute = notebook.cells.find((c) => c.source.some((s) => s.startsWith('backend = ')))
  const training = notebook.cells.find((c) => c.source.some((s) => s.startsWith('robot = ')))
  if (!compute || !training) throw Error('Notebook template has changed.')
  compute.source = compute.source.map((line) =>
    line.startsWith('backend = ')
      ? `backend = "${config.backend}"\n`
      : line.startsWith('device = ')
        ? `device = "${config.device}"\n`
        : line,
  )
  const flags = trainArgs(config)
  const start = training.source.findIndex((s) => s.startsWith('run(python, "-u", "-m"'))
  const resumeAt = training.source.findIndex((s) => s.startsWith('out = Path('))
  if (start < 0 || resumeAt < 0) throw Error('Notebook runner has changed.')
  training.source = [
    ...[
      `robot = "${config.robot}"`,
      `worlds = ${config.worlds}`,
      `horizon = ${config.horizon}`,
      `updates = ${config.updates}`,
      `control_steps = ${config.controlSteps}`,
      `seed = ${config.seed}`,
      'resume = False  # Set True to upload your own trusted compatible checkpoint.',
      `skills = ${JSON.stringify(config.skills)}`,
      'if not (1 <= worlds <= 2048 and 16 <= horizon <= 1024 and 1 <= updates <= 200 and worlds*horizon*updates <= 4000000):',
      '    raise ValueError("Invalid training budget.")',
    ].map((s) => s + '\n'),
    ...training.source.slice(resumeAt, start),
    '# Exact flags generated by the lab. Edit through the lab to keep settings consistent.\n',
    `run(python, "-u", *${JSON.stringify(flags)}, "--out", out, *resume_flags)\n`,
  ]
  return notebook
}
