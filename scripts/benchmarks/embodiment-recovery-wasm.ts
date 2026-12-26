/** Actual CPU MuJoCo WASM + ONNX Runtime WASM physical recovery. No renderer, GPU, or browser launch. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import load from '@mujoco/mujoco'
import type { MjData, MjModel } from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import {
  observationFor,
  parseLocomotionManifest,
  validateControls,
} from '../../src/model/locomotion-contract'
import { rotation } from '../../src/embodiments/learned-g1/world'
import { validateGo2Spec } from '../../src/embodiments/go2'

type Engine = Awaited<ReturnType<typeof load>>
type Spec = {
  id: string
  kind: 'go2' | 'g1' | 'ppo'
  model: string
  manifest: string
  onnx?: string
  modelSha256: string
  manifestSha256: string
  onnxSha256?: string
  footGroups: string[][]
  passiveWarmupTicks: number
}
type Scenario = { id: string; deltaVxyMps: number[]; deltaYawRadps: number }
type Gate = {
  preparationMaxTiltRad: number
  preparationMaxRootSpeedMps: number
  preparationMinSupportFraction: number
  minHeightRatio: number
  peakTiltRad: number
  finalHeightRatioMin: number
  finalHeightRatioMax: number
  finalRootSpeedMps: number
  finalYawRateRadps: number
  minFinalSupportFraction: number
  minWindowSupportFraction: number
  forceControlFractionMax: number
  noNonFootGround: boolean
  noWarnings: boolean
}
type Bank = {
  seed: number
  releaseEligible: false
  activePreparationSeconds: number
  trialSeconds: number
  sampleSeconds: number
  finalSupportWindowSeconds: number
  models: Spec[]
  scenarios: Scenario[]
  gate: Gate
}
type History = { last: Float32Array }
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const checked = (path: string, hash: string) => {
  const b = readFileSync(path)
  assert.equal(sha(b), hash, `asset fingerprint ${path}`)
  return b
}
const clip = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const tilt = (q: ArrayLike<number>) => 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5])))
const finite = (v: ArrayLike<number>) => Array.from(v).every(Number.isFinite)
function ground(d: MjData, floor: number, groups: number[][]): [number, boolean] {
  const feet = new Set<number>(),
    contacts = d.contact
  let other = false
  try {
    for (let i = 0; i < d.ncon; i++) {
      const c = contacts.get(i)!
      if (c.dist <= 0) {
        const g = c.geom2 === floor ? c.geom1 : c.geom1 === floor ? c.geom2 : -1
        if (g >= 0) {
          const a = groups.findIndex((x) => x.includes(g))
          if (a < 0) other = true
          else feet.add(a)
        }
      }
      c.delete()
    }
  } finally {
    contacts.delete()
  }
  return [feet.size / groups.length, other]
}
function warning(d: MjData) {
  // The generated warning vector is borrowed from mjData. Do not delete its storage.
  const w = d.warning
  for (let i = 0; i < w.size(); i++) if (w.get(i)!.number) return true
  return false
}
function fraction(values: ArrayLike<number>, range: ArrayLike<number>, limited: ArrayLike<number>) {
  let result: number | null = null
  for (let i = 0; i < limited.length; i++)
    if (limited[i])
      result = Math.max(
        result ?? 0,
        Math.abs(values[i]) / Math.max(Math.abs(range[2 * i]), Math.abs(range[2 * i + 1])),
      )
  return result
}
async function controller(engine: Engine, spec: Spec) {
  const cfg = JSON.parse(checked(spec.manifest, spec.manifestSha256).toString('utf8')),
    m = engine.MjModel.from_xml_string(checked(spec.model, spec.modelSha256).toString('utf8'))
  assert.equal(m.neq, 0)
  assert.equal(m.nq, m.nv + 1)
  assert.equal(m.nu, m.nv - 6)
  assert.ok(Math.abs(m.opt.gravity[2] + 9.81) < 1e-8)
  const dt = m.opt.timestep,
    floor = engine.mj_name2id(m, 5, 'floor'),
    groups = spec.footGroups.map((g) => g.map((n) => engine.mj_name2id(m, 5, n)))
  assert.ok(floor >= 0 && groups.flat().every((i) => i >= 0))
  let session: ort.InferenceSession | undefined,
    steps: number,
    infer: (d: MjData, h: History, seconds: number) => Promise<ArrayLike<number>>
  if (spec.kind === 'go2') {
    const c = validateGo2Spec(cfg)
    assert.equal(c.xmlSha256, spec.modelSha256)
    assert.equal(m.nu, 12)
    for (let i = 0; i < m.nu; i++)
      assert.equal(engine.mj_id2name(m, 3, m.actuator_trnid[2 * i]), c.jointNames[i])
    steps = 1
    infer = async (d) =>
      c.home.map((v, i) =>
        clip(
          c.kp[i] * (v - d.qpos[c.qposIndices[i]]) - c.kd[i] * d.qvel[c.dofIndices[i]],
          c.torqueMin[i],
          c.torqueMax[i],
        ),
      )
  } else {
    assert.equal(cfg.onnxSha256, spec.onnxSha256)
    assert.equal(cfg.modelSha256, spec.modelSha256)
    session = await ort.InferenceSession.create(new Uint8Array(checked(spec.onnx!, spec.onnxSha256!)), {
      executionProviders: ['wasm'],
    })
    const sess = session
    if (spec.kind === 'g1') {
      assert.equal(m.nq, 36)
      assert.equal(m.nv, 35)
      assert.equal(m.nu, 29)
      assert.equal(cfg.obsDim, 98)
      assert.ok(Array.from(m.actuator_forcelimited).every(Boolean))
      steps = Math.round(cfg.policyDt / dt)
      const names = cfg.jointNames as string[],
        jids = names.map((n) => engine.mj_name2id(m, 3, n)),
        qidx = jids.map((i) => m.jnt_qposadr[i]),
        vidx = jids.map((i) => m.jnt_dofadr[i]),
        order = Array.from({ length: m.nu }, (_, i) => jids.indexOf(m.actuator_trnid[2 * i]))
      assert.equal(new Set(order).size, 29)
      infer = async (d, h) => {
        const R = rotation(Array.from(d.qpos.slice(3, 7))),
          obs = new Float32Array([
            ...d.qvel.slice(3, 6),
            -R[6],
            -R[7],
            -R[8],
            0,
            0,
            0,
            0,
            0,
            ...qidx.map((q, i) => d.qpos[q] - Math.fround(cfg.defaultJointPos[i])),
            ...vidx.map((q) => d.qvel[q]),
            ...h.last,
          ])
        assert.equal(obs.length, 98)
        const result = (await sess.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
        assert.deepEqual(result.dims, [1, 29])
        const a = result.data as Float32Array
        assert.ok(finite(a))
        h.last = Float32Array.from(a)
        return order.map((i) =>
          Math.fround(
            Math.fround(cfg.defaultJointPos[i]) + Math.fround(Math.fround(cfg.actionScale[i]) * a[i]),
          ),
        )
      }
    } else {
      const p = parseLocomotionManifest(cfg)
      assert.ok(p.supportedSkills.includes('stand') && p.validation.qualified)
      assert.deepEqual([m.nq, m.nv, m.nu], [p.nq, p.nv, p.nu])
      steps = p.controlIntervalSteps
      for (let i = 0; i < m.nu; i++) {
        assert.equal(engine.mj_id2name(m, 3, m.actuator_trnid[2 * i]), p.jointNames[i])
        assert.ok(
          Math.abs(m.actuator_ctrlrange[i * 2] - p.controlMin[i]) < 1e-5 &&
            Math.abs(m.actuator_ctrlrange[i * 2 + 1] - p.controlMax[i]) < 1e-5,
        )
      }
      infer = async (d, _h, seconds) => {
        const obs = observationFor(p, d.qpos, d.qvel, [0, 0, 0], seconds),
          result = (
            await sess.run({ [p.inputName]: new ort.Tensor('float32', obs, [1, p.observationSize]) })
          )[p.outputName]
        return validateControls(p, result.data, result.dims)
      }
    }
  }
  return { m, dt, steps, floor, groups, infer, session }
}
async function evaluate(engine: Engine, spec: Spec, bank: Bank) {
  const model = await controller(engine, spec),
    { m, dt, steps, floor, groups, infer, session } = model,
    gate = bank.gate,
    rows = []
  try {
    for (const item of bank.scenarios) {
      const d = new engine.MjData(m),
        history = { last: new Float32Array(29) },
        tp = performance.now()
      let elapsed = 0
      try {
        if (m.nkey) engine.mj_resetDataKeyframe(m, d, 0)
        else engine.mj_resetData(m, d)
        for (let k = 0; k < spec.passiveWarmupTicks; k++) engine.mj_step(m, d)
        for (let k = 0; k < Math.round(bank.activePreparationSeconds / dt); k++) {
          if (k % steps === 0) d.ctrl.set(await infer(d, history, elapsed))
          engine.mj_step(m, d)
          elapsed += dt
        }
        const prepWall = (performance.now() - tp) / 1000,
          prepared = Array.from(d.qpos as Float64Array),
          prepSupport = ground(d, floor, groups)[0],
          prepSpeed = Math.hypot(...d.qvel.slice(0, 3)),
          prepTilt = tilt(d.qpos),
          prepValid =
            finite(d.qpos) &&
            finite(d.qvel) &&
            prepTilt <= gate.preparationMaxTiltRad &&
            prepSpeed <= gate.preparationMaxRootSpeedMps &&
            prepSupport >= gate.preparationMinSupportFraction &&
            !warning(d) &&
            prepared[2] > 0
        // Same explicit velocity disturbance at the episode reset boundary. During
        // trial integration only source actuator controls change; no forces/state writes.
        d.qvel[0] += item.deltaVxyMps[0]
        d.qvel[1] += item.deltaVxyMps[1]
        d.qvel[5] += item.deltaYawRadps
        engine.mj_forward(m, d)
        const startV = Array.from((d.qvel as Float64Array).slice(0, 6)),
          startTime = d.time,
          startPos = Array.from((d.qpos as Float64Array).slice(0, 3)),
          height = startPos[2],
          ticks = Math.round(bank.trialSeconds / dt),
          windowTicks = Math.round(bank.finalSupportWindowSeconds / dt),
          sampleTicks = Math.round(bank.sampleSeconds / dt),
          supportWindow: number[] = [],
          trace = []
        let minH = height,
          peak = tilt(d.qpos),
          otherGround = false,
          maxForce: number | null = null,
          maxControl: number | null = null,
          healthy = true,
          updates = 0,
          completed = 0
        const t1 = performance.now()
        for (let k = 0; k < ticks; k++) {
          if (k % steps === 0) {
            d.ctrl.set(await infer(d, history, elapsed))
            updates++
          }
          const before = d.time
          engine.mj_step(m, d)
          elapsed += dt
          completed++
          if (!finite(d.qpos) || !finite(d.qvel) || Math.abs(d.time - before - dt) > 1e-7) {
            healthy = false
            break
          }
          minH = Math.min(minH, d.qpos[2])
          peak = Math.max(peak, tilt(d.qpos))
          const [sf, other] = ground(d, floor, groups)
          otherGround ||= other
          const f = fraction(d.actuator_force, m.actuator_forcerange, m.actuator_forcelimited),
            c = fraction(d.ctrl, m.actuator_ctrlrange, m.actuator_ctrllimited)
          if (f !== null) maxForce = Math.max(maxForce ?? 0, f)
          if (c !== null) maxControl = Math.max(maxControl ?? 0, c)
          if (k >= ticks - windowTicks) supportWindow.push(sf)
          if ((k + 1) % sampleTicks === 0)
            trace.push({
              t: (k + 1) * dt,
              rootM: Array.from((d.qpos as Float64Array).slice(0, 3)),
              tiltRad: tilt(d.qpos),
              supportFraction: sf,
            })
        }
        const wall = (performance.now() - t1) / 1000,
          warnings = warning(d),
          finalSupport = ground(d, floor, groups)[0],
          window = supportWindow.length
            ? supportWindow.reduce((a, b) => a + b, 0) / supportWindow.length
            : 0,
          finalSpeed = Math.hypot(...d.qvel.slice(0, 3)),
          yawRate = Math.abs(d.qvel[5]),
          ratio = d.qpos[2] / height,
          minRatio = minH / height
        const criteria = {
          prepared: prepValid,
          completed: healthy && completed === ticks,
          finite: finite(d.qpos) && finite(d.qvel),
          time: Math.abs(d.time - startTime - bank.trialSeconds) < 1e-7,
          minimumHeight: minRatio >= gate.minHeightRatio,
          tilt: peak <= gate.peakTiltRad,
          finalHeight: ratio >= gate.finalHeightRatioMin && ratio <= gate.finalHeightRatioMax,
          finalSpeed: finalSpeed <= gate.finalRootSpeedMps,
          finalYaw: yawRate <= gate.finalYawRateRadps,
          finalSupport: finalSupport >= gate.minFinalSupportFraction,
          windowSupport: window >= gate.minWindowSupportFraction,
          ground: !otherGround,
          warnings: !warnings,
          sourceBounds:
            (maxForce === null || maxForce <= gate.forceControlFractionMax) &&
            (maxControl === null || maxControl <= gate.forceControlFractionMax),
        }
        const result = {
          id: item.id,
          qualified: Object.values(criteria).every(Boolean),
          criteria,
          preparedHeightM: height,
          preparedTiltRad: prepTilt,
          preparedRootSpeedMps: prepSpeed,
          preparedSupportFraction: prepSupport,
          initialRootPositionM: startPos,
          initialRootVelocity: startV,
          rootDisplacementM: Array.from((d.qpos as Float64Array).slice(0, 3), (x, i) => x - startPos[i]),
          minHeightRatio: minRatio,
          peakTiltRad: peak,
          finalHeightRatio: ratio,
          finalRootSpeedMps: finalSpeed,
          finalYawRateRadps: yawRate,
          finalSupportFraction: finalSupport,
          windowSupportFraction: window,
          anyNonFootGroundContact: otherGround,
          warning: warnings,
          maxForceFraction: maxForce,
          maxControlFraction: maxControl,
          physicsTicks: completed,
          controlUpdates: updates,
          simulatedSeconds: d.time - startTime,
          preparationWallSeconds: prepWall,
          trialWallSeconds: wall,
          trace,
        }
        rows.push(result)
        console.log(
          spec.id,
          item.id,
          result.qualified,
          Object.entries(criteria)
            .filter(([, v]) => !v)
            .map(([k]) => k),
        )
      } finally {
        d.delete()
      }
    }
    return {
      id: spec.id,
      modelSha256: spec.modelSha256,
      manifestSha256: spec.manifestSha256,
      onnxSha256: spec.onnxSha256 ?? null,
      physicsDt: dt,
      controlDt: steps * dt,
      modelMassKg: Array.from(m.body_mass as Float64Array).reduce((a, b) => a + b, 0),
      footGroups: groups.length,
      forceLimitedActuators: Array.from(m.actuator_forcelimited).filter(Boolean).length,
      controlLimitedActuators: Array.from(m.actuator_ctrllimited).filter(Boolean).length,
      cases: rows,
      qualified: rows.filter((x) => x.qualified).length,
      trials: rows.length,
      timing: {
        physicalSeconds: rows.reduce((a, b) => a + b.simulatedSeconds, 0),
        trialWallSeconds: rows.reduce((a, b) => a + b.trialWallSeconds, 0),
        preparationWallSeconds: rows.reduce((a, b) => a + b.preparationWallSeconds, 0),
      },
    }
  } finally {
    m.delete()
    if (session) await session.release()
  }
}
const config = process.argv[2] ?? 'reports/embodiment-benchmark/config.json',
  out = process.argv[3]
assert.ok(out, 'Pass output file path.')
const bytes = readFileSync(config),
  bank = JSON.parse(bytes.toString('utf8')) as Bank
assert.equal(bank.releaseEligible, false)
assert.equal(bank.seed, 20270119)
assert.equal(bank.scenarios.length, 13)
ort.env.wasm.numThreads = 1
const engine = await load(),
  results = []
for (const spec of bank.models) results.push(await evaluate(engine, spec, bank))
const report = {
  schemaVersion: 1,
  kind: 'wasm-embodiment-recovery-benchmark',
  configSha256: sha(bytes),
  runtime: {
    engine: engine.mj_versionString(),
    inference: 'ONNX Runtime Web WASM CPU; Go2 direct source PD',
    node: process.version,
    onnxRuntimeWeb: ort.env.versions.web,
    platform: process.platform,
    renderer: false,
  },
  releaseEligible: false,
  models: results,
}
mkdirSync(dirname(resolve(out)), { recursive: true })
writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
console.log(results.map((r) => [r.id, r.qualified, r.trials]))
