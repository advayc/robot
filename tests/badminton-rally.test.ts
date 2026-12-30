import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { ASSETS, type Drill } from '../src/arena/side-on-badminton/contract'
import { createRally, DRILLS } from '../src/arena/side-on-badminton/rally.js'
import {
  features,
  gait,
  plant,
  PLAYER_DOF,
  SHUTTLE_OFFSET,
} from '../src/arena/side-on-badminton/footwork.js'

const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')
type Court = ReturnType<typeof createRally>
function play(sim: Court, drill: Drill, seed = 1, hz = 60, inspect?: () => void) {
  const run = sim.run({ drill, seed }, hz)
  for (;;) {
    const step = run.next()
    if (step.done) return step.value
    inspect?.()
  }
}

test('a low backhand serve drops from the guide hand into either diagonal box', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const { m, d } = sim
  const first = SHUTTLE_OFFSET
  try {
    const shoes = [0, 1].flatMap((player) =>
      ['left', 'right'].map(
        (leg) =>
          3 * engine.mj_name2id(m, engine.mjtObj.mjOBJ_GEOM.value, leg + '_foot4_collision' + player),
      ),
    )
    const feet = () => shoes.flatMap((i) => [d.geom_xpos[i], d.geom_xpos[i + 1], d.geom_xpos[i + 2]])
    for (const server of [0, 1] as const) {
      const side = 1 - 2 * server
      const thumb =
        3 * engine.mj_name2id(m, engine.mjtObj.mjOBJ_BODY.value, 'left_hand_thumb_2_link' + server)
      for (const serviceRight of [true, false]) {
        const point = sim.run({ drill: 'rally', seed: 1, server, serviceRight }, 500)
        let planted: number[] | undefined
        let held = 0
        let struck = false
        for (const frame of point) {
          if (d.time < 0.5) {
            held = d.qpos[first + 2]
            assert.ok(Math.hypot(...d.qvel.slice(first, first + 3)) < 0.001)
            assert.ok(Math.hypot(...[0, 1, 2].map((j) => d.xpos[thumb + j] - d.qpos[first + j])) < 0.055)
          }
          if (d.time > 0.45) {
            const pos = feet()
            planted ??= pos
            for (const [i, x] of pos.entries())
              assert.ok(Math.abs(x - planted[i]) < 0.005, 'foot moved during the serve')
          }
          const hit = frame.contacts[0]
          if (hit) {
            assert.equal(hit.player, server)
            assert.ok(hit.face && hit.cork && hit.stroke === 'serve')
            assert.ok(
              hit.position[2] < 1.15 && held - hit.position[2] > 0.06 && held - hit.position[2] < 0.09,
            )
            struck = true
            break
          }
          assert.ok(d.time < 0.7, 'no service contact')
        }
        assert.ok(struck)
        // Stop the rally planner before it schedules a return. Step the
        // original shuttle to check where an untouched serve would land.
        let margin = null
        while (d.qpos[first + 2] > 0.025 && d.time < 2) {
          sim.step()
          if (margin === null && side * (d.qpos[first + 1] - 1) > 0)
            margin = d.qpos[first + 2] - 1.524 - 0.035
        }
        assert.ok(margin !== null && margin > 0.03 && margin < 0.25, 'the serve should skim the net')
        assert.ok(d.qpos[first + 2] <= 0.025)
        const width = (d.qpos[first] - 0.5) * side * (serviceRight ? -1 : 1)
        const depth = side * (d.qpos[first + 1] - 1)
        assert.ok(width > 0 && width < 2.59 && depth > 1.98 && depth < 2.5, 'short diagonal landing')
      }
    }
  } finally {
    sim.close()
  }
})

