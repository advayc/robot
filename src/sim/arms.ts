import { hold, together, type Frames } from './motion'
import { cube, cubeColors, pads, type ObjectPoint, type Decision, type Color } from '../model/types'
import type { Arrangement } from '../model/arrange'
import { trickDuration } from '../model/tricks'
import { cubeOver } from '../model/queries'
import { clamp, distance, ease, type Point, type World } from './physics'
import type { Output } from './director'
import { clear, nextPlacement, relativePosition } from './arrange'
export type XYZ = Point & { z: number }
export type Side = 'left' | 'right'
type Motion = Generator<string, void, void>
const l1 = Math.hypot(0.316, 0.0825),
  l2 = Math.hypot(0.384, 0.0825)
const upper = Math.atan2(0.0825, 0.316),
  lower = Math.atan2(0.0825, 0.384)
const offset = (arm: Side) => (arm === 'left' ? 0 : 9)
const baseY = (arm: Side) => (arm === 'left' ? -0.335 : 0.335)
export const homeTCP = (arm: Side): XYZ => ({
  x: -0.0192,
  y: arm === 'left' ? -0.1379 : 0.1379,
  z: 0.5147,
})

/** Down-facing analytic Panda IK. J3 and J5 remain zero, J7 cancels base yaw. */
export function inverse(arm: Side, { x, y, z }: XYZ, grip: number) {
  const a = Math.atan2(y - baseY(arm), x + 0.38)
  const r = Math.hypot(x + 0.38, y - baseY(arm)) - 0.088
  const h = z + 0.103 + 0.107 - 0.333
  const c = (r * r + h * h - l1 * l1 - l2 * l2) / (2 * l1 * l2)
  if (Math.abs(c) > 1) throw new Error('That location is outside the arm’s reach.')
  const d = Math.acos(clamp(c, -1, 1))
  const q2 = Math.atan2(r, h) - Math.atan2(l2 * Math.sin(d), l1 + l2 * c) - upper
  const q4 = -d - upper - lower
  if (q4 < -3.07 || q2 - q4 > 3.75 || Math.abs(q2) > 1.76)
    throw new Error('This pose exceeds a Panda joint limit.')
  return [a + (arm === 'left' ? -0.62 : 0.62), q2, 0, q4, 0, q2 - q4, Math.PI / 4 + a, grip, grip]
}

export function tcp(w: World, arm: Side): XYZ {
  const i = arm === 'left' ? 0 : 3,
    p = w.d.site_xpos
  return { x: p[i], y: p[i + 1], z: p[i + 2] }
}

export function* reach(
  w: World,
  arm: Side,
  point: XYZ,
  grip: number,
  duration: number,
  label: string,
  settle = 0.16,
  curve?: (fraction: number) => number,
): Motion {
  const start = tcp(w, arm)
  const initial = w.ctrl[offset(arm) + 7]
  const n = Math.round(duration / w.dt)
  const steps = n + Math.round(settle / w.dt)
  for (let i = 1; i <= steps; i++) {
    const u = Math.min(1, i / n),
      t = curve ? curve(u) : ease(u)
    const lerp = (a: number, b: number) => a + t * (b - a)
    const target = { x: lerp(start.x, point.x), y: lerp(start.y, point.y), z: lerp(start.z, point.z) }
    w.ctrl.set(inverse(arm, target, lerp(initial, grip)), offset(arm))
    yield label
  }
}

export function chooseArm(p: Point, goal?: Point, required?: Side): Side {
  const choices: Side[] = required
    ? [required]
    : p.y + (goal?.y ?? 0) < 0
      ? ['left', 'right']
      : ['right', 'left']
  // Behind an outer cube, the nearest arm can be too folded to reach.
  // Check the grasp, tightest elbow bend and upper clearance before moving.
  for (const side of choices) {
    try {
      for (const point of goal ? [p, goal] : [p])
        for (const z of [0.023, 0.123, 0.205]) inverse(side, { ...point, z }, 0)
      return side
    } catch {
      // A held cube or an explicitly named hand cannot change sides.
    }
  }
  throw Error('That placement is outside the arm’s reach. Try the other side.')
}

