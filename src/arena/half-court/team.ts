import { Vector3 as V } from 'three'
import type { Player } from './game'
import { gains, layers } from './team.json'

export const plays = ['Jump shot', 'Three-pointer', 'Layup', 'Dunk'] as const
export type Play = (typeof plays)[number]

// Same bounded acceleration policy for attackers and defenders. Training
// differentiates through six moving discs, including closing speed and contact.
export function steer(p: Player, players: Player[], speed: number) {
  const target = p.goal.clone().sub(p.pos)
  target.z = 0
  const d = target.length()
  target.setLength(speed > 0 ? speed * Math.tanh((gains.approach * d) / speed) : 0)
  for (const other of players) {
    if (other === p) continue
    const x = p.pos.x - other.pos.x
    const y = p.pos.y - other.pos.y
    const r = Math.max(Math.hypot(x, y), 1e-6)
    const closing = Math.min(
      0,
      (x * (p.velocity.x - other.velocity.x) + y * (p.velocity.y - other.velocity.y)) / r,
    )
    const margin = gains.spacing - r - gains.anticipation * closing
    if (margin <= 0) continue
    const side = gains.sidestep * Math.tanh(-closing)
    target.x += (gains.repulsion * margin * (x - y * side)) / r
    target.y += (gains.repulsion * margin * (y + x * side)) / r
  }
  const a = target.clampLength(0, speed).sub(p.velocity)
  a.z = 0
  return a.multiplyScalar(gains.response).clampLength(0, 17)
}

export function finishSpot(play: Play, lane: number) {
  const i = plays.indexOf(play)
  const d = [4.45, 7.88, 2.25, 1.48][i]
  const a = i < 2 ? 0.67 : 0.54
  return new V(-Math.cos(a) * d, lane * Math.sin(a) * d, 0)
}

function clearance(guards: V[], start: V, end: V) {
  const path = end.clone().sub(start)
  const squared = Math.max(path.lengthSq(), 1e-12)
  return Math.min(
    ...guards.map((pos) => {
      const v = pos.clone().sub(start)
      const t = Math.max(0, Math.min(1, v.dot(path) / squared))
      return v.addScaledVector(path, -t).length()
    }),
  )
}

// Estimate the value of an unimpeded look at the hoop, averaged over
// randomized formations. Mirror both wings into the same frame.
function opening(passer: V, wing: V, weak: V, defenders: V[], play: Play) {
  const side = Math.sign(wing.y)
  const target = finishSpot(play, side)
  const guards = [...defenders].sort((a, b) => a.distanceToSquared(wing) - b.distanceToSquared(wing))
  let inputs = [
    ...[passer, wing, weak, ...guards].flatMap((p) => [(p.x + 5) / 4, (p.y * side) / 5]),
    clearance(guards, passer, wing) / 2,
    clearance(guards, wing, target) / 2,
    Math.min(...guards.map((p) => p.distanceTo(target))) / 3,
    guards[0].distanceTo(wing) / 3,
    wing.distanceTo(target) / 6,
    ...plays.map((candidate) => Number(candidate === play)),
  ]
  for (const layer of layers) {
    inputs = layer.weight.map((row, i) => {
      const value = row.reduce((sum, weight, j) => sum + weight * inputs[j], layer.bias[i])
      return layer.bias.length > 1 ? Math.tanh(value) : value
    })
  }
  return inputs[0]
}

export function choosePlay(
  players: Player[],
  handler: Player,
  random: () => number,
  forced: Play | null,
  usage: Partial<Record<Play, number>> = {},
): { receiver: Player; play: Play } {
  const wings = players.filter((p) => p.team === handler.team && p !== handler)
  const defenders = players.filter((p) => p.team !== handler.team).map((p) => p.pos)
  const options = wings.flatMap((receiver, i) =>
    (forced ? [forced] : plays).map((play) => {
      const value = opening(handler.pos, receiver.pos, wings[1 - i].pos, defenders, play)
      const exploration = 1.42 / (1 + (usage[play] ?? 0)) ** 2
      return { receiver, play, weight: Math.exp(3 * (value + exploration)) }
    }),
  )
  let u = random() * options.reduce((total, option) => total + option.weight, 0)
  const { receiver, play } = options.find((option) => (u -= option.weight) <= 0) ?? options.at(-1)!
  return { receiver, play }
}