test('one free shuttle crosses between independently actuated players until the rally ends', async () => {
  assert.equal(createHash('sha256').update(xml).digest('hex'), ASSETS.rally)
  const sim = createRally(await load(), xml)
  try {
    const { m, d } = sim
    assert.equal(m.nu, 64)
    assert.ok(m.actuator_forcelimited.every(Boolean))
    assert.equal(m.neq, 0)
    assert.equal(m.opt.timestep, 0.0005)
    const rails = [0, 1, 2, PLAYER_DOF, PLAYER_DOF + 1, PLAYER_DOF + 2]
    const poses: { time: number; radius: number[] }[] = []
    const min = rails.map(() => Infinity),
      max = rails.map(() => -Infinity)
    const travel = [0, 0]
    const peak = [0, 0]
    let reachX = Infinity,
      lowZ = Infinity,
      lastZ = 0
    let last: number[] | undefined
    const r = play(sim, 'rally', 1, 2000, () => {
      const p = Array.from(d.qpos.slice(SHUTTLE_OFFSET, SHUTTLE_OFFSET + 3)) as number[]
      // Check the actual displacement at each physics step, including fast
      // smashes and impacts where the shuttle reverses in a single frame.
      if (last) {
        for (let j = 0; j < 3; j++) {
          const step = d.qvel[SHUTTLE_OFFSET + j] * m.opt.timestep
          assert.ok(Math.abs(p[j] - last[j] - step) < 1e-8, 'discontinuous shuttle flight')
        }
      }
      last = p
      if (sim.motions[0]?.late) {
        const face = sim.center(d)
        reachX = Math.min(reachX, Number(face[0]) - (d.qpos[0] - 0.135))
        lastZ = Number(face[2])
        lowZ = Math.min(lowZ, lastZ)
      }
      for (const [i, offset] of [0, PLAYER_DOF].entries()) {
        const speed = Math.hypot(d.qvel[offset], d.qvel[offset + 1])
        travel[i] += speed * m.opt.timestep
        peak[i] = Math.max(peak[i], speed)
      }
      poses.push({
        time: d.time,
        radius: [0, PLAYER_DOF].map((base) => Math.hypot(d.qpos[base] - 0.635, d.qpos[base + 1] + 0.04)),
      })
      for (const [i, rail] of rails.entries()) {
        min[i] = Math.min(min[i], d.qpos[rail])
        max[i] = Math.max(max[i], d.qpos[rail])
      }
    })
    for (const i of [0, 3]) {
      assert.ok(max[i] - min[i] > 1, 'both players change sides by over a metre')
      assert.ok(max[i + 1] - min[i + 1] > 0.75, 'both players move from deep to short shots')
      assert.ok(max[i + 2] - min[i + 2] > 0.032, 'knees absorb the plant')
    }
    // In rally.xml the depth slides start 1.96 m from the net and run
    // toward it. Measure the retreat on the body, independently of playback.
    assert.ok(1.96 - Math.min(min[1], min[4]) > 3.25, 'a deep lift pulls the defender back')
    assert.ok(
      r.contacts.some((c) => c.stroke === 'lift' && c.exitSpeed > 11.8),
      'the racket must actually accelerate the shuttle on the deep return',
    )
    assert.ok(
      travel.every((metres) => metres > 5),
      'both players cover five metres in the opening point',
    )
    assert.ok(
      peak.every((speed) => speed > 1.95),
      'both players accelerate to chase a wide shot',
    )
    const recoveries = [0, 0]
    for (let i = 0; i < r.contacts.length - 1; i++) {
      const { player, time } = r.contacts[i]
      const atHit = poses.find((f) => f.time >= time)!
      const next = poses.find((f) => f.time >= r.contacts[i + 1].time)!
      if (atHit.radius[player] - next.radius[player] > 0.2) recoveries[player]++
    }
    assert.ok(
      recoveries.every((n) => n >= 2),
      'each player recovers during the opposing flight',
    )
    assert.ok(r.contacts.length >= 7)
    assert.equal(r.contacts.length, r.clearances.length)
    assert.ok(r.clearances.every((margin: number) => margin > 0))
    assert.ok(!r.netHit && r.landing)
    assert.equal(r.reason, 'in')
    assert.ok(reachX < -0.25 && lowZ < 1.02, 'Blue reaches across and down for the last drop')
    assert.ok(lastZ > 1.17, 'the racket returns to guard as the missed point ends')
    for (const [i, c] of r.contacts.entries()) {
      assert.equal(c.player, i % 2)
      assert.ok(c.cork && c.face)
      assert.ok(c.exitVelocity[1] * (1 - 2 * c.player) > 3)
      assert.ok((c.position[1] - 1) * (1 - 2 * c.player) < 0)
    }
    assert.deepEqual(play(sim, 'rally', 1, 24), r, 'contact result independent of render speed')
    const other = play(sim, 'rally', 117125857)
    assert.notDeepEqual(
      other.contacts.map((c) => c.stroke),
      r.contacts.map((c) => c.stroke),
    )
  } finally {
    sim.close()
  }
})

