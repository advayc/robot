import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { withWasm } from './wasm'

// A page or worker can host several independent models on one MuJoCo heap.
// Keep only a successful initialization so a failed download can be retried.
let engine: ReturnType<typeof load> | undefined
export function loadMujoco() {
  return (engine ??= withWasm(binary, async (source) => {
    const wasm = await source
    return load(typeof wasm === 'string' ? { locateFile: () => wasm } : { wasmBinary: wasm })
  }).catch((error) => {
    engine = undefined
    throw error
  }))
}
