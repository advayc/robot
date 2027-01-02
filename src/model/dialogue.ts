import type { Color, Decision, ObjectPoint } from './types'
import { distance, direction, wrap, type World } from '../sim/physics'
import { cube, cubeColors } from './types'
import { comparison, predicate, selected, spatial } from './spatial'

const questions =
  /^(?:(?:please|robot|hey)\s+)*(?:what(?:'s|’s)?|which|where(?:'s|’s)?|who|why|how|when|is|do you (?:see|know)|can you (?:see|spot)|are|tell me|describe|list|report|count|show me where)\b/i
export const isQuestion = (text: string) => questions.test(text)
const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

export function contextualize(
  text: string,
  object?: Color,
  destination?: Color,
  other?: Color,
  held?: Color,
) {
  const refer = (color?: Color) => {
    if (!color) throw new Error('Which target do you mean? Name a color first.')
    return color
  }
  // A shift or midpoint placement ends with empty jaws. A subsequent
  // placement can still retrieve that cube from its newly observed position.
  if (held && !isQuestion(text)) object = held
  else if (object && cubeColors.includes(object))
    text = text.replace(
      /^(?:place|put) it (?:on|onto) (?=(?:the )?(?:red|blue|green|yellow|purple|orange)\b)/,
      'move it to ',
    )
  return text
    .replace(/^show me (.+) by pointing (?:at|to) it$/, 'point at $1')
    .replace(/\b(?:the )?other (?:one|1|marker|target|cube|block|dot)\b/g, () => {
      if (!other) throw Error('Compare two colors first, or name the one you mean.')
      return other
    })
    .replace(
      /^is (?:it|that)(?= (?:within|more|less|under|over|closer|farther|further|behind|ahead|in front|left|right|on|to|visible|the (?:closest|nearest|farthest|furthest))\b)/,
      () => 'is ' + refer(object),
    )
    .replace(/\bmove it to\b/g, () => 'move ' + refer(object) + ' to')
    .replace(
      /\b(?:where's|where is|how far is) (?:it|that)(?=$| from (?:you|me)$)/g,
      () => 'where is ' + refer(object),
    )
    .replace(/\bthat one on (?:your|the) (left|right)\b/g, 'the $1most marker')
    .replace(/\b(?:that|the same) (?:1|one|marker|target|cube|block|spot)\b/g, () => refer(object))
    .replace(/\bpick (?:it|that (?:cube|one|block)) up\b/g, () => 'pick up ' + refer(object))
    .replace(
      /\b(go|head|walk|move|run|travel|trot|return) (?:over |back )?there\b/g,
      (_, verb) => verb + ' to ' + refer(destination ?? object),
    )
    .replace(
      /\b(to|toward|towards|face|around|near|at|approach|chase|visit|follow|track|watch|reach|circle|orbit|from|stack|grab|lift|pick up|see|visible from|how close is|how far away is) (?:it|that (?:marker|one|cube|block))\b/g,
      (_, verb) => verb + ' ' + refer(object),
    )
}

export function describe(w: World, d: Decision, text: string) {
  const arms = w.kind === 'arms'
  const what = (item: ObjectPoint) =>
    item.color + (arms && cube(item) ? ' cube' : arms ? ' pad' : ' marker')
  if (d.skill === 'describe') {
    const filter =
      arms && /cubes?|blocks?/.test(text)
        ? cube
        : arms && /pads?|markers?/.test(text)
          ? (p: ObjectPoint) => !cube(p)
          : () => true
    const objects = d.objects.filter(filter)
    if (!objects.length) return 'I can’t see those targets from above.'
    const named = list.format(objects.map(what))
    return (
      'I see ' +
      named +
      ' from above. That’s ' +
      objects.length +
      (objects.length === 1 ? ' object.' : ' objects.')
    )
  }
  if (comparison(d) && (!d.targets[0] || !d.targets[1]))
    return 'I need to see both targets to compare them.'
  if (d.targets[0] && d.targets[1] && spatial(d.references[1]) && /^is /.test(text)) {
    const result = predicate(d, w, text)
    return (result.yes ? 'Yes. ' : 'No. ') + result.answer
  }
  const point = selected(d, w)
  if (!point) {
    if (d.references[0]) return 'I can’t see ' + d.references[0] + ' in this scene.'
    throw new Error('Name a color, or ask for the closest or farthest target.')
  }
  const p = w.pose
  const vector = (wrap(direction(p, point) - p.yaw) * 180) / Math.PI
  const range = distance(p, point)
  const cm = (v: number) => +(v * 100).toFixed(1) + ' cm'
  const qualifier = comparison(d)
    ? (/^is /.test(text) ? (point === d.targets[0] ? 'Yes. ' : 'No. ') : '') +
      'The ' +
      what(point) +
      ' is ' +
      d.order +
      '. '
    : ''
  const base = qualifier + (qualifier ? 'It' : 'The ' + what(point))
  if (arms)
    return base + ' is at X ' + cm(point.x) + ', Y ' + cm(point.y) + ' from the center of the table.'
  if (range < 0.02) return base + ' is under me.'
  const bearing =
    Math.abs(vector) < 5
      ? 'straight ahead'
      : Math.abs(vector) > 175
        ? 'directly behind me'
        : Math.round(Math.abs(vector)) + '° to my ' + (vector > 0 ? 'left' : 'right')
  return base + ' is ' + cm(range) + ' away, ' + bearing + '.'
}

/** These answers come from the active controller. They need no camera inference. */
export function info(command: string, w: World, held?: Color, recovery?: string) {
  if (
    /^(?:help|what can you do|what can i (?:ask|say)|what (?:commands|tricks|skills) do you know)$/.test(
      command,
    )
  ) {
    const general = ' I can also answer questions about the scene.'
    switch (w.kind) {
      case 'quad':
        return (
          'I can follow a marker, zigzag, trace a figure eight and balance on three legs.' +
          (w.m.nu === 6
            ? ' I can wag my tail while walking too.'
            : ' Switch to six servos to try a tail wag.') +
          general
        )
      case 'spot':
        return 'I can trot diagonally, trace a circle, inspect a target and hold a paw up.' + general
      case 'biped':
        return 'I can walk and wave together, zigzag, shadowbox and visit the markers.' + general
      case 'arms':
        return (
          'I can lift two outer cubes together, shift a cube by a measured distance or place it between two targets.' +
          general
        )
    }
  }
  if (
    /^(?:what (?:are you holding|is in your (?:hand|gripper))|are you holding (?:anything|a cube))$/.test(
      command,
    )
  ) {
    if (w.kind !== 'arms') return 'I don’t have a gripper. The twin arms can pick up cubes.'
    if (recovery) return recovery
    return held ? 'I’m holding the ' + held + ' cube.' : 'Both grippers are empty.'
  }
  if (
    /^(?:where are you(?: now)?|what(?:'s| is) your (?:position|heading)|which way are you facing|how far (?:are you )?from home)$/.test(
      command,
    )
  ) {
    if (w.kind === 'arms') return 'Both arms are fixed to the table. Ask me about a cube or pad.'
    const { x, y, yaw } = w.pose
    return (
      'I’m ' +
      +(Math.hypot(x, y) * 100).toFixed(1) +
      ' cm from home, facing ' +
      Math.round((yaw * 180) / Math.PI) +
      '° from my starting direction.'
    )
  }
}

/** Refuse clear conflicts instead of executing the closest supported action.
 * An unsupported verb with a familiar color can still have a high neural score. */
export function validateIntent(command: string, d: Decision) {
  if (
    /\b(?:fly|jump|hop|leap|flip|backflip|roll over|climb|kick|dig|fetch|bite|bark|howl|sing|throw|toss|glue|paint|slice|cut|break|smash|push|pull|drag)\b/.test(
      command,
    ) &&
    !/\b(?:push[ -]?ups?|throw a punch|as i drag)\b/.test(command)
  )
    throw Error('I can’t perform that action here. Try one of the examples for this robot.')
  if (
    /\b(?:closest|nearest|leftmost|rightmost|farthest|furthest) (?!(?:(?:marker|cube|block|pad|spot|disc|box|circle|target|object|dot|point|ring|goal|beacon|tile)s?|one|to|from|of|is|can|you|me|away|visible|colou?red|colou?r|(?:the )?(?:red|green|blue|yellow|orange|purple))\b)[a-z]/.test(
      command,
    )
  )
    throw Error('Choose one of the colored markers, cubes or pads in this scene.')
  if (/\b(?:black|white|brown|silver|pink|cyan|teal|gray|grey|magenta)\b/.test(command))
    throw Error('I can recognize red, green, blue, yellow, orange and purple. Try one of those colors.')
  if (d.skill === 'go' && /\b(?:left of|right of|behind|in front of|beside|next to)\b/.test(command))
    throw Error('Use a marker and a distance, for example “stand 15 cm from red”.')
  if (/\bor\b/.test(command) && !comparison(d))
    throw Error('Name a single target or ask me to choose the nearer or farther one.')
  const named = command.match(/\b(?:red|blue|green|yellow|purple|orange)\b/g)
  if (named && named.some((name) => !d.references.includes(name)))
    throw Error('I couldn’t identify each requested color. Name the targets in separate steps.')
  const spatialTerms = command.match(/\b(?:closest|nearest|farthest|furthest|leftmost|rightmost)\b/g)
  if (
    spatialTerms?.some(
      (term) =>
        !d.references.includes(term === 'closest' ? 'nearest' : term === 'furthest' ? 'farthest' : term),
    )
  )
    throw Error('I couldn’t identify the requested position. Try “go to the marker closest to red”.')
  if (
    named?.length === 2 &&
    ['stack', 'transfer', 'patrol'].includes(d.skill) &&
    /^(?:move|put|place|carry|stack|transfer|take|patrol|visit|pick up) /.test(command) &&
    named.some((name, i) => name !== d.references[i])
  )
    throw Error('I couldn’t identify the order of those targets. Please name the starting color first.')
}
