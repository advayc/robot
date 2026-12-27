import type { Robot } from '../sim/physics'
import type { Color, Skill } from './types'

const numbers: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
}

function numeric(text: string) {
  return text
    .toLowerCase()
    .trim()
    .replace(/\b(?:a )?half (?:of )?a(?:n)? (meter|metre|foot|second|inch)\b/g, '0.5 $1')
    .replace(/\b(?:a|an) (meter|metre|foot|second|inch|step)\b/g, '1 $1')
    .replace(
      /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](one|two|three|four|five|six|seven|eight|nine)\b/g,
      (_, t, u) => String(numbers[t] + numbers[u]),
    )
    .replace(/\b(\w+)\b/g, (w) => (Object.hasOwn(numbers, w) ? String(numbers[w]) : w))
    .replace(/\b([1-9]) 100(?: (?:and )?([1-9]\d?))?\b/g, (_, n, m) => String(+n * 100 + Number(m ?? 0)))
    .replace(/(\d)\s*[- ](degree|cm|inch|step|meter|metre|centimeter|centimetre)s?\b/g, '$1 $2')
}

/** A single visual test can select between two complete action plans. */
export function conditional(input: string) {
  if (input.length > 600) throw new Error('Keep the plan under 600 characters.')
  const text = input.trim().toLowerCase()
  if (!/^if\b/.test(text)) {
    if (/\b(if|otherwise|else)\b/.test(text))
      throw new Error('Start a condition with “if”, then separate it from the action with a comma.')
    return
  }
  const m = text.match(/^if\s+(.+?)\s*(?:,|\bthen\b)\s*(?:then\s+)?(.+?)\s*$/s)
  if (!m || /\b(if|unless|not|never|no|don['’]?t|can['’]?t)\b/.test(m[1]))
    throw new Error('Try “If red is closer than blue, wave, otherwise march”.')
  const branches = m[2].split(/\s*[,;.]?\s*\b(?:otherwise|else)\b[, ]*/g)
  if (branches.length > 2 || branches.some((x) => /\bif\b/.test(x) || !x.trim()))
    throw new Error('Use a single condition with one or two actions or sequences.')
  let predicate = m[1].trim()
  if (/^(?:you (?:can )?see|there is) /.test(predicate))
    predicate = 'can you see ' + predicate.replace(/^(?:you (?:can )?see|there is) /, '')
  else if (
    /^.+? is (?:visible|in view|in the scene|(?:the )?(?:closest|nearest|farthest|furthest)|(?:nearer|closer|further|farther) than .+)$/.test(
      predicate,
    )
  ) {
    predicate = 'is ' + predicate.replace(' is ', ' ')
  } else throw new Error('Ask if a color is visible, closer or farther away.')
  for (const branch of branches) parse(branch)
  return { predicate, yes: branches[0], no: branches[1] as string | undefined }
}

const verbs =
  'go|walk|look|turn|head|run|reach|step|move|back|stand|stay|trot|advance|return|wave|say|bow|spin|dance|do|give|raise|tap|sit|lie|shake|salute|face|circle|march|rotate|slide|pause|wait|stop|pick|take|grab|lift|drop|place|put|stack|open|close|sort|visit|sidestep|patrol|jump|fly|build'
export interface Clause {
  text: string
  repeat: number
  measure?: number
  unit?: string
  /** An explicit painted marker to keep clear of while walking to a goal. */
  avoid?: Color
}

