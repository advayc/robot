import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { image, makeWorld, policy, roll } from './harness'
import { parse } from '../src/model/commands'
import { cubeColors, layout, type Color } from '../src/model/types'
import { Director } from '../src/sim/director'
import { homeTCP, tcp } from '../src/sim/arms'
import { distance } from '../src/sim/physics'

const network = await policy()
after(() => network.dispose())

test('the nearest free pad is chosen from the current image and a full table stays still', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const pads = layout('arms')
    await roll(w, d, 'Move green to yellow')
    await roll(w, d, 'Put red on the nearest free pad')
    assert.ok(distance(w.body('red'), pads[1]) < 0.012)
    await roll(w, d, 'Pick up blue and place it on an empty pad')
    assert.equal(d.arms.held, undefined)
    assert.ok(distance(w.body('blue'), pads[2]) < 0.012)
    assert.ok(distance(w.body('green'), pads[0]) < 0.012)
    const t = w.time
    await assert.rejects(roll(w, d, 'Place red on a free pad'), /empty pad/)
    assert.equal(w.time, t)
    await roll(w, d, 'Pick up blue')
    await roll(w, d, 'Which pads are empty?')
    assert.equal(d.focus.subject, 'orange')
    await roll(w, d, 'Place it on an empty pad')
    assert.equal(d.arms.held, undefined)
    assert.ok(distance(w.body('blue'), pads[2]) < 0.012)
  } finally {
    w.dispose()
  }
})

test('color order belongs to the entire row and leaves the next task intact', () => {
  const [row, park] = parse('Could you line up green, red, and blue from right to left, then park?')
  assert.ok(row.routine?.kind === 'arrange')
  assert.deepEqual(row.routine.layout, { shape: 'row', order: ['blue', 'red', 'green'] })
  assert.equal(park.text, 'park')
  for (const request of [
    'Line up blue, then green, then red',
    'Put the blue, green and red cubes in a straight line',
    'Arrange blue, green and red in a row',
    'Place blue, green and red from left to right',
  ]) {
    const task = parse(request)[0].routine
    assert.ok(task?.kind === 'arrange', request)
    assert.deepEqual(task.layout, { shape: 'row', order: ['blue', 'green', 'red'] })
  }
  for (const request of [
    'Line up red, green and red',
    'Make a triangle with blue, green and yellow',
    'Arrange green and red in a row',
    'Move the orange pad beside red',
    'Put red beside red',
    'Put blue next to the yellow cube',
  ])
    assert.throws(() => parse(request), request)
  for (const prompt of ['Arrange the three blocks', 'Arrange the cubes vertically', 'Line up with green'])
    assert.equal(parse(prompt)[0].routine, undefined, prompt)
  assert.equal(parse('Trace a triangle clockwise')[0].routine?.kind, 'triangle')
  assert.deepEqual(
    parse('Line up the cubes, then make a triangle with them').map((s) => s.label),
    ['Line up cubes', 'Make a triangle'],
  )
})

test('the arms use observed pad order and rearrange a full row into a named equilateral triangle', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const pads = layout('arms')
    ;[pads[0].y, pads[1].y] = [pads[1].y, pads[0].y]
    const [left, middle, right] = [...pads].sort((a, b) => a.y - b.y)
    const lifts = new Set<Color>()
    await roll(w, d, 'Line up green, blue and red', pads, () => {
      for (const color of cubeColors) if (w.body(color).z > 0.1) lifts.add(color)
    })
    assert.equal(lifts.size, 3)
    assert.ok(distance(w.body('green'), left) < 0.012)
    assert.ok(distance(w.body('blue'), middle) < 0.012)
    assert.ok(distance(w.body('red'), right) < 0.012)
    await roll(w, d, 'Make a triangle with red, blue and green', pads)
    const a = w.body('red'),
      b = w.body('blue'),
      c = w.body('green')
    assert.ok(distance(a, left) < 0.012 && distance(c, right) < 0.012)
    assert.ok(b.x < a.x - 0.2)
    for (const side of [distance(a, b), distance(b, c), distance(c, a)])
      assert.ok(Math.abs(side - distance(left, right)) < 0.012)
  } finally {
    w.dispose()
  }
})

