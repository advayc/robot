import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { validateTableContract, type ColdContract, type Bank } from '../src/arena/table-tennis/contract'
import { TableTennisPhysics } from '../src/arena/table-tennis/physics'
const dir = 'public/arena/table-tennis',
  actorPath = process.env.TABLE_ACTOR_PATH ?? 'public/policies/unitree-g1/velocity.onnx'
const [xml, contractBytes, bankBytes, actorBytes] = await Promise.all([
  readFile(dir + '/g1-table-tennis.xml'),
  readFile(dir + '/g1-table-tennis.json'),
  readFile(dir + '/independent-cases.json'),
  readFile(actorPath),
])
const contract = JSON.parse(contractBytes.toString()) as ColdContract,
  cases = validateTableContract(contract, JSON.parse(bankBytes.toString()) as Bank)
ort.env.wasm.numThreads = 1
const [engine, actor] = await Promise.all([
  load(),
  ort.InferenceSession.create(new Uint8Array(actorBytes), { executionProviders: ['wasm'] }),
])
const m = engine.MjModel.from_xml_string(xml.toString()),
  d = new engine.MjData(m)
const world = new TableTennisPhysics(engine, m, d, contract, async (obs) =>
  Float32Array.from(
    (await actor.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions.data as Float32Array,
  ),
)
try {
  world.reset(cases[0], false)
  world.enableProfiling()
  let samples = 0
  const start = performance.now()
  while (!world.finished)
    await world.advance(80, () => {
      samples++
      world.frame(0)
    })
  console.log(
    JSON.stringify({
      wallMs: performance.now() - start,
      physicalSeconds: world.d.time,
      actualSamples: samples,
      phases: world.profile(),
      result: world.result(),
    }),
  )
} finally {
  await actor.release()
  d.delete()
  m.delete()
}
