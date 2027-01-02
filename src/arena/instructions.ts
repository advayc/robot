import { request } from '../model/phrasing'
import type { PlayCall } from './half-court/game'
import type { Drill } from './side-on-badminton/contract'
import type { ReturnAim } from './table-tennis/rally'
import type { Format } from './table-tennis/match'
import type { Volleyball } from './volleyball'
import type { Throw } from './dodgeball/policy'
import type { Placement } from './penalties'

export const sports = {
  arena: {
    name: 'Basketball',
    url: '/arena',
    examples: ['Drive and kick for a three', 'Go for a dunk', 'Shoot a jump shot', 'Make a layup'],
  },
  'side-on-badminton': {
    name: 'Badminton',
    url: '/arena/badminton-return',
    examples: ['Hit a jump smash', 'Play a full rally', 'Try a drop shot', 'Play a game to five'],
  },
  'table-tennis': {
    name: 'Table tennis',
    url: '/arena/table-tennis',
    examples: ['Return it cross court', 'Play one rally', 'Aim down the line', 'Play best of five'],
  },
  volleyball: {
    name: 'Volleyball',
    url: '/arena/volleyball',
    examples: [
      'Serve deep to the left',
      'Spike down the line',
      'Serve short to the right',
      'Spike cross court',
    ],
  },
  dodgeball: {
    name: 'Dodgeball',
    url: '/arena/dodgeball',
    examples: ['Throw overhand', 'Throw a low skimmer', 'Use a sidearm throw', 'Throw the ball high'],
  },
  penalties: {
    name: 'Penalties',
    url: '/arena/penalties',
    examples: [
      'Aim for the top left corner',
      'Kick low to the right',
      'Shoot down the middle',
      'Aim high to the right',
    ],
  },
  baseball: {
    name: 'Baseball',
    url: '/arena/baseball',
    examples: [
      'Throw a fastball and swing on time',
      'Take the changeup',
      'Swing early',
      'Pitch a changeup and swing late',
    ],
  },
} as const
export type Sport = keyof typeof sports

export type Play =
  | { sport: 'arena'; play: PlayCall }
  | { sport: 'side-on-badminton'; mode: Drill | 'game' | 'quick' | 'active' | 'passive' }
  | { sport: 'table-tennis'; format: Format; aim?: never }
  | { sport: 'table-tennis'; aim: ReturnAim; format?: never }
  | { sport: 'volleyball'; serve: NonNullable<Volleyball['nextServe']> }
  | { sport: 'volleyball'; spike: NonNullable<Volleyball['nextSpike']> }
  | { sport: 'dodgeball'; style: Throw }
  | { sport: 'penalties'; aim: Placement }
  | { sport: 'baseball'; pitch?: 'fastball' | 'changeup'; swing?: 'early' | 'late' | 'on-time' | 'take' }

export type Instruction =
  Play | { action: 'play' | 'pause' | 'resume' | 'reset' | 'new session' | 'replay' | 'slow' | 'normal' }

