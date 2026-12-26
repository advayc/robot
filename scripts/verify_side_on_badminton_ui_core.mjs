/** Actual free-held badminton, independent measured cold states, live exact
 * ONNX actor, full physical contact, drag, net and impact passivity gates. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { createSideOnPhysics } from '../src/arena/side-on-badminton/physics.js'
const [dir, actorPath, mode = 'all'] = process.argv.slice(2)
if (!dir || !actorPath)
  throw Error(
    'Usage: node scripts/verify_side_on_badminton_wasm.mjs <contract-dir> <exact actor.onnx> [nominal|all]',
  )
const xml = await readFile(dir + '/g1-side-on-badminton.xml'),
  p = JSON.parse(await readFile(dir + '/g1-side-on-badminton.json', 'utf8')),
  onnx = await readFile(actorPath)
const sha = (b) => createHash('sha256').update(b).digest('hex')
assert.equal(sha(xml), p.modelSha256)
assert.equal(sha(onnx), p.actorSha256)
ort.env.wasm.numThreads = 1
const [engine, actor] = await Promise.all([
  load(),
  ort.InferenceSession.create(new Uint8Array(onnx), { executionProviders: ['wasm'] }),
])
const m = engine.MjModel.from_xml_string(xml.toString()),
  d = new engine.MjData(m),
  physics = createSideOnPhysics(engine, m, d, p, actor, ort)
try {
  const cases = mode === 'nominal' ? [p.nominal] : p.cases,
    results = []
  for (const c of cases) {
    const row = { index: c.index, movingGripQualified: c.movingGripQualified }
    if (c.movingGripQualified) {
      for (const label of ['active', 'passive']) {
        const g = physics.run(c, label)
        let step
        do {
          step = await g.next()
        } while (!step.done)
        row[label] = step.value
      }
      console.log(c.index, row.active.legalReturn, row.active.clearanceM, row.passive.legalReturn)
    }
    results.push(row)
    await writeFile(
      dir + '/ui-core-' + mode + '.json',
      JSON.stringify(
        { backend: 'Actual shared worker core', modelSha256: p.modelSha256, caseSeed: p.seed, results },
        null,
        2,
      ) + '\n',
    )
  }
} finally {
  await actor.release()
  physics.close()
}
