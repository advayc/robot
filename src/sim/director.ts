import { followUp, isStop } from '../model/phrasing'
import { orderStops } from '../model/route'
import { perform } from '../model/movement'
import { detour, segmentClearance } from '../model/detour'
import { queryScene } from '../model/queries'
import { trickDuration } from '../model/tricks'
import { contextualize, describe, isQuestion, info, validateIntent } from '../model/dialogue'
import { type Clause, angleOf, lengthOf, meters, handedness, parse, conditional } from '../model/commands'
import { checkRoutine } from '../model/routines'
import {
  type Decision,
  type Color,
  type Motor,
  type Observation,
  type Inference,
  type ObjectPoint,
  type Skill,
  type Crop,
  names,
  halfSpan,
  cube,
} from '../model/types'
import { comparison, ground, predicate, selected, spatial } from '../model/spatial'
import { Arms } from './arms'
import { track } from './tracking'
import { distance, direction, wrap, type Point, type World } from './physics'
import { Locomotion, hold, stepSize, stride, type Frames } from './motion'

export interface Output {
  camera(): Uint8Array
  observe?(observation: Observation): (d: Decision) => void
  motor?(decision: Decision, motor: Motor): void
  detail?(crop: Crop): Uint8Array
  play(frames: Frames): Promise<void>
  onDecision?(decision: Decision, clause: Clause, index: number, total: number): void
  answer?(text: string): void
  check?(): void
  /** Optional explicitly validated continuous movement policy. False retains the existing gait. */
  learnedMotion?(decision: Decision, clause: Clause, io: Output): Promise<boolean>
}
export const armSkills: Skill[] = [
  'go',
  'face',
  'wave',
  'dance',
  'look',
  'home',
  'stand',
  'pick',
  'place',
  'stack',
  'transfer',
  'sort',
  'open',
  'close',
  'stop',
  'wait',
  'locate',
  'describe',
  'tower',
  'salute',
]
export const mobileSkills: Skill[] = [
  'go',
  'face',
  'orbit',
  'between',
  'patrol',
  'home',
  'forward',
  'back',
  'left',
  'right',
  'spin',
  'slideLeft',
  'slideRight',
  'wave',
  'dance',
  'march',
  'tap',
  'shake',
  'look',
  'stand',
  'stop',
  'wait',
  'locate',
  'describe',
  'route',
]
const gestures: Skill[] = [
  'wave',
  'dance',
  'march',
  'tap',
  'tiptoe',
  'bow',
  'sit',
  'stand',
  'shake',
  'pushup',
  'look',
  'salute',
]
// A target prediction on a pose such as “sit” has no physical meaning. Only
// actions which use a target can change what a later “it” or “there” means.
const targeted = new Set<Skill>([
  'go',
  'face',
  'orbit',
  'between',
  'patrol',
  'pick',
  'place',
  'stack',
  'transfer',
])

export function allowed(kind: World['kind']): Skill[] {
  return kind === 'arms'
    ? armSkills
    : [
        ...mobileSkills,
        ...(kind === 'biped'
          ? (['tiptoe', 'salute', 'pushup'] as Skill[])
          : (['bow', 'sit', 'pushup'] as Skill[])),
      ]
}

function resolve(d: Decision, n = 0): ObjectPoint {
  const target = d.targets[n]
  if (!target) {
    if (d.references[n])
      throw new Error(
        'I can’t see ' +
          (d.references[n] === 'orange' ? 'an ' : 'a ') +
          d.references[n] +
          ' target in this scene.',
      )
    throw new Error(n ? 'Please include a second target.' : 'Which target? Try naming a visible color.')
  }
  return target
}

export class Director {
  w: World
  policy: Inference
  leg: Locomotion
  arms: Arms
  private previous?: string
  private other?: Color
  private subject?: Color
  private destination?: Color
  constructor(world: World, policy: Inference) {
    this.w = world
    this.policy = policy
    this.leg = new Locomotion(world)
    this.arms = new Arms(world)
  }

  get focus() {
    return { subject: this.subject, other: this.other }
  }

  async run(input: string, io: Output, basic = false): Promise<number> {
    if (isStop(input)) return 0
    const command = basic ? input : followUp(input, this.previous)
    const actions = await this.execute(command, io, basic)
    if (!basic) this.previous = actions ? command.toLowerCase().trim() : undefined
    return actions
  }

