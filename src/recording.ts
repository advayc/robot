import {
  cubeColors,
  halfSpan,
  SIZE,
  type Decision,
  type Color,
  type Observation,
  type Motor,
} from './model/types'
import { tcp } from './sim/arms'
import type { Point, World } from './sim/physics'

type Annotation = Point & { color: Color }
type Frame = {
  t: number
  pose: Observation['pose']
  text: string
  image: number
  labels: Annotation[]
  skill: string
  references: string[]
  targets: (Color | null)[]
  prediction: Motor
  executed?: Motor
}
type Hand = { x: number; y: number; z: number; opening: number }
type Sample = {
  t: number
  phase: string
  positions: number[]
  controls: number[]
  contacts: number
  hands?: Hand[]
}
const round = (n: number) => Math.round(n * 1e6) / 1e6
function encode(pixels: Uint8Array) {
  // The saved camera is the observation supplied to ONNX, bottom row first.
  const rgba = new Uint8Array(SIZE * SIZE * 3)
  for (let i = 0; i < SIZE * SIZE; i++) {
    rgba[3 * i] = pixels[i * 4]
    rgba[3 * i + 1] = pixels[i * 4 + 1]
    rgba[3 * i + 2] = pixels[i * 4 + 2]
  }
  return btoa(String.fromCharCode(...rgba))
}

/** One in-memory demonstration. No uploads, screen captures or hardware data. */
export class Recording {
  private world: World
  private prompt: string
  private begun: number
  private images: string[] = []
  private decisions: Frame[] = []
  private samples: Sample[] = []
  private stream = new WeakMap<Decision, Frame>()
  completed = false
  constructor(world: World, prompt: string) {
    this.world = world
    this.prompt = prompt
    this.begun = world.time
    this.sample('Ready')
  }
  get time() {
    return round(this.world.time - this.begun)
  }
  observe(observation: Observation, markers: Annotation[]) {
    // The scene labels go ONLY in the file for supervision, never to inference.
    const labels =
      this.world.kind === 'arms'
        ? [...markers, ...cubeColors.map((color) => ({ ...this.world.body(color), color }))]
        : markers
    const raw = encode(observation.pixels)
    let image = this.images.indexOf(raw)
    if (image < 0) image = this.images.push(raw) - 1
    const { text, pose } = observation
    const t = this.time
    return (d: Decision) => {
      const row: Frame = {
        t,
        pose,
        text,
        image,
        labels,
        skill: d.movement ? 'movement' : d.program ? 'routine' : d.skill,
        references: d.references,
        targets: d.targets.map((p) => p?.color ?? null),
        prediction: d.motor,
      }
      this.decisions.push(row)
      this.stream.set(d, row)
    }
  }
  motor(d: Decision, choice: Motor) {
    const row = this.stream.get(d)
    if (row) row.executed = choice
  }
  sample(phase: string) {
    const w = this.world,
      t = this.time
    if (this.samples.length && t - this.samples.at(-1)!.t < 0.049999) return
    const positions = w.jointNames.map((_, i) =>
      round(w.d.qpos[w.m.jnt_qposadr[w.m.actuator_trnid[2 * i]]]),
    )
    const data: Sample = { t, phase, positions, controls: Array.from(w.ctrl, round), contacts: w.d.ncon }
    if (w.kind === 'arms') {
      data.hands = (['left', 'right'] as const).map((arm, i) => ({
        ...tcp(w, arm),
        opening: w.ctrl[i * 9 + 7],
      }))
    }
    this.samples.push(data)
  }
  export() {
    if (!this.completed) throw new Error('Finish the command before saving a demonstration.')
    const w = this.world
    return {
      format: 'robot-demonstration-1',
      robot: w.kind,
      instruction: this.prompt,
      joints: w.jointNames,
      hz: 20,
      camera: {
        width: SIZE,
        height: SIZE,
        halfSpan: halfSpan[w.kind],
        encoding: 'base64-rgb8-bottom-up',
      },
      images: this.images,
      decisions: this.decisions,
      samples: this.samples,
    }
  }
}
