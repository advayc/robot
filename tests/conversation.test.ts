import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { parse, conditional, angleOf } from '../src/model/commands'
import { followUp, isStop } from '../src/model/phrasing'
import { validateLesson } from '../src/model/teaching'
import { layout, type Color } from '../src/model/types'
import { Director, type Output } from '../src/sim/director'
import { distance, wrap, type World } from '../src/sim/physics'
import { image, makeWorld, policy, roll, type Marker } from './harness'

const network = await policy()
after(() => network.dispose())

function session(w: World, markers: Marker[] = layout(w.kind)) {
  const director = new Director(w, network)
  const answers: string[] = []
  const io: Output = {
    camera: () => image(w, markers),
    answer: (text) => answers.push(text),
    async play(frames) {
      for (const _ of frames) {
        w.step()
        assert.ok(!w.fallen)
      }
    },
  }
  const ask = async (text: string) => {
    answers.length = 0
    await director.run(text, io)
    return answers.join(' ')
  }
  return { ask, director, io }
}

test('conversational instructions preserve physical units, limb and order', () => {
  const plan = (text: string) => parse(text).map((step) => step.text)
  assert.deepEqual(plan('Hey quadraped! Could u pls tap your rear left paw, then the other one?'), [
    'tap your rear left paw',
    'tap your rear right paw',
  ])
  assert.deepEqual(plan('Would you mind walking to blue, then green and finally waving?'), [
    'walk to blue',
    'walk to green',
    'wave',
  ])
  assert.deepEqual(plan('After visiting blue, tap your left paw twice.'), [
    'visit blue',
    'tap your left paw',
  ])
  assert.deepEqual(plan('Before you sit, walk over to red.'), ['walk over to red', 'sit'])
  assert.deepEqual(plan('Repeat twice: turn left a quarter turn, then bow'), [
    'turn left 90 degree',
    'bow',
    'turn left 90 degree',
    'bow',
  ])
  assert.equal(parse('Inspect the blue one')[0].routine?.prompt, 'go to blue marker')
  assert.equal(parse('Take two more paces forward')[0].measure, 2)
  assert.equal(parse('Go in reverse for a couple of paces')[0].measure, 2)
  assert.equal(parse('Back away a couple more steps')[0].measure, 2)
  assert.equal(parse('Take three steps sideways to your left')[0].measure, 3)
  assert.equal(parse('Take a side step to the left')[0].measure, 1)
  assert.equal(parse('Take two side steps over to your right')[0].measure, 2)
  assert.equal(parse('Can you take a stride?')[0].measure, 1)
  assert.equal(parse('Give us a couple of press ups')[0].repeat, 2)
  assert.equal(parse('Watch the emerald marker')[0].routine?.prompt, 'go to green marker')
  assert.equal(parse('Take crimson to the violet pad')[0].text, 'take red to the purple pad')
  assert.equal(parse('Turn right by half a turn')[0].text, 'turn right by half a turn')
  assert.equal(angleOf(parse('Make a U-turn')[0], 'spin'), Math.PI)
  assert.equal(angleOf(parse('Can u turn left pls?')[0], 'left'), Math.PI / 2)
  assert.equal(angleOf(parse('Could u turn to ur right?')[0], 'right'), -Math.PI / 2)
  assert.equal(parse('Can u tap ur rear right paw?')[0].routine?.kind, 'trick')
  assert.equal(angleOf(parse('Turn around one full circle')[0], 'spin'), 2 * Math.PI)
  assert.equal(angleOf(parse('Spin right for two complete turns')[0], 'spin'), -4 * Math.PI)
  assert.equal(angleOf(parse('Spin one and a half revolutions')[0], 'spin'), 3 * Math.PI)
  assert.throws(() => angleOf(parse('Spin three full rotations')[0], 'spin'))
  assert.equal(parse('Can u give me a high five?')[0].routine?.kind, 'highFive')
  assert.equal(parse('Do not move')[0].text, 'stop')
  assert.equal(parse('How about bowing?')[0].text, 'bow')
  assert.equal(parse('Go to blue and once you get there, sit.')[1].text, 'sit')
  assert.equal(parse('Walk forward for one and a half seconds')[0].measure, 1.5)
  assert.throws(() => parse('Repeat twice: repeat twice: bow'))
  assert.throws(() => parse('Repeat 8 times: wave twice then bow twice'))
  assert.throws(() => conditional('if red is behind you and blue is visible, bow'))
  assert.throws(() => conditional('if red is behind you, bow, otherwise'))
  assert.throws(() => conditional('if red is within 3 seconds, bow'))
})

