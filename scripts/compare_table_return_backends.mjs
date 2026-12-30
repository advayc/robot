/** Predeclared paired independent cross-backend evidence gate. Both reports
 * come from live physics and inference, not physical state playback. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { TABLE_ASSETS } from '../src/arena/table-tennis/contract.ts'
const [dir] = process.argv.slice(2)
if (!dir) throw Error('Usage: node scripts/compare_table_return_backends.mjs <contract-dir>')
const native = JSON.parse(await readFile(dir + '/independent-native-same-actor.json', 'utf8')),
  wasm = JSON.parse(await readFile(dir + '/independent-wasm.json', 'utf8')),
  bank = JSON.parse(await readFile(dir + '/independent-cases.json', 'utf8'))
assert.equal(native.backend, 'Native MuJoCo with live pinned ONNX Runtime WASM inference worker')
assert.equal(wasm.backend, 'Actual MuJoCo WASM with live pinned ONNX actor')
assert.equal(bank.cases.length, 12)
assert.equal(bank.modelSha256, TABLE_ASSETS.xml)
assert.ok(Number.isSafeInteger(bank.seed))
assert.equal(native.modelSha256, bank.modelSha256)
assert.equal(wasm.modelSha256, bank.modelSha256)
assert.equal(native.caseSeed, bank.seed)
assert.equal(wasm.caseSeed, bank.seed)
assert.equal(native.results.length, 12)
assert.equal(wasm.results.length, 12)
const compare = []
let classified = 0,
  energy = 0,
  grip = 0,
  recovery = 0,
  clearanceCompared = 0,
  clearanceMissing = 0,
  maxClearanceDelta = 0,
  maxLandingDelta = 0,
  clearancePass = 0
for (let i = 0; i < bank.cases.length; i++) {
  const n = native.results[i],
    w = wasm.results[i],
    c = bank.cases[i]
  assert.equal(c.index, i)
  assert.equal(typeof c.movingGripQualified, 'boolean')
  assert.equal(n.index, i)
  assert.equal(w.index, i)
  assert.equal(n.movingGripQualified, c.movingGripQualified)
  assert.equal(w.movingGripQualified, c.movingGripQualified)
  if (!c.movingGripQualified) {
    compare.push({ index: i, movingGripQualified: false })
    continue
  }
  for (const mode of ['active', 'passive']) {
    const a = n[mode],
      b = w[mode]
    assert.deepEqual(a.feed, c.coldFeed)
    assert.deepEqual(a.params, c[mode + 'Params'])
    assert.equal(b.backend, 'Actual MuJoCo WASM + ONNX Runtime WASM')
    assert.equal(b.modelSha256, bank.modelSha256)
    assert.equal(b.actorSha256, TABLE_ASSETS.actor)
    for (const result of [a, b]) {
      for (const key of ['legalReturn', 'actualTableEnergyValid', 'retainedGrip', 'recovered'])
        assert.equal(typeof result[key], 'boolean', `Case ${i} ${mode}: invalid ${key}`)
      const clearance = result.outgoingClearanceM
      assert.ok(clearance === null || Number.isFinite(clearance))
      if (result.legalReturn) assert.ok(clearance > 0, `Case ${i} ${mode}: missing legal crossing`)
    }
    const legalMatch = a.legalReturn === b.legalReturn
    classified += Number(legalMatch)
    energy += Number(a.actualTableEnergyValid && b.actualTableEnergyValid)
    grip += Number(a.retainedGrip && b.retainedGrip)
    recovery += Number(a.recovered && b.recovered)
    let clearanceDelta = null,
      landingDelta = null,
      cpass = true
    if ((a.outgoingClearanceM === null) !== (b.outgoingClearanceM === null)) {
      clearanceMissing++
      cpass = false
    } else if (a.outgoingClearanceM !== null) {
      clearanceDelta = Math.abs(a.outgoingClearanceM - b.outgoingClearanceM)
      clearanceCompared++
      maxClearanceDelta = Math.max(maxClearanceDelta, clearanceDelta)
      cpass = clearanceDelta < 0.02
      if (cpass) clearancePass++
    }
    if (a.outBounce.length && b.outBounce.length) {
      landingDelta = Math.hypot(...a.outBounce[0].position.map((v, j) => v - b.outBounce[0].position[j]))
      maxLandingDelta = Math.max(maxLandingDelta, landingDelta)
    }
    compare.push({
      index: i,
      mode,
      legalMatch,
      nativeLegal: a.legalReturn,
      wasmLegal: b.legalReturn,
      nativeEnergyValid: a.actualTableEnergyValid,
      wasmEnergyValid: b.actualTableEnergyValid,
      nativeGrip: a.retainedGrip,
      wasmGrip: b.retainedGrip,
      nativeRecovered: a.recovered,
      wasmRecovered: b.recovered,
      clearanceDeltaM: clearanceDelta,
      clearancePass: cpass,
      landingDeltaM: landingDelta,
    })
  }
}
const summary = {
  modelSha256: bank.modelSha256,
  seed: bank.seed,
  contexts: bank.cases.length,
  physicsCasesCompared: compare.filter((x) => x.mode).length,
  legalClassificationMatches: classified,
  allEnergyValid: energy,
  allGripRetained: grip,
  allRecovered: recovery,
  nativeActiveLegal: compare.filter((x) => x.mode === 'active' && x.nativeLegal).length,
  wasmActiveLegal: compare.filter((x) => x.mode === 'active' && x.wasmLegal).length,
  nativePassiveLegal: compare.filter((x) => x.mode === 'passive' && x.nativeLegal).length,
  wasmPassiveLegal: compare.filter((x) => x.mode === 'passive' && x.wasmLegal).length,
  clearanceToleranceM: 0.02,
  clearanceCompared,
  clearancePass,
  clearanceMissing,
  maxClearanceDeltaM: maxClearanceDelta,
  maxLandingDeltaM: maxLandingDelta,
  rows: compare,
}
summary.qualified =
  summary.physicsCasesCompared === 24 &&
  classified === 24 &&
  energy === 24 &&
  grip === 24 &&
  recovery === 24 &&
  clearanceCompared > 0 &&
  clearanceMissing === 0 &&
  clearancePass === clearanceCompared &&
  summary.nativePassiveLegal === 0 &&
  summary.wasmPassiveLegal === 0
await writeFile(dir + '/independent-parity-summary.json', JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify({ ...summary, rows: undefined }))
if (!summary.qualified) process.exitCode = 1
