import assert from 'node:assert/strict'
import test from 'node:test'
import { instruction, sports, type Sport } from '../src/arena/instructions'

const courts = Object.keys(sports) as Sport[]

test('every suggested command calls a play on its own court', () => {
  for (const court of courts) {
    for (const command of sports[court].examples) {
      const result = instruction(court, command)
      assert.ok(result && 'sport' in result && result.sport === court, command)
    }
  }
})

test('spoken variants and punctuation preserve the intended shot', () => {
  for (const [input, play] of [
    ['Hey G1, please do a slam dunk!', 'Dunk'],
    ['drive to the hoop and dunk', 'Dunk'],
    ['can you shoot a three-pointer?', 'Three-pointer'],
    ['Unitree G1, shoot from downtown', 'Three-pointer'],
    ['shoot the ball', 'Jump shot'],
    ['take a jump shot', 'Jump shot'],
    ['lay it up', 'Layup'],
    ['pass it out for a three', 'Drive & kick'],
  ])
    assert.deepEqual(instruction('arena', input), { sport: 'arena', play }, input)
  const check = (sport: Sport, input: string, details: object) =>
    assert.deepEqual(instruction(sport, input), { sport, ...details }, input)
  check('side-on-badminton', 'hit the shuttle', { mode: 'active' })
  check('side-on-badminton', 'game to 21', { mode: 'game' })
  check('side-on-badminton', 'practice a backhand', { mode: 'backhand' })
  check('side-on-badminton', 'jumping smash', { mode: 'smash' })
  check('side-on-badminton', 'Smash it!', { mode: 'smash' })
  check('side-on-badminton', 'passive control', { mode: 'passive' })
  check('table-tennis', 'Hit it down the line', { aim: 'line' })
  check('table-tennis', 'Play a game', { format: 1 })
  check('table-tennis', 'Play best-of-three', { format: 3 })
  check('volleyball', 'serve it deep to the right', { serve: { depth: 'deep', side: 'right' } })
  check('volleyball', 'hit it down the line', { spike: 'line' })
  check('volleyball', 'Serve to the back left corner', { serve: { depth: 'deep', side: 'left' } })
  check('volleyball', 'Spike the ball', { spike: 'cross' })
  check('volleyball', 'smash crosscourt', { spike: 'cross' })
  check('dodgeball', 'Throw the ball', { style: 'Overhand' })
  assert.deepEqual(instruction('penalties', 'kick the ball'), { action: 'play' })
  check('dodgeball', 'Throw it at the feet', { style: 'Skimmer' })
  check('penalties', 'Shoot into the upper left corner', { aim: { height: 'high', side: 'left' } })
  check('penalties', 'kick it low and right', { aim: { height: 'low', side: 'right' } })
  check('baseball', 'Take the change-up', { pitch: 'changeup', swing: 'take' })
  check('baseball', 'swing the bat', { swing: 'on-time' })
  check('baseball', 'Throw me a fastball', { pitch: 'fastball', swing: undefined })
  check('baseball', 'hit a fastball', { pitch: 'fastball', swing: 'on-time' })
  check('baseball', 'pitch a fastball, then swing early', { pitch: 'fastball', swing: 'early' })
})

test('transport commands have the same meaning on every court', () => {
  for (const court of courts) {
    for (const [input, action] of [
      ['start the game', 'play'],
      ['Please play ' + sports[court].name, 'play'],
      ['Stop!', 'pause'],
      ['resume', 'resume'],
      ['new game', 'reset'],
      ['Replay the last shot in slow motion', 'replay'],
      ['slow it down', 'slow'],
      ['back to normal speed', 'normal'],
    ])
      assert.deepEqual(instruction(court, input), { action })
  }
  assert.deepEqual(instruction('side-on-badminton', 'new session'), { action: 'new session' })
})

test('negatives, conflicting targets and unrelated requests do not start play', () => {
  for (const sport of courts) {
    for (const text of [
      '',
      ' ',
      'play'.padStart(161),
      'please do not shoot',
      'don’t dunk',
      'pause, then reset',
      'go left or right',
      'play best of seven',
      'aim left and right',
      'kick to the upper low left',
      'take a fastball and swing early',
      'hit something',
      'smash and serve',
      'low smash',
      'swing early and late',
      'replay and reset',
      'score without missing',
      'where is the ball?',
      'do not ' + sports[sport].examples[0],
    ])
      assert.equal(instruction(sport, text), undefined, sport + ' · ' + text)
  }
})