test('a full circle produces a full revolution in the physics engine', async () => {
  const world = await makeWorld('spot')
  try {
    const director = new Director(world, network)
    let previous = world.pose.yaw
    let rotation = 0
    await roll(world, director, 'Turn yourself through one full circle', layout('spot'), () => {
      const yaw = world.pose.yaw
      rotation += wrap(yaw - previous)
      previous = yaw
    })
    assert.ok(Math.abs(rotation - 2 * Math.PI) < 0.13, String(rotation))
  } finally {
    world.dispose()
  }
})

test('the dot nearest another marker excludes the marker itself', async () => {
  const world = await makeWorld('biped')
  try {
    const [red, ...others] = layout('biped')
    const nearest = others.sort((a, b) => distance(red, a) - distance(red, b))[0]
    const director = new Director(world, network)
    await roll(world, director, 'Walk right over to the dot nearest the red one')
    assert.equal(director.focus.subject, nearest.color)
    assert.ok(distance(world.pose, nearest) < 0.03)
  } finally {
    world.dispose()
  }
})

test('a pose cannot replace the previously discussed target', async () => {
  const world = await makeWorld('spot')
  try {
    const { ask } = session(
      world,
      layout('spot').filter((p) => p.color !== 'red'),
    )
    assert.match(await ask('Where is blue?'), /blue marker/)
    await ask("Let's see you sit down on your haunches")
    assert.ok(world.time > 0)
    assert.match(await ask('How far is it?'), /blue marker/)
  } finally {
    world.dispose()
  }
})

test('a pronoun within a pointing or gripping request refers to that same request', async () => {
  const world = await makeWorld('arms')
  try {
    const director = new Director(world, network)
    await roll(world, director, 'Where is the red cube?')
    const point = await roll(world, director, 'Show me the rightmost pad by pointing to it')
    assert.equal(point.last?.skill, 'face')
    assert.equal(director.focus.subject, 'yellow')
    const grasp = await roll(world, director, 'Could you grip the green box and lift it a little?')
    assert.equal(grasp.run, 1)
    assert.equal(director.arms.held?.object.color, 'green')
    assert.ok(world.body('green').z > 0.1)
  } finally {
    world.dispose()
  }
})

test('follow-ups replace just one explicit argument and require a prior command', () => {
  assert.equal(followUp('Do that again please!', 'sit'), 'sit')
  assert.equal(followUp('Now the other paw', 'tap your front left paw'), 'tap your front right paw')
  assert.equal(followUp('Do the same for blue', 'go to red'), 'go to blue')
  assert.equal(followUp('Azure instead', 'go to crimson'), 'go to blue')
  assert.equal(followUp('How about blue?', 'Is red within 0.3 m?'), 'is blue within 0.3 m')
  assert.equal(followUp('What about blue?', 'Walk to red'), 'where is blue')
  assert.equal(followUp('What about blue?', 'Where is red? Then wave'), 'where is blue')
  assert.equal(followUp('Do that again but for blue', 'go to red'), 'go to blue')
  assert.equal(followUp('With your left arm instead', 'wave your right arm'), 'wave your left arm')
  assert.equal(followUp('Repeat that twice', 'bow'), 'repeat twice: bow')
  assert.throws(() => followUp('Again'))
  assert.throws(() => followUp('Use the other hand', 'dance'))
  assert.throws(() => followUp('Blue instead', 'put red on orange'))
})

test('stop requests bypass learned commands, with destinations and waits still allowed', async () => {
  const world = await makeWorld('quad')
  try {
    const director = new Director(world, {
      async predict() {
        throw Error('Unexpected inference')
      },
    })
    const { io } = session(world)
    for (const text of [
      'Please stop moving now!',
      'Hold still',
      'Hey robot, freeze',
      'Cancel that',
      'Never mind',
      'Do not move',
    ]) {
      assert.ok(isStop(text))
      assert.equal(await director.run(text, io), 0)
      assert.throws(() => validateLesson({ robot: 'quad', phrase: text, skill: 'dance' }))
    }
    assert.ok(!isStop('Stop 15 cm away from blue'))
    assert.ok(!isStop('Hold still for 3 seconds'))
    assert.ok(!isStop('Stop at red'))
    assert.equal(world.time, 0)
    assert.match(await session(world).ask('Spot the blue marker'), /blue marker/)
    assert.equal(world.time, 0)
  } finally {
    world.dispose()
  }
})

