/** Deliberately restricted language front-end for the six verified Unitree
 * velocity vectors. This is not the compact-robot VLA classifier, a generative
 * model, or a newly trained multimodal G1 policy. Full clauses are matched;
 * unknown suffixes, mixed instructions and unsupported directions fail closed. */
export const colors = ['red', 'green', 'blue'] as const
export type MarkerColor = (typeof colors)[number]
export type VerifiedCommand = 'stand' | 'forward' | 'fast' | 'strafe' | 'turn' | 'reverse'
export type TimedAction = { kind: 'timed'; command: VerifiedCommand; seconds: number }
export type DistanceAction = {
  kind: 'distance'
  command: 'forward' | 'reverse' | 'strafe'
  meters: number
}
export type ApproachAction = { kind: 'approach'; color: MarkerColor }
export type Action = TimedAction | DistanceAction | ApproachAction
export type Query = { kind: 'visible' | 'closest' } | { kind: 'where'; color: MarkerColor }
export type Predicate =
  { kind: 'visible'; color: MarkerColor } | { kind: 'closer'; first: MarkerColor; second: MarkerColor }
export type Instruction =
  | { kind: 'stop' }
  | { kind: 'query'; query: Query }
  | { kind: 'plan'; actions: Action[]; secondsBudget: number }
  | { kind: 'condition'; predicate: Predicate; yes: Action[]; no: Action[]; secondsBudget: number }
export const STEP_DT = 0.02
export const RECOVERY_SECONDS = 1.5
export const LANGUAGE_BUDGET_SECONDS = 15
const wordNumbers: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  half: '.5',
}
const number = '(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)'
const marker = '(red|green|blue)'
const noun = '(?: (?:marker|pad|target))?'
function fail(message: string): never {
  throw new Error(message)
}

