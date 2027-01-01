import type { Movement } from './movement'
import * as ort from 'onnxruntime-web/wasm'
import {
  colors,
  halfSpan,
  palette,
  SIZE,
  skills,
  orders,
  type Decision,
  type Motor,
  type Observation,
} from './types'
import type { Robot } from '../sim/physics'

type Session = ort.InferenceSession
type Loader = (file: string) => Promise<Uint8Array>
type Config = {
  schema: number
  orders: string[]
  length: number
  features: number
  imageSize: number
  phases: number
  robots: Robot[]
  colors: string[]
  refs: string[]
  palette: string[]
  skills: string[]
  actions: Motor[]
}
const argmax = (a: Float32Array) => a.indexOf(Math.max(...a))
const float = (xs: Float32Array | number[], dims: number[]) =>
  new ort.Tensor('float32', xs instanceof Float32Array ? xs : new Float32Array(xs), dims)
const read = (x: ort.Tensor) => x.data as Float32Array
const decoder = new TextDecoder()

/** Uncased WordPiece for the shipped vocabulary. No action or color keywords here. */
export function tokenize(phrase: string, vocab: Map<string, number>, limit = 32) {
  const pieces = [101]
  const words =
    phrase
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []
  for (const word of words) {
    const ids: number[] = []
    let i = 0
    while (i < word.length) {
      let end = word.length,
        id: number | undefined
      while (end > i) {
        id = vocab.get((i ? '##' : '') + word.slice(i, end))
        if (id !== undefined) break
        end--
      }
      if (id === undefined) {
        ids.splice(0, ids.length, 100)
        break
      }
      ids.push(id)
      i = end
    }
    pieces.push(...ids)
    if (pieces.length >= limit)
      throw new Error('Try splitting that instruction into shorter steps with “then”.')
  }
  return [...pieces, 102]
}

export class Policy {
  private encoder!: Session
  private decoder!: Session
  private spec!: Config
  private vocab!: Map<string, number>
  private cache = new Map<string, { tokens: Float32Array; mask: Float32Array }>()

  static async load(load: Loader, wasm?: Promise<string | ArrayBuffer>) {
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    const [config, vocab, weights, policy] = await Promise.all(
      ['policy.json', 'vocab.txt', 'model_quint8_avx2.onnx', 'policy.onnx'].map(load),
    )
    const model = new Policy()
    model.spec = JSON.parse(decoder.decode(config))
    const spec = model.spec
    if (
      spec.schema !== 2 ||
      spec.orders.join() != orders.join() ||
      spec.imageSize !== SIZE ||
      spec.skills.join() != skills.join() ||
      spec.colors.join() != colors.join() ||
      spec.palette.join() != colors.map((c) => palette[c].slice(1)).join()
    )
      throw new Error('Incompatible policy metadata.')
    model.vocab = new Map(
      decoder
        .decode(vocab)
        .split(/\r?\n/)
        .map((w, i) => [w, i]),
    )
    const source = await wasm
    if (typeof source === 'string') ort.env.wasm.wasmPaths = { wasm: source }
    else if (source) ort.env.wasm.wasmBinary = source
    try {
      model.encoder = await ort.InferenceSession.create(weights, { executionProviders: ['wasm'] })
    } finally {
      if (source instanceof ArrayBuffer) delete ort.env.wasm.wasmBinary
    }
    model.decoder = await ort.InferenceSession.create(policy, { executionProviders: ['wasm'] })
    return model
  }

  async replace(weights: Uint8Array) {
    let session: Session
    try {
      session = await ort.InferenceSession.create(weights, { executionProviders: ['wasm'] })
    } catch {
      throw new Error('Choose a policy.onnx exported by this project. The current model is unchanged.')
    }
    const prior = this.decoder
    this.decoder = session
    try {
      const test = await this.predict({
        text: 'walk',
        pose: { x: 0, y: 0, z: 0, yaw: 0, tilt: 0 },
        robot: 'biped',
        pixels: new Uint8Array(SIZE * SIZE * 4),
      })
      if (!test.skill || !Number.isFinite(test.confidence) || test.hand.length !== 387)
        throw new Error('Mismatched policy')
    } catch {
      this.decoder = prior
      await session.release()
      throw new Error('This file is incompatible with the simulator.')
    }
    await prior.release()
  }

  private async language(text: string) {
    const saved = this.cache.get(text)
    if (saved) return saved
    const { length, features } = this.spec
    const ids = tokenize(text, this.vocab, length)
    const create = (a: number[]) =>
      new ort.Tensor(
        'int64',
        BigInt64Array.from(a, (n) => BigInt(n)),
        [1, ids.length],
      )
    const tokenState = await this.encoder.run({
      input_ids: create(ids),
      attention_mask: create(ids.map(() => 1)),
      token_type_ids: create(ids.map(() => 0)),
    })
    const tokens = new Float32Array(length * features)
    tokens.set(read(tokenState.last_hidden_state))
    const mask = new Float32Array(length)
    mask.fill(1, 0, ids.length)
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(text, { tokens, mask })
    return { tokens, mask }
  }