test('an ordinary sort frees a cyclically occupied pad before placing all three cubes', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const pads = layout('arms')
    w.reset([pads[1], pads[2], pads[0]])
    const lifts: Color[] = []
    await roll(w, d, 'Arrange the three blocks', pads, () => {
      for (const c of cubeColors) if (w.body(c).z > 0.1 && lifts.at(-1) !== c) lifts.push(c)
    })
    assert.equal(lifts.length, 4)
    assert.equal(lifts[0], lifts.at(-1))
    cubeColors.forEach((color, i) => assert.ok(distance(w.body(color), pads[i]) < 0.012))
  } finally {
    w.dispose()
  }
})

test('unstacking reveals the next cube before lifting it and leaves the base in place', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const base = w.body('green')
    await roll(w, d, 'Arrange the cubes vertically')
    assert.equal(d.arms.top, 'red')
    await roll(w, d, 'Take apart the tower')
    assert.equal(d.arms.top, undefined)
    assert.ok(distance(base, w.body('green')) < 0.006)
    for (const color of cubeColors) assert.ok(Math.abs(w.body(color).z - 0.0225) < 0.005)
    assert.ok(distance(w.body('red'), w.body('blue')) > 0.1)
  } finally {
    w.dispose()
  }
})

test('relative placement checks space and sends a held cube to the requested side', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    await assert.rejects(roll(w, d, 'Put red to the right of blue'), /blocked/)
    await assert.rejects(roll(w, d, 'Place green next to the orange pad', []), /orange/)
    assert.equal(w.steps, 0)
    const blue = w.body('blue')
    await roll(w, d, 'Pick up the red cube and put it to the left of blue')
    assert.equal(d.arms.held, undefined)
    assert.ok(distance(w.body('blue'), blue) < 0.003)
    assert.ok(distance(w.body('red'), { x: blue.x, y: blue.y - 0.1 }) < 0.012)
    const steps = w.steps
    await assert.rejects(roll(w, d, 'Put blue to the left of red'), /outside/)
    assert.equal(w.steps, steps)
    await roll(w, d, 'Move the green block in front of the blue cube, then put it behind blue')
    assert.ok(distance(w.body('green'), { x: blue.x - 0.1, y: blue.y }) < 0.012)
  } finally {
    w.dispose()
  }
})

test('a failed camera check between carries stops before another grasp', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const wide = layout('arms').map((p) => ({ ...p, y: p.y * 1.7 }))
    await assert.rejects(roll(w, d, 'Make a triangle with the cubes', wide), /camera view/)
    let observations = 0
    await assert.rejects(
      d.run('Line up the cubes', {
        camera: () => image(w, observations++ ? [] : layout('arms')),
        async play() {
          assert.fail('The destination disappeared before the grasp.')
        },
      }),
      /table changed/,
    )
    assert.equal(w.steps, 0)
    let carries = 0
    await assert.rejects(
      d.run('Make a triangle with the cubes', {
        camera: () => image(w, carries ? [] : layout('arms')),
        async play(frames) {
          for (const _ of frames) w.step()
          carries++
        },
      }),
      /clear view/,
    )
    assert.equal(carries, 1)
  } finally {
    w.dispose()
  }
})

test('after placing a cube behind an outer cube, the farther wrist can retrieve it', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    await roll(w, d, 'Put blue behind red, then pick it up')
    assert.equal(d.arms.held?.object.color, 'blue')
    assert.equal(d.arms.held.arm, 'left')
    assert.ok(w.body('blue').z > 0.13)
  } finally {
    w.dispose()
  }
})

test('raising both arms holds the tools overhead and parks them together', async () => {
  const w = await makeWorld('arms')
  try {
    let together = 0
    await roll(w, new Director(w, network), 'Raise both arms for two seconds', undefined, () => {
      if (tcp(w, 'left').z > 0.7 && tcp(w, 'right').z > 0.7) together++
    })
    assert.ok(together * w.dt >= 2)
    for (const side of ['left', 'right'] as const) {
      assert.ok(distance(tcp(w, side), homeTCP(side)) < 0.005)
      assert.ok(Math.abs(tcp(w, side).z - homeTCP(side).z) < 0.005)
    }
  } finally {
    w.dispose()
  }
})

test('the arms measure table offsets, re-grasp the subject and honor a reference distance', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const start = w.body('green')
    const red = w.body('red'),
      blue = w.body('blue')
    const result = await roll(
      w,
      d,
      'Pick up green and move it forward 12 cm, then shift it 4 inches to the right',
    )
    assert.equal(result.run, 3)
    assert.equal(d.arms.held, undefined)
    assert.equal(d.focus.subject, 'green')
    assert.ok(distance(w.body('green'), { x: start.x + 0.12, y: start.y + 0.1016 }) < 0.012)
    assert.ok(distance(w.body('red'), red) < 0.003 && distance(w.body('blue'), blue) < 0.003)
    await roll(w, d, 'Place it on purple')
    assert.ok(distance(w.body('green'), layout('arms')[1]) < 0.012)
    await roll(w, d, 'Place red 12 cm to the left of blue')
    assert.ok(distance(w.body('red'), { x: blue.x, y: blue.y - 0.12 }) < 0.012)
  } finally {
    w.dispose()
  }
})

