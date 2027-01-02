import * as ort from 'onnxruntime-web/wasm'

/** Configure the first session in this JS realm. Later sessions reuse the runtime. */
export async function startSession(weights: Uint8Array, source?: string | ArrayBuffer) {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  if (typeof source === 'string') ort.env.wasm.wasmPaths = { wasm: source }
  else if (source) ort.env.wasm.wasmBinary = source
  try {
    return await ort.InferenceSession.create(weights, { executionProviders: ['wasm'] })
  } finally {
    if (source instanceof ArrayBuffer) delete ort.env.wasm.wasmBinary
  }
}
