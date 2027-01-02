import type { Skill } from './model/types'

export const descriptions = {
  biped: 'Arduino · 7 servos',
  quad: 'Arduino ·',
  spot: 'Boston Dynamics · 12 actuators',
  arms: 'Franka Panda · 2 × 7 axes',
}
export const startCommands = {
  biped: 'Walk to the red marker, then wave.',
  quad: 'Walk to blue, then take a bow.',
  spot: 'Trot to green, then give me a paw.',
  arms: 'Place blue on yellow, then stack red on blue.',
}

type Move = [key: string, label: string, command: string, requires?: 'holding' | 'empty']

// The movement pad uses ordinary instructions so it shares playback,
// recordings and the same physical limits as the text box.
export function moveCommands(robot: keyof typeof descriptions): Move[] {
  const step = robot === 'spot' ? '30 cm' : '10 cm'
  return robot === 'arms'
    ? [
        ['Q', 'Pick red', 'Pick up the red cube', 'empty'],
        ['W', 'Pick green', 'Pick up the green cube', 'empty'],
        ['E', 'Pick blue', 'Pick up the blue cube', 'empty'],
        ['A', 'To yellow', 'Place it on the yellow pad', 'holding'],
        ['S', 'To purple', 'Place it on the purple pad', 'holding'],
        ['D', 'To orange', 'Place it on the orange pad', 'holding'],
      ]
    : [
        ['Q', 'Turn left', 'Turn left 45 degrees'],
        ['W', 'Forward', 'Walk forward ' + step],
        ['E', 'Turn right', 'Turn right 45 degrees'],
        ['A', 'Step left', 'Sidestep left ' + step],
        ['S', 'Back', 'Back up ' + step],
        ['D', 'Step right', 'Sidestep right ' + step],
      ]
}

type Group = { title: string; commands: string[] }
const group = (title: string, ...commands: string[]): Group => ({ title, commands })

const walkingQuestions = group(
  'Ask about the scene',
  'Which marker is closest?',
  'What’s on your left?',
  'Which is closer, blue or green?',
  'How far apart are red and blue?',
  'Where are you now?',
  'Is green behind you?',
)
const walkingRoutes = group(
  'Follow moving markers',
  'Follow blue for 12 seconds',
  'Watch the nearest marker for 10 seconds',
  'Face yellow',
)
const paths = (spot = false) =>
  group(
    'Diagonals and curves',
    spot ? 'Trot diagonally left 1 m' : 'Walk diagonally left 15 cm',
    spot ? 'Trot diagonally backward to the right 60 cm' : 'Step diagonally back to the right 12 cm',
    spot ? 'Zigzag right for 1.5 m' : 'Zigzag right for 30 cm',
    spot ? 'Trot a circle clockwise with a 50 cm radius' : 'Walk a circle clockwise with a 10 cm radius',
    'Walk a semicircle to the left',
    'Trace a figure eight starting right',
  )
