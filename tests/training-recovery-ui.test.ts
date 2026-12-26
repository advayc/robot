import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadRecoveryEvidence } from '../app/training/recovery-evidence'
import { recoveryDossier } from '../src/training-lab/recovery-benchmark'
import RecoveryBenchmarkPanel from '../app/training/recovery-benchmark'

test('static benchmark loader derives actual cases, raw source fingerprints and strict parity', () => {
  const b = loadRecoveryEvidence()
  assert.equal(b.releaseEligible, false)
  assert.equal(b.seed, 20270119)
  assert.equal(b.parityCases, 52)
  assert.equal(b.totalCases, 52)
  assert.equal(b.reports.length, 5)
  assert.deepEqual(
    b.models.map((m) => [m.id, m.nativeQualified, m.wasmQualified, m.parityPassed]),
    [
      ['g1-official', 13, 13, 13],
      ['go2-pd', 13, 13, 13],
      ['spot-ppo', 6, 6, 13],
      ['quad-t4-ppo', 13, 13, 13],
    ],
  )
  const spot = b.models[2],
    caseFailed = spot.cases.find((c) => c.id === 'axis-back')!
  assert.deepEqual(caseFailed.native.failed, ['ground'])
  assert.deepEqual(caseFailed.wasm.failed, ['ground'])
  assert.equal(caseFailed.parity, true)
  assert.equal(caseFailed.native.trace.length, 30)
  assert.equal(caseFailed.wasm.trace.length, 30)
  const d = recoveryDossier(b, spot, caseFailed)
  assert.equal(d.selected.id, 'axis-back')
  assert.equal(d.releaseEligible, false)
  assert.equal(d.configSha256, b.reports[0].sha256)
  assert.throws(() => recoveryDossier(b, { ...spot }, caseFailed), /recorded benchmark/)
  const html = renderToStaticMarkup(createElement(RecoveryBenchmarkPanel, { benchmark: b }))
  assert.match(html, /Same reset task, different bodies/)
  assert.match(html, /52\/52/)
  assert.match(html, /6\/13/)
  assert.match(html, /not falls/)
  assert.match(html, /No cross-embodiment ranking/)
  assert.match(html, /Recovery benchmark body/)
  assert.match(html, /Recorded physical gate results by source model; fixed source order/)
})