/** Handle sequence, repetition and physical units separately from neural task selection. */
export function parse(input: string): Clause[] {
  if (!input.trim()) throw new Error('Type an instruction first.')
  if (input.length > 600) throw new Error('Keep the plan under 600 characters.')
  if (
    /\b(don['’]?t|do not|never|except|unless|without)\b/i.test(input) &&
    !/^do not move[.!]?$/i.test(input.trim())
  )
    throw new Error('Please phrase each step as a positive instruction.')
  if (/[-−]\s*\.?\d/.test(input))
    throw new Error('Use a positive amount with a direction, such as “back up 10 cm”.')
  const amounts = numeric(input)
  if (/\.\d+\s*(?:times?|push[ -]?ups|spins|bows|waves|laps)\b/.test(amounts))
    throw new Error('Use a whole number of repetitions.')
  const normalized = amounts
    .replace(/\b(left|right)[ -]most\b/g, '$1most')
    .replace(/\b(nearer|closer|farther|further)(?: (to me|to you))?,\s*/g, '$1 $2 ')
    .replace(/\b(blue|red|yellow|green|purple|orange),\s*whichever/g, '$1 whichever')
    .replace(/\bpick and place\b/g, 'pick & place')
    .replace(/\b(back and forth)\b/g, 'back & forth')
    .replace(/\b(turn and look at)\b/g, 'turn & look at')
    .replace(/\bstand at attention and salute\b/g, 'stand at attention & salute')
    .replace(
      /\b(\d+)\s+(push[ -]?ups|spins|bows|waves|laps)\b/g,
      (_, n, action) => action + ' ' + n + ' times',
    )
    .replace(/,\s*(?=(?:while )?avoiding\b|(?:and )?(?:stay|steer) clear of\b)/g, ' ')
    .replace(new RegExp('\\b(?:first|next|finally),\\s+(?=(?:' + verbs + ')\\b)', 'g'), '')
    .replace(/\band\s+(?=(?:stay|steer) clear of\b)/g, ' & ')
    .replace(/\bafter that\b/g, 'then')
    .replace(/\band\s+then\b/g, 'then')
    .replace(/\bfollowed by\b/g, 'then')
    .replace(/,?\s+and\s+(?=(?:\w+\s+)?(?:place|drop|put|move) it\b)/g, ' & ')
    .replace(new RegExp('\\s+and\\s+(?=(?:' + verbs + ')\\b)', 'g'), ' then ')
    .replace(/ & /g, ' and ')
    .replace(/[ \t]+/g, ' ')
  const paired = normalized.replace(
    /\b(move|carry|put|place|stack|transfer)\s+([^,;.!?\n]+?)\s+and\s+(?=(?:the )?(?:red|green|blue|yellow|purple|orange)(?: block| cube| box)? (?:on|onto|to|at|over)\b)/g,
    '$1 $2 then $1 ',
  )
  const parts = paired.split(/\s*(?:\bthen\b|[;,\n]|[.!?](?=\s|$))\s*/g).filter(Boolean)
  const result: Clause[] = []
  for (let part of parts) {
    part = part.replace(/^(?:and\s+)?(?:(?:first|next|finally)\s*:?\s+)?/, '')
    const after = part.split(/\s+after\s+/)
    const ordered = after.length === 2 ? after.reverse() : part.split(/\s+before\s+/)
    for (const command of ordered) {
      const repeat = command.match(/\b(twice|thrice|once|\d+\s+times?)\b/)
      const n = repeat
        ? (({ twice: 2, thrice: 3, once: 1 } as Record<string, number>)[repeat[0]] ?? parseInt(repeat[0]))
        : 1
      if (n < 1 || n > 12) throw new Error('Use between 1 and 12 repetitions.')
      let text = command.replace(/\b(twice|thrice|once|\d+\s+times?)\b/, '').trim()
      const avoid = text.match(
        /\s+(?:(?:while )?avoiding|(?:and )?(?:stay|steer) clear of)\s+(?:the )?(red|blue|green|yellow|purple|orange)(?: marker| target| pad)?$/,
      )
      if (avoid) {
        text = text.slice(0, avoid.index).trim()
        if (
          !/^(?:(?:please|robot)\s+)*(?:go|walk|move|trot|head|return|travel)\s+(?:to|towards?|over to)\b/.test(
            text,
          )
        )
          throw new Error('Use a destination with avoidance, e.g. “walk to red avoiding blue”.')
        const goal = text.match(/\b(red|blue|green|yellow|purple|orange)\b/g)
        if (goal?.length !== 1 || goal[0] === avoid[1])
          throw new Error('Name a different destination and keep-clear marker.')
      } else if (/\b(?:avoid|avoiding|clear of)\b/.test(text))
        throw new Error('Name one keep-clear marker, e.g. “walk to red avoiding blue”.')
      if ((text.match(/\b(?:red|blue|green|yellow|purple|orange)\b/g)?.length ?? 0) > 2)
        throw new Error('Use “then” between instructions that name more than two targets.')
      const amount = text.match(
        /(\d*\.?\d+)\s*(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|m|met(?:er|re)s?|feet|ft|foot|inches|inch|steps?|deg(?:ree)?s?|seconds?|secs?|s)\b|(\d+(?:\.\d+)?)\s*(°)/,
      )
      if (/\d\s*(?:yards?|kilo(?:metres?|meters?)|km|miles?|mi|minutes?|mins?|hours?)\b/.test(text))
        throw new Error('Use millimeters, centimeters, meters, inches, feet, steps, seconds or degrees.')
      if (text)
        result.push({
          text,
          repeat: n,
          measure: amount ? Number(amount[1] ?? amount[3]) : undefined,
          unit: amount?.[2] ?? amount?.[4],
          ...(avoid ? { avoid: avoid[1] as Color } : {}),
        })
    }
  }
  if (!result.length) throw new Error('Type an instruction first.')
  if (result.length > 12 || result.reduce((a, b) => a + b.repeat, 0) > 24)
    throw new Error('Use at most 12 steps or 24 total actions.')
  return result
}

export function lengthOf({ measure: n, unit }: Clause, step: number, robot: Robot, lateral: boolean) {
  const max = robot === 'spot' ? 8 : 1.8
  const nominal =
    robot === 'spot' ? (lateral ? 0.55 : 1) : lateral ? 0.105 : robot === 'quad' ? 0.29 : 0.2
  if (n === undefined || !unit) return nominal
  if (unit === '°' || unit.startsWith('deg'))
    throw new Error('Use distance or steps for travel. Use degrees for turns.')
  const seconds = /^(?:s|seconds?|secs?)$/.test(unit)
  const period = robot === 'biped' ? 0.67 : robot === 'quad' ? 0.55 : 0.42
  const length = seconds
    ? (n * step) / period
    : unit === 'mm' || unit.startsWith('milli')
      ? n / 1000
      : unit.startsWith('c')
        ? n / 100
        : unit.startsWith('f')
          ? n * 0.3048
          : unit.startsWith('inch')
            ? n * 0.0254
            : unit.startsWith('step')
              ? n * step
              : n
  if (length > max || length <= 0)
    throw new Error('Use a travel distance greater than zero and up to ' + max + ' m per step.')
  return length
}

// A direction is a physical parameter, like distance. Do not let a noisy
// class prediction reverse an explicit direction in the user's instruction.
export function handedness(text: string, fallback: number) {
  const words = text.replace(/\b(counter|anti)[ -]?clockwise\b/g, 'left')
  const left = /\bleft\b/.test(words)
  const right = /\b(right|clockwise)\b/.test(words)
  if (left && right) throw new Error('Choose one direction per step. Use “then” to turn twice.')
  return left ? 1 : right ? -1 : fallback
}

export function angleOf({ text, unit, measure }: Clause, skill: Skill) {
  const spin = skill === 'spin'
  const dir = handedness(text, skill === 'right' ? -1 : 1)
  const degrees = unit?.startsWith('deg') || unit === '°' ? measure : undefined
  if (unit && degrees === undefined) throw new Error('Use degrees for a turn.')
  const bare = text.match(/\b(\d+(?:\.\d+)?)\b/)
  const fractional =
    /\bthree[ -]quarters?\b/.test(text) || /\b3[ -]quarters?\b/.test(text)
      ? 270
      : /\bquarter\b/.test(text)
        ? 90
        : /turn around|turn back|u[ -]turn|\bhalf\b/.test(text)
          ? 180
          : undefined
  const a =
    degrees ??
    fractional ??
    (bare ? Number(bare[0]) : spin ? 360 : /little|slight|a bit/.test(text) ? 20 : 90)
  if (a > 720 || a <= 0) throw new Error('Try a turn of up to 720 degrees.')
  return (dir * a * Math.PI) / 180
}
