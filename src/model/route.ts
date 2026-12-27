import type { ObjectPoint } from './types'
import { distance, type Point } from '../sim/physics'
import { itinerary } from './spatial'

type Greeting = 'wave' | 'bow' | 'salute' | 'dance'
type Order = 'nearest' | 'farthest' | 'shortest'
export type Tour = {
  kind: 'tour'
  prompt: 'visit every marker'
  skill: 'route'
  order: Order
  greeting?: Greeting
  label: string
}

const each = '(?:(?:each|every) (?:marker|dot|target)|all (?:the )?(?:4 )?(?:markers|dots|targets))'
const visit = '(?:visit|go to|walk to|trot to) ' + each
const action = '(wave|bow|salute|dance)'
const atEach = new RegExp('^' + action + ' at ' + each + '$')
const stops = new RegExp(
  '^' + visit + '(?: and ' + action + ' at (?:each|every)(?: 1| stop| marker| target| dot)?)?$',
)
const order =
  / (?:from )?(nearest|closest|furthest|farthest)(?: first| to (nearest|closest|furthest|farthest))$/
const near = (word: string) => /^(?:nearest|closest)$/.test(word)

/** Leave plain visits to the classifier. Only specify how to order the stops
 * or what to do at each one when the speaker explicitly requested it. */
export function tour(text: string): Tour | undefined {
  const sort = text.match(order)
  const base = sort ? text.slice(0, sort.index) : text
  const match = base.match(atEach) ?? base.match(stops)
  if (!match || (!sort && !match[1])) return
  if (sort?.[2] && near(sort[1]) === near(sort[2])) throw Error('Choose nearest first or farthest first.')
  const greeting = match[1] as Greeting | undefined
  return {
    kind: 'tour',
    prompt: 'visit every marker',
    skill: 'route',
    order: sort ? (near(sort[1]) ? 'nearest' : 'farthest') : 'shortest',
    greeting,
    label: greeting
      ? greeting[0].toUpperCase() + greeting.slice(1) + ' at each marker'
      : 'Visit in order',
  }
}

export function orderStops(origin: Point, points: ObjectPoint[], order: Order = 'shortest') {
  if (order === 'shortest') return itinerary(origin, points)
  const direction = order === 'nearest' ? 1 : -1
  return [...points].sort((a, b) => direction * (distance(origin, a) - distance(origin, b)))
}
