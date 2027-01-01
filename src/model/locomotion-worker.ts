import * as ort from 'onnxruntime-web/webgpu'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { decodeWasm } from './wasm-binary'
import { parseLocomotionManifest, validateControls, type LocomotionManifest } from './locomotion-contract'

type Request = {
  id: number
  manifest?: LocomotionManifest
  weights?: Uint8Array
  observation?: Float32Array
}
type Backend = 'webgpu' | 'wasm'
type Loaded = {
  manifest: LocomotionManifest
  weights: Uint8Array
  session: ort.InferenceSession
  backend: Backend
}

ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false
// Keep the same-origin, exact asyncify binary for both execution providers.
let wasmReady: Promise<void> | undefined
function loadWasm() {
  wasmReady ??= (async () => {
    const response = await fetch(new URL(wasm, self.location.href))
    if (!response.ok) throw new Error('Could not load the locomotion runtime.')
    ort.env.wasm.wasmBinary = decodeWasm(new Uint8Array(await response.arrayBuffer()))
  })().catch((error) => {
    wasmReady = undefined
    throw error
  })
  return wasmReady
}
let loaded: Loaded | undefined

async function supportsGPU() {
  const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  try {
    return !!(await gpu?.requestAdapter())
  } catch {
    return false
  }
}

async function run(session: ort.InferenceSession, manifest: LocomotionManifest, obs: Float32Array) {
  if (
    session.inputNames.join() !== manifest.inputName ||
    session.outputNames.join() !== manifest.outputName ||
    obs.length !== manifest.observationSize ||
    obs.some((v) => !Number.isFinite(v))
  )
    throw new Error('Incompatible locomotion ONNX tensors.')
  const result = await session.run({
    [manifest.inputName]: new ort.Tensor('float32', obs, [1, manifest.observationSize]),
  })
  const out = result[manifest.outputName]
  if (!out || out.type !== 'float32') throw new Error('Controller output must be float32.')
  return validateControls(manifest, out.data, out.dims)
}

async function make(weights: Uint8Array, manifest: LocomotionManifest, backend: Backend) {
  await loadWasm()
  // ORT can place unsupported WebGPU operations on its WASM execution provider.
  const session = await ort.InferenceSession.create(weights, {
    executionProviders: backend === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
  })
  try {
    await run(session, manifest, new Float32Array(manifest.observationSize))
    return { session, backend, manifest, weights }
  } catch (error) {
    await session.release()
    throw error
  }
}

async function initialize(weights: Uint8Array, manifest: LocomotionManifest) {
  let next: Loaded
  if (await supportsGPU()) {
    try {
      next = await make(weights, manifest, 'webgpu')
    } catch {
      next = await make(weights, manifest, 'wasm')
    }
  } else next = await make(weights, manifest, 'wasm')
  const prior = loaded
  loaded = next
  if (prior) await prior.session.release()
  return { backend: loaded.backend }
}

const ctx = self as unknown as {
  postMessage: (value: unknown) => void
  onmessage: (e: MessageEvent<Request>) => void
}
// Each request is serialized: replacing a session cannot race inference in the same worker.
let sequence: Promise<void> = Promise.resolve()
ctx.onmessage = ({ data }) => {
  sequence = sequence.then(async () => {
    const { id, manifest, weights, observation } = data
    try {
      if (manifest && weights) {
        ctx.postMessage({ id, result: await initialize(weights, parseLocomotionManifest(manifest)) })
        return
      }
      if (!loaded || !observation) throw new Error('Load a compatible controller first.')
      let controls: Float32Array
      try {
        controls = await run(loaded.session, loaded.manifest, observation)
      } catch (error) {
        if (loaded.backend !== 'webgpu') throw error
        // A WebGPU device can disappear after a successful import.
        const replacement = await make(loaded.weights, loaded.manifest, 'wasm')
        const old = loaded
        loaded = replacement
        await old.session.release()
        controls = await run(loaded.session, loaded.manifest, observation)
      }
      ctx.postMessage({ id, result: { controls, backend: loaded.backend } })
    } catch (error) {
      ctx.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
    }
  })
}