test('every drill has a measured hit, a net crossing and a free landing', async () => {
  const sim = createRally(await load(), xml)
  try {
    for (const drill of DRILLS.filter((d) => d !== 'rally')) {
      const result = play(sim, drill)
      assert.equal(result.contacts.length, 1, drill)
      const [c] = result.contacts
      assert.ok(c.cork && c.face, drill)
      assert.equal(c.stroke, drill)
      assert.ok(result.clearances[0] > 0 && !result.netHit, drill)
      assert.ok(result.winner === 0 && result.reason === 'in' && result.landing, drill)
      if (drill === 'smash')
        assert.ok(c.position[2] > 1.6 && c.exitVelocity[2] < -0.35 && c.exitSpeed > 9)
      if (drill === 'clear')
        assert.ok(c.position[2] > 1.4 && c.exitVelocity[2] > 6 && result.landing[1] > 5)
      if (drill === 'net') assert.ok(result.landing[1] < 2.4 && c.exitSpeed < 5)
      if (drill === 'backhand') assert.ok(c.position[0] < 0)
      if (drill === 'serve')
        assert.ok(c.position[2] < 1.15 && result.landing[0] < 0.5 && result.landing[1] > 2.98)
    }
    let diverted = false
    const miss = play(sim, 'rally', 1, 60, () => {
      if (sim.d.time > 0.18 && !diverted) {
        sim.d.qvel[SHUTTLE_OFFSET] += 3
        diverted = true
      }
    })
    assert.ok(diverted)
    assert.equal(miss.contacts.length, 0, 'a missed first strike must stop the rally')
    assert.equal(miss.winner, 1)
  } finally {
    sim.close()
  }
})

test('a rising overhead clear releases the cork cleanly on off-centre feeds', async () => {
  const sim = createRally(await load(), xml)
  try {
    for (const seed of [7311417, 1021215659, 2661747186]) {
      const point = play(sim, 'clear', seed)
      assert.equal(point.contacts.length, 1)
      const hit = point.contacts[0]
      assert.ok(hit.cork && hit.face && hit.exitVelocity[2] > 6)
      assert.ok(point.reason === 'in' && point.landing && point.landing[1] > 5)
    }
  } finally {
    sim.close()
  }
})

test('a lateral approach transfers weight between grippy, torque-driven feet', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const { m, d } = sim
  const force = new engine.DoubleBuffer(6)
  try {
    const pads = ['left', 'right'].map((side) =>
      engine.mj_name2id(m, engine.mjtObj.mjOBJ_GEOM.value, side + '_foot4_collision0'),
    )
    const finish = plant(0.22, false, false)
    const command = gait(features(0.72, 0.22, 0.94, undefined, finish))
    assert.equal(command.length, 5)
    assert.ok(command.every((v) => Number.isFinite(v) && Math.abs(v) <= 1))
    assert.notDeepEqual(command, gait(features(-0.37, -0.61, 0.92, finish)))
    sim.feed([0, -4, 4], [0, -1, -1])
    const path = sim.steps([0, 0], [0.72, 0.22], 0, 0.94, undefined, undefined, finish)
    assert.deepEqual(path, sim.steps([0, 0], [0.72, 0.22], 0, 0.94, command, undefined, finish))
    assert.notDeepEqual(
      path,
      sim.steps([0, 0], [0.72, 0.22], 0, 0.94, [0, 0, 0, 0, 0], undefined, finish),
    )
    sim.motions[0] = { path }
    const single = [0, 0],
      lifted = [false, false]
    let peak = 0,
      unsupported = 0
    for (let tick = 0; tick < 2000; tick++) {
      sim.step()
      if (tick % 10) continue
      const contacts = d.contact,
        loads = [0, 0]
      for (let i = 0; i < d.ncon; i++) {
        const c = contacts.get(i)
        const leg = pads.indexOf(c.geom2)
        if (leg >= 0) {
          engine.mj_contactForce(m, d, i, force)
          loads[leg] += force.GetView()[0]
        }
        c.delete()
      }
      contacts.delete()
      if (loads[0] + loads[1] < 10) unsupported++
      peak = Math.max(peak, loads[0] + loads[1])
      for (let i = 0; i < 2; i++) {
        if (loads[i] > 150 && loads[1 - i] < 1) single[i]++
        if (d.geom_xpos[3 * pads[i] + 2] > 0.04) lifted[i] = true
      }
    }
    assert.ok(
      lifted.every(Boolean) && single.every((n) => n > 10),
      'each shoe lifts and then supports the body',
    )
    assert.ok(unsupported < 4 && peak < 1100, 'no extended flight or heavy landing')
    assert.ok(Math.hypot(d.qpos[0] - 0.72, d.qpos[1] - 0.22, d.qpos[2] - finish[0]) < 0.005)
  } finally {
    force.delete()
    sim.close()
  }
})

