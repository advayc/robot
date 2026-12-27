import { colors, cubeColors, type Skill } from './types'
import type { Robot } from '../sim/physics'
import { arrangement } from './arrange'
import { tour, type Tour } from './route'
import { tracking } from './tracking'
import { sceneQuery, type QueryRoutine } from './queries'
import { checkTrick, trick, type TrickRoutine } from './tricks'

// Only explicit constructions add behavior to an existing model skill.
// Keep the expected skill so a bad prediction cannot repurpose a routine.
export const labels = {
  waveWalk: 'Walk and wave',
  highFive: 'High five',
  square: 'Trace a square',
  triangle: 'Trace a triangle',
  inspect: 'Inspect marker',
  swap: 'Swap cubes',
  wag: 'Wag tail',
}
export type Routine =
  | { kind: keyof typeof labels; prompt: string; skill: Skill }
  | NonNullable<ReturnType<typeof arrangement>>
  | NonNullable<ReturnType<typeof tracking>>
  | TrickRoutine
  | QueryRoutine
  | Tour

export function checkRoutine(task: Routine, robot: Robot, servos?: number) {
  const { kind } = task
  if (kind === 'query') {
    if (task.question.type === 'pads' && robot !== 'arms')
      throw Error('Choose the twin arms to ask about pads.')
  } else if (kind === 'tour') {
    if (robot === 'arms') throw Error('Choose a walking robot to visit markers.')
    if (robot === 'biped' && task.greeting === 'bow')
      throw Error('Choose Quadruped or Spot to bow at each marker.')
    if (robot !== 'biped' && task.greeting === 'salute')
      throw Error('Choose the biped to salute at each marker.')
  } else if (kind === 'trick') checkTrick(task.trick, robot, servos)
  else if (kind === 'arrange' || kind === 'freePad') {
    if (robot !== 'arms') throw Error('Choose the twin arms to arrange cubes.')
  } else if (kind === 'swap') {
    if (robot !== 'arms') throw Error('Choose the twin arms to swap cubes.')
  } else if (kind === 'highFive' || kind === 'waveWalk') {
    if (robot !== 'biped') throw Error('This motion needs the biped’s free arms.')
  } else if (kind === 'wag') {
    if (robot !== 'quad' || (servos !== undefined && servos !== 6))
      throw Error('Tail motion needs the six-servo quadruped.')
  } else if (robot === 'arms') throw Error('Choose a walking robot for this motion.')
}

const color = '(?:' + colors.join('|') + ')'
const cube = '(?:the )?(' + cubeColors.join('|') + ')(?: (?:block|cube|box))?'
const swap = new RegExp(
  '^(?:swap|switch|trade|exchange)(?: (?:the )?(?:places|positions) of)? ' +
    cube +
    ' (?:with|and|for) ' +
    cube +
    '(?: (?:blocks|cubes|boxes|around|over))?$',
)
const tower = new RegExp(
  '\\b(?:make|build) (?:a |the )?tower (?:with )?' +
    cube +
    ' (?:on (?:the )?bottom|at (?:the )?base),? ' +
    cube +
    ' in (?:the )?middle,? (?:and )?' +
    cube +
    ' on top\\b',
  'g',
)
const stack = new RegExp(
  '\\bstack ' + cube + ' on(?: top of)? ' + cube + ' on(?: top of)? ' + cube + '\\b',
  'g',
)
const marker = '(?:the )?' + color + '(?: (?:marker|target|pad|cube|block))?'
const visit = new RegExp(
  '\\b(visit|inspect|check out|point at) (' +
    marker +
    '(?:(?:, ?(?:and )?| and | then )' +
    marker +
    ')+)(?: in (?:that|this) order)?\\b',
  'g',
)
const targets = new RegExp('\\b' + color + '\\b', 'g')

export function expandLists(text: string) {
  const layers = (base: string, middle: string, top: string) => {
    if (new Set([base, middle, top]).size !== 3) throw Error('Use three different cubes for a tower.')
    return 'stack ' + middle + ' on ' + base + ' then stack ' + top + ' on ' + middle
  }
  return text
    .replace(tower, (_, base, middle, top) => layers(base, middle, top))
    .replace(stack, (_, top, middle, base) => layers(base, middle, top))
    .replace(visit, (_, verb, items: string) =>
      items
        .match(targets)!
        .map((item) => verb + ' ' + item)
        .join(' then '),
    )
}