  private remember(d: Decision) {
    const point = selected(d, this.w)
    this.subject = this.destination = point?.color
    this.other =
      point && comparison(d) ? d.targets.find((p) => p && p.color !== point.color)?.color : undefined
  }

  private answerQuery(d: Decision, clause: Clause) {
    if (clause.routine?.kind !== 'query') throw Error('Expected a scene question.')
    const { question } = clause.routine
    const range = question.type === 'range' ? meters(clause.measure!, clause.unit!) : undefined
    const response = queryScene(this.w, d, question, range, this.arms.held?.object.color)
    this.other = undefined
    this.subject = this.destination = response.target
    return response
  }

  private async execute(input: string, io: Output, basic: boolean): Promise<number> {
    const branch = conditional(
      input.replace(/\bif (?:it|that (?:one|marker|cube)) is\b/i, () => {
        if (!this.subject) throw Error('Which target do you mean? Name a color first.')
        return 'if ' + this.subject + ' is'
      }),
    )
    if (branch) {
      const condition = contextualize(branch.predicate, this.subject, this.destination, this.other)
      const [question] = parse(condition)
      const d = await this.read(question.routine?.prompt ?? condition, io, true)
      const scene = question.routine?.kind === 'query'
      const { yes, answer } = scene ? this.answerQuery(d, question) : predicate(d, this.w, condition)
      if (!scene) {
        validateIntent(condition, d)
        this.remember(d)
      }
      if (yes === undefined) throw Error('Use a yes or no question for a condition.')
      const follow = yes ? branch.yes : branch.no
      io.answer?.(answer + (follow ? '' : ' No action requested.'))
      if (!follow) return 1
      return this.execute(follow, io, basic)
    }
    const steps = parse(input)
    for (const { routine, measure } of steps) {
      if (routine) checkRoutine(routine, this.w.kind, this.w.m.nu)
      if (routine?.kind === 'trick') trickDuration(routine.trick, measure, this.w.kind)
    }
    let executed = 0
    for (const [index, original] of steps.entries()) {
      io.check?.()
      for (let repeat = 0; repeat < original.repeat; repeat++) {
        const phrase = original.routine?.prompt ?? original.text
        const resolved = contextualize(
          phrase,
          isQuestion(phrase) ? this.subject : (this.arms.held?.object.color ?? this.subject),
          this.destination,
          this.other,
        )
        // Resolve “it” at the start of this step so a preceding question or
        // manipulation in the same instruction can supply its subject.
        const clause =
          !original.routine && resolved !== phrase && isQuestion(phrase) ? parse(resolved)[0] : original
        const command = clause === original ? resolved : (clause.routine?.prompt ?? clause.text)
        const detail = info(command, this.w, this.arms.held?.object.color)
        if (detail) {
          io.answer?.(detail)
          executed++
          continue
        }
        const predict = async (text = command) => {
          const d = await this.read(
            text,
            io,
            basic || !!clause.avoid || !!clause.routine || text !== command,
          )
          io.onDecision?.(d, clause, index, steps.length)
          return d
        }
        const d = await predict()
        if (
          clause.routine &&
          (clause.routine.skill !== d.skill ||
            command
              .match(/\b(?:red|blue|green|yellow|orange|purple)\b/g)
              ?.some((name, i) => d.targets[i] && d.targets[i]?.color !== name))
        )
          throw Error('I couldn’t identify the requested action or target reliably.')
        if (isQuestion(command) && !['describe', 'locate'].includes(d.skill)) {
          throw new Error('I can describe visible objects and their positions. Try “Where is blue?”')
        }
        if (d.movement && !basic && d.confidence >= 0.5) {
          if (this.arms.held)
            throw new Error('Put down the held block before playing a learned movement.')
          await io.play(this.leg.ready())
          await io.play(perform(this.w, d.movement))
          executed++
          continue
        }
        if (d.program && !basic && d.confidence >= 0.5) {
          const nested = await this.run(d.program, io, true)
          executed += nested
          if (executed > 48) throw new Error('Split longer routines into shorter commands.')
          continue
        }
        const skill = d.skill
        if (clause.avoid && (skill !== 'go' || this.w.kind === 'arms'))
          throw new Error('Keep-clear routes require a walking robot and a named destination.')
        if (skill === 'unknown' || d.confidence < 0.5)
          throw new Error(
            'I’m unsure about “' + clause.text + '”. Try a shorter motion or name a target.',
          )
        if (!allowed(this.w.kind).includes(skill))
          throw new Error(
            names[this.w.kind] + ' can’t do that task. Try another robot or one of the examples.',
          )
        if (skill === 'stop') return executed
        if (clause.routine?.kind === 'query') {
          const response = this.answerQuery(d, clause)
          io.answer?.(response.answer)
          executed++
          continue
        }
        if (!d.personal) validateIntent(command, d)
        if (skill === 'locate' || skill === 'describe') {
          io.answer?.(describe(this.w, d, command))
          this.remember(d)
          executed++
          continue
        }
        if (targeted.has(skill)) {
          for (let j = 0; j < d.references.length; j++) if (d.references[j]) resolve(d, j)
        }
        const chosen = targeted.has(skill) ? selected(d, this.w) : undefined
        const carried = this.arms.held?.object.color
        if (clause.routine?.kind === 'freePad') {
          const source = resolve(d)
          const pad = this.arms.freePad(source, d.objects)
          const step = await predict('move ' + source.color + ' to ' + pad.color)
          if (
            step.skill !== 'transfer' ||
            step.confidence < 0.5 ||
            step.targets[0]?.color !== source.color ||
            step.targets[1]?.color !== pad.color
          )
            throw Error('I lost sight of the cube or the empty pad.')
          await io.play(this.arms.run(step, command))
          this.subject = source.color
          this.destination = pad.color
          this.other = undefined
          io.answer?.('Placed the ' + source.color + ' cube on the ' + pad.color + ' pad.')
          executed++
          continue
        } else if (clause.routine?.kind === 'swap') {
          await this.swap(d, io, predict)
        } else if (clause.routine?.kind === 'arrange') {
          await this.arms.arrange(clause.routine.layout, d, io, predict)
        } else if (skill === 'wait') {
          if (clause.unit && !/^(?:s|seconds?|secs?)$/.test(clause.unit))
            throw new Error('Use seconds for waits.')
          if ((clause.measure ?? 1) > 30) throw new Error('Use waits of 30 seconds or less.')
          await io.play(hold(this.w, clause.measure ?? 1))
        } else if (this.w.kind === 'arms') {
          if (skill === 'tower') {
            if (this.arms.held || this.arms.top)
              throw new Error('Start with three separate cubes. Sort or reset the scene first.')
            const row = d.objects.filter(cube).sort((p, q) => p.y - q.y)
            if (row.length !== 3) throw new Error('I need a clear view of all three cubes.')
            const [left, middle, right] = row
            // Reobserve the middle layer before aiming the final grasp.
            for (const [source, target] of [
              [left, middle],
              [right, left],
            ]) {
              const step = await predict('stack ' + source.color + ' on ' + target.color)
              if (
                step.targets[0]?.color !== source.color ||
                step.targets[1]?.color !== target.color ||
                !['stack', 'transfer'].includes(step.skill)
              )
                throw new Error('I lost sight of a block while building the tower.')
              await io.play(this.arms.run(step, ''))
            }
            this.subject = this.destination = right.color
          } else if (skill === 'sort' && this.arms.needsRearrangement(d)) {
            await this.arms.arrange({ shape: 'sort' }, d, io, predict)
          } else {
            const raised = clause.routine?.kind === 'trick' && clause.routine.trick === 'armsUp'
            await io.play(this.arms.run(d, clause.text, raised ? (clause.measure ?? 1) : undefined))
          }
        } else {
          await this.mobile(d, clause, io, predict)
        }
        if (carried && skill === 'place') {
          this.subject = carried
          this.destination = chosen?.color ?? carried
        } else if (chosen && skill !== 'patrol' && skill !== 'between') {
          if (comparison(d)) this.remember(d)
          else if (chosen.color === this.other) this.other = this.subject
          else if (chosen.color !== this.subject) this.other = undefined
          this.subject = chosen.color
          this.destination =
            skill === 'transfer' || skill === 'stack'
              ? (d.targets[1]?.color ?? this.subject)
              : this.subject
        }
        executed++
      }
    }
    return executed
  }

