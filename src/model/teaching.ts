import { fitMovement, solve, validateDemo, type Demonstration, type Movement } from './movement'
import { parse, conditional } from './commands'
import { checkRoutine } from './routines'
import { isStop } from './phrasing'
import { names, skills, SIZE, type Decision, type Observation, type Skill, type Inference } from './types'
import type { Robot } from '../sim/physics'

type Target =
  | { skill: Skill; plan?: never; motion?: never }
  | { plan: string; skill?: never; motion?: never }
  | { motion: Demonstration; skill?: never; plan?: never }
export type Lesson = { robot: Robot; phrase: string } & Target
type KernelRow = { feature: Float32Array; weights: Float64Array; lesson: Lesson }
type Memory = {
  rows: KernelRow[]
  labels: (Target & { movement?: Movement })[]
  movements: Map<string, Movement>
}
const LIMIT = 96

function kernel(a: Float32Array, b: Float32Array) {
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  return Math.max(0, Math.min(1, dot)) ** 6
}

/** Kernel ridge regression in the frozen sentence encoder's feature space. */
function fitWeights({ rows, labels }: Memory) {
  const n = rows.length
  const matrix = rows.map(({ feature }, i) => {
    const x = new Float64Array(n + labels.length)
    rows.forEach((row, j) => (x[j] = kernel(feature, row.feature) + (i === j ? 0.035 : 0)))
    const lesson = rows[i].lesson
    const label = labels.findIndex(
      (l) => l.skill === lesson.skill && l.plan === lesson.plan && l.motion === lesson.motion,
    )
    x[n + label] = 1
    return x
  })
  solve(matrix)
  rows.forEach((row, i) => (row.weights = matrix[i].slice(n)))
}

export function validateLesson(row: Lesson, saved = false): Lesson {
  if (
    !row ||
    typeof row.robot !== 'string' ||
    !Object.hasOwn(names, row.robot) ||
    typeof row.phrase !== 'string' ||
    row.phrase.length > 130
  )
    throw new Error('Each example needs a robot and a short phrase.')
  if (conditional(row.phrase))
    throw new Error('Use an ordinary cue and put any condition in the routine.')
  const parsed = parse(row.phrase, saved ? () => true : undefined)
  if (parsed.length !== 1 || parsed[0].repeat !== 1 || parsed[0].avoid || parsed[0].routine)
    throw new Error('Use a single cue for the new phrase. Put steps and repetitions in the routine.')
  const phrase = parsed[0].text
  if (isStop(phrase)) throw new Error('Keep stop commands available. Choose a different cue.')
  const common = { robot: row.robot, phrase }
  if (row.motion !== undefined) {
    if (row.plan !== undefined || row.skill !== undefined)
      throw new Error('Choose one response per training example.')
    return { ...common, motion: validateDemo(row.motion, row.robot) }
  }
  if (row.plan !== undefined) {
    if (
      row.skill !== undefined ||
      typeof row.plan !== 'string' ||
      new TextEncoder().encode(row.plan).length > 600
    )
      throw new Error('Enter one routine of up to 600 bytes.')
    const plan = row.plan.trim()
    const branch = conditional(plan)
    const commands = branch ? [...parse(branch.yes), ...(branch.no ? parse(branch.no) : [])] : parse(plan)
    for (const { routine } of commands) if (routine) checkRoutine(routine, row.robot)
    if (row.robot === 'arms' && commands.some((s) => s.avoid))
      throw new Error('Keep-clear routes are only available to walking robots.')
    if (commands.some((s) => s.text === phrase))
      throw new Error('A routine can’t call itself. Use basic instructions in the routine.')
    return { ...common, plan }
  }
  if (!skills.includes(row.skill)) throw new Error('Choose an action for your phrase.')
  return { ...common, skill: row.skill }
}

