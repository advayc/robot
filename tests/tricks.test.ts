import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../src/model/commands'
import { validateLesson } from '../src/model/teaching'
import { Director } from '../src/sim/director'
import { distance, type World } from '../src/sim/physics'
import { makeWorld, policy, roll } from './harness'

const network = await policy()
after(() => network.dispose())

test('specific gestures keep the requested limb, timing and repetition without claiming custom cues', () => {
  const [rear, other, both] = parse(
    'Tap your back left foot twice, then the other one, then alternate your rear paws for three seconds.',
  )
  assert.equal(rear.label, 'Tap rear paw')
  assert.equal(rear.repeat, 2)
  assert.match(other.text, /back right/)
  assert.equal(both.label, 'Alternate rear paws')
  assert.equal(both.measure, 3)
  assert.equal(parse('Tap each of your four paws one by one')[0].label, 'Tap all four paws')
  assert.equal(parse('Tap your two front paws in order')[0].label, 'Alternate front paws')
  assert.equal(parse('Throw a left punch')[0].label, 'Punch')
  assert.equal(parse('Stretch your legs')[0].routine, undefined)
  assert.equal(parse('Wave both hands')[0].routine, undefined)
  assert.equal(parse('Do a victory dance')[0].routine, undefined)
  assert.throws(() => parse('Stretch for 14 seconds'), /seconds/)
  assert.throws(() => parse('Raise both arms for 2 cm'), /seconds/)
  assert.throws(() => parse('Tap all four paws in 1 second'), /seconds/)
  assert.throws(() => parse('Tap three paws'), /one paw/)
  assert.throws(
    () => validateLesson({ robot: 'biped', phrase: 'roll call', plan: 'tap all four paws' }),
    /Quadruped or Spot/,
  )
})

// Measure the lowest point of the actual MuJoCo foot, including the capsule
// along a kit leg. A hip angle alone cannot tell us which foot left the floor.
function feet(w: World) {
  const names = w.kind === 'spot' ? ['FL', 'FR', 'HL', 'HR'] : ['LF', 'RF', 'LH', 'RH']
  const ids = names.map((name) => w.engine.mj_name2id(w.m, 5, name))
  return () =>
    ids.map((i) => {
      const radius = w.m.geom_size[3 * i]
      const shaft = w.kind === 'quad' ? w.m.geom_size[3 * i + 1] * Math.abs(w.d.geom_xmat[9 * i + 8]) : 0
      return w.d.geom_xpos[3 * i + 2] - radius - shaft
    })
}