// Phase-aligned imitation of gripper, relative height and transport progress.
// Retarget endpoints to the observed source and goal. Project into a safe
// approach, transport and release order so timing errors cannot skip a grasp.
export class Profile {
  data: Float32Array
  constructor(data: Float32Array) {
    this.data = data
  }
  at(t: number, j: number) {
    const k = t * (this.data.length / 3 - 1),
      i = Math.floor(k)
    const a = this.data[i * 3 + j],
      b = this.data[Math.ceil(k) * 3 + j]
    return a + (k - i) * (b - a)
  }
  ramp(a: number, b: number, j: number) {
    const base = this.at(a, j),
      span = this.at(b, j) - base
    return (f: number) => {
      const learned = Math.abs(span) < 1e-4 ? f : clamp((this.at(a + (b - a) * f, j) - base) / span, 0, 1)
      return 0.7 * learned + 0.3 * ease(f)
    }
  }
  get high() {
    return clamp(this.at(0.55, 1) + 0.023, 0.14, 0.205)
  }
  get closed() {
    return clamp(this.at(0.55, 0), 0, 1) * 0.04
  }
  get open() {
    return clamp(this.at(0.16, 0), 0, 1) * 0.04
  }
}

// Retract the idle arm before the working wrist crosses the shared workspace.
// Merely raising one hand above the other leaves their forearms in collision.
function* clearPath(w: World, working: Side, ...points: Point[]): Motion {
  const other = working === 'left' ? 'right' : 'left'
  const side = other === 'left' ? -1 : 1
  const now = tcp(w, other)
  if (now.z > 0.46 && now.y * side > 0.35) return
  if (now.z > 0.46 && points.every((p) => p.y * side < -0.095)) return
  const target = { x: 0.028, y: side * 0.395, z: 0.515 }
  yield* reach(w, other, target, w.ctrl[offset(other) + 7], 0.85, 'Make room', 0.18)
}

type Destination = Point & { color?: Color }
type Grip = {
  arm: Side
  object: ObjectPoint
  profile: Profile
  // While closing or opening, the hand must finish opening at the table
  // before it can leave. A stopped generator never reaches its final line.
  atTable?: { target: Destination; level: number }
}

const sides: Side[] = ['left', 'right']

function placed(w: World, obj: ObjectPoint, target: Point, level = 0) {
  // Ground truth is reserved for checking execution, never for aiming at a cube.
  const actual = w.body(obj.color)
  if (distance(actual, target) > 0.029 || Math.abs(actual.z - (0.0225 + 0.045 * level)) > 0.012) {
    throw new Error('The cube missed the target. Try a clear pad or reset the scene.')
  }
}

export class Arms {
  private grips = new Map<Side, Grip>()

  get held() {
    if (this.grips.size !== 1) return
    const grip = this.grips.get('left') ?? this.grips.get('right')
    return grip?.atTable ? undefined : grip
  }

  get recovery() {
    if (!this.grips.size) return
    const left = this.grips.get('left')
    const right = this.grips.get('right')
    if (left?.atTable || right?.atTable)
      return 'A gripper stopped partway. Use “Open both grippers” to release it.'
    if (left && right)
      return (
        'I’m holding the ' +
        left.object.color +
        ' and ' +
        right.object.color +
        ' cubes. Use “Open both grippers” to put them down.'
      )
  }

  openBoth() {
    return together(
      ...Array.from(this.grips.values(), (grip) =>
        grip.atTable
          ? this.openAtTable(grip, grip.atTable.target, grip.atTable.level)
          : this.release(grip.arm, grip.object, grip.profile, this.level(grip.object.color)),
      ),
    )
  }

  // An overhead image cannot show the bottom of a completed tower. Only
  // successful releases add a relation. Reset creates a fresh arm controller.
  private support = new Map<Color, Color>()
  private level(color: Color) {
    let current = this.support.get(color),
      n = 0
    while (current) {
      if (++n > 2) throw new Error('Stack history is inconsistent. Reset the cubes.')
      current = this.support.get(current)
    }
    return n
  }
  get top() {
    const covered = new Set(this.support.values())
    return Array.from(this.support.keys()).find((c) => !covered.has(c))
  }
  constructor(readonly world: World) {}

