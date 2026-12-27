import { colors, cubeColors, type Color } from './types'

export type Arrangement =
  | { shape: 'sort' | 'unstack' }
  | { shape: 'row' | 'triangle'; order: Color[] }
  | {
      shape: 'relative'
      source: Color | 'it'
      reference: Color
      relation: 'left' | 'right' | 'front' | 'behind' | 'beside'
    }

const color = '(?:' + colors.join('|') + ')'
const item = '(?:the )?' + color + '(?: (?:cubes?|blocks?|box(?:es)?))?'
const all = '(?:(?:all )?(?:the )?(?:3 )?(?:blocks|cubes|boxes)|(?:all (?:3 )?(?:of )?)?them(?: all)?)'
const selector = '(?:' + all + '|' + item + '(?:(?: and | )' + item + '){2})'
const figure = '(?:a |an )?(?:(?:straight )?(?:row|line)|(?:equilateral )?triangle)'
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
const place = '^(?:put|move|place|set|drop|position|carry) (?:the )?'
const vacant = new RegExp(
  place +
    '(' +
    color +
    '|it)(?: (?:cube|block|box|one))? (?:to|on|onto) (?:(?:an?|the|any) )?(?:nearest |closest )?(?:empty|free|open|available) pad$',
)
const position = new RegExp(
  place +
    '(' +
    color +
    '|it)(?: (?:block|cube|box|1|one))? ' +
    '(?:(?:just|directly|immediately) )?(?:(?:to|on) (?:the )?)?' +
    '(?:(left|right)(?: side)? of|in (front) of|(behind)|next to|beside|alongside) (?:the )?(' +
    color +
    ')(?: (cube|block|box|pad|marker|1|one))?$',
)
const incomplete = new RegExp(
  place +
    '(?:it|\\w+ (?:cube|block|box|pad|marker)|' +
    color +
    ')\\b.*\\b(?:left of|right of|beside|next to|alongside|in front of|behind)\\b',
)

export function arrangement(
  text: string,
):
  | { kind: 'freePad'; prompt: string; skill: 'pick'; label: string }
  | { kind: 'arrange'; prompt: string; skill: 'sort' | 'transfer'; layout: Arrangement; label: string }
  | undefined {
  const free = text.match(vacant)
  if (free) {
    if (free[1] !== 'it' && !cubeColors.includes(free[1] as Color))
      throw Error('Choose a red, green or blue cube to move.')
    return { kind: 'freePad', prompt: 'pick up ' + free[1], skill: 'pick', label: 'Find an empty pad' }
  }
  const match = text.match(position)
  if (match) {
    const source = match[1] as Color | 'it'
    const reference = match[5] as Color
    if (source !== 'it' && !cubeColors.includes(source))
      throw Error('Move a red, green or blue cube. The pads stay on the table.')
    if (source === reference) throw Error('Name a different cube or pad to place it beside.')
    if (
      match[6] &&
      !['1', 'one'].includes(match[6]) &&
      cubeColors.includes(reference) !== /^(?:cube|block|box)$/.test(match[6])
    )
      throw Error('The cubes are red, green and blue. The pads are yellow, purple and orange.')
    const relation =
      (match[2] as 'left' | 'right') || (match[3] ? 'front' : match[4] ? 'behind' : 'beside')
    return {
      kind: 'arrange',
      prompt: 'move ' + source + ' to ' + reference,
      skill: 'transfer',
      layout: { shape: 'relative', source, reference, relation },
      label: 'Position cube',
    }
  }
  const group = (layout: Arrangement, label: string) =>
    ({ kind: 'arrange', skill: 'sort', prompt: 'sort cubes', layout, label }) as const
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