for (const [kind, servos] of [
  ['quad', 4],
  ['quad', 6],
  ['spot', 4],
] as const) {
  const name = kind === 'quad' ? 'Quadruped ' + servos : 'Spot'

  test(name + ' holds a named paw off the floor while the other three stay planted', async () => {
    const w = await makeWorld(kind, servos)
    try {
      const read = feet(w)
      const d = new Director(w, network)
      const start = w.pose
      const times = [0, 0, 0, 0]
      const result = await roll(
        w,
        d,
        'Hold up your left rear paw for one second, then the other one, then balance on three legs with your front left paw raised for two seconds',
        undefined,
        () => {
          const heights = read()
          assert.ok(heights.filter((h) => h > 0.003).length <= 1)
          heights.forEach((h, i) => {
            if (h > (kind === 'spot' ? 0.07 : 0.015)) times[i] += w.dt
          })
        },
      )
      assert.ok(times[0] >= 2 && times[1] === 0 && times[2] >= 1 && times[3] >= 1)
      assert.ok(result.peak < 0.1 && distance(start, w.pose) < 0.015)
      assert.deepEqual(w.ctrl, w.neutral)
    } finally {
      w.dispose()
    }
  })

  test(name + ' performs a distinct wave on a single raised paw', async () => {
    const w = await makeWorld(kind, servos)
    try {
      const read = feet(w),
        id = w.engine.mj_name2id(w.m, 5, kind === 'spot' ? 'FL' : 'LF')
      let low = Infinity,
        high = -Infinity,
        lifts = 0,
        raised = false
      await roll(w, new Director(w, network), 'Wave your left paw', undefined, () => {
        const [left, ...rest] = read()
        assert.ok(Math.max(...rest) < 0.003)
        if (left > 0.145) {
          const y = w.d.geom_xpos[id * 3 + 1]
          low = Math.min(low, y)
          high = Math.max(high, y)
        }
        if (!raised && left > 0.014) {
          raised = true
          lifts++
        } else if (left < 0.008) raised = false
      })
      if (kind === 'spot') assert.ok(high - low > 0.12)
      else assert.equal(lifts, 3)
    } finally {
      w.dispose()
    }
  })

  test(name + ' holds a level crouch and recovers from a stopped paw lift before walking', async () => {
    const w = await makeWorld(kind, servos)
    try {
      const d = new Director(w, network)
      const standing = w.pose.z
      await roll(w, d, 'Crouch down')
      assert.ok(w.pose.z < standing * 0.8 && w.pose.tilt < 0.01)
      const start = w.time
      await roll(w, d, 'Lie down for one second')
      assert.ok(d.leg.resting && Math.abs(w.time - start - 1) < w.dt)
      const lift = d.leg.trick('rearTap', 1, 1),
        read = feet(w)
      for (const phase of lift) {
        w.step()
        if (phase === 'Tap rear paw' && read()[2] > (kind === 'spot' ? 0.07 : 0.01)) break
      }
      const from = w.pose
      let first = ''
      await roll(w, d, 'Walk forward two steps', undefined, (phase) => {
        first ||= phase
      })
      assert.equal(first, 'Stand')
      assert.equal(d.leg.resting, false)
      assert.ok(w.pose.z > 0.95 * standing && w.pose.x > from.x + 0.1)
    } finally {
      w.dispose()
    }
  })

  test(name + ' shifts its weight and lifts the requested paw in sequence', async () => {
    const w = await makeWorld(kind, servos)
    try {
      const read = feet(w),
        order: number[] = []
      const script =
        'Tap your rear left paw, then the other one, then alternate your front paws starting with your left, then tap all four paws'
      const d = new Director(w, network)
      let last = -1
      const result = await roll(w, d, script, undefined, () => {
        const z = read()
        assert.ok(z.filter((h) => h > 0.004).length <= 1)
        const raised = z.findIndex((h) => h > (kind === 'spot' ? 0.06 : 0.015))
        if (raised >= 0 && raised !== last) order.push(raised)
        last = raised
      })
      assert.deepEqual(order, [2, 3, 0, 1, 1, 0, 2, 3])
      assert.ok(result.peak < 0.1)
      assert.deepEqual(w.ctrl, w.neutral)
      const before = w.steps
      if (kind === 'spot') {
        await assert.rejects(roll(w, d, 'Tap all four paws for three seconds'), /4 to 12 seconds/)
      } else if (servos === 4) {
        await assert.rejects(roll(w, d, 'Stretch and shake your head'), /six-servo/)
      }
      assert.equal(w.steps, before)
    } finally {
      w.dispose()
    }
  })

  test(name + ' stretches fore and aft, then offers the left paw without tipping onto it', async () => {
    const w = await makeWorld(kind, servos)
    try {
      const d = new Director(w, network),
        start = w.pose
      let down = 0,
        up = 0
      const stretch = await roll(w, d, 'Stretch', undefined, () => {
        const [, , , r, x, y, z] = w.d.qpos
        const pitch = Math.asin(2 * (r * y - x * z))
        down = Math.max(down, pitch)
        up = Math.min(up, pitch)
      })
      assert.ok(down > 0.1 && up < -0.1 && stretch.peak < 0.27)
      assert.ok(distance(start, w.pose) < (kind === 'spot' ? 0.03 : 0.005))
      const read = feet(w)
      let hold = 0,
        other = 0
      await roll(w, d, 'Offer your left paw', undefined, () => {
        const [left, ...rest] = read()
        if (left > (kind === 'spot' ? 0.15 : 0.018)) hold += w.dt
        other = Math.max(other, ...rest)
      })
      assert.ok(hold > 0.5 && other < 0.003)
      if (kind === 'quad' && servos === 6) {
        let neck = 0
        await roll(w, d, 'Shake your head', undefined, () => {
          neck = Math.max(neck, Math.abs(w.d.qpos[w.m.jnt_qposadr[w.m.actuator_trnid[8]]]))
        })
        assert.ok(neck > 0.38)
      }
    } finally {
      w.dispose()
    }
  })
}