export function readLessons(file: string): Lesson[] {
  const lines = file.split(/\r?\n/).filter((s) => s.trim())
  if (!lines.length) throw new Error('This training file is empty.')
  if (lines.length > LIMIT) throw new Error('Import up to ' + LIMIT + ' local examples.')
  return lines.map((line, i) => {
    try {
      return validateLesson(JSON.parse(line), true)
    } catch (e) {
      throw new Error('Check example ' + (i + 1) + '. ' + (e as Error).message)
    }
  })
}
export const printLessons = (rows: readonly Lesson[]) =>
  rows.map((x) => JSON.stringify(x)).join('\n') + '\n'

export class Teacher implements Inference {
  private models = new Map<Robot, Memory>()
  private samples: Lesson[] = []
  private base: Inference
  private vectors = new Map<string, Float32Array>()
  constructor(policy: Inference) {
    this.base = policy
  }
  get lessons(): readonly Lesson[] {
    return this.samples
  }

  hasCue(robot: Robot, text: string) {
    return this.vectors.has(robot + '/' + text)
  }

  async train(examples: readonly Lesson[]) {
    const checked = new Map<string, Lesson>()
    for (const row of examples) {
      const entry = validateLesson(row, true)
      checked.set(entry.robot + '/' + entry.phrase, entry)
    }
    if (checked.size > LIMIT)
      throw new Error(
        'Keep up to ' + LIMIT + ' examples in this browser. Export a file to train more in Python.',
      )
    const models = new Map<Robot, Memory>(),
      vectors = new Map<string, Float32Array>()
    for (const [key, lesson] of checked) {
      const { phrase, robot, plan, skill, motion } = lesson
      const feature =
        this.vectors.get(key) ??
        (
          await this.base.predict({
            text: phrase,
            robot,
            pixels: new Uint8Array(SIZE * SIZE * 4),
            pose: { x: 0, y: 0, z: 0, yaw: 0, tilt: 0 },
          })
        ).features
      vectors.set(key, feature)
      if (!models.has(robot)) models.set(robot, { rows: [], labels: [], movements: new Map() })
      const { rows, labels, movements } = models.get(robot)!
      rows.push({ feature, lesson, weights: new Float64Array(0) })
      if (motion) {
        // Validation copies each pose. Match the full validated lesson so edits under
        // the same cue refit, and keep only fits in the new library.
        const source = JSON.stringify(lesson)
        const movement = this.models.get(robot)?.movements.get(source) ?? fitMovement(motion)
        movements.set(source, movement)
        labels.push({ motion, movement })
      } else if (!labels.some((t) => t.plan === plan && t.skill === skill))
        labels.push(plan !== undefined ? { plan } : { skill: skill! })
    }
    models.forEach(fitWeights)
    this.models = models
    this.vectors = vectors
    this.samples = [...checked.values()]
  }

  async predict(input: Observation): Promise<Decision> {
    const d = await this.base.predict(input)
    const memory = this.models.get(input.robot)
    if (!memory || input.basic) return d
    // Some old cue names (e.g. "zigzag") score as stop on the original model.
    // Only a literal match to a named routine may disambiguate that prediction.
    // Stop phrases themselves are reserved at validation and before inference.
    if (d.skill === 'stop' && !(this.hasCue(input.robot, input.text) && parse(input.text)[0].routine))
      return d
    const scores = new Float64Array(memory.labels.length)
    for (const row of memory.rows) {
      const sim = kernel(d.features, row.feature)
      for (let i = 0; i < scores.length; i++) scores[i] += sim * row.weights[i]
    }
    const top = Math.max(...scores),
      idx = scores.indexOf(top)
    const margin = top - Math.max(0, ...scores.filter((_, i) => i !== idx))
    if (top < 0.29 || margin < 0.09) return d
    const target = memory.labels[idx]
    return {
      ...d,
      skill: target.skill ?? 'unknown',
      program: target.plan,
      movement: target.movement,
      personal: true,
      confidence: Math.min(1, top ** (1 / 6)),
    }
  }
}