test('the receiver moves and changes strokes in response to a deflected serve', async () => {
  const sim = createRally(await load(), xml)
  try {
    function intercept(deflection: number) {
      let altered = false
      for (const point of sim.run({ drill: 'rally', seed: 1 }, 500)) {
        // Apply a lateral impulse after the cork leaves the face, while the receiver is still reading the shot.
        if (!altered && point.contacts.length && sim.d.time - point.contacts[0].time > 0.006) {
          sim.d.qvel[SHUTTLE_OFFSET] += deflection
          altered = true
        }
        if (sim.d.time > 1.26) {
          assert.ok(altered)
          return { x: sim.d.qpos[PLAYER_DOF], stroke: sim.motions[1].stroke }
        }
      }
      assert.fail('rally ended before interception')
    }
    const unaltered = intercept(0)
    assert.ok(intercept(-1).x > unaltered.x + 0.45)
    assert.equal(unaltered.stroke, 'drive')
    assert.equal(intercept(1).stroke, 'backhand')
  } finally {
    sim.close()
  }
})

test('deep recovery and backhand preparation stay controlled under load', async () => {
  const sim = createRally(await load(), xml)
  try {
    // These two returns previously drove the trailing ankle into its pitch
    // limit and sent the racket wrist through the wind-up at 46 rad/s.
    for (const seed of [3675651428, 2035119901]) {
      let peakWrist = 0,
        peakAnkle = 0,
        peakSupport = 0
      const r = play(sim, 'rally', seed, 120, () => {
        for (const base of [0, PLAYER_DOF]) {
          peakSupport = Math.max(peakSupport, sim.d.qfrc_constraint[base + 2])
          peakWrist = Math.max(peakWrist, Math.abs(sim.d.qvel[base + 30]))
          peakAnkle = Math.max(peakAnkle, Math.abs(sim.d.qvel[base + 7]), Math.abs(sim.d.qvel[base + 13]))
        }
      })
      assert.ok(r.contacts.length >= 7)
      assert.ok(peakWrist < 23 && peakAnkle < 20)
      assert.ok(peakSupport < 2500, 'avoid jamming the toe into the court')
    }
  } finally {
    sim.close()
  }
})

test('deep forehand, cross-court and overhead recoveries brake without a hard toe strike', async () => {
  const sim = createRally(await load(), xml)
  try {
    // At full physics resolution these paths previously peaked at 4.9, 5.9 and 4.33 kN.
    for (const [seed, server, serviceRight] of [
      [562865, 1, true],
      [633223, 1, false],
      [2035119901, 0, true],
    ] as const) {
      let loadN = 0
      let hits = 0
      for (const frame of sim.run({ drill: 'rally', server, serviceRight, seed }, 2000)) {
        hits = frame.contacts.length
        for (const b of [0, PLAYER_DOF]) loadN = Math.max(loadN, sim.d.qfrc_constraint[b + 2])
      }
      assert.ok(hits >= 6, 'exercise the retreat after the approach')
      assert.ok(loadN < 3600, 'a trailing foot jammed during recovery')
    }
  } finally {
    sim.close()
  }
})

