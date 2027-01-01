import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { startSession } from '../model/session'
import { withWasm } from './wasm'

export type G1Actor = {
  infer: (obs: Float32Array) => Promise<Float32Array>
  release: () => Promise<void>
}

export async function loadG1Session(onnx: Uint8Array) {
  const session = await withWasm(wasm, async (source) => startSession(onnx, await source))
  if (session.inputNames.join() !== 'obs' || session.outputNames.join() !== 'actions') {
    await session.release().catch(() => {})
    throw new Error('ONNX signature mismatch')
  }
  return session
}

export async function createG1Actor(onnx: Uint8Array): Promise<G1Actor> {
  const session = await loadG1Session(onnx)
  const release = () => session.release().catch(() => {})
  const infer = async (obs: Float32Array) => {
    const { actions } = await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })
    if (actions.type !== 'float32' || actions.dims.join() !== '1,29')
      throw new Error('Typed ONNX outputs incompatible')
    return actions.data as Float32Array
  }
  return { infer, release }
}
