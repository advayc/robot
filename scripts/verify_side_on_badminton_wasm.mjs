/** Actual free-held badminton, independent measured cold states, live exact
 * ONNX actor, full physical contact, drag, net and impact passivity gates. */
import { writeFile } from 'node:fs/promises'
import {
  loadRacket,
  swingController,
  sub,
  angle,
  norm,
  frame,
  pos,
  mul,
  add,
  dot,
  local,
} from './g1-racket.mjs'
const [dir, actorPath, mode = 'all'] = process.argv.slice(2)
if (!dir || !actorPath)
  throw Error(
    'Usage: node scripts/verify_side_on_badminton_wasm.mjs <contract-dir> <exact actor.onnx> [nominal|all]',
  )
const replay = await loadRacket(dir, 'g1-side-on-badminton', actorPath, {
  nq: 64,
  nv: 61,
  timestep: 0.0005,
})
const { p, m, d, engine, id, names, hand, racket, racketGeoms, handle, floor, pose, peakForce, close } =
  replay
const probe = new engine.MjData(m),
  velBuffer = new Float64Array(6),
  jacp = new engine.DoubleBuffer(3 * 61),
  jacr = new engine.DoubleBuffer(3 * 61)
const shuttle = id(1, 'sports_shuttle'),
  center = id(6, 'racket_center'),
  cork = id(5, 'shuttle_cork'),
  face = id(5, 'racket_face')
const hits = new Set([face, ...Array.from({ length: 24 }, (_, i) => id(5, 'racket_rim_' + i))]),
  shuttleGeoms = new Set([cork, id(5, 'shuttle_skirt')]),
  net = new Set(['net', 'net_post_left', 'net_post_right'].map((n) => id(5, n)))
const control = swingController(replay, p.nominal.initialMeasuredMovingGripState)
function pointVelocity(data, body, point) {
  jacp.GetView().fill(0)
  jacr.GetView().fill(0)
  engine.mj_jac(m, data, jacp, jacr, point, body)
  const qv = data.qvel,
    J = jacp.GetView()
  return [0, 1, 2].map((j) => {
    let x = 0
    for (let i = 0; i < 61; i++) x += J[j * 61 + i] * qv[i]
    return x
  })
}
function drag() {
  const v = Array.from(d.qvel.slice(55, 58)),
    speed = norm(v),
    f = v.map((x) => -0.001 * speed * x)
  engine.mj_objectVelocity(m, d, 1, shuttle, velBuffer, 0)
  const off = mul(frame(d, shuttle), [0, 0, 0.045]),
    torque = [off[1] * f[2] - off[2] * f[1], off[2] * f[0] - off[0] * f[2], off[0] * f[1] - off[1] * f[0]]
  const a = d.xfrc_applied
  for (let i = 0; i < 3; i++) {
    a[shuttle * 6 + i] = f[i]
    a[shuttle * 6 + 3 + i] = torque[i] - 0.000002 * velBuffer[i]
  }
}
const dt = 0.0005,
  netY = 1,
  netTop = 1.524,
  clearRadius = 0.075,
  courtX = 0.5