test('a held cube goes to the observed midpoint of a pad and a cube', async () => {
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const pads = layout('arms')
    pads[1].x += 0.046
    pads[1].y -= 0.024
    const blue = w.body('blue')
    await roll(w, d, 'Pick up green and put it halfway between blue and the purple pad', pads)
    assert.equal(d.arms.held, undefined)
    assert.ok(
      distance(w.body('green'), { x: (blue.x + pads[1].x) / 2, y: (blue.y + pads[1].y) / 2 }) < 0.012,
    )
    assert.ok(distance(w.body('blue'), blue) < 0.003)
  } finally {
    w.dispose()
  }
})

test('a diagonal uses the requested order and evenly spaced centers', async () => {
  const w = await makeWorld('arms')
  try {
    await roll(w, new Director(w, network), 'Arrange red, blue and green in a diagonal line')
    const left = w.body('red'),
      middle = w.body('blue'),
      right = w.body('green')
    assert.ok(right.x > left.x + 0.19 && right.y > left.y + 0.26)
    assert.ok(distance(middle, { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }) < 0.012)
    for (const p of [left, middle, right]) assert.ok(Math.abs(p.z - 0.0225) < 0.003)
  } finally {
    w.dispose()
  }
})

test('both outer cubes stay in opposite grippers for the requested time and return to the table', async () => {
  assert.deepEqual(
    parse('Lift the red cube and the blue cube')[0].routine,
    parse('Lift red and blue together')[0].routine,
  )
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    const [red, green, blue] = cubeColors.map((c) => w.body(c))
    w.reset([green, blue, red])
    const start = cubeColors.map((c) => w.body(c))
    let together = 0
    await roll(w, d, 'Lift the two outer cubes together for two seconds', undefined, (label) => {
      if (label !== 'Hold both cubes') return
      for (const [color, side] of [
        ['green', 'left'],
        ['blue', 'right'],
      ] as const) {
        const body = w.body(color)
        assert.ok(body.z > 0.13 && distance(body, tcp(w, side)) < 0.012)
      }
      assert.ok(w.body('red').z < 0.025)
      together += w.dt
    })
    assert.ok(together >= 2 - w.dt)
    cubeColors.forEach((c, i) => assert.ok(distance(w.body(c), start[i]) < 0.01 && w.body(c).z < 0.025))
    assert.equal(d.arms.held, undefined)
  } finally {
    w.dispose()
  }
})

test('invalid units, ambiguous targets and unsafe gripper clearances fail before motion', async () => {
  assert.equal(parse('Put it back')[0].routine, undefined)
  for (const phrase of ['move it .1 m to the right', 'move it ahead 10 cm']) {
    const plan = parse('Pick up red and ' + phrase)
    assert.equal(plan[1].routine?.kind, 'arrange')
  }
  for (const text of [
    'Move red 1 mm left',
    'Shift red back',
    'Shift red 35 cm back',
    'Move green forward 3 seconds',
    'Move red 3 steps left',
    'Shift yellow 5 cm forward',
    'Move red 5 bananas right',
    'Move red # left',
    'Shift the red pad 10 cm forward',
    'Move green halfway between red and red',
    'Place red between red and blue',
    'Place green between the orange cube and blue',
    'Lift red and red together',
    'Lift blue and yellow together',
    'Lift green and blue together for 30 seconds',
    'Raise the outer cubes together for 10 cm',
  ])
    assert.throws(() => parse(text), text)
  const w = await makeWorld('arms')
  try {
    const d = new Director(w, network)
    for (const text of [
      'Move green 10 cm to the right',
      'Shift red 20 cm right',
      'Put blue between green and red',
      'Lift blue and green together',
      'Lean left',
      'Walk a semicircle',
    ]) {
      await assert.rejects(roll(w, d, text), text)
      assert.equal(w.steps, 0)
    }
    await assert.rejects(roll(w, d, 'Put red between blue and purple', []), /visible/)
    assert.equal(w.steps, 0)
  } finally {
    w.dispose()
  }
})
