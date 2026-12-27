import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as T from 'three'
import {
  COURT_CAMERA,
  racketHead,
  shuttleFeathers,
  skirtEnvelope,
} from '../src/arena/side-on-badminton/equipment'
import { ASSETS, type Contract } from '../src/arena/side-on-badminton/contract'

const XML = 'public/arena/side-on-badminton/g1-side-on-badminton.xml'
const xml = readFileSync(XML, 'utf8')

function meshPoints(group: T.Group, cb: (mesh: T.Mesh, vertex: T.Vector3) => void) {
  group.updateMatrixWorld(true)
  group.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return
    const positions = obj.geometry.getAttribute('position')
    for (let i = 0; i < positions.count; i++)
      cb(obj, new T.Vector3().fromBufferAttribute(positions, i).applyMatrix4(obj.matrixWorld))
    obj.geometry.dispose()
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) m.dispose()
  })
}

test('open shuttle and smooth racket detail fit the actual compiled WASM contact geometries', async () => {
  assert.equal(createHash('sha256').update(xml).digest('hex'), ASSETS.xml)
  const e = await load(),
    m = e.MjModel.from_xml_string(xml)
  try {
    const id = (n: string) => e.mj_name2id(m, 5, n)
    const skirt = id('shuttle_skirt'),
      data = m.geom_dataid[skirt],
      start = m.mesh_vertadr[data] * 3
    assert.ok(skirt >= 0 && data >= 0)
    const vertices = Array.from(
      m.mesh_vert.slice(start, start + m.mesh_vertnum[data] * 3) as Float32Array,
    )
    const env = skirtEnvelope(vertices),
      group = shuttleFeathers(vertices)
    assert.ok(group.getObjectByName('visual-16-feather-vanes'))
    assert.ok(group.getObjectByName('visual-16-quills'))
    assert.ok(Math.abs(env.upperRadius - 0.031) < 1e-6)
    assert.ok(Math.abs(env.lowerRadius - 0.013) < 1e-6)
    assert.ok(Math.abs(env.upperZ - env.lowerZ - 0.058) < 1e-6)
    // Verify every generated vertex, not just the nominal dimensions. The
    // collision mesh is a regular 20-sided frustum, not an infinite cone.
    let featherPoints = 0
    meshPoints(group, (obj, p) => {
      featherPoints++
      const t = (p.z - env.lowerZ) / (env.upperZ - env.lowerZ)
      assert.ok(t >= -2e-5 && t <= 1 + 2e-5, 'outside axial envelope')
      const inradius =
        (env.lowerRadius + t * (env.upperRadius - env.lowerRadius)) * Math.cos(Math.PI / 20)
      for (let i = 0; i < 20; i++) {
        const a = ((2 * i + 1) * Math.PI) / 20
        assert.ok(
          p.x * Math.cos(a) + p.y * Math.sin(a) <= inradius + 2e-6,
          `outside feather hull ${obj.name}: ${p.toArray()} t=${t} excess=${p.x * Math.cos(a) + p.y * Math.sin(a) - inradius}`,
        )
      }
      if (t > 0.95) assert.ok(Math.hypot(p.x, p.y) > env.upperRadius * 0.83, 'broad end must stay open')
    })
    assert.ok(featherPoints > 2500)

    const face = id('racket_face'),
      faceSize = Array.from(m.geom_size.slice(face * 3, face * 3 + 3) as Float64Array),
      radius = m.geom_size[id('racket_rim_0') * 3]
    assert.equal(radius, 0.006)
    const head = racketHead(faceSize, radius)
    const facePosition = new T.Vector3(
        ...Array.from(m.geom_pos.slice(face * 3, face * 3 + 3) as Float64Array),
      ),
      quat = Array.from(m.geom_quat.slice(face * 4, face * 4 + 4) as Float64Array),
      inv = new T.Quaternion(quat[1], quat[2], quat[3], quat[0]).invert()
    const rims = Array.from({ length: 24 }, (_, i) => {
      const r = id('racket_rim_' + i),
        p = new T.Vector3(...Array.from(m.geom_pos.slice(r * 3, r * 3 + 3) as Float64Array))
          .sub(facePosition)
          .applyQuaternion(inv),
        q = Array.from(m.geom_quat.slice(r * 4, r * 4 + 4) as Float64Array),
        z = new T.Vector3(0, 0, m.geom_size[r * 3 + 1])
          .applyQuaternion(new T.Quaternion(q[1], q[2], q[3], q[0]))
          .applyQuaternion(inv)
      return new T.Line3(p.clone().sub(z), p.clone().add(z))
    })
    const nearest = new T.Vector3()
    let racketPoints = 0
    meshPoints(head, (obj, p) => {
      racketPoints++
      if (obj.name === 'visual-43-strings') {
        assert.ok(Math.abs(p.x) <= faceSize[0])
        assert.ok(Math.hypot(p.y / faceSize[1], p.z / faceSize[2]) <= 0.99)
      } else {
        // Frame/trim are inside actual solver rim capsules, including the
        // small sagitta between the original straight capsule segments.
        const dist = Math.min(...rims.map((r) => r.closestPointToPoint(p, true, nearest).distanceTo(p)))
        assert.ok(dist <= radius + 1e-7, 'frame escapes actual rim')
      }
    })
    assert.ok(racketPoints > 2500)
  } finally {
    m.delete()
  }
})