test('all walkers lean to the requested side and come back to level', async () => {
  for (const [kind, n] of [
    ['biped', 4],
    ['quad', 4],
    ['quad', 6],
    ['spot', 4],
  ] as const) {
    const w = await makeWorld(kind, n)
    try {
      let left = 0,
        right = 0
      const start = w.pose
      const result = await roll(
        w,
        new Director(w, network),
        'Lean to your left for a second, then to your right',
        undefined,
        () => {
          const [, , , r, x, y, z] = w.d.qpos
          const rollAngle = Math.atan2(2 * (r * x + y * z), 1 - 2 * (x * x + y * y))
          if (rollAngle < -0.1 && w.pose.y > start.y) left += w.dt
          if (rollAngle > 0.1 && w.pose.y < start.y) right += w.dt
        },
      )
      assert.ok(left >= 1 && right >= 1 && result.peak < 0.2, kind)
      assert.ok(w.pose.tilt < 0.02 && distance(start, w.pose) < 0.01, kind)
    } finally {
      w.dispose()
    }
  }
})

test('a six-servo tail swings during travel and the four-servo kit rejects the entire plan', async () => {
  for (const servos of [4, 6] as const) {
    const w = await makeWorld('quad', servos)
    try {
      const d = new Director(w, network)
      const command = 'Walk forward 25 cm while wagging your tail'
      if (servos === 4) {
        await assert.rejects(roll(w, d, 'Bow then ' + command), /six-servo/)
        assert.equal(w.steps, 0)
        continue
      }
      await assert.rejects(roll(w, d, 'Bow then walk 1 mm while wagging your tail'), /at least/)
      assert.equal(w.steps, 0)
      let low = 0,
        high = 0
      const result = await roll(w, d, command, undefined, () => {
        if (w.pose.x < 0.05) return
        const angle = w.d.qpos[w.m.jnt_qposadr[w.m.actuator_trnid[10]]]
        low = Math.min(low, angle)
        high = Math.max(high, angle)
      })
      assert.ok(low < -0.35 && high > 0.35)
      assert.ok(distance(w.pose, { x: 0.25, y: 0 }) < 0.025 && result.peak < 0.12)
    } finally {
      w.dispose()
    }
  }
})

test('shadowboxing alternates four jabs starting on the requested side', async () => {
  const w = await makeWorld('biped')
  try {
    const d = new Director(w, network)
    for (const command of [
      'Shadowbox for one second',
      'Lean left for 7 cm',
      'Lean left or right',
      'Hold your front right paw up',
      'Shadowbox with both legs',
    ]) {
      await assert.rejects(roll(w, d, command), command)
      assert.equal(w.steps, 0)
    }
    const punches: number[] = []
    const result = await roll(w, d, 'Shadowbox starting with your left hand', undefined, () => {
      for (const j of [4, 5]) {
        const q = w.d.qpos[w.m.jnt_qposadr[w.m.actuator_trnid[j * 2]]]
        if (q < -1.5 && punches.at(-1) !== j) punches.push(j)
      }
    })
    assert.deepEqual(punches, [4, 5, 4, 5])
    assert.ok(result.peak < 0.1)
    assert.deepEqual(w.ctrl, w.neutral)
  } finally {
    w.dispose()
  }
})

test('biped lifts both arms, punches with only the left, cheers and shakes its head', async () => {
  const w = await makeWorld('biped')
  try {
    const joint = (i: number) => w.d.qpos[w.m.jnt_qposadr[w.m.actuator_trnid[i * 2]]]
    let both = 0,
      punch = 0,
      idle = 0,
      cheer = 0,
      left = 0,
      right = 0
    const result = await roll(
      w,
      new Director(w, network),
      'Raise both arms for one second, then punch with your left hand, then cheer and shake your head',
      undefined,
      (label) => {
        if (label === 'Raise both arms' && joint(4) < -2.4 && joint(5) < -2.4) both += w.dt
        if (label === 'Punch') {
          punch = Math.min(punch, joint(4))
          idle = Math.max(idle, Math.abs(joint(5)))
        }
        if (label === 'Cheer') cheer = Math.max(cheer, Math.abs(joint(4) - joint(5)))
        if (label === 'Shake head') {
          left = Math.max(left, joint(6))
          right = Math.min(right, joint(6))
        }
      },
    )
    assert.ok(both >= 1 && punch < -1.5 && idle < 0.01)
    assert.ok(cheer > 0.9 && left > 0.9 && right < -0.9)
    assert.ok(result.peak < 0.1)
    assert.deepEqual(w.ctrl, w.neutral)
  } finally {
    w.dispose()
  }
})
