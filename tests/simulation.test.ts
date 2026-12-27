import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { makeWorld, policy, roll, image } from './harness'
import { Director } from '../src/sim/director'
import { Locomotion } from '../src/sim/motion'
import { distance, wrap, direction, type Robot } from '../src/sim/physics'
import { layout, halfSpan, cubeColors, type Observation } from '../src/model/types'
import { Teacher, readLessons } from '../src/model/teaching'
import { Recording } from '../src/recording'
import { tcp } from '../src/sim/arms'
import { examples } from '../src/catalog'

const network = await policy()
after(() => network.dispose())

test('the biped waves with its left arm during travel, then raises its right for a high five', async () => {
  const w = await makeWorld('biped')
  try {
    const joint = (i: number) => w.d.qpos[w.m.jnt_qposadr[w.m.actuator_trnid[2 * i]]]
    let distanceWaving = 0,
      right = 0,
      highFive = 0
    const d = new Director(w, network)
    const result = await roll(w, d, examples.biped[0], undefined, (label) => {
      if (label === 'Walk and wave') {
        right = Math.min(right, joint(5))
        if (joint(4) < -1.7) distanceWaving = w.pose.x
      }
      if (label === 'High five') highFive = Math.min(highFive, joint(5))
    })
    assert.ok(distanceWaving > 0.1 && w.pose.x < 0.14)
    assert.ok(right > -0.5 && highFive < -2)
    assert.ok(result.peak < 0.2)
    const from = w.pose
    await roll(w, d, 'Hey Biped, could you take a couple of steps to your left?')
    assert.ok(w.pose.y - from.y > 0.035 && Math.abs(w.pose.x - from.x) < 0.015)
    const start = w.time
    await roll(w, d, 'Wave for a second and a half, then wait for half a second')
    assert.ok(w.time - start >= 2 && w.time - start < 2.3)
  } finally {
    w.dispose()
  }
})

test('both quadrupeds reach all four corners in order, turn home and bow', async () => {
  for (const kit of [4, 6] as const) {
    const w = await makeWorld('quad', kit)
    try {
      const d = new Director(w, network)
      const corners = [
        { x: 0.1, y: 0 },
        { x: 0.1, y: 0.1 },
        { x: 0, y: 0.1 },
        { x: 0, y: 0 },
      ]
      let tilt = 0
      const r = await roll(w, d, examples.quad[0], undefined, (label) => {
        if (corners.length && distance(w.pose, corners[0]) < 0.018) corners.shift()
        if (label === 'Bow') tilt = Math.max(tilt, w.pose.tilt)
      })
      assert.deepEqual(corners, [])
      assert.ok(Math.hypot(w.pose.x, w.pose.y) < 0.018 && Math.abs(w.pose.yaw) < 0.05)
      assert.ok(tilt > 0.05 && r.peak < 0.2)
      if (kit === 4) await assert.rejects(roll(w, d, 'Wag your tail'), /six-servo/)
      else {
        let wag = 0
        await roll(w, d, 'Wag your tail', undefined, () => {
          wag = Math.max(wag, Math.abs(w.ctrl[5]))
        })
        assert.ok(wag > 0.5)
      }
    } finally {
      w.dispose()
    }
  }
})

test('Spot inspects the nearest visible marker and lifts only the requested paw without tipping', async () => {
  const w = await makeWorld('spot')
  try {
    const markers = layout('spot')
    const d = new Director(w, network)
    await assert.rejects(roll(w, d, 'Inspect red', []), /see a red/)
    assert.equal(w.steps, 0)
    const foot = (name: string) => 3 * w.engine.mj_name2id(w.m, 5, name) + 2
    const left = foot('FL'),
      right = foot('FR')
    let low = 0,
      high = 0,
      scan = 0
    const r = await roll(w, d, examples.spot[0] + ', then wait a second', markers, (label) => {
      if (label === 'Inspect') scan = Math.max(scan, w.pose.tilt)
      if (label === 'Paw') {
        low = Math.max(low, w.d.geom_xpos[left])
        high = Math.max(high, w.d.geom_xpos[right])
      }
    })
    assert.ok(Math.abs(distance(w.pose, markers[2]) - 0.5) < 0.09)
    assert.ok(scan > 0.12 && r.peak < 0.24 && w.pose.tilt < 0.03)
    assert.ok(low < 0.05 && high > 0.2)
    await roll(w, d, 'Check it from forty centimeters away')
    assert.ok(Math.abs(distance(w.pose, markers[2]) - 0.4) < 0.1)
  } finally {
    w.dispose()
  }
})

