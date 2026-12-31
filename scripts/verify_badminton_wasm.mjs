/** Replay all raw held-out badminton physical actions in MuJoCo WASM. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'

const engine = await load()
const xml = fs.readFileSync('public/arena/badminton.xml', 'utf8')
const report = JSON.parse(fs.readFileSync('reports/sports/badminton-report.json', 'utf8'))
assert.equal(createHash('sha256').update(xml).digest('hex'), report.modelSha256)
const model = engine.MjModel.from_xml_string(xml)
const data = new engine.MjData(model)
const racket = engine.mj_name2id(model, 5, 'racket_face')
const shuttle = engine.mj_name2id(model, 5, 'shuttle_contact')
const body = engine.mj_name2id(model, 1, 'shuttle')
const net = engine.mj_name2id(model, 5, 'net')
const spec = report.policy.physicsContract

function run(row) {
  engine.mj_resetData(model, data)
  data.qpos[0] = data.ctrl[0] = row.racket_height - 1.7
  data.qpos[2] = spec.initialX
  data.qpos[3] = 0
  data.qpos[4] = row.serve_height
  data.qvel[2] = -row.speed
  data.qvel[3] = 0
  data.qvel[4] = spec.initialVerticalVelocity
  engine.mj_forward(model, data)
  let stopped = false
  let contact = false
  let active = false
  let netHit = false
  let clearance = null
  let landingX = null
  let landingY = null
  let previous = [data.qpos[2], data.qpos[3], data.qpos[4]]
  for (let i = 1; i <= spec.maxSteps; i++) {
    stopped ||= data.qpos[1] >= spec.strokeStopPosition
    data.ctrl[1] = data.time + 1e-10 >= row.stroke_delay && !stopped ? 1 : 0
    const velocity = [data.qvel[2], data.qvel[3], data.qvel[4]]
    const speed = Math.hypot(...velocity)
    for (let k = 0; k < 3; k++)
      data.xfrc_applied[body * 6 + k] = -spec.dragCoefficient * speed * velocity[k]
    const motorOn = data.ctrl[1] > 0
    const strokeVelocity = data.qvel[1]
    engine.mj_step(model, data)
    const position = [data.qpos[2], data.qpos[3], data.qpos[4]]
    const contacts = data.contact
    try {
      for (let k = 0; k < data.ncon; k++) {
        const c = contacts.get(k)
        const touching = c.dist <= 0
        const a = c.geom1
        const b = c.geom2
        c.delete()
        if (!touching) continue
        if (!contact && ((a === racket && b === shuttle) || (a === shuttle && b === racket))) {
          contact = true
          active = motorOn && strokeVelocity > spec.activeStrokeMinVelocity
        } else if ((a === net && b === shuttle) || (a === shuttle && b === net)) netHit = true
      }
    } finally {
      contacts.delete()
    }
    if (contact && clearance === null && previous[0] < 0 && position[0] >= 0) {
      const fraction = -previous[0] / (position[0] - previous[0])
      clearance = previous[2] + fraction * (position[2] - previous[2]) - spec.netTop - spec.shuttleRadius
    }
    assert.ok(position.every(Number.isFinite))
    assert.ok(Math.abs(data.time - i * spec.timestep) < 1e-5)
    if (position[2] <= spec.shuttleRadius + 0.0005 && data.qvel[4] < 0) {
      landingX = position[0]
      landingY = position[1]
      break
    }
    if (position[0] < -2.6 && !contact) break
    previous = position
  }
  // Warning vector and elements are borrowed by the JS binding.
  const warnings = data.warning
  for (let k = 0; k < warnings.size(); k++) assert.equal(warnings.get(k).number, 0)
  const scored =
    active &&
    !netHit &&
    clearance !== null &&
    clearance > 0 &&
    landingX !== null &&
    landingX >= spec.landingMinX &&
    landingX <= spec.landingMaxX &&
    Math.abs(landingY) <= spec.landingMaxAbsY
  return { scored, active, contact, clearance, landingX }
}

try {
  const result = { backend: 'mujoco-wasm', modelSha256: report.modelSha256, suites: {} }
  for (const name of ['learned', 'constant', 'uniform_random']) {
    const expected = report.cpuHoldout[name]
    let score = 0
    let agreement = 0
    let maxLandingError = 0
    for (const row of expected.cases) {
      const actual = run(row)
      score += Number(actual.scored)
      agreement += Number(actual.scored === row.scored)
      assert.equal(actual.active, row.active_contact)
      assert.equal(actual.contact, row.contact)
      assert.equal(actual.landingX === null, row.landing_x === null)
      if (actual.landingX !== null)
        maxLandingError = Math.max(maxLandingError, Math.abs(actual.landingX - row.landing_x))
    }
    assert.equal(agreement, expected.trials, name + ' score decisions')
    assert.equal(score, expected.scored)
    assert.ok(maxLandingError < 1e-6)
    result.suites[name] = {
      scored: score,
      trials: expected.trials,
      scoreAgreement: agreement,
      maxLandingErrorMeters: maxLandingError,
    }
  }
  console.log(JSON.stringify(result, null, 2))
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n')
} finally {
  data.delete()
  model.delete()
}
