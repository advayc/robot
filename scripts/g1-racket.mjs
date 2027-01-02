// The three independent replay checks share the physical G1 hand, the pinned
// actor, and the wrist-to-racket transform. Each script owns its scoring gates.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'

const rot = ([w, x, y, z]) => [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    1 - 2 * (x * x + y * y),
  ],
  mul = (R, v) => [
    R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
    R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
    R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
  ],
  local = (R, v) => [
    R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
    R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
    R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
  ],
  sub = (x, y) => x.map((v, i) => v - y[i]),
  add = (x, y) => x.map((v, i) => v + y[i]),
  dot = (x, y) => x.reduce((a, v, i) => a + v * y[i], 0),
  norm = (x) => Math.hypot(...x),
  clamp = (x, l, h) => Math.min(h, Math.max(l, x)),
  smooth = (x) => {
    x = clamp(x, 0, 1)
    return x * x * (3 - 2 * x)
  },
  relative = (A, B) =>
    Array.from({ length: 9 }, (_, k) => {
      const i = Math.floor(k / 3),
        j = k % 3
      return A[i] * B[j] + A[3 + i] * B[3 + j] + A[6 + i] * B[6 + j]
    }),
  angle = (A, B) => Math.acos(clamp((dot(A, B) - 1) / 2, -1, 1))
const frame = (data, b) => Array.from(data.xmat.slice(b * 9, b * 9 + 9)),
  pos = (data, b) => Array.from(data.xpos.slice(b * 3, b * 3 + 3))

export { norm, angle, sub, add, dot, mul, frame, pos, local, clamp, smooth }