  private async read(text: string, io: Output, basic: boolean) {
    io.check?.()
    const observation = { basic, text, pose: this.w.pose, robot: this.w.kind, pixels: io.camera() }
    const record = io.observe?.(observation)
    const raw = await this.policy.predict(observation)
    io.check?.()
    const d = await ground(raw, text, this.w, this.policy, io.detail, io.check)
    io.check?.()
    record?.(d)
    return d
  }

  private async swap(d: Decision, io: Output, predict: (text: string) => Promise<Decision>) {
    const a = resolve(d),
      b = resolve(d, 1)
    if (!cube(a) || !cube(b) || a.color === b.color)
      throw Error('Choose two separate cubes for the twin arms to swap.')
    const cubes = d.objects.filter(cube)
    const buffer = d.objects
      .filter((o) => !cube(o) && cubes.every((c) => distance(c, o) >= 0.07))
      .sort((x, y) => distance(x, a) - distance(y, a))[0]
    if (!buffer) throw Error('A swap needs an empty pad to hold the first cube.')
    for (const [source, target] of [
      [a, buffer],
      [b, a],
      [a, b],
    ]) {
      const fresh = await predict('pick up ' + source.color)
      if (fresh.skill !== 'pick' || fresh.confidence < 0.5 || fresh.targets[0]?.color !== source.color)
        throw Error('Lost sight of the ' + source.color + ' cube during the swap.')
      await io.play(this.arms.relocate(fresh, target))
    }
    io.answer?.('Swapped the ' + a.color + ' and ' + b.color + ' cubes.')
  }