  private *grasp(arm: Side, from: ObjectPoint, p: Profile, level = 0): Motion {
    const w = this.world
    const start = { x: from.x, y: from.y, z: 0.023 + 0.045 * level }
    yield* reach(w, arm, { ...start, z: p.high }, p.open, 0.9, 'Reach')
    yield* reach(w, arm, start, p.open, 0.66, 'Align', 0.29, p.ramp(0.073, 0.3, 1))
    const grip: Grip = { arm, object: from, profile: p, atTable: { target: from, level } }
    this.grips.set(arm, grip)
    yield* reach(w, arm, start, p.closed, 0.25, 'Grip', 0.14, p.ramp(0.27, 0.33, 0))
    grip.atTable = undefined
    yield* reach(w, arm, { ...start, z: p.high }, p.closed, 0.67, 'Lift', 0.18, p.ramp(0.3, 0.48, 1))
    if (w.d.qpos[offset(arm) + 7] < 0.009) {
      this.grips.delete(arm)
      throw new Error('The gripper came up empty. Reset the cubes and try again.')
    }
  }

  private *release(arm: Side, to: Destination, p: Profile, level = 0): Motion {
    const w = this.world
    const start = tcp(w, arm)
    const end = { x: to.x, y: to.y, z: 0.027 + level * 0.045 }
    // Stop may have interrupted a lift or a descent. Clear the other cubes
    // vertically before accepting a new horizontal destination.
    if (start.z < p.high - 0.012)
      yield* reach(w, arm, { ...start, z: p.high }, p.closed, 0.67, 'Lift', 0.18)
    yield* reach(
      w,
      arm,
      { ...end, z: p.high },
      p.closed,
      0.69 + distance(start, to) * 1.4,
      'Transfer',
      0.2,
      p.ramp(0.413, 0.67, 2),
    )
    yield* reach(w, arm, end, p.closed, 0.63, 'Lower', 0.24, p.ramp(0.58, 0.788, 1))
    yield* this.openAtTable(this.grips.get(arm)!, to, level, p)
  }

  private *openAtTable(grip: Grip, target: Destination, level: number, p = grip.profile): Motion {
    const { arm, object } = grip
    const w = this.world
    const end = { x: target.x, y: target.y, z: 0.027 + level * 0.045 }
    grip.atTable = { target, level }
    yield* reach(w, arm, end, p.open, 0.22, 'Release', 0.15, p.ramp(0.79, 0.85, 0))
    this.grips.delete(arm)
    placed(w, object, target, level)
    // In a swap, a target can be another cube's former location at table height.
    if (!level) this.support.delete(object.color)
    else if (target.color && target.color !== object.color) this.support.set(object.color, target.color)
    yield* reach(w, arm, { ...end, z: 0.196 }, p.open, 0.61, 'Retract', 0.14, p.ramp(0.84, 1, 1))
    yield* reach(w, arm, homeTCP(arm), p.open, 0.94, 'Park')
  }

  private *carry(
    arm: Side,
    from: ObjectPoint,
    to: Point,
    profile: Profile,
    level = 0,
    fromLevel = 0,
  ): Motion {
    yield* this.grasp(arm, from, profile, fromLevel)
    yield* this.release(arm, to, profile, level)
  }

  /** Choose the nearest visible free pad that the carrying arm can reach. */
  freePad(source: ObjectPoint, objects: ObjectPoint[]) {
    if (!cube(source)) throw Error('Choose a cube to move.')
    if (this.held && this.held.object.color !== source.color) throw Error('Place the held cube first.')
    // A lifted cube can still hide another layer in the overhead image.
    const lifted = this.support.has(source.color) ? undefined : this.held?.object.color
    const pads = objects.filter((p) => !cube(p) && !cubeOver(p, objects, lifted))
    for (const pad of pads.sort((a, b) => distance(source, a) - distance(source, b))) {
      try {
        chooseArm(source, pad, this.held?.arm)
        return pad
      } catch {
        // A farther pad can still be reachable.
      }
    }
    throw Error('I can’t see an empty pad within reach. Try unstacking or moving a cube first.')
  }

