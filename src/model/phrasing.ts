import { colors } from './types'

// Only remove a courtesy phrase at a clause boundary. In particular a visual
// question (“can you see …”) must not become a request for motion.
const participles: Record<string, string> = {
  going: 'go',
  walking: 'walk',
  moving: 'move',
  taking: 'take',
  turning: 'turn',
  stepping: 'step',
  waving: 'wave',
  giving: 'give',
  raising: 'raise',
  tapping: 'tap',
  sitting: 'sit',
  standing: 'stand',
  looking: 'look',
  facing: 'face',
  heading: 'head',
  trotting: 'trot',
  bowing: 'bow',
  doing: 'do',
  dancing: 'dance',
  spinning: 'spin',
  following: 'follow',
  watching: 'watch',
  visiting: 'visit',
  circling: 'circle',
  inspecting: 'inspect',
  returning: 'return',
  waiting: 'wait',
  stretching: 'stretch',
  leaning: 'lean',
  zigzagging: 'zigzag',
  shadowboxing: 'shadowbox',
  picking: 'pick',
  putting: 'put',
  placing: 'place',
  stacking: 'stack',
  grabbing: 'grab',
  lifting: 'lift',
  sorting: 'sort',
  swapping: 'swap',
  arranging: 'arrange',
  parking: 'park',
}

export function imperative(phrase: string) {
  return phrase.replace(/^[a-z]+ing\b/, (word) => participles[word] ?? word)
}

const spotTarget = new RegExp(
  '^spot (?=(?:(?:the|an?) )?(?:' + colors.join('|') + '|nearest|closest)\\b)',
)
// Use the same color vocabulary for the planner as for the learned references.
const aliases: Record<string, string> = {
  crimson: 'red',
  scarlet: 'red',
  azure: 'blue',
  cobalt: 'blue',
  emerald: 'green',
  gold: 'yellow',
  golden: 'yellow',
  violet: 'purple',
  amber: 'orange',
}
const colorAlias = new RegExp('\\b(?:' + Object.keys(aliases).join('|') + ')\\b', 'g')

export function request(input: string) {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[ \t]+/g, ' ')
      .replace(/’/g, "'")
      .replace(/\b(?:hi|high)[ -]?(?:five|5)\b/g, 'high 5')
      // “Can u turn left” asks for a normal turn. “Make a U-turn” asks for 180°.
      .replace(/\b(can|could|will|would) u\b/g, '$1 you')
      .replace(/\bu\b(?![ -]turn)/g, 'you')
      .replace(/\bur\b/g, 'your')
      .replace(/\bpl[sz]\b/g, 'please')
      .replace(colorAlias, (name) => aliases[name])
      .replace(/^(?:(?:hey|ok(?:ay)?|hi|hello|um|uh)[,.! ]+)+/, '')
      .replace(spotTarget, 'can you see ')
      .replace(/^(?:robot|biped|quad(?:ruped|raped)?|spot|twin arms)[,!. ]+/, '')
      .replace(
        /^(?:(?:please|(?:can|could|will|would) you(?! (?:see|spot)\b)|(?:i (?:want|need|would like)|i'd like) you to|go ahead and|let's(?: see you)?|let me see you|do me a favou?r and|now|just|kindly)\b[, ]+)+/,
        '',
      )
      .replace(
        /^(?:mind |how about (?=[a-z]+ing\b)|start (?:off )?by |finish (?:off )?by )(.+)$/,
        (_, step) => imperative(step),
      )
      .replace(/(?:,?\s+(?:please|thanks|thank you|if you can|for me))+(?=[.!?]*$)/, '')
      .replace(/^(?:don't move|do not move|don't do anything|no more|never mind)[.!?]*$/, 'stop')
      .replace(spotTarget, 'can you see ')
      .replace(/^(?:can|could|would|will) you (?:spot|see) /, 'can you see ')
      .replace(/^wave (your (?:left |right )?paw)$/, 'wave with $1')
  )
}

