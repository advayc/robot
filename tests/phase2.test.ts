import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../src/model/commands'
import { detour, segmentClearance } from '../src/model/detour'
import { Director } from '../src/sim/director'
import { Teacher, validateLesson } from '../src/model/teaching'
import { distance } from '../src/sim/physics'
import { image, makeWorld, policy, type Marker } from './harness'

const network = await policy()
after(() => network.dispose())

test('bounded language parses a keep-clear constraint inside a multi-step command', () => {
  const plan = parse('Walk to red, avoiding blue, then wave twice.')
  assert.equal(plan.length, 2)
  assert.equal(plan[0].text, 'walk to red')
  assert.equal(plan[0].avoid, 'blue')
  assert.equal(plan[1].repeat, 2)
  assert.throws(() => parse('walk to red avoiding red'))
  assert.throws(() => parse('wave while avoiding red'))
  assert.throws(() => parse('walk to red avoiding the wall'))
  const variant = parse('First, walk to red and stay clear of blue, finally, wave')
  assert.equal(variant.length, 2)
  assert.equal(variant[0].avoid, 'blue')
  assert.throws(() =>
    validateLesson({ robot: 'arms', phrase: 'route test', plan: 'walk to red avoiding blue' }),
  )
  assert.throws(() =>
    validateLesson({ robot: 'biped', phrase: 'walk to red avoiding blue', skill: 'wave' }),
  )
})

test('the constrained path bypasses a disk and refuses the impossible endpoint', () => {
  const a = { x: 0, y: 0 },
    b = { x: 0.32, y: 0 },
    c = { x: 0.16, y: 0 }
  const path = detour(a, b, c, 0.08, 0.5)
  assert.equal(path.length > 1, true)
  assert.deepEqual(path.at(-1), b)
  assert.ok(path.every((p, i) => segmentClearance(i ? path[i - 1] : a, p, c) >= 0.08 - 1e-9))
  assert.throws(() => detour(a, c, c, 0.08, 0.5))
})

test('real biped reaches a seen target while keeping clear of a painted marker', async () => {
  const w = await makeWorld('biped')
  try {
    const red = { color: 'red' as const, x: 0.36, y: 0 },
      blue = { color: 'blue' as const, x: 0.18, y: 0 },
      markers = [red, blue]
    const d = new Director(w, network)
    let clearance = Infinity
    const actions = await d.run('walk to red avoiding blue, then wave', {
      camera: () => image(w, markers),
      async play(frames) {
        for (const _ of frames) {
          w.step()
          assert.equal(w.fallen, false)
          clearance = Math.min(clearance, distance(w.pose, blue))
        }
      },
    })
    assert.equal(actions, 2)
    assert.ok(distance(w.pose, red) < 0.04)
    assert.ok(clearance > 0.07, 'minimum measured clearance ' + clearance)
    console.log(
      'keep-clear route: min clearance',
      clearance.toFixed(3),
      'm; final error',
      distance(w.pose, red).toFixed(3),
      'm',
    )
  } finally {
    w.dispose()
  }
})

test('lost visual goal retries two fresh frames and stops without stale motion', async () => {
  const w = await makeWorld('biped')
  try {
    const red: Marker = { color: 'red', x: 0.35, y: 0 }
    let started = false,
      blankViews = 0,
      played = 0
    const d = new Director(w, network)
    await assert.rejects(
      d.run('walk to red', {
        camera: () => {
          if (started) blankViews++
          return image(w, started ? [] : [red])
        },
        async play(frames) {
          for (const _ of frames) {
            w.step()
            started = true
            played++
          }
        },
      }),
      /Lost visual tracking/,
    )
    assert.equal(blankViews, 3)
    assert.ok(played > 0)
    assert.ok(distance(w.pose, red) > 0.1)
  } finally {
    w.dispose()
  }
})

test('a transient occlusion acquires a fresh observation and continues to the same visible goal', async () => {
  const w = await makeWorld('biped')
  try {
    const red: Marker = { color: 'red', x: 0.29, y: 0.06 }
    let moved = false,
      blankViews = 0
    const result = await new Director(w, network).run('walk to red', {
      camera: () => {
        if (moved && !blankViews) {
          blankViews++
          return image(w, [])
        }
        return image(w, [red])
      },
      async play(frames) {
        for (const _ of frames) {
          w.step()
          if (!moved) {
            moved = true
            red.y = -0.13
          }
          assert.equal(w.fallen, false)
        }
      },
    })
    assert.equal(blankViews, 1)
    assert.equal(result, 1)
    assert.ok(distance(w.pose, red) < 0.04)
  } finally {
    w.dispose()
  }
})

test('the trained local alias preserves its keep-clear plan, including visual control', async () => {
  const w = await makeWorld('biped')
  try {
    const t = new Teacher(network)
    await t.train([
      {
        robot: 'biped',
        phrase: 'perform the detour routine',
        plan: 'walk to red avoiding blue then wave',
      },
    ])
    const markers: Marker[] = [
      { color: 'red', x: 0.36, y: 0 },
      { color: 'blue', x: 0.18, y: 0 },
    ]
    let clearance = Infinity
    const result = await new Director(w, t).run('perform the detour routine', {
      camera: () => image(w, markers),
      async play(frames) {
        for (const _ of frames) {
          w.step()
          assert.equal(w.fallen, false)
          clearance = Math.min(clearance, distance(w.pose, markers[1]))
        }
      },
    })
    assert.equal(result, 2)
    assert.ok(clearance > 0.07)
    assert.ok(distance(w.pose, markers[0]) < 0.04)
  } finally {
    w.dispose()
  }
})