  private async mobile(
    d: Decision,
    clause: Clause,
    io: Output,
    predict: (text?: string) => Promise<Decision>,
  ) {
    const { skill } = d,
      { text } = clause,
      m = this.leg,
      kind = this.w.kind
    const task = clause.routine?.kind
    const side = task === 'waveWalk' || gestures.includes(skill) ? handedness(text, -1) : -1
    const both = /\b(?:both|hands|arms)\b/.test(text)
    if (clause.routine?.kind === 'track')
      return track(this.w, m, clause.routine.tracking, clause, d, io, predict)
    if (clause.routine?.kind === 'trick') {
      await io.play(m.trick(clause.routine.trick, side, clause.measure))
      return
    }
    if (task === 'waveWalk') {
      const start = this.w.time
      const wave = (frames: Frames) => io.play(m.waveWhile(frames, start, side, both))
      if (skill === 'go') {
        const color = resolve(d).color
        const observe = () => predict('go to the ' + color + ' marker')
        await this.navigate(d, { ...io, play: wave }, observe)
      } else await wave(m.travel(lengthOf(clause, stride[kind], kind, false), skill === 'back'))
      await io.play(m.lowerArms())
      return
    }
    if (task === 'square' || task === 'triangle') {
      if (clause.unit && /^(?:s|seconds?|secs?)$/.test(clause.unit))
        throw Error('Use a distance for each side of the path.')
      const scale = /\b(?:small|little)\b/.test(text) ? 0.16 : /\b(?:large|big)\b/.test(text) ? 0.4 : 0.24
      const length =
        clause.measure === undefined
          ? halfSpan[kind] * scale
          : lengthOf(clause, stride[kind], kind, false)
      await this.polygon(task === 'square' ? 4 : 3, length, handedness(text, 1), io)
      return
    }
    if (task === 'inspect') {
      if (clause.unit && /^(?:s|seconds?|secs?)$/.test(clause.unit))
        throw Error('Name a marker to inspect, optionally with a distance.')
      const color = (selected(d, this.w) ?? resolve(d)).color
      const gap =
        clause.measure === undefined ? halfSpan[kind] * 0.19 : lengthOf(clause, stride[kind], kind, false)
      if (gap < stride[kind] || gap > halfSpan[kind])
        throw Error('Choose an inspection distance within the work area and at least one stride.')
      const observe = () => predict('go to the ' + color + ' marker')
      const initial = await observe()
      if (initial.skill !== 'go' || initial.confidence < 0.5 || initial.targets[0]?.color !== color)
        throw Error('I lost sight of the ' + color + ' marker.')
      await io.play(m.ready())
      await this.navigate(initial, io, observe, gap)
      await io.play(m.inspect())
      const seen = await this.reobserve(initial, observe, io)
      io.answer?.(
        'Inspected ' +
          color +
          ' from ' +
          Math.round(100 * distance(this.w.pose, resolve(seen))) +
          ' cm away.',
      )
      return
    }
    if (skill === 'stand' && (await io.learnedMotion?.(d, clause, io))) return
    if (gestures.includes(skill)) {
      const seconds =
        clause.unit && /^(?:s|seconds?|secs?)$/.test(clause.unit) ? clause.measure : undefined
      const steps = skill === 'march' && clause.unit?.startsWith('step') ? clause.measure : undefined
      if (clause.unit && !seconds && !steps)
        throw Error('Use seconds for gestures or a step count for marching.')
      if (seconds && (seconds < 0.65 || seconds > 12))
        throw Error('Choose a gesture lasting 0.65 to 12 seconds.')
      if (steps && steps > 24) throw Error('March up to 24 steps at a time.')
      await io.play(
        m.gesture(task === 'highFive' || task === 'wag' ? task : skill, side, both, seconds, steps),
      )
      return
    }
    if (clause.avoid) {
      await this.avoid(d, clause, io, predict)
      return
    }
    await io.play(m.ready())
    if (await io.learnedMotion?.(d, clause, io)) return
    if (skill === 'forward' || skill === 'back' || skill === 'slideLeft' || skill === 'slideRight') {
      const lateral =
        skill === 'slideLeft' || skill === 'slideRight'
          ? handedness(text, skill === 'slideLeft' ? 1 : -1)
          : 0
      const step = lateral ? (kind === 'spot' ? 0.114 : 0.0215) : stride[kind]
      await io.play(m.travel(lengthOf(clause, step, kind, !!lateral), skill === 'back', lateral))
    } else if (skill === 'left' || skill === 'right' || skill === 'spin') {
      await io.play(m.turn(angleOf(clause, skill)))
    } else if (skill === 'orbit') {
      await this.orbit(resolve(d), handedness(text, 1), io)
    } else if (skill === 'route') {
      const tour = clause.routine?.kind === 'tour' ? clause.routine : undefined
      const route = orderStops(this.w.pose, d.objects, tour?.order)
      if (!route.length) throw new Error('I can’t see any markers from here.')
      const gesture = tour?.greeting
      if (gesture) {
        const step = await predict(gesture)
        if (step.skill !== gesture || step.confidence < 0.5)
          throw Error('I couldn’t identify the gesture for this route.')
      }
      const order =
        tour?.order === 'nearest'
          ? 'Nearest first'
          : tour?.order === 'farthest'
            ? 'Farthest first'
            : 'Shortest route'
      io.answer?.(order + ' · ' + route.map((p) => p.color).join(' → ') + '.')
      for (const point of route) {
        await this.visit(point.color, io, predict)
        if (gesture) await io.play(m.gesture(gesture, side, false))
      }
    } else if (skill === 'patrol') {
      const a = resolve(d),
        b = resolve(d, 1)
      const points = [a, b]
      if (/back|patrol|shuttle/.test(text)) points.push(a)
      for (const point of points) await this.visit(point.color, io, predict)
    } else {
      // Spatial references are grounded once, then visually tracked by identity.
      // Re-selecting “farthest” mid-route would make the destination alternate.
      if (d.targets[1] && skill !== 'between' && !comparison(d) && !spatial(d.references[0]))
        throw new Error('Use “then” to visit two targets or say which is closer.')
      if (d.references.some(spatial) || comparison(d)) {
        const key = skill === 'face' ? 'face ' : skill === 'between' ? 'go between ' : 'go to '
        const name =
          key +
          (selected(d, this.w) ?? resolve(d)).color +
          (skill === 'between' ? ' and ' + resolve(d, 1).color : '')
        await this.navigate(await predict(name), io, () => predict(name))
      } else await this.navigate(d, io, predict)
      if (skill === 'home') await io.play(m.turn(wrap(-this.w.pose.yaw)))
    }
  }

