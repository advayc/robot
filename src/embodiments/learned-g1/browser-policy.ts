import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { verifyPolicy, type OfficialPolicy } from './world'

export async function fetchBytes(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw new Error('Missing ' + path)
  return new Uint8Array(await r.arrayBuffer())
}

export async function loadG1Assets() {
  const base = '/policies/unitree-g1/'
  const [engine, raw, xml, onnx, glb] = await Promise.all([
    load({ locateFile: () => binary }),
    fetchBytes(base + 'manifest.json'),
    fetchBytes(base + 'physics.xml'),
    fetchBytes(base + 'velocity.onnx'),
    fetchBytes('/embodiments/g1.glb'),
  ])
  const manifest = await verifyPolicy(JSON.parse(new TextDecoder().decode(raw)), xml, onnx, glb)
  return { engine, manifest, xml, onnx, glb }
}

export async function loadG1Court<Plan>(
  path: string,
  verify: (raw: unknown, xml: Uint8Array, manifest: OfficialPolicy, onnx: Uint8Array) => Promise<Plan>,
) {
  const [{ engine, manifest, onnx, glb }, raw, xml] = await Promise.all([
    loadG1Assets(),
    fetchBytes(path + '.json'),
    fetchBytes(path + '.xml'),
  ])
  const plan = await verify(JSON.parse(new TextDecoder().decode(raw)), xml, manifest, onnx)
  return { engine, manifest, xml, onnx, glb, plan }
}

export type G1Actor = {
  infer: (obs: Float32Array) => Promise<Float32Array>
  release: () => Promise<void>
}

export async function createG1Actor(onnx: Uint8Array): Promise<G1Actor> {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = { wasm: new URL(wasm, location.href).href }
  const session = await ort.InferenceSession.create(onnx, { executionProviders: ['wasm'] })
  // A cleanup failure must not replace the original startup error.
  const release = () => session.release().catch(() => {})
  if (session.inputNames.join() !== 'obs' || session.outputNames.join() !== 'actions') {
    await release()
    throw new Error('ONNX signature mismatch')
  }
  const infer = async (obs: Float32Array) => {
    const { actions } = await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })
    if (actions.type !== 'float32' || actions.dims.join() !== '1,29')
      throw new Error('Typed ONNX outputs incompatible')
    return actions.data as Float32Array
  }
  return { infer, release }
}