// Match whole requests. Unknown clauses and negative instructions must not
// accidentally trigger a shot just because they mention a known action.
export function instruction(sport: Sport, input: string): Instruction | undefined {
  if (!input.trim() || input.length > 160) return
  const text = request(
    input.replace(/^(\s*(?:(?:hey|hello|hi|ok(?:ay)?|please)[, ]+)?)(?:unitree(?: g1)?|g1)[,! ]+/i, '$1'),
  )
    .replace(/[.!?]+$/, '')
    .replace(/^(?:unitree(?: g1)?|g1)[, ]+/, '')
    .replace(/[-‐‑]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (
    /^(?:start|play|begin)(?: (?:the )?(?:game|match))?$/.test(text) ||
    text === 'play ' + sports[sport].name.toLowerCase()
  )
    return { action: 'play' }
  if (/^(?:pause|stop|freeze|hold)(?: (?:the )?(?:game|match|play))?$/.test(text))
    return { action: 'pause' }
  if (/^(?:resume|continue|keep going|unpause)$/.test(text)) return { action: 'resume' }
  if (sport === 'side-on-badminton' && text === 'new session') return { action: 'new session' }
  if (/^(?:reset(?: (?:the )?(?:game|match))?|new (?:game|match|session)|start over)$/.test(text))
    return { action: 'reset' }
  if (
    /^(?:replay(?: (?:it|that|the last (?:play|shot|point|pitch|rally)))?|show that again)(?: in slow motion)?$/.test(
      text,
    )
  )
    return { action: 'replay' }
  if (/^(?:slow (?:it )?down|slow motion|half speed)$/.test(text)) return { action: 'slow' }
  if (/^(?:back to )?(?:normal|full|regular) speed$/.test(text)) return { action: 'normal' }

  const phrase = text
    .replace(/^(?:try|do|make|go for|take|shoot|hit|play|use|practice|give me|show me) /, '')
    .replace(/^(?:a|an|the) /, '')
  switch (sport) {
    case 'arena': {
      if (/^(?:drive (?:to the (?:basket|hoop) )?and )?(?:slam )?dunk(?: (?:it|the ball))?$/.test(phrase))
        return { sport, play: 'Dunk' }
      if (/^lay ?up$|^lay (?:it|the ball) (?:in|up)$/.test(phrase)) return { sport, play: 'Layup' }
      if (
        /^(?:jump ?shot|jumper|pull up jumper|shot)$/.test(phrase) ||
        /^shoot(?: it| the ball)?$/.test(text)
      )
        return { sport, play: 'Jump shot' }
      if (
        /^(?:3|three)(?: ?pointer| point shot)?$/.test(phrase) ||
        /^shoot (?:from )?(?:deep|downtown|the three point line)$/.test(text)
      )
        return { sport, play: 'Three-pointer' }
      if (
        /^(?:drive (?:and|&) kick(?: it)?(?: out)?|pass(?: it)? out)(?: for (?:a )?(?:three|3)(?: pointer)?)?$/.test(
          phrase,
        )
      )
        return { sport, play: 'Drive & kick' }
      break
    }
    case 'side-on-badminton': {
      if (/^(?:jump )?smash (?:it|the shuttle)$/.test(phrase)) return { sport, mode: 'smash' }
      if (/^(?:game|singles|(?:game to )?(?:21|twenty one))$/.test(phrase)) return { sport, mode: 'game' }
      if (/^quick(?: game)?$|^(?:game )?to (?:5|five)$/.test(phrase)) return { sport, mode: 'quick' }
      if (/^(?:return(?: the shuttle)?|shuttle|forehand|active return)$/.test(phrase))
        return { sport, mode: 'active' }
      if (/^(?:passive(?: control)?|hold still)$/.test(phrase)) return { sport, mode: 'passive' }
      const shot = phrase.match(
        /^(full rally|(?:low |short )?serve|drive|lift|backhand|(?:overhead )?clear|drop|(?:jump(?:ing)? |overhead )?smash|net|rally)(?: shot)?$/,
      )
      if (shot) return { sport, mode: shot[1].split(' ').pop() as Drill }
      break
    }
    case 'table-tennis': {
      if (/^(?:one |single |1 )?(?:rally|point|serve)$/.test(phrase)) return { sport, format: 'rally' }
      if (/^game$|^(?:game )?to (?:11|eleven)$/.test(phrase)) return { sport, format: 1 }
      if (/^best of (?:3|three|5|five)$/.test(phrase))
        return { sport, format: /3|three/.test(phrase) ? 3 : 5 }
      const target = (text.startsWith('hit ') ? text : phrase).replace(
        /^(?:aim|return|send|drive|hit)(?: it| the ball| returns)? (?:to the )?/,
        '',
      )
      const aim =
        target === 'down the line'
          ? 'line'
          : target === 'cross court' || target === 'crosscourt'
            ? 'cross'
            : target
      if (aim === 'line' || aim === 'cross' || aim === 'left' || aim === 'right') return { sport, aim }
      break
    }
    case 'volleyball': {
      const serve = phrase
        .replace(/\b(?:to )?(?:the )?back (left|right)(?: corner)?$/, 'deep $1')
        .match(
          /^(?:jump )?serve(?: it| the ball)?(?: (short|deep|long))?(?: (?:to |down )?(?:the )?(left|right|middle)(?: corner)?)?$/,
        )
      if (serve)
        return {
          sport,
          serve: {
            depth: serve[1] === 'long' ? 'deep' : (serve[1] as 'short' | 'deep' | undefined),
            side: serve[2] as Placement['side'] | undefined,
          },
        }
      const attack = text.startsWith('hit ') ? text : phrase
      if (/^(?:spike|smash)(?: it| the ball)?$/.test(attack)) return { sport, spike: 'cross' }
      const aim = attack.replace(/^(?:spike|hit|smash)(?: it| the ball)? /, '').replace(/ spike$/, '')
      if (aim === 'down the line' || aim === 'line') return { sport, spike: 'line' }
      if (/^cross ?court$/.test(aim)) return { sport, spike: 'cross' }
      break
    }
    case 'dodgeball': {
      if (/^throw(?: it| the ball)?$/.test(phrase)) return { sport, style: 'Overhand' }
      const style = phrase
        .replace(/^(?:throw|fire|send) (?:it |the ball |an? )?/, '')
        .replace(/ (?:throw|shot)$/, '')
      if (/^(?:over ?hand|overhead|high)$/.test(style)) return { sport, style: 'Overhand' }
      if (/^(?:low|(?:low )?skimmer|at the feet)$/.test(style)) return { sport, style: 'Skimmer' }
      if (/^side ?arm$/.test(style)) return { sport, style: 'Sidearm' }
      break
    }
    case 'penalties': {
      if (/^(?:kick|shoot)(?: it| the ball| (?:a |the )?penalty)?$/.test(text)) return { action: 'play' }
      const target = text
        .replace(/^(?:kick|shoot|aim|place|send)(?: it| the ball| the penalty)? /, '')
        .replace(/\b(?:for|at|in|into|to|down|the|and|corner|side)\b/g, '')
        .replace(/ +/g, ' ')
        .trim()
      const match = target.match(
        /^(?:(top|high|upper|bottom|low|lower) )?(left|right|middle|cent(?:er|re))$/,
      )
      if (match) {
        const side = match[2] === 'left' || match[2] === 'right' ? match[2] : 'middle'
        const height = !match[1] ? undefined : /top|high|upper/.test(match[1]) ? 'high' : 'low'
        return { sport, aim: { side, height } }
      }
      break
    }
    case 'baseball': {
      if (/^(?:swing(?: the bat)?|hit (?:it|the ball))$/.test(text)) return { sport, swing: 'on-time' }
      const pitch = text.match(
        /^(?:(?:throw(?: me)?|pitch(?: me)?|send|take|hit) )?(?:a |the )?(fast ?ball|change ?up)(?:(?:,? (?:and |then )?|, )(swing (?:early|late|on time)|take (?:it|the pitch)))?$/,
      )
      if (pitch?.[2] && /^(?:take|hit) /.test(text)) return
      const timing = pitch?.[2] ?? text
      const swing = timing.startsWith('take ')
        ? 'take'
        : timing === 'swing on time' || (pitch && timing.startsWith('hit '))
          ? 'on-time'
          : timing === 'swing early'
            ? 'early'
            : timing === 'swing late'
              ? 'late'
              : undefined
      if (pitch) return { sport, pitch: pitch[1].startsWith('fast') ? 'fastball' : 'changeup', swing }
      if ((swing && swing !== 'take') || /^take (?:it|the pitch)$/.test(text)) return { sport, swing }
      break
    }
  }
}