const paws = group(
  'Paws and posture',
  'Lean to your left, then to your right',
  'Hold your front left paw up for two seconds',
  'Balance on three legs with your rear right paw raised',
  'Tap all four paws',
  'Tap your front left paw twice',
  'Tap your rear left paw, then the other one',
  'Alternate your front paws',
  'Stretch',
  'Crouch, wait two seconds, then stand up',
  'Give me your left paw',
  'Sit, wait 2 seconds, then stand',
  'Wave with your right paw',
  'Do two pushups',
  'Do a little dance',
)
const groups = {
  biped: [
    group(
      'Gestures',
      'Walk forward three steps while waving with your left hand, then give me a high five',
      'March four steps, then salute',
      'Wave with both hands',
      'Raise both arms for two seconds',
      'Cheer',
      'Shake your head',
      'Punch with your left hand, then your right',
      'Shadowbox starting with your left hand',
      'Lean right for two seconds, then salute',
      'Do a little dance',
      'Face red, then tap your foot twice',
      'Look around, then wave',
      'Stand on your tiptoes',
      'Salute',
    ),
    group(
      'Walking and turning',
      'Take two steps to the left',
      'March in place',
      'Turn left 90 degrees',
      'Go home',
      'Walk forward 15 cm',
      'Repeat twice, turn right a quarter turn then wave',
    ),
    group(
      'Routes and conditions',
      'Stand between blue and green',
      'If red is closer than blue, wave, otherwise march',
      'Visit yellow and green',
      'Visit every marker',
      'Salute at each marker',
      'Stand 10 cm from blue',
    ),
    paths(),
    walkingRoutes,
    walkingQuestions,
  ],
  quad: [
    group(
      'Paths and navigation',
      'Walk a square with 10 cm sides, then bow',
      'Trace a triangle clockwise',
      'Walk to the nearest marker',
      'Stand between blue and green',
      'Patrol red and green',
      'Walk to the leftmost marker',
      'Visit all four markers',
      'Bow at every marker from nearest to farthest',
      'Visit red, green and blue in that order',
      'Walk to blue avoiding red',
      'Go home',
    ),
    paths(),
    paws,
    group(
      'Steps and turns',
      'Take a bow',
      'Step to the left',
      'Turn around and walk forward',
      'March in place',
      'Walk forward 20 cm',
      'Back up 10 cm',
      'After turning left, take three steps forward',
    ),
    group(
      'Distance and conditions',
      'Stand 15 cm from red',
      'Follow blue from 15 cm away for 10 seconds',
      'Is blue within 30 cm?',
      'If red is ahead of you, stretch, otherwise bow',
      'If you see red, bow twice',
    ),
    walkingRoutes,
    walkingQuestions,
  ],
  spot: [
    group(
      'Inspection and navigation',
      'Inspect the nearest marker, then offer your right paw',
      'Inspect red from 40 cm away',
      'Stand 60 cm from green',
      'Follow red from 80 cm away for 12 seconds',
      'Face the nearest marker',
      'Circle the red marker',
      'Go to the farthest marker',
      'Walk to the leftmost marker',
      'Visit every marker',
      'Wave at every marker',
      'If you see blue, sit, otherwise bow',
    ),
    paths(true),
    paws,
    group(
      'Steps and turns',
      'Trot forward 1 m',
      'Bow twice',
      'Turn left, then sidestep right',
      'March in place',
      'Return home',
    ),
    walkingRoutes,
    walkingQuestions,
  ],
  arms: [
    group(
      'Arrange cubes',
      'Swap the red and blue cubes, then park both arms',
      'Line up green, blue and red',
      'Arrange red, blue and green in a diagonal line',
      'Make a triangle with the cubes',
      'Move green next to red',
      'Place red to the left of blue',
      'Make a tower, then unstack the cubes',
      'Stack red on green on blue',
      'Sort all three cubes',
      'Stack blue on red',
      'Stack green on blue',
      'Make a tower of blocks',
    ),
    group(
      'Measured moves and two-hand lifts',
      'Lift the two outer cubes together for two seconds',
      'Move green forward 12 cm, then shift it 10 cm to the right',
      'Place red 12 cm to the left of blue',
      'Put green halfway between blue and the purple pad',
      'Pick up red and place it between orange and yellow',
    ),
    group(
      'Pick and place',
      'Move green to purple',
      'Put the red cube on the nearest free pad',
      'Pick up blue and place it on an empty pad',
      'Pick up red, then put it on orange',
      'Pick up the blue cube',
      'Open both grippers',
      'Move the nearest cube to orange',
      'Pick up the leftmost block',
      'Pick up green, then put it to the right of red',
    ),
    group(
      'Gestures',
      'Point at red, green and blue',
      'Raise both arms',
      'Wave both hands',
      'Point at the purple pad',
      'Park the arms',
      'Salute with your left arm',
    ),
    group(
      'Ask about the table',
      'Where is the red cube?',
      'Which pads are empty?',
      'What are you holding?',
      'Is blue to the right of red?',
      'How far apart are red and green?',
      'What is on the orange pad?',
    ),
  ],
}

export function commandGroups(robot: keyof typeof groups, servos: 4 | 6 = 4) {
  if (robot === 'quad' && servos === 6)
    return [
      group(
        'Head and tail',
        'Wag your tail',
        'Shake your head',
        'Take a bow, then wag your tail',
        'Walk forward 25 cm while wagging your tail',
      ),
      ...groups.quad,
    ]
  return groups[robot]
}

const commands = (robot: keyof typeof groups) => groups[robot].flatMap((section) => section.commands)
export const examples = {
  biped: commands('biped'),
  quad: commands('quad'),
  spot: commands('spot'),
  arms: commands('arms'),
}

export const suggestions = {
  biped: ['March four steps, then salute', 'Raise both arms for two seconds', 'Which marker is closest?'],
  quad: ['Tap all four paws', 'Follow blue from 15 cm away for 10 seconds', 'What’s on your left?'],
  spot: ['Stretch', 'Inspect red from 40 cm away', 'Which is closer, blue or green?'],
  arms: ['Line up green, blue and red', 'Make a triangle with the cubes', 'Which pads are empty?'],
}
export const labels: Record<Skill, string> = {
  go: 'Approach',
  face: 'Face target',
  orbit: 'Circle',
  between: 'Move to midpoint',
  patrol: 'Patrol',
  home: 'Return home',
  forward: 'Walk forward',
  back: 'Reverse',
  left: 'Turn left',
  right: 'Turn right',
  spin: 'Spin',
  slideLeft: 'Sidestep left',
  slideRight: 'Sidestep right',
  wave: 'Wave',
  dance: 'Dance',
  march: 'March',
  tap: 'Tap foot',
  tiptoe: 'Tiptoe',
  bow: 'Bow',
  sit: 'Sit',
  stand: 'Stand',
  shake: 'Offer paw',
  pushup: 'Push-up',
  look: 'Look around',
  pick: 'Pick up',
  place: 'Place',
  transfer: 'Transfer',
  stack: 'Stack',
  sort: 'Sort cubes',
  open: 'Open grippers',
  close: 'Close grippers',
  stop: 'Stop',
  wait: 'Wait',
  unknown: 'Unrecognized command',
  locate: 'Locate target',
  describe: 'Describe scene',
  route: 'Visit all markers',
  tower: 'Build a tower',
  salute: 'Salute',
}
export const demos = [
  { robot: 'biped', prompt: 'Walk to red, then wave both hands.' },
  { robot: 'quad', prompt: 'Turn right 45 degrees, walk forward 20 cm, then bow.' },
  { robot: 'spot', prompt: 'Trot to the nearest marker, then give me a paw.' },
  { robot: 'arms', prompt: 'Sort all three cubes.' },
] as const