  async predict({ text, pose, robot, pixels, basic }: Observation): Promise<Decision> {
    const { length, features, phases, robots, refs, actions } = this.spec
    const { tokens, mask } = await this.language(text.trim().toLowerCase())
    const n = SIZE * SIZE,
      img = new Float32Array(n * 3)
    if (pixels.length !== 4 * n) throw new Error('Invalid camera frame.')
    for (let i = 0; i < n; i++) {
      img[i] = pixels[4 * i] / 255
      img[i + n] = pixels[4 * i + 1] / 255
      img[i + 2 * n] = pixels[4 * i + 2] / 255
    }
    const r = halfSpan[robot]
    const raw = await this.decoder.run({
      tokens: float(tokens, [1, length, features]),
      mask: float(mask, [1, length]),
      rgb: float(img, [1, 3, SIZE, SIZE]),
      body: float(
        robots.map((k) => +(k === robot)),
        [1, 4],
      ),
      pose: float([pose.x / r, pose.y / r, Math.cos(pose.yaw), Math.sin(pose.yaw)], [1, 4]),
      phases: float(
        Float32Array.from({ length: phases }, (_, i) => i / (phases - 1)),
        [phases, 1],
      ),
    })
    // Refuse incompatible imports before a malformed tensor can reach an actuator.
    // This also checks dynamically exported dimensions after ONNX shape inference.
    const count = raw.skill?.dims[1]
    if (!count || count < skills.length || count > skills.length + 1024)
      throw new Error('Incompatible skill count.')
    const shapes: Record<string, number[]> = {
      skill: [1, count],
      slots: [1, 2, refs.length + 1],
      centers: [1, colors.length, 2],
      area: [1, colors.length],
      refs: [1, 2, colors.length],
      goals: [1, 2, 2],
      motor: [1, actions.length],
      features: [1, features],
      hand: [phases, 3],
      order: [1, orders.length],
    }
    if (count > skills.length) shapes.programs = [1, 600]
    if (raw.curves || raw.timing) {
      shapes.curves = [1, 129, 18]
      shapes.timing = [1, 2]
    }
    for (const [name, dims] of Object.entries(shapes)) {
      const v = raw[name]
      if (
        !v ||
        v.type !== (name === 'programs' ? 'int32' : 'float32') ||
        v.dims.join() !== dims.join() ||
        !read(v).every(Number.isFinite)
      )
        throw new Error('Invalid policy output for ' + name + '.')
    }
    const logits = basic ? read(raw.skill).subarray(0, skills.length) : read(raw.skill)
    const k = argmax(logits)
    let program: string | undefined, movement: Movement | undefined
    if (k >= skills.length) {
      const table = raw.programs?.data as Int32Array | undefined
      if (!table || table.length !== 600) throw new Error('Missing routine table in this model.')
      program = decoder.decode(Uint8Array.from(table)).replace(/\u0000+$/, '')
      if (!program) {
        if (!raw.timing || !raw.curves) throw new Error('Empty learned routine.')
        const [seconds, channels] = read(raw.timing)
        if (!Number.isInteger(channels) || channels <= 0 || channels > 18)
          throw new Error('Invalid joint count.')
        const curve = read(raw.curves)
        const trajectory = Float32Array.from(
          { length: 129 * channels },
          (_, i) => curve[Math.floor(i / channels) * 18 + (i % channels)],
        )
        movement = { seconds, channels, trajectory }
        program = undefined
      }
    }
    const confidence = 1 / logits.reduce((s, v) => s + Math.exp(v - logits[k]), 0)
    const c = read(raw.centers),
      area = read(raw.area),
      resolved = read(raw.refs),
      slots = read(raw.slots)
    const objects = colors
      .map((color, i) => ({ color, x: c[2 * i] * r, y: c[2 * i + 1] * r, area: area[i] }))
      .filter((p) => p.area >= 5)
    const references = [0, 1].map(
      (i) => refs[argmax(slots.subarray(i * (refs.length + 1), (i + 1) * (refs.length + 1))) - 1] ?? '',
    )
    const targets = references.map((name, i) => {
      if (!name) return null
      const weights = resolved.subarray(i * colors.length, (i + 1) * colors.length)
      return objects.find((p) => p.color === colors[argmax(weights)]) ?? null
    })
    return {
      skill: skills[k] ?? 'unknown',
      order: orders[argmax(read(raw.order))],
      program,
      movement,
      confidence,
      references,
      targets,
      objects,
      motor: actions[argmax(read(raw.motor))],
      features: read(raw.features),
      hand: read(raw.hand),
    }
  }
  async dispose() {
    await Promise.all([this.encoder.release(), this.decoder.release()])
    this.cache.clear()
  }
}
