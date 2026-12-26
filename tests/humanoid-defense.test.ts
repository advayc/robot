import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { PairedDefenseWorld } from '../src/humanoid-defense/world'
test('two actual official articulated G1 bodies remain supported, observe a physical hand contact and recover in exact WASM court', async () => {
  const xml = readFileSync('public/humanoid-defense/court.xml', 'utf8'),
    spec = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')),
    report = JSON.parse(readFileSync('public/humanoid-defense/report.json', 'utf8'))
  assert.equal(createHash('sha256').update(xml).digest('hex'), report.modelSha256)
  const w = new PairedDefenseWorld(await load(), xml, spec)
  try {
    for (let repeat = 0; repeat < 2; repeat++) {
      if (repeat) w.reset()
      assert.equal(w.state, 'standing')
      assert.equal(w.bodies.size, 60)
      assert.deepEqual(w.metrics.footContacts, [2, 2])
      assert.throws(() => w.begin('release'))
      for (const stage of ['guard', 'release', 'recover'] as const) {
        w.begin(stage)
        while (w.active) w.step()
      }
      assert.equal(w.state, 'done')
      assert.deepEqual(w.metrics.padContacts, [8, 8])
      assert.ok(w.metrics.heights.every((z) => Math.abs(z - 0.792) < 0.015))
      assert.equal(w.handContact?.geom, 'a_left_rubber_hand_contact')
      assert.equal(w.handContact?.step, report.phases[2].firstHandContact.step)
      assert.ok(w.contactNames.includes('floor'))
      for (const [i, r] of w.phaseResults.entries()) {
        assert.deepEqual(r.minFeet, [2, 2])
        assert.ok(r.peakTilt.every((v) => v < 0.16))
        assert.ok(r.end.heights.every((h, j) => Math.abs(h - report.phases[i].end.heights[j]) < 1e-5))
      }
      console.log(JSON.stringify(w.phaseResults))
    }
  } finally {
    w.dispose()
  }
})
