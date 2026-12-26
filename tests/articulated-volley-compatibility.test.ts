import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'

test('actual articulated G1 WASM model isolates 29 actor channels from 14 source finger motors', async () => {
  const dir = process.env.G1_POLICY_DIR || 'public/policies/unitree-g1'
  const report = JSON.parse(
    readFileSync('reports/volleyball/receive-set/articulated-compatibility.json', 'utf8'),
  )
  const native = report.results as { command: number[]; displacementM: number[]; passed: boolean }[]
  const xml = readFileSync('reports/volleyball/receive-set/articulated-court.xml')
  const actor = readFileSync(dir + '/velocity.onnx')
  const manifest = JSON.parse(readFileSync(dir + '/manifest.json', 'utf8'))
  const digest = (x: Uint8Array) => createHash('sha256').update(x).digest('hex')
  assert.equal(digest(xml), report.derivedSha256)
  assert.equal(digest(actor), report.sourcePolicySha256)
  assert.equal(digest(readFileSync(dir + '/physics.xml')), report.sourcePhysicsSha256)
  const engine = await load(),
    m = engine.MjModel.from_xml_string(xml.toString()),
    d = new engine.MjData(m)
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(actor), {
    executionProviders: ['wasm'],
  })
  try {
    assert.deepEqual([m.nq, m.nv, m.nu, m.neq], [57, 55, 43, 0])
    assert.equal(m.opt.timestep, 0.005)
    const jids = (manifest.jointNames as string[]).map((n) => engine.mj_name2id(m, 3, n))
    const q = jids.map((j) => m.jnt_qposadr[j]),
      v = jids.map((j) => m.jnt_dofadr[j])
    const motors = jids.map((j) =>
      Array.from({ length: m.nu }, (_, a) => a).find((a) => m.actuator_trnid[2 * a] === j)!,
    )
    const fingers = Object.entries(report.fingerTargets as Record<string, number>).map(([n, target]) => {
      const jid = engine.mj_name2id(m, 3, n),
        aid = Array.from({ length: m.nu }, (_, a) => a).find((a) => m.actuator_trnid[2 * a] === jid)!
      assert.ok(jid >= 0 && aid >= 0 && !motors.includes(aid))
      return { aid, target }
    })
    assert.equal(new Set(motors).size, 29)
    assert.equal(new Set(fingers.map((x) => x.aid)).size, 14)
    const floor = engine.mj_name2id(m, 5, 'floor'),
      ball = engine.mj_name2id(m, 5, 'volleyball')
    const footIds = new Set(
      ['left', 'right'].flatMap((s) =>
        Array.from({ length: 7 }, (_, i) => engine.mj_name2id(m, 5, `${s}_foot${i + 1}_collision`)),
      ),
    )
    const rows = []
    for (const row of native) {
      assert.equal(row.passed, true)
      engine.mj_resetDataKeyframe(m, d, 0)
      engine.mj_forward(m, d)
      const start = [...d.qpos.slice(0, 3)],
        prior = new Float32Array(29)
      let phase = 0,
        minHeight = 2,
        tilt = 0,
        peak = 0,
        support = 0
      for (let k = 0; k < 400; k++) {
        phase = (phase + 0.02 / 0.6) % 1
        const [w, x, y, z] = Array.from(d.qpos.slice(3, 7) as Float64Array)
        const gravity = [-2 * (x * z - w * y), -2 * (y * z + w * x), -(1 - 2 * (x * x + y * y))]
        const gait =
          Math.hypot(...row.command) < 0.1
            ? [0, 0]
            : [Math.sin(phase * 2 * Math.PI), Math.cos(phase * 2 * Math.PI)]
        const obs = Float32Array.from([
          ...d.qvel.slice(3, 6),
          ...gravity,
          ...row.command,
          ...gait,
          ...q.map((j, i) => d.qpos[j] - manifest.defaultJointPos[i]),
          ...v.map((j) => d.qvel[j]),
          ...prior,
        ])
        assert.equal(obs.length, 98)
        const out = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
        assert.deepEqual(out.dims, [1, 29])
        prior.set(out.data as Float32Array)
        motors.forEach((aid, i) => {
          d.ctrl[aid] = manifest.defaultJointPos[i] + manifest.actionScale[i] * prior[i]
        })
        fingers.forEach(({ aid, target }) => {
          d.ctrl[aid] = target
        })
        for (let k2 = 0; k2 < 4; k2++) {
          engine.mj_step(m, d)
          minHeight = Math.min(minHeight, d.qpos[2])
          tilt = Math.max(tilt, 2 * Math.asin(Math.min(1, Math.hypot(d.qpos[4], d.qpos[5]))))
          for (let a = 0; a < m.nu; a++)
            peak = Math.max(
              peak,
              Math.abs(d.actuator_force[a]) /
                Math.max(
                  Math.abs(m.actuator_forcerange[2 * a]),
                  Math.abs(m.actuator_forcerange[2 * a + 1]),
                ),
            )
          let grounded = false
          const cs = d.contact
          try {
            for (let i = 0; i < d.ncon; i++) {
              const c = cs.get(i)!
              const a = c.geom[0],
                b = c.geom[1],
                touch = c.dist <= 0
              c.delete()
              if (touch && ((a === floor && footIds.has(b)) || (b === floor && footIds.has(a))))
                grounded = true
              if (touch && (a === ball || b === ball)) assert.equal(a === ball ? b : a, floor)
            }
          } finally {
            cs.delete()
          }
          support += Number(grounded)
          assert.ok(Array.from(d.qpos).every(Number.isFinite))
        }
      }
      const displacement = start.map((v, i) => d.qpos[i] - v)
      const diff = Math.hypot(...displacement.map((v, i) => v - row.displacementM[i]))
      assert.ok(
        minHeight > 0.65 && tilt < 0.25 && peak <= 1.000001 && support / 1600 > 0.7,
        JSON.stringify({ minHeight, tilt, peak, support }),
      )
      assert.ok(
        diff < 1e-4,
        JSON.stringify({ command: row.command, displacement, native: row.displacementM, diff }),
      )
      rows.push({
        command: row.command,
        displacement,
        diff,
        minHeight,
        tilt,
        peak,
        supportFraction: support / 1600,
      })
    }
    console.log(JSON.stringify(rows))
  } finally {
    d.delete()
    m.delete()
    await session.release()
  }
})