export async function loadRacket(dir, name, actorPath, { nq, nv, timestep }) {
  const [xml, contract, onnx] = await Promise.all([
    readFile(dir + '/' + name + '.xml'),
    readFile(dir + '/' + name + '.json', 'utf8'),
    readFile(actorPath),
  ])
  const p = JSON.parse(contract)
  const sha = (b) => createHash('sha256').update(b).digest('hex')
  assert.equal(sha(xml), p.modelSha256)
  assert.equal(sha(onnx), p.actorSha256)
  ort.env.wasm.numThreads = 1
  const [engine, actor] = await Promise.all([
    load(),
    ort.InferenceSession.create(new Uint8Array(onnx), { executionProviders: ['wasm'] }),
  ])
  const m = engine.MjModel.from_xml_string(xml.toString()),
    d = new engine.MjData(m)

  assert.equal(m.nq, nq)
  assert.equal(m.nv, nv)
  assert.equal(m.nu, 43)
  assert.equal(m.neq, 0)
  assert.equal(m.opt.timestep, timestep)
  assert.ok(Array.from(m.actuator_forcelimited).every(Boolean))
  const id = (kind, name) => {
    const i = engine.mj_name2id(m, kind, name)
    assert.ok(i >= 0, name)
    return i
  }
  const qadr = p.actorJointNames.map((n) => m.jnt_qposadr[id(3, n)]),
    vadr = p.actorJointNames.map((n) => m.jnt_dofadr[id(3, n)]),
    act = p.actorJointNames.map((n) => id(19, n))

  assert.equal(new Set(act).size, 29)
  const wrist = id(1, 'right_wrist_yaw_link'),
    racket = id(1, 'sports_racket'),
    handle = id(5, 'racket_handle'),
    floor = id(5, 'floor')
  const names = Array.from({ length: m.ngeom }, (_, i) => engine.mj_id2name(m, 5, i) || '')
  const hand = new Set(
    names.flatMap((n, i) =>
      n.startsWith('right_articulated_palm') || n.startsWith('right_hand_') ? [i] : [],
    ),
  )
  const racketGeoms = new Set(names.flatMap((_, i) => (m.geom_bodyid[i] === racket ? [i] : [])))
  const fr = m.actuator_forcerange,
    limits = Array.from({ length: m.nu }, (_, i) =>
      Math.max(Math.abs(fr[2 * i]), Math.abs(fr[2 * i + 1])),
    )
  function pose() {
    const w = frame(d, wrist),
      r = frame(d, racket),
      rp = pos(d, racket),
      wp = pos(d, wrist)
    return [local(w, sub(add(rp, mul(r, [0.0285, 0, 0])), wp)), relative(w, r)]
  }

  function peakForce(peak) {
    const forces = d.actuator_force
    for (let i = 0; i < limits.length; i++) peak = Math.max(peak, Math.abs(forces[i]) / limits[i])
    return peak
  }

  async function infer(prior, command = [0, 0, 0], gait = [0, 0]) {
    const { qpos, qvel } = d
    const obs = new Float32Array([
      ...qvel.slice(3, 6),
      ...local(rot(qpos.slice(3, 7)), [0, 0, -1]),
      ...command,
      ...gait,
      ...qadr.map((q, i) => qpos[q] - Math.fround(p.defaultJointPos[i])),
      ...vadr.map((q) => qvel[q]),
      ...prior,
    ])
    const raw = Float32Array.from(
      (await actor.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions.data,
    )

    return { raw, obs }
  }

  function setTargets(raw) {
    const ctrl = d.ctrl
    for (let i = 0; i < 29; i++)
      ctrl[act[i]] = Math.fround(
        Math.fround(p.defaultJointPos[i]) + Math.fround(Math.fround(p.actionScale[i]) * raw[i]),
      )
  }

  async function close() {
    await actor.release()
    d.delete()
    m.delete()
  }
  return {
    p,
    m,
    d,
    engine,
    id,
    act,
    names,
    hand,
    racket,
    racketGeoms,
    handle,
    floor,
    pose,
    peakForce,
    infer,
    setTargets,
    close,
  }
}

// The two moving-feed drills apply the same eleven bounded joint offsets.
// The grip study instead drives both arms toward a separate preparation pose.
export function swingController({ m, d, id, infer, setTargets }, initialGrip, trace) {
  const fingers = Object.entries(initialGrip.fingerTargets).map(([name]) => [name, id(19, name)])
  assert.equal(fingers.length, 14)
  const controls = [
    'right_wrist_yaw_joint',
    'right_wrist_roll_joint',
    'right_wrist_pitch_joint',
    'right_elbow_joint',
    'right_shoulder_pitch_joint',
    'left_shoulder_pitch_joint',
    'waist_pitch_joint',
    'left_hip_pitch_joint',
    'right_hip_pitch_joint',
    'right_shoulder_roll_joint',
    'right_shoulder_yaw_joint',
  ].map((n) => {
    const a = id(19, n),
      j = id(3, n)
    return { a, lo: m.jnt_range[2 * j], hi: m.jnt_range[2 * j + 1] }
  })

  return async function control(t, initial, params, prior) {
    const { obs, raw } = await infer(prior)
    const before = trace
      ? {
          t,
          obs: Array.from(obs),
          rawActor: Array.from(raw),
          qpos: Array.from(d.qpos),
          qvel: Array.from(d.qvel),
        }
      : null
    setTargets(raw)
    const ctrl = d.ctrl
    for (const [name, i] of fingers) ctrl[i] = initial.fingerTargets[name]
    const [
        yaw,
        roll,
        pitch,
        elbow,
        shoulder,
        delay,
        duration,
        left = 0,
        waist = 0,
        hip = 0,
        sroll = 0,
        syaw = 0,
      ] = params,
      wind = smooth(t / 0.25),
      swing = smooth((t - delay) / duration),
      recover = 1 - smooth((t - 0.95) / 0.75)
    const values = [
      yaw * wind,
      roll * swing,
      pitch * swing,
      elbow * swing,
      shoulder * swing,
      left * swing,
      waist * swing,
      hip * swing,
      hip * swing,
      sroll * swing,
      syaw * swing,
    ]
    for (let i = 0; i < controls.length; i++) {
      const c = controls[i]
      if (values[i] !== 0) ctrl[c.a] = clamp(ctrl[c.a] + values[i] * recover, c.lo, c.hi)
    }
    if (before) trace.push({ ...before, ctrl: Array.from(ctrl) })
    return raw
  }
}
