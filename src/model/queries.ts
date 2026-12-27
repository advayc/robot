import { colors, cube, halfSpan, SIZE, type Color, type Decision, type ObjectPoint } from './types'
import { distance, type World } from '../sim/physics'

export type Region = 'left' | 'right' | 'ahead' | 'behind'
type Question =
  | { type: 'separation'; a: Color; b: Color }
  | { type: 'region'; region: Region; a?: Color; b?: Color; nearest?: boolean }
  | { type: 'range'; a: Color; within: boolean }
  | { type: 'pads'; pad?: Color }
export type QueryRoutine = {
  kind: 'query'
  prompt: 'what do you see'
  skill: 'describe'
  question: Question
  label: string
}

const target =
  '(?:(?:the|that) )?(' + colors.join('|') + ')(?: (?:markers?|targets?|dots?|cubes?|blocks?|pads?))?'
const apart = new RegExp(
  '^(?:how far (?:apart are |is )|(?:what is |what\\x27s )?(?:the )?(?:distance|gap) (?:between |from )|measure (?:the )?(?:distance|gap) (?:between |from ))' +
    target +
    ' (?:and|from|to) ' +
    target +
    '(?: apart)?$',
)
const within = new RegExp(
  '^is ' +
    target +
    ' (within|less than|more than|over|under|closer than|farther than|further than) #(?: (?:away|of (?:you|me)|from (?:you|me)))?$',
)
const region =
  '(?:(?:(?:on|to) (?:the |my |your )?)?(left|right)(?: side)?(?: of)?|(ahead|in front|behind)(?: of)?)'
const relative = new RegExp('^is ' + target + ' ' + region + '(?: (?:you|me|' + target + '))?$')
const list = new RegExp(
  "^(?:what(?:'s| is| markers? (?:are|is))|which (?:markers?|targets?|dots?|ones?) (?:are|is)|what (?:can|do) you see|list (?:the )?markers) " +
    '(?:(?:the )?(closest|nearest) (?:marker|target|dot) )?' +
    region +
    '(?: (?:you|me))?$',
)
const occupied = new RegExp("^(?:what's|what is|which (?:cube|block) is) (?:sitting )?on " + target + '$')

/** Restrict geometry questions to known colors and the visible overhead frame.
 * These have no motion target. A single scene description supplies all points. */
export function sceneQuery(text: string, amount?: string): QueryRoutine | undefined {
  const ask = (question: Question, label: string): QueryRoutine => ({
    kind: 'query',
    prompt: 'what do you see',
    skill: 'describe',
    question,
    label,
  })
  const pair = text.match(apart)
  if (pair)
    return ask({ type: 'separation', a: pair[1] as Color, b: pair[2] as Color }, 'Measure distance')
  const where = text.match(relative)
  const which = text.match(list)
  const match = where ?? which
  if (match) {
    const direction = match[2] ?? match[3]
    const region = direction === 'in front' ? 'ahead' : (direction as Region)
    return ask(
      {
        type: 'region',
        region,
        a: where?.[1] as Color | undefined,
        b: where?.[4] as Color | undefined,
        nearest: !!which?.[1],
      },
      'Check direction',
    )
  }
  if (amount && !text.includes('#')) {
    const near = text.replace(amount, '#').match(within)
    if (near) {
      if (/(?:°|deg(?:ree)?s?|steps?|secs?|seconds?|\ds)$/.test(amount))
        throw Error('Use a distance, for example “Is red within 20 cm?”')
      return ask(
        {
          type: 'range',
          a: near[1] as Color,
          within: !/^(?:more than|over|farther than|further than)$/.test(near[2]),
        },
        'Check distance',
      )
    }
  }
  if (
    /^(?:which|what) (?:pads|targets|spots) are (?:still )?(?:free|empty|open|available|clear)$/.test(
      text,
    )
  )
    return ask({ type: 'pads' }, 'Find empty pads')
  const pad = text.match(occupied)
  if (pad) return ask({ type: 'pads', pad: pad[1] as Color }, 'Check pad')
}

const cm = (d: number) => +(100 * d).toFixed(1) + ' cm'
const format = new Intl.ListFormat('en')
type Response = { answer: string; target?: Color; yes?: boolean }

