import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { withWasm } from '../browser/wasm'
import { Policy } from './policy'
import type { Observation } from './types'

let model: Policy
const ctx = self as unknown as { postMessage: (v: unknown) => void; onmessage: (e: MessageEvent) => void }
ctx.onmessage = async (
  event: MessageEvent<{ id: number; input?: Observation; base?: string; weights?: Uint8Array }>,
) => {
  const { id, input, base, weights } = event.data
  try {
    if (base) {
      model = await withWasm(wasm, (source, signal) =>
        Policy.load(async (file) => {
          const r = await fetch(new URL('model/' + file, base), { signal })
          if (!r.ok) throw new Error('Could not load ' + file)
          return new Uint8Array(await r.arrayBuffer())
        }, source),
      )
    }
    if (weights) await model.replace(weights)
    const result = input ? await model.predict(input) : null
    ctx.postMessage({ id, result })
  } catch (error) {
    ctx.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