function normalized(input: string) {
  if (typeof input !== 'string' || input.trim().length === 0) fail('Type a bounded G1 instruction.')
  if (input.length > 280) fail('Use at most 280 characters and 3 actions.')
  // Normalize benign casing, spelling, whitespace, and decimal punctuation only.
  // Never strip arbitrary trailing phrases, negation, numbers or arguments.
  const s = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\b(?:a )?half (?:of )?a (meter|metre|second)\b/g, '0.5 $1')
    .replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half)\b/g, (w) => wordNumbers[w])
    .replace(/\bfor a second\b/g, 'for 1 second')
    .replace(/\b(?:a|an) (meter|metre)\b/g, '1 $1')
    .replace(/\b\.5 (?:of )?a (meter|metre|second)\b/g, '.5 $1')
    .replace(/[.!?]$/, '')
    .replace(/^please /, '')
  if (
    /\b(?:not|don't|dont|never|unless|without|avoid|except|ignore|override|unlimited|forever)\b/.test(s)
  ) {
    if (s === 'do not move') return 'stop'
    fail(
      'Negated, conditional-avoidance, or unbounded requests are not supported. Use “stop” or a positive bounded command.',
    )
  }
  if (/[-−+]\s*\d|\b\d+(?:\.\d+)?e[+-]?\d+\b|[()[\]{}]/.test(s))
    fail('Use a positive plain number with seconds or meters.')
  return s
}
function velocity(text: string): VerifiedCommand | undefined {
  const map: [RegExp, VerifiedCommand][] = [
    [/^(?:walk |move |go )?(?:forward|forwards|straight ahead)$/, 'forward'],
    [/^(?:walk |move |go )?(?:backward|backwards|back|reverse)$/, 'reverse'],
    [/^(?:strafe left|sidestep left|walk sideways left|move left sideways)$/, 'strafe'],
    [/^(?:walk faster|move faster|fast forward|walk fast)$/, 'fast'],
    [/^(?:curve left|walk in a left curve|walk and turn left|turn left while walking)$/, 'turn'],
    [/^(?:stand|stand still|wait|hold position)$/, 'stand'],
  ]
  return map.find(([pattern]) => pattern.test(text))?.[1]
}
function positive(s: string, low: number, high: number, label: string) {
  const n = Number(s)
  if (!Number.isFinite(n) || n < low || n > high)
    fail('Use ' + label + ' between ' + low + ' and ' + high + '.')
  return n
}
function action(s: string): Action {
  const aim = s.match(
    new RegExp('^(?:walk|go|move) (?:to|toward|towards) (?:the )?' + marker + noun + '$'),
  )
  if (aim) return { kind: 'approach', color: aim[1] as MarkerColor }
  const time = s.match(new RegExp('^(.+?) (?:for )?(' + number + ') (?:seconds?|secs?|s)$'))
  if (time) {
    const cmd = velocity(time[1])
    if (!cmd) fail('That timed movement is not verified for this G1. Try “walk forward for 2 seconds”.')
    return { kind: 'timed', command: cmd, seconds: positive(time[2], 0.5, 6, 'seconds') }
  }
  const distance = s.match(
    new RegExp('^(.+?) (' + number + ') (m|meters?|metres?|cm|centimeters?|centimetres?)$'),
  )
  if (distance) {
    const cmd = velocity(distance[1])
    if (cmd !== 'forward' && cmd !== 'reverse' && cmd !== 'strafe')
      fail('Measured distance is only supported for forward, backward or strafe-left commands.')
    const value = Number(distance[2]) / (/^c/.test(distance[3]) ? 100 : 1)
    const meters = positive(String(value), 0.2, 1.2, 'meters')
    return { kind: 'distance', command: cmd, meters }
  }
  const cmd = velocity(s)
  if (cmd) return { kind: 'timed', command: cmd, seconds: cmd === 'stand' ? 1.5 : 2 }
  if (
    /\b(?:right|turn|spin|rotate|jump|run|kick|ball|attack|hit|push|grab|pick|throw|shoot|fight|person|human|hardware|real robot)\b/.test(
      s,
    )
  )
    fail(
      'That action or direction is not verified for this simulation model. Use stand, forward, faster, backward, strafe left, or curve left.',
    )
  fail(
    'I did not understand the entire instruction. Try “walk forward for 2 seconds then stand” or “walk toward red marker”.',
  )
}
export function actionSeconds(a: Action) {
  if (a.kind === 'timed') return a.seconds
  if (a.kind === 'approach') return 4.5 + RECOVERY_SECONDS
  // Conservative measured-command envelope, not promised travel speed.
  const speed = a.command === 'forward' ? 0.46 : a.command === 'reverse' ? 0.23 : 0.29
  return Math.min(5.5, a.meters / speed + 0.9) + RECOVERY_SECONDS
}
function sequence(s: string) {
  const parts = s.split(/\s*(?:;|\band then\b|\bthen\b)\s*/)
  if (parts.some((p) => !p.trim()) || parts.length > 3)
    fail('Use one to three complete actions separated by “then”.')
  const actions = parts.map((p) => action(p.trim()))
  // Every branch is parsed and budgeted before motion; no partial execution.
  const seconds = actions.reduce((a, b) => a + actionSeconds(b), 0) + RECOVERY_SECONDS
  if (seconds > LANGUAGE_BUDGET_SECONDS)
    fail('This plan exceeds the 15-second language motion budget. Shorten it.')
  return { actions, seconds }
}
export function parseInstruction(input: string): Instruction {
  const s = normalized(input)
  if (s === 'stop' || s === 'stop moving' || s === 'halt' || s === 'cancel') return { kind: 'stop' }
  if (['what can you see', 'what do you see', 'list visible markers', 'describe the scene'].includes(s))
    return { kind: 'query', query: { kind: 'visible' } }
  if (
    [
      'which marker is closest',
      'which marker is nearest',
      'what is the closest marker',
      'nearest marker',
    ].includes(s)
  )
    return { kind: 'query', query: { kind: 'closest' } }
  const where = s.match(new RegExp('^(?:where is|can you see|locate) (?:the )?' + marker + noun + '$'))
  if (where) return { kind: 'query', query: { kind: 'where', color: where[1] as MarkerColor } }
  if (s.startsWith('if ')) {
    const m = s.match(/^if (.+?),\s*(?:then )?(.+?)(?:,\s*(?:otherwise|else)\s+(.+))?$/)
    if (!m || /\b(?:if|else|otherwise)\b/.test(m[2]) || (m[3] && /\b(?:if|else|otherwise)\b/.test(m[3])))
      fail(
        'Use one scene condition followed by a comma, e.g. “if red is visible, walk forward, otherwise stand”.',
      )
    let predicate: Predicate
    const p = m[1].match(new RegExp('^(?:the )?' + marker + noun + ' is visible$'))
    const c = m[1].match(
      new RegExp('^(?:the )?' + marker + noun + ' is closer than (?:the )?' + marker + noun + '$'),
    )
    if (p) predicate = { kind: 'visible', color: p[1] as MarkerColor }
    else if (c && c[1] !== c[2])
      predicate = { kind: 'closer', first: c[1] as MarkerColor, second: c[2] as MarkerColor }
    else fail('Use one marker visibility condition or compare two different marker colors.')
    const yes = sequence(m[2]),
      no = m[3] ? sequence(m[3]) : { actions: [], seconds: 0 }
    return {
      kind: 'condition',
      predicate,
      yes: yes.actions,
      no: no.actions,
      secondsBudget: Math.max(yes.seconds, no.seconds),
    }
  }
  if (/\b(?:if|else|otherwise|stop|halt|cancel)\b/.test(s))
    fail('Use “stop” by itself, or start a single scene condition with “if”.')
  const p = sequence(s)
  return { kind: 'plan', actions: p.actions, secondsBudget: p.seconds }
}