  private async visit(color: Color, io: Output, predict: (text: string) => Promise<Decision>) {
    const observe = () => predict('go to the ' + color + ' marker')
    const first = await observe()
    if (first.skill !== 'go' || first.confidence < 0.5 || first.targets[0]?.color !== color)
      throw Error('I lost sight of the ' + color + ' marker before this stop.')
    await this.navigate(first, io, observe)
    this.subject = this.destination = color
    this.other = undefined
  }

  private async polygon(sides: number, length: number, sign: number, io: Output) {
    const { w, leg } = this
    if (length < stepSize[w.kind] * 1.5 || length > halfSpan[w.kind])
      throw Error('Choose a path side at least two short steps long and within the work area.')
    const start = w.pose
    let x = start.x,
      y = start.y
    for (let i = 0; i < sides; i++) {
      const angle = start.yaw + (sign * i * 2 * Math.PI) / sides
      x += length * Math.cos(angle)
      y += length * Math.sin(angle)
      const corner = { x, y }
      await io.play(leg.turn(wrap(direction(w.pose, corner) - w.pose.yaw)))
      await io.play(leg.travel(distance(w.pose, corner)))
    }
    await io.play(leg.turn(wrap(start.yaw - w.pose.yaw)))
  }

  /** Re-render and replan after each action chunk. No scene coordinates enter the network. */
  private async navigate(first: Decision, io: Output, observe: () => Promise<Decision>, gap = 0) {
    const w = this.w,
      leg = this.leg
    const tolerance = stride[w.kind] * 0.47
    let d = first
    let stalled = 0
    for (let k = 0; k < 100; k++) {
      const before = w.pose
      const goal = this.goal(d)
      const error = distance(w.pose, goal)
      const angle = wrap(direction(w.pose, goal) - w.pose.yaw)
      const face = d.skill === 'face'
      const arrived = face
        ? Math.abs(angle) < 0.05 || error < 0.004
        : Math.abs(error - gap) < tolerance && (!gap || Math.abs(angle) < 0.16)
      if (arrived) {
        io.motor?.(d, 'hold')
        await io.play(leg.settle())
        if (w.kind !== 'spot') return
        const after = face
          ? Math.abs(wrap(direction(w.pose, goal) - w.pose.yaw)) < 0.085
          : Math.abs(distance(w.pose, goal) - gap) < tolerance * 1.35
        if (after || error < 0.004) return
      } else if (gap && (error - gap < stride[w.kind] * 1.2 || Math.abs(angle) > 0.16)) {
        if (error < 0.02 || (error < gap && Math.abs(angle) < 0.16))
          await io.play(leg.chunk('creep', 1, true))
        else {
          const turn = angle > 0 ? 'L' : 'R'
          const action: Motor =
            Math.abs(angle) > 0.43 ? `turn${turn}` : Math.abs(angle) > 0.16 ? `adjust${turn}` : 'creep'
          io.motor?.(d, action)
          await io.play(leg.motor(action))
        }
      } else if (d.motor === 'hold') {
        // A premature stop is rechecked against measured position.
        const turn = angle > 0 ? 'L' : 'R'
        const action: Motor = Math.abs(angle) > 0.1 ? `adjust${turn}` : face ? `trim${turn}` : 'creep'
        io.motor?.(d, action)
        await io.play(leg.motor(action))
      } else {
        io.motor?.(d, d.motor)
        await io.play(leg.motor(d.motor))
      }
      const after = w.pose
      if (
        distance(before, after) < stride[w.kind] * 0.02 &&
        Math.abs(wrap(after.yaw - before.yaw)) < 0.006
      ) {
        if (++stalled >= 8) {
          await io.play(leg.settle())
          throw new Error('The robot is not making progress. Reposition the marker or reset its pose.')
        }
      } else stalled = 0
      d = await this.reobserve(first, observe, io)
    }
    await io.play(leg.settle())
    throw new Error('I couldn’t finish the route in 100 strides. Try a closer marker.')
  }

