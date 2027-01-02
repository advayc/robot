import { colors, cubeColors, type Color } from './types'
import { meters, type Measurement } from './units'

type Direction = 'left' | 'right' | 'front' | 'behind'
export type Placement = { source: Color | 'it' } & (
  | { shape: 'relative'; reference: Color; relation: Direction | 'beside'; offset: number }
  | { shape: 'shift'; relation: Direction; offset: number }
  | { shape: 'midpoint'; a: Color; b: Color }
)
export type Layout =
  { shape: 'sort' | 'unstack' } | { shape: 'row' | 'triangle' | 'diagonal'; order: Color[] }
export type Arrangement = Layout | Placement | { shape: 'pair'; pair?: Color[]; seconds: number }

const color = '(?:' + colors.join('|') + ')'
const item = '(?:the )?' + color + '(?: (?:cubes?|blocks?|box(?:es)?))?'
const all = '(?:(?:all )?(?:the )?(?:3 )?(?:blocks|cubes|boxes)|(?:all (?:3 )?(?:of )?)?them(?: all)?)'
const selector = '(?:' + all + '|' + item + '(?:(?: and | )' + item + '){2})'
const figure = '(?:a |an )?(?:(?:(?:straight|diagonal) )?(?:row|line)|(?:equilateral )?triangle|diagonal)'
const construction = '(?:make|form|build) ' + figure + ' (?:with|from|of|out of|using)'
const list = new RegExp(
  '\\b((?:line up|line|arrange|lay out|put|place|set|' +
    construction +
    ') )(' +
    item +
    '(?:(?:, ?| )(?:(?:then|and) )?' +
    item +
    '){2,})\\b',
  'g',
)

/** Keep a comma inside a requested color order separate from a pause between tasks. */
export function protectArrangementLists(text: string) {
  return text.replace(
    list,
    (_, prefix, items: string) => prefix + items.replace(/,? (?:then|and) |,\s*/g, ' '),
  )
}

const direction = '(?:from )?(?:left to right|right to left)'
const order = '(?: (?:' + direction + '|in (?:that|this) order))?$'
const line = new RegExp(
  '^(?:line up ' + selector + '|line ' + selector + ' up)(?: on (?:the )?pads)?' + order,
)
const shape = new RegExp(
  '^(?:arrange|place|put|set|lay out|line up) ' +
    selector +
    ' (?:(?:' +
    direction +
    ')$|(?:(?:in|into|as|in the shape of|to form) ' +
    figure +
    '|side by side)' +
    order +
    ')',
)
const make = new RegExp('^' + construction + ' ' + selector + order)
const ordinary = new RegExp(
  '^arrange ' +
    all +
    '(?: (?:vertically|with both hands|by colou?r|using both arms|onto the pads|with your 2 arms))?$',
)
const place = '^(?:put|move|place|set|drop|position|carry|shift) (?:the )?'
const moving = place + '(' + color + '|it)(?: (?:block|cube|box|1|one))? '
const anchor = '(?:the )?(' + color + ')(?: (cube|block|box|pad|marker|1|one)s?)?'
const between = new RegExp(
  moving + '(?:(?:halfway|midway|exactly) )?between ' + anchor + ' and ' + anchor + '$',
)
const axis = '(?:to (?:the )?)?(left|right|forwards?|ahead|back(?:wards?)?)'
const shift = new RegExp(moving + '(?:# ' + axis + '|' + axis + ' (?:by )?#)$')
const together = new RegExp(
  '^(?:lift|raise|pick up) (?:(?:both |the (?:2 )?)?outer (?:cubes|blocks)|' +
    anchor +
    ' and ' +
    anchor +
    ')(?: (?:together|at the same time|simultaneously))?(?: for #)?$',
)
const vacant = new RegExp(
  moving + '(?:to|on|onto) (?:(?:an?|the|any) )?(?:nearest |closest )?(?:empty|free|open|available) pad$',
)
const position = new RegExp(
  moving +
    '(?:# )?(?:(?:just|directly|immediately) )?(?:(?:to|on) (?:the )?)?' +
    '(?:(left|right)(?: side)? of|in (front) of|(behind)|next to|beside|alongside) ' +
    anchor +
    '$',
)
const incomplete = new RegExp(
  place +
    '(?:it|\\w+ (?:cube|block|box|pad|marker)|' +
    color +
    ')\\b.*(?:#|\\b(?:left of|right of|beside|next to|alongside|in front of|behind|between)\\b)',
)
const incompleteMove = new RegExp(moving + '(?:[\\d?]|' + axis + '\\b)')
const putBack = new RegExp(moving + 'back(?: (?:to|on|onto) .+)?$')

function cubeName(name: string) {
  if (!cubeColors.includes(name as Color)) throw Error('Choose a red, green or blue cube to move.')
  return name as Color
}

function referenceName(name: string, type?: string) {
  const c = name as Color
  if (
    type &&
    !['1', 'one'].includes(type) &&
    cubeColors.includes(c) !== /^(?:cube|block|box)$/.test(type)
  )
    throw Error('The cubes are red, green and blue. The pads are yellow, purple and orange.')
  return c
}

