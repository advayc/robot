import type { Robot } from '../sim/physics'
import type { Skill } from './types'

// Each variation still asks the policy for its underlying motion. The
// language planner keeps details that the original skill set cannot encode.
const moves = {
  stretch: ['Stretch', 'bow', 'take a bow'],
  crouch: ['Low crouch', 'sit', 'sit'],
  frontTap: ['Tap front paw', 'tap', 'tap your foot'],
  rearTap: ['Tap rear paw', 'tap', 'tap your foot'],
  alternate: ['Alternate front paws', 'tap', 'tap your foot'],
  alternateRear: ['Alternate rear paws', 'tap', 'tap your foot'],
  fourPaws: ['Tap all four paws', 'tap', 'tap your foot'],
  holdFront: ['Hold front paw up', 'shake', 'offer your paw'],
  holdRear: ['Hold rear paw up', 'tap', 'tap your foot'],
  lean: ['Lean sideways', 'dance', 'dance'],
  headShake: ['Shake head', 'look', 'look around'],
  armsUp: ['Raise both arms', 'wave', 'raise your arms'],
  punch: ['Punch', 'wave', 'wave'],
  shadowbox: ['Shadowbox', 'dance', 'dance'],
  cheer: ['Cheer', 'dance', 'dance'],
} as const

export type Trick = keyof typeof moves
export type TrickRoutine = { kind: 'trick'; trick: Trick; prompt: string; skill: Skill; label: string }
export const trickLabel = (trick: Trick) => moves[trick][0]
export const pawCount = { frontTap: 1, rearTap: 1, alternate: 2, alternateRear: 2, fourPaws: 4 }
const isTap = (name: Trick): name is keyof typeof pawCount => name in pawCount
const durations = {
  stretch: 3.2,
  crouch: 0.65,
  headShake: 1.6,
  punch: 1.05,
  armsUp: 1,
  cheer: 2.3,
  holdFront: 2,
  holdRear: 2,
  lean: 1,
  shadowbox: 3.2,
}

// The parser checks shared limits. Spot requires more time per paw to move its
// weight safely between three-foot stances, so check again with the body known.
export function trickDuration(name: Trick, requested?: number, robot?: Robot) {
  const minimum = isTap(name)
    ? pawCount[name] * (robot === 'spot' ? 1 : 0.65)
    : name === 'stretch' || name === 'shadowbox'
      ? 2
      : 0.65
  if (requested === undefined)
    return isTap(name) ? pawCount[name] * (robot === 'spot' ? 1.25 : 0.95) : durations[name]
  if (!Number.isFinite(requested) || requested < minimum || requested > 12)
    throw Error('Choose a duration of ' + minimum + ' to 12 seconds for this movement.')
  return requested
}

export function checkTrick(trick: Trick, robot: Robot, servos?: number) {
  if (trick === 'headShake') {
    const neck = robot === 'biped' || (robot === 'quad' && (servos === undefined || servos === 6))
    if (!neck) throw Error('Use the biped or the six-servo quadruped for neck motion.')
  } else if (trick === 'armsUp') {
    if (robot !== 'biped' && robot !== 'arms')
      throw Error('Choose the biped or twin arms to raise both arms.')
  } else if (trick === 'punch' || trick === 'cheer' || trick === 'shadowbox') {
    if (robot !== 'biped') throw Error('Choose the biped for this gesture.')
  } else if (trick === 'lean') {
    if (robot === 'arms') throw Error('Choose a walking robot to lean sideways.')
  } else if (robot !== 'quad' && robot !== 'spot') {
    throw Error('Choose Quadruped or Spot for this gesture.')
  }
}

