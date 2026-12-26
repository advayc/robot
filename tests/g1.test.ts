import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { G1World, validateG1Spec } from '../src/embodiments/g1'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'

test('complete official G1 mesh and original 29 position servos hold squat and return in real MuJoCo WASM', async () => {
  const root = 'public/embodiments/g1'
  const spec = validateG1Spec(JSON.parse(await readFile(root + '.json', 'utf8')))
  const xml = await readFile(root + '.xml')
  const glb = await readFile(root + '.glb')
  assert.equal(createHash('sha256').update(xml).digest('hex'), spec.xmlSha256)
  assert.equal(createHash('sha256').update(glb).digest('hex'), spec.glbSha256)
  await MeshoptDecoder.ready
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  const model = await io.read(root + '.glb')
  const meshes = model
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh())
  assert.equal(
    meshes.reduce(
      (n, x) =>
        n +
        x
          .getMesh()!
          .listPrimitives()
          .reduce(
            (total, p) =>
              total + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION')!.getCount()) / 3,
            0,
          ),
      0,
    ),
    393270,
  )
  const engine = await load()
  const world = new G1World(engine, xml.toString('utf8'), spec)
  const sample = () => ({
    ...world.pose,
    pads: world.padContacts,
    feet: world.footContacts,
    time: world.time,
  })
  try {
    assert.equal(world.bodies.size, 30)
    assert.equal(world.feet.size, 8)
    const initial = sample()
    assert.ok(Math.abs(initial.z - 0.791614) < 0.001 && initial.feet === 2 && initial.pads === 8)
    let peak = 0
    for (const _ of world.move('crouch')) peak = Math.max(peak, world.pose.tilt)
    const squat = sample()
    assert.ok(Math.abs(squat.z - 0.760379) < 0.002 && squat.feet === 2 && squat.pads === 8)
    assert.equal(squat.time, 3)
    for (const _ of world.move('stand')) peak = Math.max(peak, world.pose.tilt)
    const stand = sample()
    assert.ok(Math.abs(stand.z - initial.z) < 0.002 && stand.feet === 2 && stand.pads === 8)
    assert.equal(stand.time, 6)
    assert.ok(peak < 0.1)
    assert.throws(() => world.step(Array(29).fill(100)), /control range/)
    assert.equal(world.time, 6)
    world.reset()
    assert.equal(world.time, 0)
    console.log(JSON.stringify({ initial, squat, stand, peakTiltRadians: peak }))
  } finally {
    world.dispose()
  }
  const wrong = { ...spec, actuatorNames: [...spec.actuatorNames].reverse() }
  assert.throws(() => new G1World(engine, xml.toString('utf8'), wrong), /order/)
})