async function run(c, label) {
  const state = c.initialMeasuredMovingGripState,
    params = c[label + 'Params']
  engine.mj_resetData(m, d)
  d.qpos.set(state.qpos)
  d.qvel.set(state.qvel)
  d.ctrl.set(state.ctrl)
  d.qpos.set(c.coldShuttleQpos, 57)
  d.qvel.set(c.coldShuttleQvel, 55)
  engine.mj_forward(m, d)
  let prior = Float32Array.from(state.prior),
    prev = Array.from(d.qpos.slice(57, 60)),
    last = Array.from(d.site_xpos.slice(center * 3, center * 3 + 3))
  const [rel0, R0] = pose()
  let hit = false,
    active = false,
    hitPos = null,
    firstPair = null,
    hitTime = null,
    hitSpeed = null,
    incoming = null,
    outgoing = null,
    landing = null,
    inNet = false,
    outNet = false,
    robotNet = false,
    racketNet = false,
    otherBefore = false,
    otherAfter = false,
    floorContact = false,
    nonhand = false,
    gripLong = 0,
    gripCont = 0,
    drift = 0,
    gripAngle = 0,
    tilt = 0,
    force = 0,
    valid = true,
    preState = null,
    impact = null,
    episodes = 0,
    priorImpact = false,
    passiveImpact = false,
    ratio = null
  const trace = []
  for (let tick = 0; tick < 6000; tick++) {
    const t = tick * dt
    if (tick % 40 === 0) prior = await control(t, state, params, prior)
    if (
      !hit &&
      norm(
        sub(Array.from(d.qpos.slice(57, 60)), Array.from(d.site_xpos.slice(center * 3, center * 3 + 3))),
      ) < 0.35
    )
      preState = { qpos: Array.from(d.qpos), qvel: Array.from(d.qvel), ctrl: Array.from(d.ctrl) }
    drag()
    engine.mj_step(m, d)
    const ball = Array.from(d.qpos.slice(57, 60)),
      r = Array.from(d.site_xpos.slice(center * 3, center * 3 + 3)),
      rv = sub(r, last).map((x) => x / dt),
      speed = norm(rv)
    last = r
    const groups = new Set()
    let impactTouch = false
    const contacts = d.contact
    try {
      for (let i = 0; i < d.ncon; i++) {
        const ct = contacts.get(i)
        if (!ct) throw Error('Missing solver contact')
        const a = ct.geom1,
          b = ct.geom2,
          dist = ct.dist
        if (dist > 0) {
          ct.delete()
          continue
        }
        const has = (x) => a === x || b === x,
          any = (s) => s.has(a) || s.has(b)
        if (any(net) && !any(shuttleGeoms)) {
          if (any(racketGeoms)) racketNet = true
          else robotNet = true
        }
        if (any(racketGeoms)) {
          if (has(floor)) floorContact = true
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
          } else if (!any(hand) && !any(shuttleGeoms)) nonhand = true
        }
        if (any(shuttleGeoms)) {
          if (any(net)) {
            if (hit) outNet = true
            else inNet = true
          }
          if (!any(racketGeoms) && !any(net) && !has(floor)) {
            if (hit) otherAfter = true
            else otherBefore = true
          }
          if (any(hits)) {
            impactTouch = true
            if (!hit && preState) {
              probe.qpos.set(preState.qpos)
              probe.qvel.set(preState.qvel)
              probe.ctrl.set(preState.ctrl)
              engine.mj_forward(m, probe)
              const point = Array.from(ct.pos),
                n = Array.from(ct.frame.slice(0, 3)).map((x) => x * (hits.has(a) ? 1 : -1)),
                wr = frame(probe, racket),
                ws = frame(probe, shuttle),
                rel = sub(pointVelocity(probe, shuttle, point), pointVelocity(probe, racket, point))
              impact = {
                normalLocal: local(wr, n),
                racketLocalPoint: local(wr, sub(point, pos(probe, racket))),
                shuttleLocalPoint: local(ws, sub(point, pos(probe, shuttle))),
                incomingRelativeNormalMps: -dot(rel, n),
                incomingShuttleSpeedMps: norm(Array.from(probe.qvel.slice(55, 58))),
              }
            }
            if (!hit) {
              hit = true
              active = speed > 0.25 && 0.1 < t && t < 1
              hitPos = ball.slice()
              hitTime = d.time
              hitSpeed = speed
              firstPair = [names[a], names[b]]
            }
          }
          if (has(floor) && landing === null) landing = ball.slice(0, 2)
        }
        ct.delete()
      }
    } finally {
      contacts.delete()
    }
    if (impactTouch && !priorImpact) episodes++
    if (priorImpact && !impactTouch && impact !== null && ratio === null) {
      probe.qpos.set(d.qpos)
      probe.qvel.set(d.qvel)
      probe.ctrl.set(d.ctrl)
      engine.mj_forward(m, probe)
      const wr = frame(probe, racket),
        ws = frame(probe, shuttle),
        n = mul(wr, impact.normalLocal),
        pr = add(pos(probe, racket), mul(wr, impact.racketLocalPoint)),
        ps = add(pos(probe, shuttle), mul(ws, impact.shuttleLocalPoint)),
        outRel = sub(pointVelocity(probe, shuttle, ps), pointVelocity(probe, racket, pr)),
        out = dot(outRel, n),
        inc = impact.incomingRelativeNormalMps
      ratio = inc > 0 ? out / inc : null
      impact.outgoingRelativeNormalMps = out
      impact.normalCOR = ratio
      passiveImpact =
        ratio !== null && ratio >= 0 && ratio <= 1.000001 && impact.incomingShuttleSpeedMps <= 11.3
    }
    priorImpact = impactTouch
    const [rel, R] = pose(),
      dr = norm(sub(rel, rel0)),
      ag = angle(R0, R)
    drift = Math.max(drift, dr)
    gripAngle = Math.max(gripAngle, ag)
    if (
      groups.size >= 2 &&
      (groups.has('thumb') || groups.has('palm')) &&
      !floorContact &&
      !nonhand &&
      dr < 0.04 &&
      ag < 0.4
    ) {
      gripCont++
      gripLong = Math.max(gripLong, gripCont)
    } else gripCont = 0
    if (!hit && incoming === null && prev[1] > netY && ball[1] <= netY) {
      const f = (netY - prev[1]) / (ball[1] - prev[1])
      incoming = prev[2] + f * (ball[2] - prev[2]) - netTop - clearRadius
    }
    if (hit && landing === null && outgoing === null && prev[1] < netY && ball[1] >= netY) {
      const f = (netY - prev[1]) / (ball[1] - prev[1])
      outgoing = prev[2] + f * (ball[2] - prev[2]) - netTop - clearRadius
    }
    prev = ball
    const q = d.qpos
    tilt = Math.max(tilt, 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5]))))
    force = peakForce(force)
    if (tick % 100 === 0) trace.push({ t: d.time, shuttle: ball, racket: r })
    if (q[2] < 0.45 || !q.every(Number.isFinite)) {
      valid = false
      break
    }
  }
  const warnings = d.warning
  for (let i = 0; i < warnings.size(); i++) if ((warnings.get(i)?.number ?? 0) > 0) valid = false
  const recovered =
      valid &&
      d.qpos[2] > 0.72 &&
      norm(Array.from(d.qvel.slice(0, 3))) < 0.2 &&
      tilt < 0.25 &&
      force <= 1.000001,
    retained =
      !floorContact &&
      !nonhand &&
      gripLong * dt >= 1.5 &&
      gripCont * dt >= 0.5 &&
      drift < 0.045 &&
      gripAngle < 0.4,
    corkFace = firstPair?.includes('shuttle_cork') && firstPair?.includes('racket_face'),
    legal = !!(
      passiveImpact &&
      episodes === 1 &&
      corkFace &&
      active &&
      retained &&
      recovered &&
      hitPos &&
      hitPos[1] < netY - 0.015 &&
      incoming > 0 &&
      !inNet &&
      !otherBefore &&
      !otherAfter &&
      !robotNet &&
      !racketNet &&
      !outNet &&
      outgoing > 0 &&
      landing &&
      landing[1] >= netY + 0.02 &&
      landing[1] <= netY + 6.625 &&
      Math.abs(landing[0] - courtX) <= 2.515
    )
  return {
    legalReturn: legal,
    activePhysicalRacketContact: active,
    firstContactPair: firstPair,
    contactTime: hitTime,
    contactPosition: hitPos,
    racketSpeedAtContact: hitSpeed,
    actualImpactPassivity: passiveImpact,
    impactEpisodes: episodes,
    impactRelativeNormal: impact,
    incomingClearanceM: incoming,
    clearanceM: outgoing,
    landing,
    retainedGrip: retained,
    recovered,
    robotNetContact: robotNet,
    racketNetContact: racketNet,
    incomingNetHit: inNet,
    outgoingNetHit: outNet,
    otherShuttleContactBeforeStrike: otherBefore,
    otherShuttleContactAfterStrike: otherAfter,
    longestGripSeconds: gripLong * dt,
    maxGripDriftM: drift,
    maxGripAngleRad: gripAngle,
    peakRootTiltRad: tilt,
    peakActuatorForceFraction: force,
    trace,
  }
}
try {
  const cases = mode === 'nominal' ? [p.nominal] : p.cases,
    results = []
  for (const c of cases) {
    const row = { index: c.index, movingGripQualified: c.movingGripQualified }
    if (c.movingGripQualified) {
      row.active = await run(c, 'active')
      row.passive = await run(c, 'passive')
      console.log(
        c.index,
        row.active.legalReturn,
        row.active.actualImpactPassivity,
        row.active.clearanceM,
        row.passive.legalReturn,
        row.active.impactRelativeNormal?.normalCOR,
      )
    }
    results.push(row)
    await writeFile(
      dir + (mode === 'nominal' ? '/nominal-wasm.json' : '/independent-wasm.json'),
      JSON.stringify(
        {
          backend: 'Actual MuJoCo WASM with pinned live ONNX actor',
          modelSha256: p.modelSha256,
          caseSeed: p.seed,
          results,
        },
        null,
        2,
      ) + '\n',
    )
  }
} finally {
  jacp.delete()
  jacr.delete()
  probe.delete()
  await close()
}
