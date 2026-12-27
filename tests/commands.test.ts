import { test } from 'node:test'
import assert from 'node:assert/strict'
import { itinerary } from '../src/model/spatial'
import { parse, lengthOf, angleOf, conditional } from '../src/model/commands'
import { contextualize } from '../src/model/dialogue'
import { readLessons, validateLesson } from '../src/model/teaching'
import { tokenize } from '../src/model/policy'
import { readFileSync } from 'node:fs'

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
  assert.throws(() => readLessons('{"robot":"biped","phrase":"repeat","plan":"repeat"}'))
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