test('the twin arms use a temporary pad to swap two cubes and then assemble a named tower', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const red = w.body('red'),
      blue = w.body('blue'),
      green = w.body('green')
    const lifts: string[] = []
    await roll(w, d, examples.arms[0], undefined, () => {
      for (const c of cubeColors) if (w.body(c).z > 0.1 && lifts.at(-1) !== c) lifts.push(c)
    })
    assert.deepEqual(lifts, ['red', 'blue', 'red'])
    assert.ok(distance(w.body('red'), blue) < 0.012 && distance(w.body('blue'), red) < 0.012)
    assert.ok(distance(w.body('green'), green) < 0.002)
    await roll(w, d, 'Build a tower with green on the bottom, red in the middle, and blue on top')
    for (const [i, color] of (['green', 'red', 'blue'] as const).entries()) {
      const p = w.body(color)
      assert.ok(Math.abs(p.z - 0.0225 - i * 0.045) < 0.006 && distance(p, green) < 0.012)
    }
  } finally {
    w.dispose()
  }
})

test('changing only image pixels changes the actual motor, and a missing goal causes no motion', async () => {
  const w = await makeWorld('biped')
  try {
    const left = [{ x: 0.183, y: 0.205, color: 'red' as const }],
      right = [{ x: 0.183, y: -0.205, color: 'red' as const }]
    const input: Observation = { text: 'go to red', pose: w.pose, robot: w.kind, pixels: image(w, left) }
    const a = await network.predict(input),
      b = await network.predict({ ...input, pixels: image(w, right) })
    assert.equal(a.skill, 'go')
    assert.equal(a.motor, 'turnL')
    assert.equal(b.motor, 'turnR')
    assert.ok(a.targets[0] && distance(left[0], a.targets[0]) < 0.005)
    const d = new Director(w, network)
    await assert.rejects(roll(w, d, 'go to red', []), /see a red target/)
    await assert.rejects(roll(w, d, 'fly to the moon'), /unsure/)
    assert.equal(w.steps, 0)
  } finally {
    w.dispose()
  }
})

for (const [kind, servos] of [
  ['biped', 7],
  ['quad', 4],
  ['quad', 6],
  ['spot', 12],
] as const) {
  test(
    kind + ' with ' + servos + ' actuators reaches a target, changes heading, and returns home',
    async () => {
      const w = await makeWorld(kind, servos === 6 ? 6 : 4)
      try {
        assert.equal(w.m.nu, servos)
        const d = new Director(w, network),
          markers = layout(kind)
        const a = await roll(w, d, 'walk to the red marker', markers)
        assert.ok(a.decisions > 2)
        assert.ok(a.peak < 0.36)
        assert.ok(distance(w.pose, markers[0]) < halfSpan[kind] * 0.09)
        const b = await roll(w, d, 'turn to face the blue marker', markers)
        assert.ok(b.peak < 0.36)
        assert.ok(Math.abs(wrap(direction(w.pose, markers[1]) - w.pose.yaw)) < 0.12)
        await roll(w, d, 'go home', markers)
        assert.ok(Math.hypot(w.pose.x, w.pose.y) < halfSpan[kind] * 0.09)
        assert.ok(Math.abs(w.pose.yaw) < 0.095)
      } finally {
        w.dispose()
      }
    },
  )
}

test('visual question is read-only and the next command resolves a prior target', async () => {
  const w = await makeWorld('biped')
  try {
    const d = new Director(w, network),
      markers = layout(w.kind),
      answers: string[] = []
    const q = ['Is there a red marker?', 'what can you see?', 'Which marker is closest?']
    for (const prompt of q)
      await d.run(prompt, {
        camera: () => image(w, markers),
        answer: (s) => answers.push(s),
        async play() {
          assert.fail('A question tried to move the robot.')
        },
      })
    assert.equal(w.steps, 0)
    assert.match(answers[0], /red marker/)
    assert.match(answers[1], /yellow marker/)
    assert.match(answers[2], /red marker/)
    await roll(w, d, 'go there')
    assert.ok(distance(w.pose, markers[0]) < 0.029)
    await roll(w, d, 'go to the farthest marker')
    const far = markers.reduce((a, b) => (distance(a, markers[0]) > distance(b, markers[0]) ? a : b))
    assert.ok(distance(w.pose, far) < 0.035)
  } finally {
    w.dispose()
  }
})

