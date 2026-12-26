import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defaultConfig, parseConfig, configuredNotebook, trainArgs } from '../src/training-lab/config'
import { parseEvidence, verifyFiles } from '../src/training-lab/evidence'
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
test('bounded config and exact CLI flags', () => {
  const c = parseConfig({
    ...defaultConfig,
    reward: { ...defaultConfig.reward, linear: 2.125 },
    skills: ['forward', 'left'],
  })
  assert.ok(trainArgs(c).includes('2.125'))
  assert.ok(trainArgs(c).includes('--reward-linear'))
  assert.throws(() => parseConfig({ ...c, worlds: 2048, horizon: 1024, updates: 200 }), /4 million/)
  assert.throws(() => parseConfig({ ...c, device: 'cpu' }), /Warp/)
  assert.throws(() => parseConfig({ ...c, backend: 'cpu', worlds: 65 }), /Worlds/)
  assert.throws(() => parseConfig({ ...c, skills: ['forward', 'forward'] }), /unique/)
  assert.throws(() => parseConfig({ ...c, reward: { ...c.reward, linear: NaN } }), /linear/)
  assert.throws(
    () => parseConfig({ ...c, reward: { ...c.reward, linear: 0, yaw: 0, upright: 0 } }),
    /positive/,
  )
  const notebook = configuredNotebook(read('notebooks/Learned_locomotion.ipynb'), c)
  const training = notebook.cells.find((p) => p.source.some((s) => s.includes('Exact flags')))
  assert.ok(training)
  assert.match(training.source.join(''), /"--reward-linear","2.125"/)
  assert.match(training.source.join(''), /"--modes","forward","left"/)
  assert.match(training.source.join(''), /resume_flags/)
  assert.equal(notebook.cells.filter((c) => c.cell_type === 'code').length, 5)
})
test('all recorded reports reconcile to exact policy manifest', async () => {
  for (const name of [
    'biped-ppo',
    'biped-decimation4',
    'quad-ppo',
    'quad4-ppo',
    'spot-ppo',
    'quad-multi-ppo',
    'quad-t4-ppo',
  ]) {
    const raw = read('reports/locomotion/' + name + '-evaluation.json'),
      e = parseEvidence(raw)
    assert.ok(e.training_history.length)
    assert.equal(e.holdout_onnx.total_trials, e.manifest.validation.episodes)
    const path =
      name === 'quad-multi-ppo'
        ? 'quad-multi/quad-ppo'
        : name === 'quad-t4-ppo'
          ? 'quad-t4/quad-ppo'
          : name
    if (name !== 'biped-decimation4') {
      const base = 'public/policies/locomotion/' + path
      const files = [
        new File([readFileSync(base + '.json')], 'manifest.json'),
        new File([readFileSync(base + '.onnx')], 'policy.onnx'),
      ]
      const pair = await verifyFiles(files, [e.manifest])
      assert.equal(pair.manifest.onnxSha256, e.manifest.onnxSha256)
      await assert.rejects(
        verifyFiles([files[0], new File(['bad'], 'policy.onnx')], [e.manifest]),
        /SHA-256/,
      )
    }
  }
  const raw = read('reports/locomotion/quad-ppo-evaluation.json')
  raw.holdout_onnx.total_passed--
  assert.throws(() => parseEvidence(raw), /counts/)
  raw.holdout_onnx.total_passed++
  raw.manifest.supportedSkills = ['back', 'stand']
  assert.throws(() => parseEvidence(raw), /contradict/)
})
