import { colors } from './types'

export type Tracking = {
  mode: 'follow' | 'watch' | 'approach'
  seconds?: number
  measuredGap: boolean
}

const target =
  '(?:the |that )?(?:moving )?(' +
  colors.join('|') +
  '|nearest|closest|farthest|furthest|leftmost|rightmost|other|it|that)(?: (?:marker|target|spot|dot|disc|circle|one))?'
const moving = '(?: (?:as|while) i (?:drag|move) it(?: around)?)?$'
const follow = new RegExp(
  '^(?:follow|track|keep following) ' +
    target +
    '(?: (?:from #(?: away)?|at (?:a distance of )?#(?: away)?|(?:staying |keeping )?# (?:behind|away|back)))?' +
    moving,
)
const watch = new RegExp(
  '^(?:watch|keep facing|keep looking at|keep an eye on|keep your eyes on) ' + target + moving,
)
const stand = new RegExp(
  '^(?:stay|stand|stop|keep|maintain|wait|back (?:up )?to|move(?: to)?|walk to|go to|trot to) ' +
    '(?:a distance of )?# (?:away from|from|short of) ' +
    target +
    '$',
)
const approach = new RegExp(
  '^(?:(?:walk|move|go|trot|head) (?:up to|over to|to|towards?)|approach) ' +
    target +
    ' (?:(?:and|but) stop|stopping) # (?:short|away|short of it|away from it)$',
)

/** Tracking alone can use two measurements. Parse the optional trailing time
 * separately so a distance must still occupy exactly one valid position. */
export function tracking(text: string, amount?: string) {
  const timer = text.match(/ for (\d*\.?\d+)\s*(?:s|secs?|seconds?)$/)
  const command = (timer ? text.slice(0, timer.index) : text).replace(/\bthat 1$/, 'that one')
  const form = amount && !text.includes('#') ? command.replace(amount, '#') : command.replaceAll('#', '?')
  const chase = form.match(follow)
  const pivot = form.match(watch)
  const match = chase ?? pivot ?? form.match(stand) ?? form.match(approach)
  if (!match) {
    if (
      /^(?:follow|track|watch|keep (?:following|facing|looking at|an eye on|your eyes on))\b/.test(text)
    )
      throw Error('Name one marker to follow, e.g. “follow blue for 10 seconds”.')
    if (/\b(?:stopping|stay|stand|stop|back up to) .*\b(?:away|short|from)\b/.test(form))
      throw Error('Name one marker and a distance, e.g. “stop 15 cm from red”.')
    return
  }
  const measuredGap = form.includes('#')
  if (measuredGap && amount && /\d\s*(?:°|deg(?:ree)?s?|s|secs?|seconds?)$/.test(amount))
    throw Error('Use a distance from the marker, e.g. “stand 15 cm from red”.')
  const mode = pivot ? 'watch' : chase || timer ? 'follow' : 'approach'
  const seconds = timer ? Number(timer[1]) : mode === 'approach' ? undefined : 12
  if (seconds !== undefined && (seconds < 1 || seconds > 30))
    throw Error('Follow a marker for 1 to 30 seconds.')
  if (timer && !pivot && !chase && !/^(?:keep|stay|stand|maintain) /.test(form))
    throw Error('To hold a distance, try “stay 15 cm from blue for 8 seconds”.')
  const task: Tracking = { mode, seconds, measuredGap }
  return {
    kind: 'track' as const,
    prompt: 'go to ' + (['it', 'that'].includes(match[1]) ? 'it' : match[1] + ' marker'),
    skill: 'go' as const,
    tracking: task,
    label: chase
      ? 'Follow marker'
      : pivot
        ? 'Watch marker'
        : timer
          ? 'Keep distance'
          : 'Stop at a distance',
  }
}