test('a floor push launches the smash, both feet clear and land, and a block keeps play alive', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const { m, d } = sim
  const feet = ['left', 'right'].map((side) =>
    engine.mj_name2id(m, engine.mjtObj.mjOBJ_GEOM.value, side + '_foot4_collision1'),
  )
  const pelvis = engine.mj_name2id(m, engine.mjtObj.mjOBJ_BODY.value, 'pelvis1')
  const samples: { t: number; height: number; load: number; motor: number; sole: number }[] = []
  try {
    const point = play(sim, 'rally', 1, 1000, () => {
      samples.push({
        t: d.time,
        height: d.subtree_com[3 * pelvis + 2],
        load: d.qfrc_constraint[PLAYER_DOF + 2],
        motor: d.ctrl[PLAYER_DOF + 2],
        sole: Math.min(...feet.map((g) => d.geom_xpos[g * 3 + 2] - 0.01)),
      })
    })
    const index = point.contacts.findIndex((c) => c.airborne && c.stroke === 'smash')
    assert.ok(index > 0)
    const c = point.contacts[index]
    assert.equal(c.player, 1)
    assert.ok(c.face && c.cork && c.exitSpeed > 13 && c.exitVelocity[2] < -1.6)
    assert.ok(c.position[2] > 1.95 && point.clearances[index] > 0)
    assert.equal(point.contacts[index + 1].stroke, 'block')
    assert.equal(point.contacts[index + 1].player, 0)
    assert.ok(point.contacts[index + 1].time - c.time < 0.5)
    assert.ok(point.contacts.slice(index + 2).some((hit) => hit.stroke === 'net'))
    const around = (start: number, end: number) =>
      samples.filter((f) => f.t >= c.time + start && f.t < c.time + end)
    const air = around(-0.2, 0.2)
    assert.ok(air.length >= 399 && air.every((f) => f.sole > 0.045 && f.motor === 0))
    assert.ok(air.every((f) => Math.abs(f.t - c.time) < 0.01 || f.load < 1))
    assert.ok(Math.max(...air.map((f) => f.height)) - samples[0].height > 0.29)
    assert.ok(around(-0.32, -0.1).some((f) => f.load > 650 && f.motor === 0))
    assert.ok(around(0.1, 0.4).some((f) => f.sole < 0.002 && f.load > 350 && f.motor === 0))
    // A free body's centre of mass accelerates under gravity even as the
    // legs change pose. Sample before the cork imparts a reaction impulse.
    const before = around(-0.12, -0.015)
    const a = (before[0].height - 2 * before[50].height + before[100].height) / 0.05 ** 2
    assert.ok(Math.abs(a + 9.81) < 0.04, 'unassisted ballistic flight')
    assert.ok(Math.max(...samples.map((s) => s.load)) < 2500)
  } finally {
    sim.close()
  }
})

test('either robot can serve from both courts and a missed serve awards the receiver', async () => {
  const sim = createRally(await load(), xml)
  try {
    for (const server of [0, 1]) {
      for (const serviceRight of [true, false]) {
        const side = 1 - 2 * server
        let altered = false
        const point = sim.run({ drill: 'rally', seed: 1, server, serviceRight }, 120)
        for (;;) {
          const r = point.next()
          if (r.done) {
            assert.equal(r.value.contacts.length, 0)
            assert.equal(r.value.winner, 1 - server)
            break
          }
          if (!altered) {
            const x = sim.d.qpos[server * PLAYER_DOF] - 0.135
            assert.equal(x > 0.5, serviceRight)
            assert.ok((sim.d.qpos[SHUTTLE_OFFSET + 1] - 1) * side < -1.98)
            sim.d.qvel[SHUTTLE_OFFSET] += 3
            altered = true
          }
        }
      }
    }
  } finally {
    sim.close()
  }
})
