import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../src/model/commands'
import { validateLesson } from '../src/model/teaching'
import { halfSpan } from '../src/model/types'
import { Director } from '../src/sim/director'
import { direction, distance, wrap } from '../src/sim/physics'
import { image, makeWorld, policy, roll } from './harness'

const network = await policy()
after(() => network.dispose())

test('tracking distinguishes watching, following and stopping short in spoken plans', () => {
  const steps = parse(
    'Could you watch the closest marker for two seconds and follow it, then walk up to red and stop fifteen centimetres short?',
  )
  assert.deepEqual(
    steps.map(({ routine, measure }) => [
      routine?.kind === 'track' ? routine.tracking.mode : undefined,
      routine?.prompt,
      measure,
    ]),
    [
      ['watch', 'go to closest marker', 2],
      ['follow', 'go to it', undefined],
      ['approach', 'go to red marker', 15],
    ],
  )
  const [hold] = parse('Stay fifteen cm away from green for eight seconds')
  assert.equal(hold.measure, 15)
  assert.equal(hold.unit, 'cm')
  assert.deepEqual(hold.routine?.kind === 'track' && hold.routine.tracking, {
    mode: 'follow',
    seconds: 8,
    measuredGap: true,
  })
  assert.equal(parse('Stay two steps away from blue')[0].routine?.prompt, 'go to blue marker')
  assert.equal(parse('Follow the red dot as I drag it around')[0].routine?.prompt, 'go to red marker')
  assert.equal(parse('Watch the moving green marker')[0].routine?.prompt, 'go to green marker')
  const [chase] = parse('Follow that blue one, staying 15 cm away for six seconds')
  assert.equal(chase.routine?.prompt, 'go to blue marker')
  assert.deepEqual(chase.routine?.kind === 'track' && chase.routine.tracking, {
    mode: 'follow',
    seconds: 6,
    measuredGap: true,
  })
  assert.equal(parse('Keep ur eyes on that one')[0].routine?.prompt, 'go to it')
  assert.equal(parse('Follow the red marker 10 cm away')[0].measure, 10)
  for (const input of [
    'Follow red for 31 seconds',
    'Watch blue for 5 cm',
    'Follow the red and green markers',
    'Stay 2 s away from red',
    'Walk up to green and stop 10 degrees short',
    'Walk up to blue and stop 10 bananas short',
    'Follow red from 15 cm away for 0 seconds',
    'Follow red from 15 cm away for -1 seconds',
    'Follow red from 0 cm away for 5 seconds',
    'Follow red from 10 cm away for 4 cm',
    'Follow red from 3 seconds away for 4 seconds',
    'Follow red from 10 cm away for 8 seconds 9 seconds',
    'Follow red from 15 cm away for 5 6 seconds',
  ])
    assert.throws(() => parse(input), input)
  assert.throws(() => validateLesson({ robot: 'arms', phrase: 'chase', plan: 'follow red' }), /walking/)
})

for (const [kind, servos] of [
  ['biped', 7],
  ['quad', 4],
  ['quad', 6],
  ['spot', 12],
] as const) {
  test(kind + ' ' + servos + ' follows the original marker when another becomes closer', async () => {
    const w = await makeWorld(kind, servos === 6 ? 6 : 4)
    try {
      const d = new Director(w, network)
      const span = halfSpan[kind]
      const blue = { x: 0.2 * span, y: 0, color: 'blue' as const }
      const red = { x: -0.28 * span, y: 0, color: 'red' as const }
      let decoyCloser = false
      const r = await roll(w, d, 'Follow the nearest marker for 12 seconds', [blue, red], (label) => {
        // First hold still at the requested gap, then drag blue away.
        if (w.time <= 1.5) assert.equal(label, 'Tracking blue')
        const progress = Math.min(1, Math.max(0, (w.time - 1.5) / 1.6))
        blue.x = span * (0.2 + progress * 0.38)
        blue.y = -0.17 * span * progress
        decoyCloser ||= distance(w.pose, red) < distance(w.pose, blue)
      })
      assert.equal(w.time, 12)
      assert.ok(decoyCloser)
      assert.equal(r.last?.targets[0]?.color, 'blue')
      assert.ok(r.decisions > 12 && r.peak < 0.2)
      assert.ok(Math.abs(distance(w.pose, blue) - 0.2 * span) < span * 0.035)
      assert.ok(Math.abs(wrap(direction(w.pose, blue) - w.pose.yaw)) < 0.12)

      const target = kind === 'spot' ? 90 : 20
      let reversed = false
      await roll(w, d, 'Back up to ' + target + ' cm from it', [blue, red], (label) => {
        reversed ||= label === 'Reverse'
      })
      assert.ok(reversed)
      assert.ok(Math.abs(distance(w.pose, blue) - target / 100) < span * 0.035)
    } finally {
      w.dispose()
    }
  })
}