test('a moving goal triggers replanning and a demonstration contains actual rendered inputs and joint readings', async () => {
  const w = await makeWorld('quad'),
    markers = layout(w.kind)
  try {
    const d = new Director(w, network)
    const recording = new Recording(w, 'go to blue')
    assert.throws(() => recording.export())
    await d.run('go to blue', {
      camera: () => image(w, markers),
      observe: (obs) =>
        recording.observe(
          obs,
          markers.map((p) => ({ ...p })),
        ),
      motor: (decision, action) => recording.motor(decision, action),
      async play(frames) {
        for (const label of frames) {
          w.step()
          recording.sample(label)
          if (w.steps === 40) markers[1] = { ...markers[1], x: 0.19, y: -0.21 }
        }
      },
    })
    recording.completed = true
    const demo = recording.export()
    assert.equal(demo.hz, 20)
    assert.ok(demo.samples.length > 50)
    assert.equal(demo.images.length, 2)
    assert.ok(demo.decisions.some((x) => x.executed === 'walk'))
    assert.ok(distance(w.pose, markers[1]) < 0.05)
  } finally {
    w.dispose()
  }
})

test('the hands actually lift, transport and stack, then detect an occupied pad', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const marker = layout('arms')[1]
    const lift = await roll(w, d, 'pick up red')
    assert.ok(lift.height > 0.12)
    assert.ok(w.body('red').z > 0.12)
    assert.ok(distance(w.body('red'), tcp(w, 'right')) < 0.014)
    await roll(w, d, 'place it on purple')
    assert.ok(distance(w.body('red'), marker) < 0.012)
    await assert.rejects(roll(w, d, 'move blue to purple'), /occupied/)
    await roll(w, d, 'pick up blue then stack it on red')
    const top = w.body('blue')
    assert.ok(Math.abs(top.z - 0.0675) < 0.005)
    assert.ok(distance(top, w.body('red')) < 0.011)
  } finally {
    w.dispose()
  }
})

test('coordinated sorting moves both outer cubes together before the center', async () => {
  const w = await makeWorld('arms')
  try {
    let simultaneous = false
    await new Director(w, network).run('sort all three cubes', {
      camera: () => image(w, layout('arms')),
      async play(frames) {
        for (const _ of frames) {
          w.step()
          if (w.body('red').z > 0.1 && w.body('blue').z > 0.1) simultaneous = true
        }
      },
    })
    assert.ok(simultaneous)
    layout('arms').forEach((marker, i) => assert.ok(distance(w.body(cubeColors[i]), marker) < 0.015))
  } finally {
    w.dispose()
  }
})

test('learning an alias changes behavior for a paraphrase and stays scoped to the selected embodiment', async () => {
  const t = new Teacher(network)
  const data = readLessons(await readFile('examples/teaching.jsonl', 'utf8'))
  await t.train(data)
  const probe = async (robot: Robot) =>
    t.predict({
      text: 'please pack my order',
      robot,
      pose: { x: 0, y: 0, yaw: 0, z: 0, tilt: 0 },
      pixels: new Uint8Array(96 * 96 * 4),
    })
  assert.match((await probe('arms')).program ?? '', /stack green on red/)
  assert.equal((await probe('spot')).program, undefined)
  const w = await makeWorld('biped')
  try {
    const run = await roll(w, new Director(w, t), 'start the welcome ceremony')
    assert.equal(run.run, 2)
    assert.equal(run.last?.skill, 'wave')
    await t.train([])
    assert.equal((await probe('arms')).program, undefined)
  } finally {
    w.dispose()
  }
})

test('a visual comparison branches on live pixels without changing the instruction', async () => {
  const w = await makeWorld('biped')
  const query = 'If red is closer than blue, wave, otherwise march'
  try {
    const near = { x: 0.101, y: 0 },
      far = { x: 0.24, y: -0.11 }
    for (const first of [true, false]) {
      w.reset()
      const markers = [
        { ...(first ? near : far), color: 'red' as const },
        { ...(first ? far : near), color: 'blue' as const },
      ]
      const d = new Director(w, network)
      const r = await roll(w, d, query, markers)
      assert.equal(r.last?.skill, first ? 'wave' : 'march')
      const choose = await roll(w, d, 'walk to the farther of red and blue', markers)
      assert.equal(choose.last?.references[0], first ? 'blue' : 'red')
      assert.ok(distance(w.pose, far) < 0.028)
    }
  } finally {
    w.dispose()
  }
})

