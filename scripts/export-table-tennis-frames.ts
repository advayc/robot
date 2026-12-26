/** Offline actual solver samples for a true 1× 60fps film, not a gameplay
 * input. No interpolated robot/ball motion or altered simulation timestep. */
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import {
  TABLE_ASSETS,
  hashBytes,
  validateTableContract,
  type ColdContract,
  type Bank,
  type Frame,
} from '../src/arena/table-tennis/contract'
import { TableTennisPhysics } from '../src/arena/table-tennis/physics'
const [out, ...requested] = process.argv.slice(2)
if (!out)
  throw Error('Usage: tsx scripts/export-table-tennis-frames.ts <output-directory> [case-indices...]')
const indices = requested.length ? requested.map(Number) : [0, 1],
  dir = 'public/arena/table-tennis',
  actorPath = process.env.TABLE_ACTOR_PATH ?? 'public/policies/unitree-g1/velocity.onnx'
const [xml, contractBytes, bankBytes, actorBytes] = await Promise.all([
  readFile(dir + '/g1-table-tennis.xml'),
  readFile(dir + '/g1-table-tennis.json'),
  readFile(dir + '/independent-cases.json'),
  readFile(actorPath),
])
for (const [b, h] of [
  [xml, TABLE_ASSETS.xml],
  [contractBytes, TABLE_ASSETS.nominal],
  [bankBytes, TABLE_ASSETS.independent],
  [actorBytes, TABLE_ASSETS.actor],
] as const)
  if ((await hashBytes(b)) !== h) throw Error('Production physical asset hash mismatch')
const contract = JSON.parse(contractBytes.toString()) as ColdContract,
  cases = validateTableContract(contract, JSON.parse(bankBytes.toString()) as Bank)
if (indices.some((i) => !Number.isInteger(i) || !cases[i])) throw Error('Unknown physical case')
ort.env.wasm.numThreads = 1
const [engine, actor] = await Promise.all([
  load(),
  ort.InferenceSession.create(new Uint8Array(actorBytes), { executionProviders: ['wasm'] }),
])
const m = engine.MjModel.from_xml_string(xml.toString()),
  d = new engine.MjData(m),
  world = new TableTennisPhysics(engine, m, d, contract, async (obs) =>
    Float32Array.from(
      (await actor.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions.data as Float32Array,
    ),
  )
await mkdir(out, { recursive: true })
try {
  const manifest = {
    modelSha256: TABLE_ASSETS.xml,
    actorSha256: TABLE_ASSETS.actor,
    dt: 0.00025,
    fps: 60,
    scope:
      'Actual offline physical solver samples. Renderer displays sampled transforms at true timeline speed; this is not live gameplay.',
    meta: world.renderMeta(),
    episodes: [] as unknown[],
  }
  for (const i of indices) {
    world.reset(cases[i], false)
    const samples: Frame[] = [world.frame(0)],
      start = performance.now()
    while (!world.finished)
      await world.advance(80, () => samples.push(world.frame((performance.now() - start) / 1000)))
    if (samples.length !== 181 || world.tick !== 12000) throw Error('Missing actual 60Hz sample times')
    const dims = [
        samples[0].bodyPos.length,
        samples[0].bodyQuat.length,
        samples[0].geomPos.length,
        samples[0].geomMat.length,
      ],
      stride = dims.reduce((a, b) => a + b, 0),
      packed = new Float64Array(stride * samples.length)
    for (const [j, f] of samples.entries()) {
      let k = j * stride
      for (const array of [f.bodyPos, f.bodyQuat, f.geomPos, f.geomMat]) {
        packed.set(array, k)
        k += array.length
      }
    }
    const bin = `episode-${i}.f64`
    await writeFile(join(out, bin), Buffer.from(packed.buffer))
    const report = {
      caseIndex: i,
      label: cases[i].label,
      dims,
      stride,
      bin,
      frames: samples.map((f) => ({ time: f.time, result: f.result, finished: f.finished })),
      wallSeconds: (performance.now() - start) / 1000,
      finalResult: world.result(),
      actualSolverTicks: world.tick,
    }
    await writeFile(join(out, `episode-${i}.json`), JSON.stringify(report, null, 2) + '\n')
    manifest.episodes.push({
      caseIndex: i,
      label: cases[i].label,
      metadata: `episode-${i}.json`,
      binary: bin,
      legal: report.finalResult.legal,
      actualSamples: samples.length,
    })
    console.log(i, report.finalResult.legal, report.wallSeconds)
  }
  await writeFile(join(out, 'film-manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
} finally {
  await actor.release()
  d.delete()
  m.delete()
}