  // A swap returns a cube to a location which no longer contains a visible
  // target. Its coordinates come from the original overhead observation.
  *relocate(d: Decision, target: Point): Frames {
    const source = d.targets[0]
    if (this.held || this.top) throw Error('Start with separate cubes and empty grippers.')
    if (!source || !cube(source) || d.objects.filter(cube).length !== 3)
      throw Error('I need to see all three cubes for a swap.')
    if (d.objects.some((o) => cube(o) && distance(o, target) < 0.065))
      throw Error('The swap destination is occupied.')
    yield* this.putAt(d, source, target)
  }

  private *putAt(d: Decision, source: ObjectPoint, target: Point): Frames {
    const w = this.world
    const profile = new Profile(d.hand)
    const level = this.level(source.color)
    const arm = chooseArm(source, target, this.held?.arm)
    yield* clearPath(w, arm, source, target)
    if (!this.held) yield* this.grasp(arm, source, profile, level)
    yield* this.release(arm, target, profile)
    placed(w, source, target)
  }

  private *park(p: Profile, duration = 1): Frames {
    yield* together(...sides.map((arm) => reach(this.world, arm, homeTCP(arm), p.open, duration, 'Park')))
  }

  private *liftPair(d: Decision, { pair, seconds }: Extract<Arrangement, { shape: 'pair' }>): Frames {
    const w = this.world,
      p = new Profile(d.hand)
    const cubes = d.objects.filter(cube).sort((a, b) => a.y - b.y)
    if (this.top || cubes.length !== 3) throw Error('I need a clear view of three separate cubes.')
    // The Panda hands overlap in adjacent lanes, even when the cubes do not.
    const outside = [cubes[0], cubes[2]]
    if (
      outside[0].y > -0.1 ||
      outside[1].y < 0.1 ||
      outside.some((c) => (pair && !pair.includes(c.color)) || !clear(c, cubes, c.color))
    )
      throw Error('Choose two separated outer cubes, one on each side of the table.')
    const jobs = outside.map((from, i) => ({ from, arm: chooseArm(from, undefined, sides[i]) }))
    if (sides.some((side) => tcp(w, side).z < 0.46)) yield* this.park(p)
    yield* together(...jobs.map(({ arm, from }) => this.grasp(arm, from, p)))
    yield* hold(w, seconds, 'Hold both cubes')
    if (outside.some((c) => w.body(c.color).z < 0.1)) throw Error('A cube slipped out of the gripper.')
    yield* together(...jobs.map(({ arm, from }) => this.release(arm, from, p)))
    for (const c of outside) placed(w, c, c)
  }

  /** Preserve the faster two-arm sort when its lanes are unobstructed. */
  needsRearrangement(d: Decision) {
    return (
      !!this.top ||
      pads.some((color, i) => {
        const pad = d.objects.find((p) => p.color === color)
        return (
          pad && d.objects.some((p) => cube(p) && p.color !== cubeColors[i] && distance(p, pad) < 0.09)
        )
      })
    )
  }

