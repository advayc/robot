import type { Color, Decision, ObjectPoint } from './types'
import { distance, direction, wrap, type World } from '../sim/physics'
import { cube } from './types'
import { comparison, predicate, selected, spatial } from './spatial'

const questions =
  /^(?:(?:please|robot|hey)\s+)*(?:what(?:'s|’s)?|which|where(?:'s|’s)?|who|why|how|when|is|do you (?:see|know)|can you see|are|tell me|describe|list|report)\b/i
export const isQuestion = (text: string) => questions.test(text)
const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

export function contextualize(text: string, object?: Color, destination?: Color) {
  const refer = (color?: Color) => {
    if (!color) throw new Error('Which target do you mean? Name a color first.')
    return color
  }
  return text
    .replace(/\bpick (?:it|that (?:cube|one|block)) up\b/g, () => 'pick up ' + refer(object))
    .replace(
      /\b(go|head|walk|move|run|travel|trot|return) (?:over )?there\b/g,
      (_, verb) => verb + ' to ' + refer(destination ?? object),
    )
    .replace(
      /\b(to|toward|towards|face|around|near|at|approach|chase|visit|follow|reach|circle|orbit|is|from|stack|grab|lift|pick up) (?:it|that (?:marker|one|cube|block))\b/g,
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