test('actual WASM free racket has Earth gravity, no gravity compensation and geometry-dependent floor contact', async () => {
  const e = await load(),
    m = e.MjModel.from_xml_string(xml),
    d = new e.MjData(m)
  try {
    assert.equal(m.opt.timestep, 0.0005)
    assert.deepEqual(Array.from(m.opt.gravity), [0, 0, -9.81])
    const racket = e.mj_name2id(m, 1, 'sports_racket'),
      shuttle = e.mj_name2id(m, 1, 'sports_shuttle'),
      rj = e.mj_name2id(m, 3, 'racket_free'),
      sj = e.mj_name2id(m, 3, 'sports_shuttle_free'),
      q = m.jnt_qposadr[rj],
      v = m.jnt_dofadr[rj],
      sq = m.jnt_qposadr[sj],
      sv = m.jnt_dofadr[sj],
      floor = e.mj_name2id(m, 5, 'floor')
    assert.equal(m.jnt_type[rj], 0)
    assert.equal(m.jnt_type[sj], 0)
    assert.equal(m.body_mass[racket], 0.088)
    assert.equal(m.body_mass[shuttle], 0.005)
    assert.equal(m.body_gravcomp[racket], 0)
    assert.equal(m.body_gravcomp[shuttle], 0)
    assert.deepEqual(Array.from(m.body_ipos.slice(racket * 3, racket * 3 + 3)), [0.235, 0, 0])
    assert.deepEqual(
      Array.from(m.body_inertia.slice(racket * 3, racket * 3 + 3)),
      [0.00034, 0.0026, 0.0027],
    )
    assert.equal(m.neq, 0)
    const drops: Array<number> = []
    for (const orientation of [
      [1, 0, 0, 0],
      [Math.SQRT1_2, 0, Math.SQRT1_2, 0],
    ]) {
      e.mj_resetData(m, d)
      // One isolated cold initialization, no pose or velocity writes during
      // the drop. Nearby equipment and robot cannot touch the falling racket.
      d.qpos.set([4, -4, 2.4, ...orientation], q)
      d.qpos.set([-2, -3, 2.4, 1, 0, 0, 0], sq)
      d.qvel.fill(0)
      e.mj_forward(m, d)
      const z0 = d.xipos[racket * 3 + 2]
      let contact = 0
      for (let i = 0; i < 2000; i++) {
        e.mj_step(m, d)
        if (i === 999) {
          assert.ok(Math.abs(d.qvel[v + 2] + 4.905) < 1e-9)
          // The solver's displayed xipos is the previous 0.5 ms step.
          assert.ok(Math.abs(z0 - d.xipos[racket * 3 + 2] - 1.22625) < 0.003)
        }
        if (i < 600) assert.ok(Math.abs(d.qvel[v + 2] + 9.81 * d.time) < 1e-9)
        const contacts = d.contact
        try {
          for (let k = 0; k < d.ncon; k++) {
            const c = contacts.get(k)!
            if (
              c.dist <= 0 &&
              ((c.geom1 === floor && m.geom_bodyid[c.geom2] === racket) ||
                (c.geom2 === floor && m.geom_bodyid[c.geom1] === racket))
            )
              contact = d.time
            c.delete()
          }
        } finally {
          contacts.delete()
        }
        if (contact) break
      }
      assert.ok(contact > 0.59 && contact < 0.72)
      drops.push(contact)
    }
    assert.ok(drops[0] - drops[1] > 0.07)
    e.mj_resetData(m, d)
    d.qpos.set([4, -4, 2.4, 1, 0, 0, 0], q)
    d.qpos.set([-2, -3, 2.4, 1, 0, 0, 0], sq)
    d.qvel.fill(0)
    e.mj_forward(m, d)
    // Vertical, cork-down fall: actual live drag law, zero cross-product
    // torque by symmetry. This is a diagnostic, not a modified sport feed.
    for (let i = 0; i < 1000; i++) {
      const vel = d.qvel[sv + 2]
      const force = -0.001 * Math.abs(vel) * vel
      assert.ok(force * vel <= 0)
      d.xfrc_applied[shuttle * 6 + 2] = force
      e.mj_step(m, d)
    }
    assert.ok(Math.abs(d.qvel[sv + 2] - -4.235027287324132) < 1e-9)
    console.log(
      'Actual WASM racket floor contacts (s)',
      drops,
      'drag shuttle at 0.5s (m/s)',
      d.qvel[sv + 2],
    )
  } finally {
    d.delete()
    m.delete()
  }
})

test('the default front-side court camera includes the actual 13 cold shuttle feeds and player silhouette', () => {
  const contract = JSON.parse(
    readFileSync('public/arena/side-on-badminton/g1-side-on-badminton.json', 'utf8'),
  ) as Contract
  for (const aspect of [1150 / 650, 1, 0.7]) {
    const camera = new T.PerspectiveCamera(40, aspect, 0.015, 100)
    camera.up.set(0, 0, 1)
    camera.position.set(...COURT_CAMERA.position)
    camera.lookAt(new T.Vector3(...COURT_CAMERA.target))
    camera.updateMatrixWorld()
    for (const c of [contract.nominal, ...contract.cases]) {
      const q = c.initialMeasuredMovingGripState.qpos
      for (const p of [c.coldShuttleQpos.slice(0, 3), [q[0], q[1], 0.05], [q[0], q[1], 1.31]]) {
        const v = new T.Vector3(p[0], p[1], p[2]).project(camera)
        assert.ok(Math.abs(v.x) < 0.83 && Math.abs(v.y) < 0.83 && Math.abs(v.z) < 1)
      }
    }
  }
})