export function cubeOver(pad: ObjectPoint, objects: ObjectPoint[], held?: Color) {
  return objects.find((o) => cube(o) && o.color !== held && distance(o, pad) < 0.063)
}

export function queryScene(
  w: World,
  d: Decision,
  query: Question,
  threshold?: number,
  held?: Color,
): Response {
  if (d.skill !== 'describe' || d.confidence < 0.5)
    throw Error('I couldn’t read the scene. Please try again.')
  const objects = d.objects
  const point = (name: Color) => {
    const p = objects.find((o) => o.color === name)
    if (!p) throw Error('I can’t see the ' + name + ' target from above.')
    return p
  }
  const yesNo = (yes: boolean) => (yes ? 'Yes. ' : 'No. ')
  if (query.type === 'pads') {
    if (w.kind !== 'arms') throw Error('Choose the twin arms to ask about pads.')
    const on = (pad: ObjectPoint) => cubeOver(pad, objects, held)
    if (query.pad) {
      const pad = point(query.pad)
      if (cube(pad)) throw Error('Ask about the yellow, purple or orange pad.')
      const top = on(pad)
      const answer = top
        ? 'I see the ' + top.color + ' cube over the ' + pad.color + ' pad.'
        : 'The ' + pad.color + ' pad looks empty.'
      return { answer, target: top?.color ?? pad.color }
    }
    const free = objects.filter((o) => !cube(o) && !on(o)).map((p) => p.color)
    return {
      answer: free.length
        ? 'The ' + format.format(free) + (free.length === 1 ? ' pad looks empty.' : ' pads look empty.')
        : 'I can’t see any free pads.',
      target: free.length === 1 ? free[0] : undefined,
    }
  }
  if (query.type === 'separation') {
    if (query.a === query.b) throw Error('Name two different colors to measure the gap.')
    const a = point(query.a),
      b = point(query.b)
    return {
      answer:
        'The ' + a.color + ' and ' + b.color + ' centers are about ' + cm(distance(a, b)) + ' apart.',
    }
  }
  if (query.type === 'range') {
    const a = point(query.a)
    const range = distance(a, w.pose)
    const yes = query.within ? range <= threshold! : range > threshold!
    return {
      yes,
      target: a.color,
      answer:
        yesNo(yes) +
        'The ' +
        a.color +
        ' target is about ' +
        cm(range) +
        (w.kind === 'arms' ? ' from the table center.' : ' away.'),
    }
  }
  const { pose } = w
  const origin = query.b ? point(query.b) : pose
  const side = query.region
  const sign = side === 'right' || side === 'behind' ? -1 : 1
  const matches = (p: ObjectPoint) => {
    const dx = p.x - origin.x,
      dy = p.y - origin.y
    const x = dx * Math.cos(pose.yaw) + dy * Math.sin(pose.yaw)
    const y = dy * Math.cos(pose.yaw) - dx * Math.sin(pose.yaw)
    const projection = side === 'ahead' || side === 'behind' ? x : w.kind === 'arms' ? -y : y
    // A subpixel offset is not strong evidence of a direction.
    return sign * projection > halfSpan[w.kind] / SIZE
  }
  const relativeTo = query.b
    ? 'the ' + query.b + ' target'
    : w.kind === 'arms'
      ? 'the table center'
      : 'me'
  const phrase =
    side === 'behind' ? 'behind ' : side === 'ahead' ? 'in front of ' : 'to the ' + side + ' of '
  const place = phrase + relativeTo
  if (query.a) {
    if (query.a === query.b) throw Error('Choose two different colors to compare.')
    const yes = matches(point(query.a))
    return {
      yes,
      target: query.a,
      answer: yesNo(yes) + 'The ' + query.a + ' target ' + (yes ? 'is ' : 'isn’t ') + place + '.',
    }
  }
  const candidates = objects.filter(matches).sort((a, b) => distance(pose, a) - distance(pose, b))
  const names = (query.nearest ? candidates.slice(0, 1) : candidates).map((o) => o.color)
  if (!names.length) return { answer: 'I can’t see any targets ' + place + '.' }
  return {
    target: names[0],
    answer: query.nearest
      ? 'The nearest target ' + place + ' is ' + names[0] + '.'
      : 'I see ' + format.format(names) + ' ' + place + (names.length > 1 ? ', nearest first.' : '.'),
  }
}