/** Standalone interrupts bypass inference, including during paused playback.
 * Keep destinations such as “stop at blue” as ordinary commands. */
export function isStop(input: string) {
  return /^(?:stop(?: moving| walking| there| the robot| everything)?|halt|freeze|abort|cancel(?: that| it| the (?:command|routine))?|nevermind|stay still|hold still|do nothing)(?: right now| now)?[.!?]*$/.test(
    request(input),
  )
}

const color = new RegExp('\\b(' + colors.join('|') + ')\\b', 'g')
const side = /\b(?:left|right)\b/g

/** Follow-ups are scoped to one scene. Re-run language and vision on the
 * current scene instead of playing back a previous sequence of joint values. */
export function followUp(input: string, previous?: string) {
  if (input.length > 600) throw Error('Keep the plan under 600 characters.')
  const text = request(input)
    .replace(/[?.!]+$/, '')
    .trim()
  const last = () => {
    if (!previous) throw Error('Run an instruction first, then ask me to repeat it.')
    return previous
  }
  if (
    /^(?:again|once more|one more time|same again|repeat(?: (?:it|that|the last (?:command|instruction)))?|(?:do|try) (?:it|that)(?: again| once more| one more time)|do the same(?: thing)?(?: again)?)$/.test(
      text,
    )
  )
    return last()
  const times = text.match(
    /^(?:repeat (?:it|that)|do (?:it|that) again) (twice|thrice|\d+ times|[a-z]+ times)$/,
  )
  if (times) return 'repeat ' + times[1] + ': ' + last()
  const change = text.match(
    /^(?:(?:do (?:it|that|the same(?: thing)?)|same(?: thing)?|again)(?: again)?(?: but)? |(?:try |use ))?(?:(?:with|on|to|for) )?(?:(?:your|the) )?(left|right|other)(?: (?:hand|arm|foot|leg|paw|side|direction|way))?(?: instead| this time)?$/,
  )
  // A bare “left” or “turn right” is an ordinary new command.
  if (
    change &&
    text !== change[1] &&
    (change[1] === 'other' ||
      /^(?:do |same |again |try |use |with )|(?: instead| this time)$/.test(text) ||
      /^now /i.test(input))
  ) {
    const prior = last()
    const before = prior.match(side)
    if (before?.length !== 1) throw Error('Name the action and side, e.g. “tap your right paw”.')
    const to = change[1] === 'other' ? (before[0] === 'left' ? 'right' : 'left') : change[1]
    return prior.replace(side, to)
  }
  const replacement = text.match(
    /^(?:(?:same(?: thing)?|do (?:it|that|the same(?: thing)?))(?: again)?(?: but)?(?: for| with| on| to)? |try )(?:the )?(\w+)(?: (?:one|marker|cube|block|pad))?(?: instead| this time)?$|^(?:the )?(\w+)(?: (?:one|marker|cube|block|pad))? instead$/,
  )
  const next = replacement?.[1] ?? replacement?.[2]
  if (next && colors.some((c) => c === next)) {
    const prior = request(last())
    if (prior.match(color)?.length !== 1)
      throw Error('Give the full instruction so I know which color to replace.')
    return prior.replace(color, next)
  }
  const about = text.match(/^(?:what|how) about (?:the )?(\w+)(?: (?:one|marker|cube|block|pad))?$/)
  if (about && colors.some((c) => c === about[1])) {
    // Preserve one question's distance or direction. “What about blue?”
    // must never repeat a movement, including one chained after a question.
    const prior = request(previous ?? '').replace(/[?.!]+$/, '')
    if (
      /^(?:where(?:'s| is)|how far|is|(?:can|do) you see) /.test(prior) &&
      !/[,;!?\n]|\.(?!\d)|\b(?:after|before|then|and|when|once|finally|next|finish|if)\b/.test(prior) &&
      prior.match(color)?.length === 1
    )
      return prior.replace(color, about[1])
    return 'where is ' + about[1]
  }
  return input
}
