import { checkSeparation } from './contact'
import load from '@mujoco/mujoco'
import { readFile } from 'node:fs/promises'
import { World, type Robot } from '../src/sim/physics'
import { Director } from '../src/sim/director'
import { Policy } from '../src/model/policy'
import { rasterizeMarkers, type Marker } from '../src/model/flat-camera'
import { SIZE, layout, cubeColors, type Decision, type Crop } from '../src/model/types'

export type { Marker }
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

export function image(w: Pick<World, 'kind' | 'body'>, markers: readonly Marker[], crop?: Crop) {
  if (w.kind === 'arms') {
    const cubes = cubeColors.map((color) => ({ ...w.body(color), color })).sort((a, b) => a.z - b.z)
    markers = [...markers, ...cubes]
  }
  return rasterizeMarkers(new Uint8Array(SIZE * SIZE * 4), w.kind, markers, crop)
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