export function arrangement(
  text: string,
  amount?: Measurement,
):
  | { kind: 'freePad'; prompt: string; skill: 'pick'; label: string }
  | {
      kind: 'arrange'
      prompt: string
      skill: 'sort' | 'transfer' | 'pick'
      layout: Arrangement
      label: string
    }
  | undefined {
  const group = (layout: Arrangement, label: string) =>
    ({ kind: 'arrange', skill: 'sort', prompt: 'sort cubes', layout, label }) as const
  const lift = text.match(together)
  if (lift) {
    const pair = lift[1]
      ? [cubeName(referenceName(lift[1], lift[2])), cubeName(referenceName(lift[3], lift[4]))]
      : undefined
    if (pair && pair[0] === pair[1]) throw Error('Choose two different cubes to lift.')
    const seconds = amount?.measure ?? 1.5
    if ((amount && !/^(?:s|seconds?|secs?)$/.test(amount.unit)) || seconds < 0.65 || seconds > 12)
      throw Error('Hold the two cubes for 0.65 to 12 seconds.')
    return group({ shape: 'pair', pair, seconds }, 'Lift and return two cubes')
  }
  if (/^(?:lift|raise|pick up) .*\b(?:together|simultaneously|at the same time|outer)\b/.test(text))
    throw Error('Try “lift the outer cubes together for two seconds”.')

  const free = text.match(vacant),
    middle = text.match(between),
    move = text.match(shift),
    relative = text.match(position)
  const match = free ?? middle ?? move ?? relative
  if (match) {
    const source = match[1] === 'it' ? 'it' : cubeName(match[1])
    const prompt = 'pick up ' + source
    if (free) return { kind: 'freePad', prompt, skill: 'pick', label: 'Find an empty pad' }
    const placeAt = (layout: Placement, label: string) =>
      ({ kind: 'arrange', prompt, skill: 'pick', layout, label }) as const
    if (middle) {
      const a = referenceName(middle[2], middle[3]),
        b = referenceName(middle[4], middle[5])
      if (a === b || source === a || source === b)
        throw Error('Choose a cube and two different reference points.')
      return placeAt({ shape: 'midpoint', source, a, b }, 'Place at midpoint')
    }
    const offset = amount ? meters(amount.measure, amount.unit) : 0.1
    if (offset < 0.02 || offset > 0.3) throw Error('Move a cube between 2 and 30 cm at a time.')
    if (move) {
      const axis = move[2] ?? move[3]
      const relation =
        axis === 'left' || axis === 'right' ? axis : axis.startsWith('back') ? 'behind' : 'front'
      return placeAt({ shape: 'shift', source, relation, offset }, 'Shift cube')
    }
    const reference = referenceName(match[5], match[6])
    if (source === reference) throw Error('Name a different cube or pad to place it beside.')
    const relation =
      (match[2] as 'left' | 'right') || (match[3] ? 'front' : match[4] ? 'behind' : 'beside')
    return {
      kind: 'arrange',
      prompt: 'move ' + source + ' to ' + reference,
      skill: 'transfer',
      layout: { shape: 'relative', source, reference, relation, offset },
      label: 'Position cube',
    }
  }
  if (!text.startsWith('shift ') && putBack.test(text)) return
  if (/^shift\b/.test(text) || incompleteMove.test(text))
    throw Error('Name a cube, distance and direction, for example “move green forward 10 cm”.')
  if (
    /^(?:unstack|take apart|dismantle)(?: (?:all )?(?:the )?(?:3 )?(?:blocks|cubes|boxes|tower|stack|them))?$/.test(
      text,
    ) ||
    /^take (?:the (?:tower|stack)|it|them) apart$/.test(text)
  )
    return group({ shape: 'unstack' }, 'Unstack cubes')
  if (line.test(text) || shape.test(text) || make.test(text)) {
    const order = (text.match(new RegExp('\\b' + color + '\\b', 'g')) as Color[] | null) ?? [
      ...cubeColors,
    ]
    if (new Set(order).size !== 3 || order.some((c) => !cubeColors.includes(c)))
      throw Error('Name each cube once, for example “line up blue, red and green”.')
    if (text.includes('right to left')) order.reverse()
    if (text.includes('diagonal')) return group({ shape: 'diagonal', order }, 'Line up diagonally')
    return text.includes('triangle')
      ? group({ shape: 'triangle', order }, 'Make a triangle')
      : group({ shape: 'row', order }, 'Line up cubes')
  }
  // Keep existing face, sort and tower instructions on the language model.
  if (/^line up with\b/.test(text) || ordinary.test(text)) return
  if (
    /^(?:line up|arrange|unstack|dismantle|take apart)\b/.test(text) ||
    /^(?:put|place|set|lay out|line)\b.*\b(?:row|line|triangle|side by side)\b/.test(text)
  )
    throw Error('Try “line up blue, red and green” or “arrange the cubes in a triangle”.')
  if (incomplete.test(text))
    throw Error('Name a cube and a reference, for example “put red to the left of blue”.')
}
