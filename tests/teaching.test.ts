import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Teacher, printLessons, readLessons } from '../src/model/teaching'
import { fitMovement } from '../src/model/movement'
import { SIZE, type Observation } from '../src/model/types'

const examples = readFileSync('examples/poses.jsonl', 'utf8')

function fixture(skill: 'unknown' | 'stop' = 'unknown') {
  const [lesson] = readLessons(examples)
  const teacher = new Teacher({
    async predict({ text }) {
      return {
        skill,
        confidence: 0,
        order: 'none',
        references: [],
        objects: [],
        targets: [],
        motor: 'hold',
        features: new Float32Array(text === lesson.phrase ? [1, 0] : [0, 1]),
        hand: new Float32Array(),
      }
    },
  })
  const input: Observation = {
    text: lesson.phrase,
    robot: lesson.robot,
    pose: { x: 0, y: 0, z: 0, yaw: 0, tilt: 0 },
    pixels: new Uint8Array(SIZE * SIZE * 4),
  }
  return { teacher, lesson, input }
}

test('editing one pose lesson reuses the other fit and keeps JSONL round-trippable', async () => {
  const { teacher, lesson, input } = fixture()
  const second = { ...lesson, phrase: 'welcome the guests' }
  const other = { ...input, text: second.phrase }
  await teacher.train([lesson, second])
  const first = (await teacher.predict(input)).movement
  const before = (await teacher.predict(other)).movement
  assert.ok(first && before)

  const copy = readLessons(printLessons(teacher.lessons))
  const changed = structuredClone(copy[1])
  assert.ok(changed.motion)
  changed.motion.poses[0].targets[5] += 0.1
  await teacher.train([...copy, changed])
  const after = (await teacher.predict(other)).movement
  assert.ok((await teacher.predict(input)).movement === first)
  assert.ok(after)
  assert.notDeepEqual(after.trajectory, before.trajectory)
  assert.deepEqual(after, fitMovement(changed.motion))
  assert.equal(printLessons(teacher.lessons), printLessons([lesson, changed]))
})

test('changing a saved skill leaves other poses fitted and updates the prediction', async () => {
  const { teacher, lesson, input } = fixture()
  const cue = { robot: lesson.robot, phrase: 'greet the guests' }
  await teacher.train([lesson, { ...cue, skill: 'wave' }])
  const fitted = (await teacher.predict(input)).movement
  assert.ok(fitted)
  await teacher.train([...teacher.lessons, { ...cue, skill: 'salute' }])
  assert.ok((await teacher.predict(input)).movement === fitted)
  const other = await teacher.predict({ ...input, text: cue.phrase })
  assert.equal(other.skill, 'salute')
  assert.equal(other.movement, undefined)
})

test('pose fits survive rejected training and are discarded when the cue is removed', async () => {
  const { teacher, lesson, input } = fixture()
  await teacher.train([lesson])
  const fitted = (await teacher.predict(input)).movement
  assert.ok(fitted)
  const broken = structuredClone(lesson)
  assert.ok(broken.motion)
  broken.motion.poses[0].seconds = 0
  await assert.rejects(teacher.train([broken]), /poses/)
  assert.ok((await teacher.predict(input)).movement === fitted)
  assert.deepEqual(readLessons(printLessons(teacher.lessons)), [lesson])

  await teacher.train([])
  assert.equal((await teacher.predict(input)).movement, undefined)
  await teacher.train([lesson])
  const restored = (await teacher.predict(input)).movement
  assert.ok(restored !== fitted)
  assert.deepEqual(restored, fitted)
})

test('a stored cue can predate a named movement without overriding stop requests', async () => {
  const { teacher, input } = fixture('stop')
  const rows = [{ robot: 'biped', phrase: 'zigzag', skill: 'wave' }] as const
  await teacher.train(readLessons(printLessons(rows)))
  assert.equal((await teacher.predict({ ...input, text: 'zigzag' })).skill, 'wave')
  for (const text of ['stop', 'freeze', 'never mind', 'please stop', 'a different request'])
    assert.equal((await teacher.predict({ ...input, text })).skill, 'stop')
  assert.equal((await teacher.predict({ ...input, text: 'zigzag', basic: true })).skill, 'stop')
  assert.throws(() => readLessons('{"robot":"biped","phrase":"stop","skill":"dance"}'), /stop commands/)
  await teacher.train([])
  assert.equal(teacher.hasCue('biped', 'zigzag'), false)
})