  async arrange(
    layout: Arrangement,
    initial: Decision,
    io: Pick<Output, 'play' | 'answer' | 'check'>,
    predict: (text: string) => Promise<Decision>,
  ) {
    if ('source' in layout) {
      const held = this.held?.object
      const [source, ref] = initial.targets
      if (!source || !cube(source) || (layout.source !== 'it' && source.color !== layout.source))
        throw Error('Name the cube to move or pick it up first.')
      if (layout.shape === 'relative' && ref?.color !== layout.reference)
        throw Error('Name a different visible cube or pad.')
      if (held && source.color !== held.color) throw Error('Place the held cube first.')
      if (this.top) throw Error('Unstack the cubes before placing them side by side.')
      const to = relativePosition(layout, source, initial.objects)
      await io.play(this.putAt(initial, source, to))
      return
    }
    if (this.held) throw Error('Place the held cube before rearranging the table.')
    if (layout.shape === 'pair') return io.play(this.liftPair(initial, layout))
    let scene = initial
    // Two removals, three placements and a temporary move can resolve any
    // three-block permutation. Bound retries if a detection keeps drifting.
    for (let i = 0; i <= 7; i++) {
      io.check?.()
      const covered = new Set(this.support.values())
      const visible = scene.objects.filter((p) => cube(p) && !covered.has(p.color))
      if (scene.skill !== 'sort' || scene.confidence < 0.5 || visible.length + covered.size !== 3)
        throw Error('I lost sight of a cube. Check that the top cubes are visible.')
      const job = nextPlacement(layout, visible, scene.objects, this.top)
      if (!job) {
        if (layout.shape === 'unstack') io.answer?.('All three cubes are separate.')
        if ('order' in layout)
          io.answer?.('I see ' + new Intl.ListFormat('en').format(layout.order) + ' from left to right.')
        return
      }
      if (i === 7) break
      const pick = await predict('pick up ' + job.from.color)
      const source = pick.targets[0]
      if (pick.skill !== 'pick' || pick.confidence < 0.5 || source?.color !== job.from.color)
        throw Error('I lost sight of the ' + job.from.color + ' cube.')
      // The destination and its clearance depend on the other detections too.
      const stable = scene.objects.every(
        (p) =>
          covered.has(p.color) || pick.objects.some((q) => q.color === p.color && distance(p, q) < 0.015),
      )
      if (!stable) throw Error('The table changed before the grasp. Check the cubes and pads.')
      await io.play(this.putAt(pick, source, job.to))
      scene = await predict('sort cubes')
    }
    throw Error('I couldn’t finish that arrangement. Check the cubes or reset the table.')
  }

