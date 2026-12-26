import { cube, halfSpan, SIZE, type Decision, type ObjectPoint, type Crop, type Inference } from './types'
import { distance, type World, type Point } from '../sim/physics'

export const spatial = (ref: string) => ['nearest', 'farthest', 'leftmost', 'rightmost'].includes(ref)
export const comparison = (d: Decision) => d.order !== 'none' && !!d.references[1]
const lateral = (ref: string) => ref === 'leftmost' || ref === 'rightmost'

/** Possible referents ordered by their signed spatial cost in the observed frame. */
function candidates(d: Decision, text: string, world: World, i: number) {
  const ref = d.references[i]
  const arms = world.kind === 'arms'
  const relative =
    i === 0 &&
    ['go', 'face', 'locate', 'orbit'].includes(d.skill) &&
    spatial(ref) &&
    !spatial(d.references[1]) &&
    d.targets[1]
  const { pose } = world
  const origin = relative || pose
  let items = relative ? d.objects.filter((o) => o.color !== relative.color) : d.objects
  if (arms) {
    // On the table a cube is graspable and a pad is a destination.
    // Keep the categories distinct even in “nearest cube to the farthest pad”.
    const block = d.skill === 'stack' || d.skill === 'pick' || (i === 0 && d.skill === 'transfer')
    const pad = d.skill === 'place' || (i === 1 && d.skill === 'transfer')
    if (block || (!pad && /\b(?:blocks?|cubes?|boxes?)\b/.test(text))) items = items.filter(cube)
    else if (pad || /\b(?:pads?|markers?|circles?)\b/.test(text)) items = items.filter((o) => !cube(o))
  }
  const metric = (p: ObjectPoint) => {
    if (lateral(ref)) {
      const y = (p.y - origin.y) * Math.cos(pose.yaw) - (p.x - origin.x) * Math.sin(pose.yaw)
      return (ref === 'leftmost' ? -1 : 1) * (arms ? -y : y)
    }
    return (ref === 'farthest' ? -1 : 1) * distance(origin, p)
  }
  return items.map((point) => ({ point, score: metric(point) })).sort((a, b) => a.score - b.score)
}

export type Detail = (crop: Crop) => Uint8Array
/**
 * When two detections have almost the same range, use a closer RGB observation.
 * The crop center is the network's estimate. The controller has no marker list.
 */
export async function ground(
  d: Decision,
  text: string,
  w: World,
  net: Inference,
  detail?: Detail,
  check?: () => void,
) {
  if (!d.references.some(spatial) && !comparison(d)) return d
  const resolution = (2 * halfSpan[w.kind]) / SIZE
  const patches = new Set<ObjectPoint>()
  for (const [i, word] of d.references.entries()) {
    if (!spatial(word)) continue
    const list = candidates(d, text, w, i)
    const close = list.filter((option) => option.score - list[0].score < resolution)
    if (close.length > 1) close.forEach((p) => patches.add(p.point))
  }
  const [a, b] = d.targets
  if (comparison(d) && a && b && Math.abs(distance(w.pose, a) - distance(w.pose, b)) < resolution) {
    patches.add(a)
    patches.add(b)
  }
  if (detail && patches.size) {
    const scale = w.kind === 'arms' ? 0.23 : 0.14
    for (const p of patches) {
      check?.()
      const pixels = detail({ x: p.x, y: p.y, scale })
      const zoom = await net.predict({ text, robot: w.kind, pose: w.pose, pixels, basic: true })
      check?.()
      const seen = zoom.objects.find((o) => o.color === p.color)
      if (seen) {
        p.x += seen.x * scale
        p.y += seen.y * scale
      }
    }
  }
  for (const [i, word] of d.references.entries()) {
    if (spatial(word)) d.targets[i] = candidates(d, text, w, i)[0]?.point ?? null
  }
  return d
}

export function selected(d: Decision, w: World) {
  const [a, b] = d.targets
  if (!comparison(d) || !a || !b) return a
  const delta = distance(w.pose, a) - distance(w.pose, b)
  return (d.order === 'nearer' ? delta <= 0 : delta >= 0) ? a : b
}

export function predicate(d: Decision, w: World, question: string) {
  const [a, b] = d.targets
  if (d.skill !== 'locate' || d.confidence < 0.5 || !d.references[0])
    throw new Error('I couldn’t identify the target in that condition. Try “if you see red”.')
  if (!d.references[1]) {
    if (/\b(?:than|nearest|closest|farthest|furthest)\b/.test(question))
      throw new Error('I need the color and the comparison for this condition.')
    return {
      yes: !!a,
      answer: a ? 'I can see the ' + a.color + ' target.' : 'I can’t see ' + d.references[0] + ' here.',
    }
  }
  if (!a || !b) throw new Error('I need to see both targets to compare them.')
  if (comparison(d)) {
    const winner = selected(d, w)!
    return { yes: winner === a, answer: 'The ' + winner.color + ' target is ' + d.order + '.' }
  }
  if (spatial(d.references[1]))
    return { yes: a.color === b.color, answer: 'The ' + b.color + ' target is ' + d.references[1] + '.' }
  throw new Error('Try comparing how close two colors are.')
}

/** Return a shortest open path through all visible goals. At most six targets
 * exist, so exhaustive search is small and gives an exact metric solution. */
export function itinerary(origin: Point, locations: ObjectPoint[]) {
  let best = Infinity
  let route: ObjectPoint[] = []
  function visit(from: Point, remaining: ObjectPoint[], path: ObjectPoint[], cost: number) {
    if (cost >= best) return
    if (!remaining.length) {
      best = cost
      route = path
      return
    }
    for (const p of remaining)
      visit(
        p,
        remaining.filter((x) => x !== p),
        [...path, p],
        cost + distance(from, p),
      )
  }
  visit(origin, locations, [], 0)
  return route
}