test('questions about distance and direction use current detections, pose and conversation context', async () => {
  const world = await makeWorld('quad')
  try {
    const red: Marker = { color: 'red', x: 0.18, y: 0.08 }
    const blue: Marker = { color: 'blue', x: -0.26, y: -0.12 }
    const { ask } = session(world, [red, blue])
    assert.match(await ask('What can you do?'), /follow a marker/)
    assert.match(await ask('Where are you now?'), /from home/)
    assert.match(await ask('How far apart are red and blue?'), /4[78](?:\.\d)? cm apart/)
    assert.match(await ask('Is red to your left?'), /^Yes/)
    assert.match(await ask('What about the blue marker?'), /^No.*blue.*left/)
    assert.match(await ask('How about red?'), /^Yes.*red.*left/)
    assert.match(await ask('Is it within 25 cm?'), /^Yes.*red/)
    assert.match(await ask('What’s on your right?'), /blue/)
    assert.match(await ask('Is red in front of blue?'), /^Yes/)
    assert.match(await ask('Which marker is behind you?'), /blue/)
    assert.match(await ask('Where is that one?'), /blue marker/)
    assert.match(await ask('What about red?'), /red marker/)
    red.x = 0.4
    assert.match(await ask('How far is it?'), /4[01](?:\.\d)? cm away/)
    assert.match(await ask('Where is red, then is it within 35 centimeters?'), /No.*red/)
    assert.equal(world.time, 0)
    assert.match(await ask('If it is within 20 cm, bow.'), /^No.*No action/)
    assert.equal(world.time, 0)
    assert.match(await ask('Bow if you see blue.'), /see the blue/)
    const start = world.time
    assert.ok(start > 0)
    assert.match(await ask('If red is behind you, sit, otherwise wave'), /^No/)
    assert.ok(world.time > start)
  } finally {
    world.dispose()
  }
})

test('compared targets, substitutions and pointing words use fresh views without carrying to another scene', async () => {
  const world = await makeWorld('quad')
  try {
    const { ask, io } = session(world)
    assert.match(await ask('Which is closer, red or blue?'), /red marker is nearer/)
    assert.match(await ask('Where is the other one?'), /blue marker/)
    await ask('Go there')
    assert.ok(distance(world.pose, layout('quad')[1]) < 0.045)
    await ask('Face yellow')
    await ask('Blue instead')
    await ask('Tap your left paw')
    await ask('Now the other paw')
    const t = world.time
    await ask('Do that again')
    assert.ok(world.time > t)
    await assert.rejects(new Director(world, network).run('Do that again', io), /first/)
    await assert.rejects(new Director(world, network).run('Go there', io), /Name a color/)
  } finally {
    world.dispose()
  }
})

test('held cubes, empty pads and placements stay distinct during follow-up questions', async () => {
  const world = await makeWorld('arms')
  try {
    const { ask, director } = session(world)
    assert.match(await ask('Which pads are empty?'), /yellow.*purple.*orange/)
    await ask('Pick up green')
    assert.match(await ask('What are you holding?'), /green cube/)
    assert.match(await ask('Where is blue?'), /blue cube/)
    await ask('Move it to the right of red')
    assert.equal(director.arms.held, undefined)
    assert.ok(world.body('green').y > world.body('red').y + 0.05)
    await ask('Move blue to orange')
    assert.match(await ask('Which cube is on the orange pad?'), /blue cube/)
    assert.doesNotMatch(await ask('Which pads are empty?'), /orange/)
    assert.match(await ask('Are you holding anything?'), /empty/)
  } finally {
    world.dispose()
  }
})

