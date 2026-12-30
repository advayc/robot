import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Quaternion, Vector3 } from 'three'
import { setGeomRotation } from '../src/arena/view'
import {
  BASKETBALL,
  parseCoach,
  policyPower,
  scoreCrossing,
  validateAction,
  validatePolicy,
} from '../src/arena/contract'

test('geometry reads a row-major rotation at its own offset', () => {
  const matrices = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 1, 0, 0, 0, 0, 1]
  const q = setGeomRotation(new Quaternion(), matrices, 9)
  const rotated = new Vector3(1, 0, 0).applyQuaternion(q)
  assert.ok(rotated.distanceTo(new Vector3(0, 1, 0)) < 1e-12)
  assert.equal(setGeomRotation(q, matrices, 0).w, 1)
})

test('score gate only accepts descending crossings through clear opening after paddle contact', () => {
  const b = [2.5, 0, 2.2] as const
  const a = [2.7, 0, 2.1] as const
  const crossing = scoreCrossing([2.4, 0.1, 2.2], [3.2, -0.3, 2], 2.6, true)
  assert.ok(crossing?.made && crossing.offset < 1e-12)
  assert.equal(scoreCrossing(b, a, 2.6, true)?.made, true)
  assert.equal(scoreCrossing(b, a, 2.6, false)?.made, false)
  assert.equal(scoreCrossing(b, a, 2.2, true)?.made, false)
  assert.equal(scoreCrossing(a, b, 2.6, true), null)
  assert.equal(scoreCrossing([2.6, 0, 2.1], [2.6, 0, 2.0], 2.6, true), null)
  assert.equal(scoreCrossing([2.6, 0.17, 2.2], [2.6, 0.17, 2.1], 2.6, true)?.made, false)
})
test('invalid commands and out-of-envelope actions cannot silently actuate the robot', () => {
  assert.deepEqual(parseCoach('Shoot at 70% power'), { kind: 'shoot', power: 0.7 })
  assert.deepEqual(parseCoach('set distance to 2.5 m'), { kind: 'distance', distance: 2.5 })
  assert.deepEqual(parseCoach('learned shot'), { kind: 'learned-shot' })
  assert.throws(() => parseCoach('shoot at 140%'))
  assert.throws(() => parseCoach('set distance to 4 m'))
  assert.throws(() => parseCoach('shoot and then dunk'))
  assert.throws(() => validateAction({ distance: 2.6, power: NaN }))
})
test('learned coefficients load only against exact XML/action/scoring hash and bounds', () => {
  const xml = readFileSync('public/arena/basketball.xml')
  const hash = createHash('sha256').update(xml).digest('hex')
  const manifest = JSON.parse(readFileSync('public/arena/basketball-policy.json', 'utf8'))
  const policy = validatePolicy(manifest, hash)
  assert.equal(policyPower(policy, BASKETBALL.initialRange), policy.coefficients[0])
  assert.ok(policyPower(policy, BASKETBALL.minRange) < policyPower(policy, BASKETBALL.maxRange))
  assert.throws(() => policyPower(policy, 3.01))
  assert.throws(() => validatePolicy(manifest, '0'.repeat(64)))
  assert.throws(() =>
    validatePolicy({ ...manifest, observation: { ...manifest.observation, max: 4 } }, hash),
  )
})

test('repeat exact WASM training-contract shots across resets without corrupting borrowed warning state', async () => {
  const [{ default: load }, { ArenaWorld }] = await Promise.all([
    import('@mujoco/mujoco'),
    import('../src/arena/world'),
  ])
  const xml = readFileSync('public/arena/basketball.xml')
  const hash = createHash('sha256').update(xml).digest('hex')
  const policy = validatePolicy(
    JSON.parse(readFileSync('public/arena/basketball-policy.json', 'utf8')),
    hash,
  )
  const world = new ArenaWorld(await load(), xml.toString())
  try {
    for (const distance of [2.6, 2.96, 2.21, 2.57, 2.6, 2.96, 2.21, 2.57]) {
      world.reset({ distance, power: policyPower(policy, distance) })
      while (!world.finished) world.step()
      assert.equal(world.contact, true)
      assert.equal(world.result.made, true)
      assert.ok(world.result.crossing!.offset <= policy.scoringRadiusMeters)
    }
  } finally {
    world.dispose()
  }
})
