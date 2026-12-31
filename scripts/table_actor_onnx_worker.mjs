/** Research actor parity worker: independently infer each actual observation
 * on the same pinned ONNX Runtime WASM backend, no playback. */
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import * as ort from 'onnxruntime-web'
const [actorPath] = process.argv.slice(2)
if (!actorPath) throw Error('exact actor path required')
const bytes = await readFile(actorPath)
if (
  createHash('sha256').update(bytes).digest('hex') !==
  '2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28'
)
  throw Error('source actor mismatch')
ort.env.wasm.numThreads = 1
const actor = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] })
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of rl) {
  try {
    const obs = JSON.parse(line)
    if (obs.length !== 98 || obs.some((x) => !Number.isFinite(x)))
      throw Error('invalid actor observation')
    const v = (await actor.run({ obs: new ort.Tensor('float32', Float32Array.from(obs), [1, 98]) }))
      .actions.data
    process.stdout.write(JSON.stringify(Array.from(v)) + '\n')
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: String(e) }) + '\n')
  }
}
await actor.release()