test('watch pivots in place and a follow-up can approach the same moving target', async () => {
  const w = await makeWorld('quad')
  try {
    const d = new Director(w, network)
    const start = w.pose
    const red = { x: 0.32, y: 0, color: 'red' as const }
    await roll(w, d, 'watch the closest marker', [red], () => {
      const angle = 1.8 * Math.min(w.time / 4, 1)
      red.x = 0.32 * Math.cos(angle)
      red.y = 0.32 * Math.sin(angle)
    })
    assert.equal(w.time, 12)
    assert.ok(distance(start, w.pose) < 0.01)
    assert.ok(Math.abs(wrap(direction(w.pose, red) - w.pose.yaw)) < 0.12)
    await roll(w, d, 'Follow it', [red])
    assert.equal(w.time, 24)
    assert.ok(Math.abs(distance(w.pose, red) - 0.116) < 0.02)
    red.x = -0.32
    await roll(w, d, 'Walk up to red and stop 15 cm short', [red])
    assert.ok(Math.abs(distance(w.pose, red) - 0.15) < 0.02)
    assert.ok(Math.abs(wrap(direction(w.pose, red) - w.pose.yaw)) < 0.12)
    const before = w.time
    await roll(w, d, 'Follow red from 25 cm away for 4.5 seconds', [red])
    assert.ok(Math.abs(w.time - before - 4.5) < w.dt)
    assert.ok(Math.abs(distance(w.pose, red) - 0.25) < 0.02)
    await assert.rejects(roll(w, d, 'Back up to 15 cm from it', [red]), /already farther/)
  } finally {
    w.dispose()
  }
})

test('the camera reacquires a marker moved during stand-up without walking on a stale view', async () => {
  const w = await makeWorld('quad', 6)
  try {
    const d = new Director(w, network)
    await roll(w, d, 'Sit')
    const green = { x: 0.2, y: 0, color: 'green' as const }
    const observations: number[] = []
    await d.run('Stay 15 cm from green for 12 seconds', {
      camera() {
        observations.push(w.steps)
        return image(w, [2, 3].includes(observations.length) ? [] : [green])
      },
      async play(frames) {
        for (const label of frames) {
          if (label === 'Stand') {
            green.x = -0.11
            green.y = 0.28
          }
          w.step()
          assert.ok(!w.fallen)
        }
      },
    })
    assert.ok(observations[1] > observations[0])
    assert.equal(observations[1], observations[2])
    assert.equal(observations[2], observations[3])
    assert.equal(w.steps - observations[1], Math.round(12 / w.dt))
    assert.ok(Math.abs(distance(w.pose, green) - 0.15) < 0.02)
    assert.ok(Math.abs(wrap(direction(w.pose, green) - w.pose.yaw)) < 0.12)
  } finally {
    w.dispose()
  }
})

test('a vanished target stops a hold after three fresh views and redirect ends the next hold', async () => {
  const w = await makeWorld('quad')
  try {
    const d = new Director(w, network)
    const blue = { x: 0.116, y: 0, color: 'blue' as const }
    const red = { x: -0.22, y: 0, color: 'red' as const }
    let misses = 0
    await assert.rejects(roll(w, d, 'Follow it', [blue]), /target/)
    await assert.rejects(roll(w, d, 'Stay 90 cm from blue', [blue]), /distance/)
    assert.equal(w.steps, 0)
    await assert.rejects(
      d.run('Follow blue', {
        camera() {
          if (w.steps) misses++
          return image(w, w.steps ? [red] : [blue, red])
        },
        async play(frames) {
          for (const label of frames) {
            assert.equal(label, 'Tracking blue')
            w.step()
          }
        },
      }),
      /Lost visual tracking/,
    )
    assert.equal(misses, 3)
    assert.equal(w.time, 0.25)
    await assert.rejects(
      d.run('Follow blue', {
        camera: () => image(w, [blue, red]),
        check() {
          if (w.time > 0.25) throw Error('Redirect')
        },
        async play(frames) {
          for (const _ of frames) w.step()
        },
      }),
      /Redirect/,
    )
    assert.equal(w.time, 0.5)
  } finally {
    w.dispose()
  }
})
