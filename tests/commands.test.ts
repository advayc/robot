import { test } from 'node:test'
import assert from 'node:assert/strict'
import { itinerary } from '../src/model/spatial'
import { parse, lengthOf, angleOf, conditional } from '../src/model/commands'
import { contextualize } from '../src/model/dialogue'
import { readLessons, validateLesson } from '../src/model/teaching'
import { tokenize } from '../src/model/policy'
import { readFileSync } from 'node:fs'

test('dictation keeps units, sides, repetitions and targets attached to their own actions', () => {
  const [step, wave, five] = parse(
    'Hey, Biped! Take a couple of steps to your left, then wave with your left hand for one and a half seconds, and finally give me a high-five.',
  )
  assert.match(step.text, /^sidestep left /)
  assert.equal(step.measure, 2)
  assert.equal(wave.measure, 1.5)
  assert.equal(five.routine?.kind, 'highFive')
  const [check, left, right] = parse(
    'Hey Spot, could you check out the nearest marker? After that, offer your left paw, then the other one.',
  )
  assert.equal(check.routine?.prompt, 'go to nearest marker')
  assert.equal(left.text, 'offer your left paw')
  assert.equal(right.text, 'offer your right paw')
  const [square, press] = parse('Trace a ten-centimeter square clockwise then do two press-ups')
  assert.equal(square.routine?.kind, 'square')
  assert.equal(lengthOf(square, 0.07, 'quad', false), 0.1)
  assert.equal(press.repeat, 2)
  assert.equal(parse('Walk forward zero point two five meters')[0].measure, 0.25)
  assert.equal(parse('Can you see the blue marker?')[0].text, 'can you see the blue marker')
})

test('named routes and towers preserve order instead of asking the model to guess three arguments', () => {
  const actions = (text: string) => parse(text).map((c) => c.text)
  assert.deepEqual(actions('Visit red, green, and blue in that order'), [
    'visit red',
    'visit green',
    'visit blue',
  ])
  assert.deepEqual(actions('Walk to blue, then green, then red'), [
    'walk to blue',
    'walk to green',
    'walk to red',
  ])
  assert.deepEqual(actions('Build a tower with red on the bottom, green in the middle and blue on top'), [
    'stack green on red',
    'stack blue on green',
  ])
  assert.deepEqual(actions('Stack blue on green on red'), ['stack green on red', 'stack blue on green'])
  const request = parse('Exchange the red cube with the green cube')[0]
  assert.equal(request.routine?.kind, 'swap')
  assert.equal(request.routine?.prompt, 'move red to green')
  assert.throws(
    () => validateLesson({ robot: 'spot', phrase: 'new trick', plan: 'swap red and blue' }),
    /twin arms/,
  )
  assert.throws(
    () => validateLesson({ robot: 'arms', phrase: 'swap red and blue', skill: 'open' }),
    /single cue/,
  )
})

test('sequences, ordering, decimal units, repetitions and conjunctions', () => {
  const p = parse('Walk 0.25 m, then turn left forty-five degrees and wave twice.')
  assert.equal(p.length, 3)
  assert.equal(p[0].measure, 0.25)
  assert.equal(p[2].repeat, 2)
  assert.equal(angleOf(p[1], 'left'), Math.PI / 4)
  assert.equal(angleOf(parse('turn clockwise 45°')[0], 'right'), -Math.PI / 4)
  assert.equal(angleOf(parse('turn around')[0], 'spin'), Math.PI)
  assert.equal(lengthOf(p[0], 0.04, 'biped', false), 0.25)
  assert.ok(Math.abs(lengthOf(parse('walk 6 inches')[0], 0.04, 'biped', false) - 0.1524) < 1e-12)
  assert.equal(lengthOf(parse('walk forward 5 steps')[0], 0.04, 'biped', false), 0.2)
  assert.equal(parse('Do three pushups')[0].repeat, 3)
  assert.deepEqual(
    parse('bow after you walk to red').map((c) => c.text),
    ['you walk to red', 'bow'],
  )
  assert.equal(parse('go between blue and red').length, 1)
  assert.equal(parse('pick up red and place it on purple').length, 1)
  assert.deepEqual(
    parse('put red on yellow and blue on orange').map((c) => c.text),
    ['put red on yellow', 'put blue on orange'],
  )
  assert.equal(contextualize('go there', 'blue', 'green'), 'go to green')
  assert.equal(contextualize('circle it', 'blue'), 'circle blue')
  assert.throws(() => contextualize('go there'))
})