test('stopping a carry keeps the real grip, including between release and parking', async () => {
  const w = await makeWorld('arms')
  try {
    const { ask, director } = session(w)
    const interrupt = async (cue: string, phase: string) => {
      let n = 0
      const stop = Error('Stop')
      await assert.rejects(
        roll(w, director, cue, undefined, (label) => {
          if (label === phase && ++n === 80) throw stop
        }),
        stop,
      )
    }
    await interrupt('Put the blue cube on the orange pad', 'Transfer')
    assert.ok(w.body('blue').z > 0.1)
    assert.match(await ask('What are you holding?'), /blue cube/)
    await assert.rejects(ask('Pick up green'), /holding/)
    await interrupt('Place it on the yellow pad', 'Retract')
    assert.match(await ask('What are you holding?'), /empty/)
    assert.match(await ask('Which cube is on the yellow pad?'), /blue cube/)
    await interrupt('Pick up green', 'Grip')
    await assert.rejects(ask('Pick up red'), /Open both grippers/)
    await ask('Open both grippers')
    assert.equal(director.arms.recovery, undefined)
    await interrupt('Pick up red', 'Lift')
    await ask('Place it on the purple pad')
    assert.match(await ask('Which cube is on the purple pad?'), /red cube/)
  } finally {
    w.dispose()
  }
})

test('a gesture route physically visits the markers in requested distance order', async () => {
  const world = await makeWorld('quad')
  try {
    const markers = layout(world.kind)
    const reached: Color[] = []
    let previous = ''
    const { director, io } = session(world)
    io.play = async (frames) => {
      for (const label of frames) {
        world.step()
        if (label === 'Bow' && previous !== label) {
          const near = markers.find((p) => distance(world.pose, p) < 0.045)
          assert.ok(near, 'bow must occur at a marker')
          reached.push(near.color)
        }
        previous = label
        assert.ok(!world.fallen)
      }
    }
    const expected = [...markers]
      .sort((a, b) => distance(world.pose, a) - distance(world.pose, b))
      .map((p) => p.color)
    await director.run('Bow at every marker from nearest to farthest', io)
    assert.deepEqual(reached, expected)
    assert.equal(parse('Visit all four markers and wave at each stop')[0].routine?.kind, 'tour')
    assert.equal(parse('Visit every marker, farthest first')[0].routine?.kind, 'tour')
    assert.equal(parse('Visit every marker then wave').length, 2)
  } finally {
    world.dispose()
  }
})

test('unsupported requests, absent targets and incompatible gestures cause no motion', async () => {
  for (const [kind, commands] of [
    [
      'biped',
      [
        'Do a front flip and land on your feet',
        'Walk to red then bow at each marker',
        'Follow the other one',
      ],
    ],
    [
      'quad',
      [
        'Can you howl for us?',
        'Dig a hole by the green marker',
        'Walk to the nearest train station',
        'Go to red or blue',
        'Walk to the black marker',
        'Turn left or right',
        'Walk to purple',
        'Walk to the left of blue',
        'Which pads are empty?',
        'Is purple within 25 cm?',
      ],
    ],
    ['arms', ['Glue red to green', 'Wave at every marker', 'Follow blue']],
  ] as const) {
    const world = await makeWorld(kind)
    try {
      const director = new Director(world, network)
      for (const text of commands) {
        await assert.rejects(roll(world, director, text), text)
        assert.equal(world.time, 0, text)
      }
    } finally {
      world.dispose()
    }
  }
})

test('close distance decisions use fresh zoomed pixels when the camera supplies them', async () => {
  // Reproduce a 0.5 mm tie from the single-view benchmark, seed 504127, trial 95.
  const world = await makeWorld('quad')
  try {
    const markers: Marker[] = [
      { color: 'red', x: 0.314866868, y: 0.263977564 },
      { color: 'blue', x: -0.298743673, y: 0.208056704 },
      { color: 'green', x: -0.286889995, y: -0.293449812 },
      { color: 'yellow', x: 0.201611187, y: -0.227295288 },
    ]
    const { director, io } = session(world, markers)
    let zooms = 0
    io.detail = (crop) => {
      zooms++
      return image(world, markers, crop)
    }
    await director.run('Go to the farthest marker', io)
    assert.equal(zooms, 2)
    assert.equal(director.focus.subject, 'red')
    assert.ok(distance(world.pose, markers[0]) < 0.05)
  } finally {
    world.dispose()
  }
})
