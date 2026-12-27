import { checkSeparation } from './contact'
import load from '@mujoco/mujoco'
import { readFile } from 'node:fs/promises'
import { World, type Robot, type Point } from '../src/sim/physics'
import { Director } from '../src/sim/director'
import { Policy } from '../src/model/policy'
import {
  SIZE,
  halfSpan,
  palette,
  layout,
  cubeColors,
  type Color,
  type Decision,
  type Crop,
} from '../src/model/types'

export type Marker = Point & { color: Color }
export const engine = load()
export const policy = () => Policy.load((n) => readFile('public/model/' + n))
export async function makeWorld(kind: Robot, quadServos: 4 | 6 = 4) {
  const file = kind === 'quad' && quadServos === 4 ? 'quad4' : kind
  return new World(
    await engine,
    kind,
    await readFile('public/robots/' + file + '.xml', 'utf8'),
    kind === 'biped' || kind === 'quad'
      ? JSON.parse(await readFile('public/robots/' + file + '.json', 'utf8'))
      : undefined,
  )
}

// Flat top-down RGB fixtures for repeatable non-WebGL tests. The site uses a separate Three.js camera.
export function image(w: World, markers: Marker[], crop?: Crop) {
  const frame = new Uint8Array(SIZE * SIZE * 4).fill(218)
  for (const p of [
    ...markers,
    ...(w.kind === 'arms'
      ? cubeColors.map((color) => ({ ...w.body(color), color })).sort((a, b) => a.z - b.z)
      : []),
  ]) {
    const S = halfSpan[w.kind],
      span = S * (crop?.scale ?? 1),
      r = w.kind === 'arms' ? (cubeColors.includes(p.color) ? 0.0225 : 0.052) : 0.09 * S
    const col = Buffer.from(palette[p.color].slice(1), 'hex')
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const dx = ((x + 0.5) / 48 - 1) * span + (crop?.x ?? 0) - p.x,
          dy = ((y + 0.5) / 48 - 1) * span + (crop?.y ?? 0) - p.y
        if (
          (w.kind === 'arms' && cubeColors.includes(p.color)
            ? Math.max(Math.abs(dx), Math.abs(dy))
            : Math.hypot(dx, dy)) < r
        )
          frame.set(col, 4 * (y * SIZE + x))
      }
  }
  return frame
}

export async function roll(
  w: World,
  d: Director,
  prompt: string,
  markers = layout(w.kind),
  sample?: (label: string) => void,
  detail?: (crop: Crop) => Uint8Array,
) {
  let peak = 0,
    decisions = 0,
    height = 0
  const actions: string[] = []
  let last: Decision | undefined
  const run = await d.run(prompt, {
    camera: () => image(w, markers),
    detail,
    onDecision(decision) {
      actions.push(decision.skill + '-' + decision.motor)
      decisions++
      last = decision
    },
    async play(frames) {
      for (const label of frames) {
        w.step()
        sample?.(label)
        if (w.steps % 5 === 0) checkSeparation(w)
        peak = Math.max(peak, w.pose.tilt)
        if (w.kind === 'arms') height = Math.max(height, w.d.qpos[20], w.d.qpos[27], w.d.qpos[34])
        if (w.fallen || !Number.isFinite(w.pose.z)) throw new Error('Fell')
      }
    },
  })
  return { peak, height, decisions, actions, last, run }
}
