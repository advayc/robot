import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'

const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x))
  return t * t * (3 - 2 * t)
}
const clip = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
const mat = (q: ArrayLike<number>) => {
  const [w, x, y, z] = Array.from(q)
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    1 - 2 * (x * x + y * y),
  ]
}
const hand = (name: string) => {
  const n = name.replace(/^B_/, '')
  return n.includes('_hand_') || n.includes('articulated_palm') ? (name.startsWith('B_') ? 1 : 0) : null
}

test('actual two articulated G1 WASM nominal teammate contact and independent recovery', async () => {
  const dir = process.env.G1_POLICY_DIR || 'public/policies/unitree-g1'
  const xml = readFileSync('reports/volleyball/articulated-teammate/court.xml')
  const fixture = JSON.parse(readFileSync('reports/volleyball/articulated-teammate/nominal.json', 'utf8'))
  const actor = readFileSync(dir + '/velocity.onnx'),
    policy = JSON.parse(readFileSync(dir + '/manifest.json', 'utf8'))
  const digest = (x: Uint8Array) => createHash('sha256').update(x).digest('hex')
  assert.equal(digest(xml), fixture.modelSha256)
  assert.equal(digest(actor), fixture.sourcePolicySha256)
  assert.equal(digest(readFileSync(dir + '/physics.xml')), fixture.sourcePhysicsSha256)
  const engine = await load(),
    m = engine.MjModel.from_xml_string(xml.toString()),
    d = new engine.MjData(m)
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(actor), {
    executionProviders: ['wasm'],
  })
  try {
    assert.deepEqual([m.nq, m.nv, m.nu, m.neq], [107, 104, 86, 0])
    assert.equal(m.opt.timestep, 0.005)
    const names = Array.from({ length: m.ngeom }, (_, i) => engine.mj_id2name(m, 5, i))
    const bodies = Array.from({ length: m.nbody }, (_, i) => engine.mj_id2name(m, 1, i))
    const ball = engine.mj_name2id(m, 5, 'volleyball')
    const bj = engine.mj_name2id(m, 3, 'volleyball_free'),
      bq = m.jnt_qposadr[bj],
      bv = m.jnt_dofadr[bj]
    const motors = (j: number) =>
      Array.from({ length: m.nu }, (_, a) => a).find((a) => m.actuator_trnid[2 * a] === j)!
    const actors = ['', 'B_'].map((p, i) => {
      const j = (policy.jointNames as string[]).map((n) => engine.mj_name2id(m, 3, p + n))
      const root = engine.mj_name2id(m, 3, p + 'floating_base_joint')
      const arm = [
        'shoulder_pitch',
        'shoulder_roll',
        'shoulder_yaw',
        'elbow',
        'wrist_roll',
        'wrist_pitch',
        'wrist_yaw',
      ].map((n) => policy.jointNames.indexOf((i === 0 ? 'right' : 'left') + '_' + n + '_joint'))
      return {
        q: j.map((jj) => m.jnt_qposadr[jj]),
        v: j.map((jj) => m.jnt_dofadr[jj]),
        a: j.map(motors),
        rq: m.jnt_qposadr[root],
        rv: m.jnt_dofadr[root],
        phase: fixture.prepared.phase[i] as number,
        prior: Float32Array.from(fixture.prepared.prior[i]),
        target: fixture.prepared.target[i] as number[],
        arm,
        fingers: Object.entries(fixture.fingerTargets as Record<string, number>).map(([n, value]) => ({
          act: motors(engine.mj_name2id(m, 3, p + n)),
          value,
        })),
      }
    })
    assert.equal(new Set(actors.flatMap((c) => c.a)).size, 58)
    assert.equal(new Set(actors.flatMap((c) => c.fingers.map((f) => f.act))).size, 28)
    assert.equal(new Set(actors.flatMap((c) => [...c.a, ...c.fingers.map((f) => f.act)])).size, 86)
    engine.mj_resetDataKeyframe(m, d, 0)
    d.qpos.set(fixture.prepared.qpos)
    d.qvel.set(fixture.prepared.qvel)
    d.ctrl.set(fixture.prepared.ctrl)
    const root0 = actors.map((c) => Array.from(d.qpos.slice(c.rq, c.rq + 3) as Float64Array))
    d.qpos.set(
      fixture.preparation.palms[0].map((x: number, i: number) => x + fixture.prepared.ballOffset[i]),
      bq,
    )
    d.qpos.set([1, 0, 0, 0], bq + 3)
    d.qvel.set(fixture.prepared.ballVelocity, bv)
    engine.mj_forward(m, d)
    let aRelease: number | null = null,
      bRelease: number | null = null,
      lastSide: number | null = null
    const first: Record<string, number> = {}
    const min = [2, 2],
      tilt = [0, 0],
      support = [0, 0]
    let force = 0
    let firstGap = 0,
      secondGap = 0
    for (let k = 0; k < 1200; k++) {
      const time = k * 0.005
      if (k % 4 === 0) {
        for (let i = 0; i < 2; i++) {
          const c = actors[i],
            other = actors[1 - i],
            target = c.target.slice(),
            tr =
              i === 0
                ? smooth((time - 0.06) / 0.12)
                : aRelease === null
                  ? 0
                  : smooth((time - aRelease * 0.005 - 0.12) / 0.12)
          const delta = i === 0 ? [-0.4, -0.6, -0.25, 0.2] : [-0.4, -0.6, -0.25, -0.2]
          ;[0, 3, 5, 4].forEach((j, z) => (target[j] += delta[z] * tr))
          const rel = i === 0 ? aRelease : bRelease,
            fb =
              i === 0
                ? aRelease === null
                  ? 0.35
                  : aRelease * 0.005 + 0.08
                : bRelease === null
                  ? 0.8
                  : bRelease * 0.005
          const R = mat(d.qpos.slice(c.rq + 3, c.rq + 7))
          let cmd = [0, 0, 0]
          if ((rel !== null && time > rel * 0.005 + 0.08) || time > fb + 0.25 + 0.1) {
            const err = root0[i].slice(0, 2).map((v, j) => v - d.qpos[c.rq + j])
            const sep = [d.qpos[c.rq] - d.qpos[other.rq], d.qpos[c.rq + 1] - d.qpos[other.rq + 1]],
              dist = Math.hypot(...sep),
              extra = sep.map(
                (v) => (v / Math.max(dist, 1e-6)) * 0.2 * Math.max(0, Math.min(1, (0.68 - dist) / 0.2)),
              )
            const world = err.map((v, j) =>
              clip(1.2 * v - 0.2 * d.qvel[c.rv + j] + extra[j], -0.35, 0.35),
            )
            const yaw = Math.atan2(R[3], R[0])
            cmd = [
              R[0] * world[0] + R[3] * world[1],
              R[1] * world[0] + R[4] * world[1],
              clip(-0.7 * yaw, -0.2, 0.2),
            ]
            if (Math.hypot(...err) < 0.04 && Math.abs(yaw) < 0.08) cmd = [0, 0, 0]
          }
          c.phase = (c.phase + 0.02 / 0.6) % 1
          const gait =
            Math.hypot(...cmd) < 0.1
              ? [0, 0]
              : [Math.sin(c.phase * 2 * Math.PI), Math.cos(c.phase * 2 * Math.PI)]
          const obs = Float32Array.from([
            ...d.qvel.slice(c.rv + 3, c.rv + 6),
            -R[6],
            -R[7],
            -R[8],
            ...Float32Array.from(cmd),
            ...gait,
            ...c.q.map((j, a) => d.qpos[j] - policy.defaultJointPos[a]),
            ...c.v.map((j) => d.qvel[j]),
            ...c.prior,
          ])
          assert.equal(obs.length, 98)
          const out = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
          assert.deepEqual(out.dims, [1, 29])
          const a = Float32Array.from(out.data as Float32Array)
          const gain = 1 - smooth((time - fb) / 0.25)
          c.arm.forEach((j, z) => {
            a[j] +=
              clip((target[z] - policy.defaultJointPos[j]) / policy.actionScale[j] - a[j], -5, 5) * gain
          })
          c.prior.set(a)
          c.a.forEach((j, z) => {
            d.ctrl[j] = policy.defaultJointPos[z] + policy.actionScale[z] * a[z]
          })
          c.fingers.forEach((f) => {
            d.ctrl[f.act] = f.value
          })
        }
      }
      engine.mj_step(m, d)
      const step = k + 1,
        feet = [false, false],
        touch: string[] = []
      const cs = d.contact
      try {
        for (let j = 0; j < d.ncon; j++) {
          const c = cs.get(j)!
          if (c.dist <= 0) {
            const a = c.geom[0],
              b = c.geom[1],
              na = names[a],
              nb = names[b],
              ba = m.geom_bodyid[a],
              bb = m.geom_bodyid[b]
            if (ba > 0 && bb > 0 && a !== ball && b !== ball)
              assert.equal(
                bodies[ba].startsWith('B_'),
                bodies[bb].startsWith('B_'),
                'inter-robot collision',
              )
            if (na === 'floor' || nb === 'floor') {
              const n = na === 'floor' ? nb : na
              if (/^(B_)?(left|right)_foot/.test(n)) feet[Number(n.startsWith('B_'))] = true
            }
            if (a === ball || b === ball) {
              const n = a === ball ? nb : na
              first[n] ??= step
              touch.push(n)
            }
          }
          c.delete()
        }
      } finally {
        cs.delete()
      }
      const sides = [...new Set(touch.map(hand).filter((x) => x !== null))]
      assert.ok(sides.length <= 1)
      if (sides.length) lastSide = sides[0]
      else if (!touch.length && first.floor === undefined) {
        if (aRelease === null && lastSide === 0) aRelease = step
        if (bRelease === null && lastSide === 1) bRelease = step
        if (aRelease !== null && lastSide === 0) firstGap++
        if (bRelease !== null && lastSide === 1) secondGap++
      }
      actors.forEach((c, i) => {
        min[i] = Math.min(min[i], d.qpos[c.rq + 2])
        tilt[i] = Math.max(
          tilt[i],
          2 * Math.asin(Math.min(1, Math.hypot(d.qpos[c.rq + 4], d.qpos[c.rq + 5]))),
        )
        support[i] += Number(feet[i])
      })
      for (let j = 0; j < m.nu; j++)
        force = Math.max(
          force,
          Math.abs(d.actuator_force[j]) /
            Math.max(Math.abs(m.actuator_forcerange[2 * j]), Math.abs(m.actuator_forcerange[2 * j + 1])),
        )
      assert.ok(Array.from(d.qpos).every(Number.isFinite))
    }
    const drift = actors.map((c, i) =>
      Math.hypot(d.qpos[c.rq] - root0[i][0], d.qpos[c.rq + 1] - root0[i][1]),
    )
    assert.ok(
      Math.min(...min) > 0.65 &&
        Math.max(...tilt) < 0.25 &&
        force <= 1.000001 &&
        Math.max(...drift) < 0.2 &&
        Math.min(...support) > 1100,
    )
    assert.equal(aRelease, fixture.active.releaseA.step)
    assert.equal(bRelease, fixture.active.releaseB.step)
    assert.deepEqual(first, fixture.active.firstContacts)
    assert.ok(firstGap >= 20 && secondGap >= 20)
    console.log(
      JSON.stringify({
        first,
        aRelease,
        bRelease,
        min,
        tilt,
        force,
        support,
        drift,
        firstGap,
        secondGap,
      }),
    )
  } finally {
    d.delete()
    m.delete()
    await session.release()
  }
})