  /** Keep the selected identity during visual tracking. Never reuse an old location when
   * the network loses or changes the target. A bounded fresh-view retry may recover it. */
  private async reobserve(first: Decision, observe: () => Promise<Decision>, io: Output, avoid?: Color) {
    for (let tries = 0; tries < 3; tries++) {
      io.check?.()
      const next = await observe()
      const match = first.targets.every((p, i) => !p || p.color === next.targets[i]?.color)
      const clear = !avoid || next.objects.some((p) => p.color === avoid)
      if (next.confidence >= 0.5 && next.skill === first.skill && match && clear) return next
    }
    await io.play(this.leg.settle())
    throw new Error('Lost visual tracking. Stopped rather than moving toward a stale marker.')
  }

  /** A bounded painted-marker detour, not general obstacle sensing. Recompute the
   * route from observed centers after each MuJoCo gait chunk. */
  private async avoid(
    first: Decision,
    clause: Clause,
    io: Output,
    observe: (text?: string) => Promise<Decision>,
  ) {
    const { w, leg } = this,
      kind = w.kind,
      color = clause.avoid!,
      target = resolve(first),
      expected = clause.text.match(/\b(red|blue|green|yellow|purple|orange)\b/)?.[0]
    if (target.color !== expected) throw new Error('I could not identify that destination reliably.')
    if (!first.objects.some((p) => p.color === color))
      throw new Error('I can’t see the keep-clear ' + color + ' marker.')
    const radius = halfSpan[kind] * 0.1 + stepSize[kind] * 1.5,
      margin = stride[kind] * 0.45,
      limit = halfSpan[kind],
      tolerance = stride[kind] * 0.42
    let d = first
    let stalled = 0
    for (let i = 0; i < 180; i++) {
      io.check?.()
      const before = w.pose,
        goal = resolve(d),
        marker = d.objects.find((p) => p.color === color)!
      const route = detour(before, goal, marker, radius, limit, margin)
      if (distance(before, goal) < tolerance) {
        await io.play(leg.settle())
        io.answer?.('Reached ' + goal.color + ' while keeping clear of ' + color + '.')
        return
      }
      if (i === 0) {
        io.answer?.('Tracking ' + goal.color + '; keeping clear of the ' + color + ' floor marker.')
        await io.play(leg.ready())
      }
      const waypoint = route[0],
        angle = wrap(direction(before, waypoint) - before.yaw),
        turn = angle > 0 ? 'L' : 'R'
      const action: Motor =
        Math.abs(angle) > 0.43
          ? `turn${turn}`
          : Math.abs(angle) > 0.13
            ? `adjust${turn}`
            : Math.abs(angle) > 0.08
              ? `trim${turn}`
              : distance(before, waypoint) > stride[kind] * 1.2
                ? 'walk'
                : 'creep'
      io.motor?.(d, action)
      // Do not deliberately enter a keep-clear region. The guard uses the last
      // observed center; a user can still drag a marker between observations.
      function* guarded(): Frames {
        for (const label of leg.motor(action)) {
          if (distance(w.pose, marker) < radius)
            throw new Error('The route came too close to the keep-clear marker. Stopped.')
          yield label
        }
        if (segmentClearance(before, w.pose, marker) < radius)
          throw new Error('The route came too close to the keep-clear marker. Stopped.')
      }
      await io.play(guarded())
      if (
        distance(before, w.pose) < stride[kind] * 0.02 &&
        Math.abs(wrap(w.pose.yaw - before.yaw)) < 0.006
      ) {
        if (++stalled >= 8)
          throw new Error('No progress on the keep-clear route. Reposition the markers.')
      } else stalled = 0
      d = await this.reobserve(first, () => observe(), io, color)
    }
    await io.play(leg.settle())
    throw new Error('The keep-clear route took too long. Try a closer destination.')
  }

  private goal(d: Decision): Point {
    if (d.skill === 'home') return { x: 0, y: 0 }
    const a = resolve(d)
    if (d.skill !== 'between') return a
    const b = resolve(d, 1)
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }

  private async orbit(c: Point, sign: number, io: Output) {
    const w = this.w,
      m = this.leg
    const start = direction(c, w.pose),
      radius = Math.max(stride[w.kind] * 3.8, Math.min(distance(c, w.pose), stride[w.kind] * 5.2))
    const segments = 10
    for (let i = 0; i <= segments; i++) {
      const a = start + (i * sign * 2 * Math.PI) / segments
      const goal = { x: c.x + radius * Math.cos(a), y: c.y + radius * Math.sin(a) }
      if (distance(w.pose, goal) < stepSize[w.kind] * 0.7) continue
      await io.play(m.turn(wrap(direction(w.pose, goal) - w.pose.yaw)))
      await io.play(m.travel(distance(w.pose, goal)))
    }
  }
}