function recognize(text: string): Trick | undefined {
  if (/^lean(?: your body)? (?:to (?:your |the )?)?(?:left|right)$/.test(text)) return 'lean'
  if (
    /^(?:shadow[ -]?box|do (?:some )?shadow[ -]?boxing)(?: starting with (?:your )?(?:left|right)(?: hand| arm)?)?$/.test(
      text,
    )
  )
    return 'shadowbox'
  if (/^(?:balance|stand) on 3 (?:legs|feet|paws)$/.test(text)) return 'holdFront'
  const balance = text
    .replace(/^(?:balance|stand) on 3 (?:legs|feet|paws) with /, 'hold ')
    .replace(/^hold up (.+)$/, 'hold $1 up')
    .replace(/\b(left|right) (front|rear|back|hind)\b/, '$2 $1')
  if (
    /^hold (?:your |the )?(?:(?:front|rear|back|hind) )?(?:left |right )?(?:paw|leg|foot) (?:up|raised|off the (?:ground|floor))$/.test(
      balance,
    )
  )
    return /\b(?:rear|back|hind)\b/.test(balance) ? 'holdRear' : 'holdFront'
  if (
    /^(?:lean (?!down|forward)|shadow[ -]?box|balance on\b|stand on \d+ (?:legs|feet|paws)|hold .*\b(?:paws?|feet|foot|legs?)\b)/.test(
      text,
    )
  )
    throw Error('Try “lean left” or “hold your rear right paw up for two seconds”.')
  // “Stretch your legs” is the existing trainable cue in examples/editor.jsonl.
  if (/^(?:stretch(?: out)?|(?:do|take|have) a (?:big |long )?stretch)$/.test(text)) return 'stretch'
  if (
    /^(?:crouch(?: down| low| as low as you can)?|(?:lie|lay) down|get (?:down(?: low)?|into a crouch)|lower your body|squat(?: down)?)$/.test(
      text,
    )
  )
    return 'crouch'
  if (/^(?:alternate|tap|lift|raise) /.test(text)) {
    const paws = text
      .replace(/^\w+ /, '')
      .replace(/ (?:in turn|in order|1 at a time|1 by 1)$/, '')
      .replace(/ starting with (?:your |the )?(?:front )?(?:left|right)(?: paw)?$/, '')
      .replace(/\b(?:your|the|a) /g, '')
      .replace(/\b(?:left|right) /g, '')
      .replace(/\b(?:back|hind)\b/g, 'rear')
      .replace(/^1 /, '')
      .replace(/^2 /, 'both ')
    if (/^(?:all (?:4 )?|each (?:of )?(?:4 )?|4 )paws?$/.test(paws)) return 'fourPaws'
    if (/^(?:both )?(?:front )?paws$/.test(paws)) return 'alternate'
    if (/^(?:both )?rear (?:paws|feet|legs)$/.test(paws)) return 'alternateRear'
    if (/^rear (?:paw|foot|leg)$/.test(paws)) return 'rearTap'
    if (text.startsWith('tap ') && /^(?:paw|front (?:paw|foot|leg))$/.test(paws)) return 'frontTap'
    if (/\b\d+ (?:front |rear )?paws?\b/.test(paws))
      throw Error('Name one paw, a front or rear pair, or all four paws.')
  }
  if (/^shake (?:your |the )?head$/.test(text)) return 'headShake'
  if (/^(?:(?:raise|lift|put) (?:both )?(?:your )?(?:arms|hands)(?: up)?|(?:arms|hands) up)$/.test(text))
    return 'armsUp'
  if (
    /^(?:punch|throw a (?:(?:left|right) )?punch)(?: (?:with (?:your )?)?(?:left|right)(?: hand| arm)?)?$/.test(
      text,
    )
  )
    return 'punch'
  if (/^(?:cheer(?: (?:for me|me on))?|celebrate)$/.test(text)) return 'cheer'
}

export function trick(text: string, amount?: string): TrickRoutine | undefined {
  const phrase =
    amount && text.endsWith(' ' + amount)
      ? text.slice(0, -amount.length - 1).replace(/ (?:for|in|over)$/, '')
      : text
  const trick = recognize(phrase.trim().replace(/ +/g, ' '))
  if (!trick) return
  if (amount) {
    if (!/\d\s*(?:s|seconds?|secs?)$/.test(amount)) throw Error('Use seconds for gestures.')
    trickDuration(trick, Number.parseFloat(amount))
  }
  const [label, skill, prompt] = moves[trick]
  return { kind: 'trick', trick, label, skill, prompt }
}
