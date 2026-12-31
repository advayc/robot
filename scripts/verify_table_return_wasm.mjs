/** Independently solve one native-qualified measured cold table-return setup.
 * MuJoCo WASM + exact pinned ONNX actor, real contacts and actual drag.
 * No playback of the native trace or post-reset qpos/qvel edits. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { loadRacket, swingController, sub, angle, norm } from './g1-racket.mjs'
const [dir, actorPath, controlPath] = process.argv.slice(2)
const batchMode = controlPath === '--independent',
  sameActorMode = controlPath === '--same-actor-nominal',
  logControls = controlPath && !batchMode && !sameActorMode
if (!dir || !actorPath)
  throw Error('Usage: node scripts/verify_table_return_wasm.mjs <contract-dir> <exact-actor.onnx>')
const native = JSON.parse(await readFile(dir + '/nominal-native-replay.json', 'utf8'))
const replay = await loadRacket(dir, 'g1-table-tennis', actorPath, { nq: 64, nv: 61, timestep: 0.00025 })
const { p, m, d, engine, id, names, hand, racketGeoms, handle, floor, pose, peakForce, close } = replay
const ballBody = id(1, 'sports_ball'),
  ball = id(5, 'table_tennis_ball'),
  table = id(5, 'tabletop'),
  center = id(6, 'racket_center')
const hits = new Set(['paddle_red', 'paddle_black'].map((n) => id(5, n)))
const net = new Set(['table_net', 'table_net_post_0', 'table_net_post_1'].map((n) => id(5, n)))
const equipment = new Set([
  table,
  ...net,
  ...Array.from({ length: 4 }, (_, i) => id(5, 'table_leg_' + i)),
])
const controlTrace = logControls ? [] : undefined
const control = swingController(replay, p.initialMeasuredMovingGripState, controlTrace)
const dt = 0.00025,
  tableY = 2.2,
  netZ = 0.9125,
  radius = 0.02,
  tableZ = 0.76,
  width = 1.525,
  near = 0.83,
  far = 3.57,
  dragC = 0.5 * 1.225 * 0.47 * Math.PI * radius ** 2
async function runOne(initial, feed, params) {
  engine.mj_resetData(m, d)
  d.qpos.set(initial.qpos)
  d.qvel.set(initial.qvel)
  d.ctrl.set(initial.ctrl)
  d.qpos.set(feed.position, 57)
  d.qpos.set([1, 0, 0, 0], 60)
  d.qvel.set([...feed.velocity, 0, 0, 0], 55)
  engine.mj_forward(m, d)
  let prior = Float32Array.from(initial.prior),
    prev = Array.from(d.qpos.slice(57, 60)),
    last = Array.from(d.site_xpos.slice(center * 3, center * 3 + 3))
  const [rel0, R0] = pose()
  let incoming = null,
    outgoing = null,
    inBounce = [],
    outBounce = [],
    hit = false,
    active = false,
    hitTime = null,
    hitPos = null,
    hitSpeed = null,
    hitEpisodes = 0,
    priorPaddle = false,
    priorTable = false,
    netHit = false,
    illegal = false,
    equipmentTouch = false,
    lostFloor = false,
    nonhand = false,
    longest = 0,
    cont = 0,
    drift = 0,
    gripAngle = 0,
    tilt = 0,
    force = 0,
    valid = true,
    landed = false,
    tableRebounds = [],
    bouncePre = null
  const trace = []
  for (let tick = 0; tick < 12000; tick++) {
    const t = tick * dt
    if (tick % 80 === 0) prior = await control(t, initial, params, prior)
    const v = Array.from(d.qvel.slice(55, 58)),
      preVz = v[2],
      speedV = norm(v)
    for (let i = 0; i < 3; i++) {
      d.xfrc_applied[6 * ballBody + i] = -dragC * speedV * v[i]
      d.xfrc_applied[6 * ballBody + 3 + i] = -1e-8 * d.qvel[58 + i]
    }
    engine.mj_step(m, d)
    const pos = Array.from(d.qpos.slice(57, 60)),
      r = Array.from(d.site_xpos.slice(center * 3, center * 3 + 3)),
      rv = sub(r, last).map((x) => x / dt),
      speed = norm(rv)
    last = r
    const groups = new Set()
    let paddleContact = false,
      tableContact = false
    const contacts = d.contact
    try {
      for (let i = 0; i < d.ncon; i++) {
        const ct = contacts.get(i),
          a = ct.geom1,
          b = ct.geom2,
          dist = ct.dist
        let vertical = 0
        if ((a === ball || b === ball) && (a === table || b === table)) vertical = Math.abs(ct.frame[2])
        ct.delete()
        if (dist > 0) continue
        const has = (x) => a === x || b === x,
          any = (s) => s.has(a) || s.has(b)
        if (has(ball)) {
          if (any(net)) netHit = true
          else if (has(table)) {
            if (
              vertical > 0.8 &&
              pos[2] >= tableZ - 0.005 &&
              Math.abs(pos[0]) <= width / 2 + 0.02 &&
              near - 0.02 <= pos[1] &&
              pos[1] <= far + 0.02
            ) {
              tableContact = true
              if (!priorTable) {
                bouncePre = -preVz
                ;(hit ? outBounce : inBounce).push({ t: d.time, position: pos.slice() })
              }
            } else illegal = true
          } else if (any(hits)) paddleContact = true
          else if (has(floor)) landed = true
          else illegal = true
        } else if (any(equipment)) equipmentTouch = true
        if (any(racketGeoms)) {
          if (has(floor)) lostFloor = true
          if (has(handle) && any(hand)) {
            const n = names[hand.has(a) ? a : b]
            groups.add(
              n.includes('palm')
                ? 'palm'
                : n.includes('thumb')
                  ? 'thumb'
                  : n.includes('index')
                    ? 'index'
                    : 'middle',
            )
          } else if (!any(hand) && !has(ball)) nonhand = true
        }
      }
    } finally {
      contacts.delete()
    }
    if (paddleContact && !priorPaddle) {
      hitEpisodes++
      if (!hit) {
        hit = true
        active = speed > 0.25 && 0.1 < t && t < 1
        hitTime = d.time
        hitPos = pos.slice()
        hitSpeed = speed
      }
    }
    if (priorTable && !tableContact && bouncePre !== null) {
      let post = d.qvel[57]
      tableRebounds.push({
        incidentVz: bouncePre,
        reboundVz: post,
        COR: bouncePre > 0 ? post / bouncePre : null,
      })
      bouncePre = null
    }
    priorPaddle = paddleContact
    priorTable = tableContact
    if (!hit && incoming === null && prev[1] > tableY && pos[1] <= tableY) {
      const f = (tableY - prev[1]) / (pos[1] - prev[1])
      incoming = prev[2] + f * (pos[2] - prev[2]) - netZ - radius
    }
    if (
      hit &&
      !outBounce.length &&
      !landed &&
      outgoing === null &&
      prev[1] < tableY &&
      pos[1] >= tableY
    ) {
      const f = (tableY - prev[1]) / (pos[1] - prev[1])
      outgoing = prev[2] + f * (pos[2] - prev[2]) - netZ - radius
    }
    prev = pos
    const [rel, R] = pose(),
      dr = norm(sub(rel, rel0)),
      ag = angle(R0, R)
    drift = Math.max(drift, dr)
    gripAngle = Math.max(gripAngle, ag)
    if (
      groups.size >= 2 &&
      (groups.has('thumb') || groups.has('palm')) &&
      !lostFloor &&
      !nonhand &&
      dr < 0.04 &&
      ag < 0.4
    ) {
      cont++
      longest = Math.max(cont, longest)
    } else cont = 0
    tilt = Math.max(tilt, 2 * Math.asin(Math.min(1, Math.hypot(d.qpos[4], d.qpos[5]))))
    force = peakForce(force)
    if (tick % 100 === 0) trace.push({ t: d.time, ball: pos, paddle: r })
    if (d.qpos[2] < 0.45 || !Array.from(d.qpos).every(Number.isFinite)) {
      valid = false
      break
    }
  }
  const warnings = d.warning
  for (let i = 0; i < warnings.size(); i++) if (warnings.get(i).number > 0) valid = false
  const recovered =
      valid &&
      d.qpos[2] > 0.72 &&
      norm(Array.from(d.qvel.slice(0, 3))) < 0.2 &&
      tilt < 0.25 &&
      force <= 1.000001,
    retained =
      !lostFloor &&
      !nonhand &&
      longest * dt >= 1.5 &&
      cont * dt >= 0.5 &&
      drift < 0.045 &&
      gripAngle < 0.4,
    own =
      inBounce.length === 1 &&
      near - 0.02 <= inBounce[0].position[1] &&
      inBounce[0].position[1] < tableY &&
      inBounce[0].t < hitTime,
    opp =
      !!outBounce.length &&
      tableY < outBounce[0].position[1] &&
      outBounce[0].position[1] <= far + 0.02 &&
      Math.abs(outBounce[0].position[0]) <= width / 2 + 0.02,
    energy =
      tableRebounds.length > 0 &&
      tableRebounds.every((x) => x.COR !== null && x.COR >= 0 && x.COR <= 1.000001),
    legal = !!(
      energy &&
      active &&
      own &&
      opp &&
      hitEpisodes === 1 &&
      incoming > 0 &&
      outgoing > 0 &&
      !netHit &&
      !illegal &&
      !equipmentTouch &&
      retained &&
      recovered
    )
  const report = {
    backend: 'Actual MuJoCo WASM + ONNX Runtime WASM',
    modelSha256: p.modelSha256,
    actorSha256: p.actorSha256,
    legalReturn: legal,
    activePaddleContact: active,
    retainedGrip: retained,
    recovered,
    incomingClearanceM: incoming,
    outgoingClearanceM: outgoing,
    hitTime,
    hitPosition: hitPos,
    hitSpeed,
    hitEpisodes,
    inBounce,
    outBounce,
    tableRebounds,
    actualTableEnergyValid: energy,
    netHit,
    illegalBallContact: illegal,
    equipmentTouch,
    gripSeconds: longest * dt,
    maxGripDrift: drift,
    maxGripAngle: gripAngle,
    peakRootTilt: tilt,
    forceFraction: force,
    trace,
  }
  return report
}
try {
  if (batchMode) {
    const bank = JSON.parse(await readFile(dir + '/independent-cases.json', 'utf8'))
    assert.equal(bank.modelSha256, p.modelSha256)
    const results = []
    for (const c of bank.cases) {
      const row = { index: c.index, movingGripQualified: c.movingGripQualified }
      if (c.movingGripQualified) {
        for (const mode of ['active', 'passive'])
          row[mode] = await runOne(c.initialMeasuredMovingGripState, c.coldFeed, c[mode + 'Params'])
        console.log(c.index, row.active.legalReturn, row.passive.legalReturn)
      }
      results.push(row)
      await writeFile(
        dir + '/independent-wasm.json',
        JSON.stringify(
          {
            backend: 'Actual MuJoCo WASM with live pinned ONNX actor',
            modelSha256: p.modelSha256,
            caseSeed: bank.seed,
            results,
          },
          null,
          2,
        ) + '\n',
      )
    }
  } else {
    const report = await runOne(p.initialMeasuredMovingGripState, p.coldFeed, p.motorParams)
    const reference = sameActorMode
      ? JSON.parse(await readFile(dir + '/native-same-actor.json', 'utf8')).result
      : native.result
    report.nativeLegalReturn = reference.legalReturn
    report.referenceActorBackend = sameActorMode
      ? 'Live ONNX Runtime WASM inference in native MuJoCo'
      : 'Manual source actor NumPy inference in native MuJoCo'
    await writeFile(
      dir + (sameActorMode ? '/nominal-wasm-same-actor.json' : '/nominal-wasm-replay.json'),
      JSON.stringify(report, null, 2) + '\n',
    )
    if (logControls)
      await writeFile(controlPath, JSON.stringify({ controls: controlTrace }, null, 2) + '\n')
    console.log(JSON.stringify({ ...report, trace: undefined }))
    assert.equal(report.legalReturn, reference.legalReturn, 'actual legal score parity')
    assert.ok(
      Math.abs(report.outgoingClearanceM - reference.outgoingClearanceM) < 0.02,
      'actual clearance parity',
    )
  }
} finally {
  await close()
}