  *run(d: Decision, text: string, holdSeconds?: number): Frames {
    const [a, b] = d.targets,
      w = this.world,
      p = new Profile(d.hand)
    const whichever = /\bleft\b/.test(text) ? 'left' : /\bright\b/.test(text) ? 'right' : undefined
    const active = whichever ? ([whichever] as Side[]) : sides
    if (d.skill === 'open' || d.skill === 'close') {
      if (this.held && d.skill === 'open' && active.includes(this.held.arm)) {
        const { arm, object } = this.held
        yield* this.release(arm, object, p, this.level(object.color))
        return
      }
      yield* together(
        ...active.map((arm) =>
          reach(
            w,
            arm,
            tcp(w, arm),
            d.skill === 'open' ? p.open : p.closed,
            0.36,
            d.skill === 'open' ? 'Open' : 'Close',
          ),
        ),
      )
      return
    }
    if (d.skill === 'place' || (this.held && (d.skill === 'stack' || d.skill === 'transfer'))) {
      if (!this.held) throw new Error('Pick up a cube before asking me to put it down.')
      const { arm, object } = this.held
      if (b && a?.color !== object.color)
        throw new Error('Place the held cube before moving another one.')
      const destination = b ?? a
      const target = destination && destination.color !== object.color ? destination : object
      const level =
        target.color === object.color
          ? this.level(object.color)
          : cube(target)
            ? this.level(target.color) + 1
            : 0
      if (
        d.objects.some(
          (o) =>
            cube(o) &&
            o.color !== object.color &&
            o.color !== target.color &&
            distance(o, target) < 0.063,
        )
      )
        throw new Error('That pad is occupied.')
      chooseArm(object, target, arm)
      yield* clearPath(w, arm, target)
      yield* this.release(arm, target, p, level)
      placed(w, object, target, level)
      return
    }
    if (this.held)
      throw new Error(
        'I’m holding the ' + this.held.object.color + ' cube. Tell me where to place it first.',
      )
    if (d.skill === 'home' || d.skill === 'stand') {
      yield* this.park(p)
      return
    }
    if (d.skill === 'sort') {
      const jobs = cubeColors
        .map((color, i) => ({
          from: d.objects.find((o) => o.color === color),
          to: d.objects.find((o) => o.color === pads[i]),
        }))
        .filter(({ from, to }) => !from || !to || distance(from, to) > 0.035)
      if (jobs.some(({ from, to }) => !from || !to))
        throw new Error('I need a clear view of all three cubes and pads.')
      const work = jobs.map(({ from, to }) => ({ from: from!, to: to! }))
      if (work.some((job) => d.objects.some((o) => cube(o) && distance(o, job.to) < 0.066)))
        throw new Error('One of the destination pads is blocked.')
      // The two outer lanes can run concurrently if their swept paths are disjoint.
      const hi = work.find((j) => j.from.y > 0.1 && j.to.y > 0.1 && chooseArm(j.from, j.to) === 'right')
      const lo = work.find((j) => j.from.y < -0.1 && j.to.y < -0.1 && chooseArm(j.from, j.to) === 'left')
      if (hi && lo) {
        yield* together(this.carry('left', lo.from, lo.to, p), this.carry('right', hi.from, hi.to, p))
        placed(w, lo.from, lo.to)
        placed(w, hi.from, hi.to)
      }
      for (const j of work) {
        if (hi && lo && (j === hi || j === lo)) continue
        const arm = chooseArm(j.from, j.to)
        yield* clearPath(w, arm, j.from, j.to)
        yield* this.carry(arm, j.from, j.to, p)
        placed(w, j.from, j.to)
      }
      return
    }
    if (d.skill === 'wave' && holdSeconds !== undefined) {
      const duration = trickDuration('armsUp', holdSeconds, 'arms')
      yield* together(
        ...sides.map((arm) =>
          reach(
            w,
            arm,
            { x: -0.17, y: arm === 'left' ? -0.23 : 0.23, z: 0.725 },
            p.open,
            0.85,
            'Raise hands',
            duration,
          ),
        ),
      )
      yield* this.park(p, 0.85)
      return
    }
    if (d.skill === 'salute') {
      yield* together(
        ...active.map((arm) =>
          reach(
            w,
            arm,
            { x: -0.13, y: arm === 'left' ? -0.19 : 0.19, z: 0.647 },
            p.closed,
            0.75,
            'Salute',
            0.62,
          ),
        ),
      )
      yield* together(...active.map((arm) => reach(w, arm, homeTCP(arm), p.open, 0.75, 'Park')))
      return
    }
    if (d.skill === 'wave' || d.skill === 'dance' || d.skill === 'look') {
      for (let j = 0; j < 4; j++) {
        yield* together(
          ...active.map((arm) => {
            const point = homeTCP(arm)
            point.y += (arm === 'left' ? -1 : 1) * (j % 2 === 0 ? 0.11 : -0.026)
            point.z -= j % 2 === 0 ? 0.04 : 0.105
            return reach(w, arm, point, j % 2 === 0 ? p.open : p.closed, 0.44, 'Wave', 0.04)
          }),
        )
      }
      yield* together(...active.map((arm) => reach(w, arm, homeTCP(arm), p.open, 0.54, 'Park')))
      return
    }
    if (!a) throw new Error('Name a visible cube or a pad.')
    const arm = chooseArm(a, b ?? undefined, whichever)
    if (d.skill === 'go' || d.skill === 'face') {
      yield* clearPath(w, arm, a)
      yield* reach(w, arm, { ...a, z: 0.14 }, p.open, 0.9, 'Point')
      return
    }
    if (!cube(a))
      throw new Error('The ' + a.color + ' target is a flat pad. Try a red, blue or green cube.')
    if (Array.from(this.support.values()).includes(a.color)) throw new Error('Move the top cube first.')
    if (d.skill === 'pick') {
      yield* clearPath(w, arm, a)
      yield* this.grasp(arm, a, p, this.level(a.color))
      return
    }
    if (!b || b.color === a.color)
      throw new Error('Choose a different destination, such as the purple pad.')
    if (Array.from(this.support.values()).includes(b.color)) throw new Error('Move the top cube first.')
    const stack = cube(b)
    const level = stack ? this.level(b.color) + 1 : 0
    if (!stack && d.objects.some((o) => cube(o) && distance(o, b) < 0.062))
      throw new Error('That pad is already occupied.')
    yield* clearPath(w, arm, a, b)
    yield* this.carry(arm, a, b, p, level, this.level(a.color))
    placed(w, a, b, level)
  }
}
