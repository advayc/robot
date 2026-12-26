import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { BadmintonWorld } from '../src/arena/badminton/world'
import { legalReturn, parseCoach, validatePolicy, policyAction } from '../src/arena/badminton/contract'

test('badminton scoring rejects passive hits, net collision, zero clearance and out-of-bounds landings', () => {
  const legal = { contact: true, active: true, netHit: false, clearance: 0.2, landing: [2, 0] as const }
  assert.equal(legalReturn(legal), true)
  assert.equal(legalReturn({ ...legal, active: false }), false)
  assert.equal(legalReturn({ ...legal, netHit: true }), false)
  assert.equal(legalReturn({ ...legal, clearance: 0 }), false)
  assert.equal(legalReturn({ ...legal, landing: [4.21, 0] }), false)
  assert.equal(legalReturn({ ...legal, landing: [2, 1.48] }), false)
  assert.throws(() => parseCoach('smash'))
  assert.throws(() => parseCoach('set speed to 10 m/s'))
  assert.deepEqual(parseCoach('set speed to 8 m/s'), { kind: 'serve', key: 'speed', value: 8 })
})
test('WASM matches independent native contact/drag and landing fixtures across repeated resets', async () => {
  const xml = readFileSync('public/arena/badminton.xml', 'utf8')
  const w = new BadmintonWorld(await load(), xml)
  try {
    for (const f of [
      {
        a: [6, 2.7, 1.85, 0.255],
        active: true,
        scored: true,
        landing: 1.6363508665204782,
        clearance: 0.16368957111103524,
      },
      {
        a: [7.5, 2.7, 2.05, 0.27],
        active: true,
        scored: true,
        landing: 3.7268335648692346,
        clearance: 0.7602107042187006,
      },
      { a: [9, 2.9, 1.45, 0.42], active: false, scored: false, landing: null, clearance: null },
      {
        a: [9, 2.7, 2.3, 0.42],
        active: false,
        scored: false,
        landing: 1.4579503103872293,
        clearance: 0.49694137321269205,
      },
      {
        a: [6, 2.7, 1.85, 0.255],
        active: true,
        scored: true,
        landing: 1.6363508665204782,
        clearance: 0.16368957111103524,
      },
    ]) {
      const [speed, serveHeight, racketHeight, delay] = f.a
      w.reset({ speed, serveHeight, racketHeight, delay })
      while (!w.finished) w.step()
      const r = w.result
      assert.equal(r.active, f.active)
      assert.equal(r.scored, f.scored)
      if (f.landing !== null) assert.ok(Math.abs(r.landing![0] - f.landing) < 1e-7)
      else assert.equal(r.landing, null)
      if (f.clearance !== null) assert.ok(Math.abs(r.clearance! - f.clearance) < 1e-7)
      else assert.equal(r.clearance, null)
    }
  } finally {
    w.dispose()
  }
})
test('bundled learned badminton policy binds exact model and physical contract', () => {
  const bytes = readFileSync('public/arena/badminton.xml')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const raw = JSON.parse(readFileSync('public/arena/badminton-policy.json', 'utf8'))
  const p = validatePolicy(raw, hash)
  assert.throws(() => validatePolicy(raw, '0'.repeat(64)))
  assert.throws(() =>
    validatePolicy({ ...raw, physicsContract: { ...raw.physicsContract, dragCoefficient: 0 } }, hash),
  )
  const a = policyAction(p, { speed: 7.5, serveHeight: 2.7, racketHeight: 2, delay: 0.2 })
  assert.ok(a.racketHeight >= 1.45 && a.racketHeight <= 2.5)
  assert.ok(a.delay >= 0.08 && a.delay <= 0.42)
})

test('exact exported learned action performs actual repeated legal returns in WASM', async () => {
  const bytes = readFileSync('public/arena/badminton.xml')
  const policy = validatePolicy(
    JSON.parse(readFileSync('public/arena/badminton-policy.json', 'utf8')),
    createHash('sha256').update(bytes).digest('hex'),
  )
  const w = new BadmintonWorld(await load(), bytes.toString())
  try {
    for (const [speed, serveHeight] of [
      [7.5, 2.7],
      [6.5, 2.65],
      [8.5, 2.8],
      [7.5, 2.7],
      [6.5, 2.65],
      [8.5, 2.8],
    ]) {
      w.reset(policyAction(policy, { speed, serveHeight, racketHeight: 2, delay: 0.2 }))
      while (!w.finished) w.step()
      assert.equal(w.result.active, true)
      assert.equal(w.result.netHit, false)
      assert.equal(w.result.scored, true)
    }
  } finally {
    w.dispose()
  }
})