test('invalid or ambiguous instructions cannot silently become a different physical unit', () => {
  for (const prompt of [
    '',
    'Do not walk to red',
    'walk -50 cm',
    'walk -.5 m',
    'walk a square with 5 bananas',
    'inspect red from 0 cm away',
    'walk forward for 2 seconds 30 cm',
    'march 2.5 steps',
    'walk backwards and then never wave',
    'walk forward backwards while waving',
    'swap red and red',
    'swap red and orange',
    'stack red on green on red',
    'visit red, green and blue, '.repeat(5),
    'turn −.5 degrees',
    'wave 1.5 times',
    'do 1.5 pushups',
    'wave 14 times',
    'wave 0 times',
    'place red blue green',
    'a'.repeat(601),
  ])
    assert.throws(() => parse(prompt), prompt)
  assert.throws(() => lengthOf(parse('walk 90 degrees')[0], 0.04, 'spot', false))
  assert.throws(() => lengthOf(parse('walk 87 m')[0], 0.04, 'biped', false))
  assert.throws(() => angleOf(parse('turn left 15 cm')[0], 'left'))
  assert.equal(parse('do not move').length, 1)
})

test('WordPiece and local training data validators reject truncated instructions and recursion', () => {
  const vocab = new Map(
    readFileSync('public/model/vocab.txt', 'utf8')
      .split(/\r?\n/)
      .map((w, i) => [w, i]),
  )
  assert.deepEqual(tokenize('Blúe!', vocab), [101, vocab.get('blue'), vocab.get('!'), 102])
  assert.throws(() => tokenize('blue '.repeat(40), vocab))
  assert.throws(() => readLessons('{"robot":"walker","phrase":"jump","plan":"fly"}'))
  assert.throws(() => readLessons('{"robot":["biped"],"phrase":"wave","plan":"bow"}'), /needs a robot/)
  assert.throws(() => readLessons('{"robot":"biped","phrase":"wave","plan":"wave"}'), /call itself/)
  assert.throws(() => readLessons(''))
  assert.throws(() => validateLesson({ phrase: 'stop', robot: 'arms', skill: 'sort' }))
  assert.throws(() => readLessons('{"robot":"arms","phrase":"go","skill":"wave","plan":"sort"}'))
})

test('compound numbers, turns and distances preserve physical intent', () => {
  assert.equal(angleOf(parse('right 30')[0], 'right'), -Math.PI / 6)
  assert.equal(angleOf(parse('turn left one hundred and eighty degrees')[0], 'left'), Math.PI)
  assert.equal(lengthOf(parse('walk half a metre')[0], 0.04, 'spot', false), 0.5)
  assert.equal(lengthOf(parse('move 60 mm')[0], 0.04, 'quad', false), 0.06)
  assert.equal(lengthOf(parse('take a step')[0], 0.04, 'biped', false), 0.04)
  assert.equal(lengthOf(parse('walk twenty five centimetres')[0], 0.04, 'biped', false), 0.25)
  assert.equal(parse('Which is closer, red or blue?').length, 1)
  assert.equal(parse('pick and place red on yellow').length, 1)
  assert.throws(() => parse('walk 12 miles'))
  assert.throws(() => conditional('if you see blue then if red is visible, wave'))
  assert.throws(() => conditional('if red, stop'))
  assert.deepEqual(conditional('If you see yellow, wave, otherwise march.'), {
    predicate: 'can you see yellow',
    yes: 'wave',
    no: 'march.',
  })
})

test('the shortest open route is not always the nearest-neighbor route', () => {
  const points = [
    { x: 0.1, y: 0, area: 8, color: 'red' as const },
    { x: 0.19, y: 0, area: 8, color: 'blue' as const },
    { x: -0.105, y: 0, area: 8, color: 'green' as const },
  ]
  assert.deepEqual(
    itinerary({ x: 0, y: 0 }, points).map((p) => p.color),
    ['green', 'red', 'blue'],
  )
})

test('an explicit direction determines the sign even with a contradictory class', () => {
  assert.equal(angleOf(parse('quarter turn to the right please')[0], 'left'), -Math.PI / 2)
  assert.equal(angleOf(parse('rotate counter-clockwise by 60 degrees')[0], 'right'), Math.PI / 3)
  assert.equal(angleOf(parse('half turn left')[0], 'right'), Math.PI)
  assert.throws(() => angleOf(parse('turn left or right')[0], 'right'))
})

test('a joint demonstration must fit the selected robot configuration', () => {
  const row = JSON.parse(readFileSync('examples/poses.jsonl', 'utf8'))
  assert.equal(validateLesson(row).motion?.joints.length, 7)
  const bad = structuredClone(row)
  bad.motion.joints.reverse()
  assert.throws(() => validateLesson(bad), /joint order/)
  const limit = structuredClone(row)
  limit.motion.poses[0].targets[4] = 3.8
  assert.throws(() => validateLesson(limit), /joint limits/)
  row.motion.neutral[0] = -0.06
  assert.throws(() => validateLesson(row), /neutral/)
})