test('a tower has three distinct supporting levels and can be dismantled from the top', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    await roll(w, d, 'build a tower')
    const p = cubeColors.map((c) => w.body(c)).sort((a, b) => a.z - b.z)
    p.forEach((x, i) => {
      assert.ok(Math.abs(x.z - 0.0225 - 0.045 * i) < 0.005)
      assert.ok(distance(x, p[0]) < 0.015)
    })
    await roll(w, d, 'sort all the cubes')
    layout('arms').forEach((marker, i) => {
      assert.ok(distance(w.body(cubeColors[i]), marker) < 0.015)
      assert.ok(Math.abs(w.body(cubeColors[i]).z - 0.0225) < 0.005)
    })
  } finally {
    w.dispose()
  }
})

test('a learned joint trajectory drives a real joint and returns to rest', async () => {
  const w = await makeWorld('biped')
  const t = new Teacher(network)
  try {
    const rows = readLessons(await readFile('examples/poses.jsonl', 'utf8'))
    await t.train(rows)
    const movement = (
      await t.predict({ robot: w.kind, text: rows[0].phrase, pose: w.pose, pixels: image(w, []) })
    ).movement
    assert.equal(movement?.channels, 7)
    assert.equal(movement?.trajectory.length, 7 * 129)
    let angle = 0
    await new Director(w, t).run(rows[0].phrase, {
      camera: () => image(w, layout(w.kind)),
      async play(frames) {
        for (const _ of frames) {
          w.step()
          const pos = w.m.jnt_qposadr[w.m.actuator_trnid[10]]
          angle = Math.min(angle, w.d.qpos[pos])
          assert.equal(w.fallen, false)
        }
      },
    })
    assert.ok(angle < -2.35)
    assert.ok(w.time > 3)
    assert.deepEqual(w.ctrl, w.neutral)
    await assert.rejects(
      t.train([{ robot: 'biped', phrase: 'bad', motion: { neutral: [], joints: [], poses: [] } }]),
      /joint/,
    )
  } finally {
    w.dispose()
  }
})

test('a cube remains the subject after placing it on a colored pad', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    await roll(w, d, 'pick up blue then put it on orange')
    await roll(w, d, 'pick it up')
    assert.equal(d.arms.held?.object.color, 'blue')
    assert.ok(w.body('blue').z > 0.09)
  } finally {
    w.dispose()
  }
})

test('quarter turns and ambiguous motion questions do not reverse the requested direction', async () => {
  const w = await makeWorld('biped')
  try {
    const d = new Director(w, network)
    await roll(w, d, 'quarter turn to the right please')
    assert.ok(Math.abs(w.pose.yaw + Math.PI / 2) < 0.11)
    const t = w.time
    await assert.rejects(roll(w, d, 'why did you turn left?'))
    assert.equal(w.time, t)
  } finally {
    w.dispose()
  }
})

test('a cross-table carry clears the resting arm before the return and next grasp', async () => {
  const { checkSeparation } = await import('./contact')
  const w = await makeWorld('arms')
  try {
    w.reset([
      { x: -0.103, y: 0.004 },
      { x: -0.1133, y: -0.1494 },
      { x: -0.0967, y: 0.1488 },
    ])
    const pads = layout('arms')
    const orange = pads.find((p) => p.color === 'orange')!
    orange.y = 0.145
    await new Director(w, network).run('move green to orange then stack blue on green', {
      camera: () => image(w, pads),
      async play(frames) {
        for (const _ of frames) {
          w.step()
          checkSeparation(w)
        }
      },
    })
    assert.ok(distance(w.body('blue'), orange) < 0.022)
    assert.ok(Math.abs(w.body('blue').z - 0.0675) < 0.01)
  } finally {
    w.dispose()
  }
})

test('a seated quadruped can stay down or rise in one balanced motion', async () => {
  for (const [kind, servos] of [
    ['quad', 4],
    ['quad', 6],
    ['spot', 4],
  ] as const) {
    const w = await makeWorld(kind, servos)
    try {
      const leg = new Locomotion(w)
      const move = (skill: 'sit' | 'stand') => {
        const before = w.steps
        for (const _ of leg.gesture(skill, 1, false)) w.step()
        return w.steps - before
      }
      move('sit')
      const crouch = w.ctrl.slice()
      move('sit')
      assert.equal(leg.resting, true)
      assert.deepEqual(w.ctrl, crouch)
      assert.equal(move('stand'), Math.ceil(0.62 / w.dt) + Math.round(0.15 / w.dt))
      assert.equal(leg.resting, false)
    } finally {
      w.dispose()
    }
  }
})