const target =
  '(?:the )?(' +
  color +
  '|nearest|closest|farthest|furthest|leftmost|rightmost|it)(?: (?:one|marker|target|spot))?'
const inspect = new RegExp(
  '^(?:inspect|check(?: out)?|examine|investigate|scan|sniff(?: out)?|take a (?:closer )?look at) ' +
    target +
    '(?: from #(?: away)?)?$',
)
const approach = new RegExp('^(?:go|walk|head|move) (?:to|towards?) ' + target + '$')
const destination = (name: string) => 'go to ' + name + (name === 'it' ? '' : ' marker')
const shape =
  /^(?:walk|trace|draw|trot|pace|make|do) (?:(?:in|around) )?(?:a |the )?(?:(?:small|little|large|big|#) )?(square|triangle)(?: (?:path|pattern))?(?: (?:with )?(?:sides? (?:of )?)?#(?: (?:on each side|per side|sides?))?)?$/
const wave =
  /^(?:you )?wav(?:e|ing)(?: (?:with )?(?:(?:your|the) )?(?:both|left|right)? ?(?:arms?|hands?))?$/
const walk =
  /^(?:take|walk|move|step|go|march|#)(?: (?:forward|forwards|straight|ahead|back|backwards?|up|for|#))*$/
const highFive =
  /^(?:(?:give|show)(?: me| us)? (?:a )?|do (?:a )?)?(?:(?:left|right)[ -]hand(?:ed)? )?high 5(?: me)?(?: with (?:(?:the|your) )?(?:left|right|both) (?:hands?|arms?))?$/

export function routine(text: string, amount?: string): Routine | undefined {
  const special =
    tour(text) ??
    sceneQuery(text, amount) ??
    arrangement(text) ??
    tracking(text, amount) ??
    trick(text, amount)
  if (special) return special
  const pair = text.match(swap)
  if (pair) {
    if (pair[1] === pair[2]) throw Error('Choose two different cubes to swap.')
    return { kind: 'swap', prompt: 'move ' + pair[1] + ' to ' + pair[2], skill: 'transfer' }
  }
  // Only a quantity recognized by the unit parser may occupy a # slot.
  const form = amount && !text.includes('#') ? text.replace(amount, '#') : text.replaceAll('#', '?')
  const scan = form.match(inspect)
  if (scan) return { kind: 'inspect', prompt: destination(scan[1]), skill: 'go' }
  const polygon = form
    .replace(/ (?:to the )?(?:left|right|(?:counter[ -]?|anti[ -]?)?clockwise)\b/, '')
    .match(shape)
  if (polygon)
    return {
      kind: polygon[1] === 'square' ? 'square' : 'triangle',
      prompt: 'walk forward',
      skill: 'forward',
    }
  const parts = form.split(' while ')
  if (parts.length === 2) {
    const [travel, greeting] = wave.test(parts[0])
      ? [parts[1].replace(/^walking\b/, 'walk'), parts[0]]
      : parts
    if (wave.test(greeting)) {
      const to = travel.match(approach)
      if (to) return { kind: 'waveWalk', prompt: destination(to[1]), skill: 'go' }
      if (walk.test(travel)) {
        const back = /\bback(?:wards?)?\b/.test(travel)
        if (back && /\b(?:forwards?|ahead)\b/.test(travel))
          throw Error('Choose forward or backward per step.')
        return {
          kind: 'waveWalk',
          prompt: back ? 'walk backwards' : 'walk forward',
          skill: back ? 'back' : 'forward',
        }
      }
    }
  }
  const gesture = form.replace(/ for #$/, '')
  if (highFive.test(gesture)) return { kind: 'highFive', prompt: 'wave', skill: 'wave' }
  if (/^wag (?:your |the )?tail$/.test(gesture)) return { kind: 'wag', prompt: 'dance', skill: 'dance' }
  if (/^(?:swap|switch|exchange|trade)\b/.test(text))
    throw Error('Name two cubes to swap, e.g. “swap red and blue”.')
  if (/^(?:inspect|examine|investigate)\b/.test(text))
    throw Error('Name a marker, e.g. “inspect red from 40 cm away”.')
  if (/\b(?:square|triangle)\b/.test(text)) throw Error('Try “walk a square with 10 cm sides”.')
  if (/\b(?:while waving|while walking)\b/.test(text)) throw Error('Try “walk three steps while waving”.')
}
