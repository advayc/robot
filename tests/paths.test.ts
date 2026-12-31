import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../src/model/commands'
import { Teacher, validateLesson } from '../src/model/teaching'
import { Director } from '../src/sim/director'
import { distance, wrap } from '../src/sim/physics'
import { makeWorld, policy, roll } from './harness'

const network = await policy()
after(() => network.dispose())

test('paths keep their own measurements, directions and model skills', () => {
  const plan = parse(
    'Walk diagonally back to the left 3 steps, then zig-zag right for twenty five cm and trace a figure-eight clockwise with a ten-centimeter radius',
  )
  assert.deepEqual(
    plan.map((c) => [c.routine?.kind, c.routine?.skill, c.measure]),
    [
      ['diagonal', 'back', 3],
      ['zigzag', 'forward', 25],
      ['eight', 'forward', 10],
    ],
  )
  for (const phrase of [
    'Walk in a circle around red',
    'Walk to the red circle',
    'Circle the nearest marker',
    'Turn a full circle',
    'Walk backward',
    'Sway side to side',
  ])
    assert.equal(parse(phrase)[0].routine, undefined, phrase)
  for (const phrase of [
    'Walk diagonally forward',
    'Walk diagonally left and right',
    'Move diagonally right 30 degrees',
    'Zigzag left 3 seconds',
    'Zigzag clockwise',
    'Trace a figure 8 with a # radius',
    'Walk a figure 8 steps',
    'Trace a semicircle with a 5 minute radius',
    'Trace a circle with 5 bananas',
    'Trace a 10 cm circle',
    'Walk a figure eight left with a 10 cm radius right',
    'Zigzag left 10 cm for 5 steps',
  ])
    assert.throws(() => parse(phrase), phrase)
  assert.throws(
    () => validateLesson({ robot: 'arms', phrase: 'pace out the room', plan: 'zigzag left' }),
    /walking/,
  )
})

test('Spot corrects lateral drift at the corners of a large triangle', async () => {
  const w = await makeWorld('spot')
  try {
    const start = w.pose
    const result = await roll(
      w,
      new Director(w, network),
      'Walk a triangle counterclockwise with 270 cm sides',
    )
    assert.ok(distance(start, w.pose) < 0.065)
    assert.ok(Math.abs(wrap(start.yaw - w.pose.yaw)) < 0.09)
    assert.ok(result.peak < 0.2)
  } finally {
    w.dispose()
  }
})

test('a taught cue can combine a measured semicircle with a gesture', async () => {
  const w = await makeWorld('biped')
  try {
    const teacher = new Teacher(network)
    const phrase = 'round the bend'
    await teacher.train([
      {
        robot: 'biped',
        phrase,
        plan: 'Walk a semicircle clockwise with a 10 cm radius then shadowbox',
      },
    ])
    const start = w.pose
    const result = await roll(w, new Director(w, teacher), phrase)
    assert.equal(result.run, 2)
    assert.ok(distance(w.pose, { x: start.x, y: start.y - 0.2 }) < 0.026)
    assert.ok(Math.abs(wrap(w.pose.yaw - start.yaw - Math.PI)) < 0.09)
    assert.ok(result.peak < 0.2)
  } finally {
    w.dispose()
  }
})

for (const [kind, servos] of [
  ['biped', 4],
  ['quad', 4],
  ['quad', 6],
  ['spot', 4],
] as const) {
  const name = kind === 'quad' ? 'quad ' + servos : kind
  const spot = kind === 'spot'
  const tolerance = spot ? 0.065 : 0.023

  test(name + ' travels on both diagonals in its current frame and keeps its heading', async () => {
    const w = await makeWorld(kind, servos)
    try {
      const d = new Director(w, network)
      for (const prompt of [
        'Wave then walk diagonally left 1 mm',
        'Walk then trace a circle with a 5 m radius',
        'Zigzag for 2 cm',
        'Lift the two outer cubes together',
      ]) {
        await assert.rejects(roll(w, d, prompt), prompt)
        assert.equal(w.steps, 0)
      }
      await roll(w, d, 'Turn left 60 degrees')
      for (const sign of [1, -1]) {
        const start = w.pose
        const c = Math.cos(start.yaw),
          s = Math.sin(start.yaw)
        const distanceCm = spot ? 80 : 17
        const command =
          sign > 0 ? 'Walk diagonally to your left' : 'Step diagonally backwards to the right'
        let cross = 0
        const result = await roll(w, d, command + ' ' + distanceCm + ' cm', undefined, () => {
          const dx = w.pose.x - start.x,
            dy = w.pose.y - start.y
          cross = Math.max(cross, Math.abs(dx * c + dy * s - (dy * c - dx * s)) * Math.SQRT1_2)
        })
        const delta = (sign * distanceCm * Math.SQRT1_2) / 100
        const target = { x: start.x + delta * (c - s), y: start.y + delta * (c + s) }
        assert.ok(distance(w.pose, target) < tolerance)
        assert.ok(cross < (spot ? 0.07 : 0.035))
        assert.ok(Math.abs(wrap(w.pose.yaw - start.yaw)) < 0.09)
        assert.ok(result.peak < 0.2)
      }
    } finally {
      w.dispose()
    }
  })

  test(
    name + ' crosses its center line in a zigzag and traces both lobes of a clockwise figure eight',
    async () => {
      const w = await makeWorld(kind, servos)
      try {
        const d = new Director(w, network)
        const length = spot ? 1.5 : 0.3
        const center = w.pose
        const turns = [
          [0.25, -0.18],
          [0.5, 0.18],
          [0.75, -0.18],
          [1, 0],
        ].map(([x, y]) => ({ x: center.x + x * length, y: center.y + y * length }))
        const zig = await roll(w, d, 'Zigzag right for ' + length + ' m', undefined, () => {
          if (turns.length && distance(w.pose, turns[0]) < tolerance) turns.shift()
        })
        assert.deepEqual(turns, [])
        assert.ok(zig.peak < 0.2)
        const radius = spot ? 0.5 : 0.1
        const start = w.pose
        const stops = [-2, 0, 2, 0].map((y) => ({
          x: start.x - y * radius * Math.sin(start.yaw),
          y: start.y + y * radius * Math.cos(start.yaw),
        }))
        let previous = start.yaw,
          total = 0,
          minRotation = 0
        const eight = await roll(
          w,
          d,
          'Trace a figure 8 clockwise with a ' + radius + ' m radius',
          undefined,
          () => {
            total += wrap(w.pose.yaw - previous)
            previous = w.pose.yaw
            minRotation = Math.min(total, minRotation)
            if (stops.length && distance(w.pose, stops[0]) < tolerance) stops.shift()
          },
        )
        assert.deepEqual(stops, [])
        assert.ok(minRotation < -5.5 && Math.abs(total) < 0.12)
        assert.ok(distance(w.pose, start) < tolerance && eight.peak < 0.2)
      } finally {
        w.dispose()
      }
    },
  )
}
