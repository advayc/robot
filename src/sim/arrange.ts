import type { Layout, Placement } from '../model/arrange'
import { cube, cubeColors, halfSpan, pads, type Color, type ObjectPoint } from '../model/types'
import { distance, type Point } from './physics'

// A cube is 45 mm wide. Leave room for the open gripper on both sides.
export const clear = (p: Point, cubes: ObjectPoint[], except?: Color) =>
  cubes.every((c) => c.color === except || distance(p, c) >= 0.09)
const inView = (p: Point) => Math.max(Math.abs(p.x), Math.abs(p.y)) < halfSpan.arms - 0.04

function offsets(task: Exclude<Placement, { shape: 'midpoint' }>, reference: Point) {
  // The same table frame as leftmost/rightmost in spatial.ts. Positive X
  // points towards the viewer in the default camera, positive Y to the right.
  const { x, y } = reference
  const { offset } = task
  const points = {
    left: { x, y: y - offset },
    right: { x, y: y + offset },
    front: { x: x + offset, y },
    behind: { x: x - offset, y },
  }
  return task.relation === 'beside' ? Object.values(points) : [points[task.relation]]
}

function midpoint(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function relativePosition(task: Placement, source: ObjectPoint, objects: ObjectPoint[]) {
  const find = (color: Color) => {
    const point = objects.find((p) => p.color === color)
    if (!point || source.color === color) throw Error('Name a different visible cube or pad.')
    return point
  }
  const cubes = objects.filter(cube)
  if (cubes.length !== 3) throw Error('I need a clear view of all three cubes to check for space.')
  const choices =
    task.shape === 'midpoint'
      ? [midpoint(find(task.a), find(task.b))]
      : offsets(task, task.shape === 'shift' ? source : find(task.reference))
  const goal = choices.find((p) => inView(p) && clear(p, cubes, source.color))
  if (!goal) throw Error('That spot is blocked or outside the camera view. Try the other side.')
  return goal
}

/** Request just one carry. Re-observe the board before choosing the next one,
 * including the newly visible cube underneath a dismantled stack. */
export function nextPlacement(task: Layout, cubes: ObjectPoint[], objects: ObjectPoint[], top?: Color) {
  const slots = pads.map((color) => {
    const p = objects.find((o) => o.color === color)
    if (!p) throw Error('I need a clear view of all three pads.')
    return { x: p.x, y: p.y }
  })
  if ('order' in task) {
    slots.sort((a, b) => a.y - b.y)
    const [a, , b] = slots
    if (task.shape === 'triangle') {
      // Equilateral triangle on the two observed outer pads.
      slots[1] = {
        x: (a.x + b.x - Math.sqrt(3) * (b.y - a.y)) / 2,
        y: (a.y + b.y + Math.sqrt(3) * (b.x - a.x)) / 2,
      }
    } else if (task.shape === 'diagonal') {
      // Span the two outer lanes and move the left end behind the pad row.
      a.x -= 0.75 * (b.y - a.y)
      slots[1] = midpoint(a, b)
    }
  }
  if (slots.some((p, i) => slots.slice(i + 1).some((q) => distance(p, q) < 0.11)))
    throw Error('The pads are too close together for the gripper.')
  if (!slots.every(inView)) throw Error('That arrangement would leave the camera view.')

  const order = 'order' in task ? task.order : cubeColors
  const jobs = cubes
    .filter((p) => (top ? p.color === top : task.shape !== 'unstack'))
    .map((from) => ({ from, to: slots[order.indexOf(from.color)] }))
    .filter(({ from, to }) => top || distance(from, to) > 0.017)
  if (!jobs.length) return
  // A spot under the source is still occupied when lifting off a tower.
  const ready = jobs.find(({ from, to }) => clear(to, cubes, top ? undefined : from.color))
  if (ready) return ready

  // Break a cycle (e.g. green and red on each other's pads) by staging one
  // cube a gripper-width behind the row. Leave unrelated cubes in place.
  const from = jobs[0].from
  const free = (p: Point) => inView(p) && clear(p, cubes)
  const to =
    (task.shape === 'unstack' && slots.find(free)) ||
    slots.map(({ y }) => ({ x: slots[0].x - 0.108, y })).find(free)
  if (!to) throw Error('I need a clear spot to temporarily set down a cube.')
  return { from, to }
}
