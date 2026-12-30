import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Group } from 'three'
import { HalfCourt } from '../src/arena/half-court/game'
import { CourtMotion, CourtPlayback } from '../src/arena/half-court/playback'
import { Athlete } from '../src/arena/half-court/rig'

const { renderedBodies } = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
  renderedBodies: string[]
}
// The mesh traversal order can differ from the manifest.
const parts = new Map(renderedBodies.toReversed().map((name) => [name, new Group()]))
const athletes = (game: HalfCourt) => game.players.map(() => new Athlete(parts))

function display(ticksPerFrame: number) {
  const game = new HalfCourt(711)
  const motion = new CourtMotion(game, renderedBodies)
  const playback = new CourtPlayback()
  const models = athletes(game)
  return () => {
    for (let i = 0; i < ticksPerFrame; i++) {
      if (i === ticksPerFrame - 1) playback.remember(game)
      motion.step()
    }
    const pose = playback.sample(game, 0.37)
    motion.apply(pose, models)
    return models
  }
}

test('60 and 120 Hz displays agree on every ankle at shared times over 30 seconds', () => {
  const render60 = display(2)
  const render120 = display(1)
  const world = (rig: Athlete, name: string) =>
    rig.links.get(name)!.position.clone().applyQuaternion(rig.group.quaternion).add(rig.group.position)
  let peak = 0
  for (let frame = 0; frame < 30 * 60; frame++) {
    render120()
    const a = render120()
    const b = render60()
    for (const [i, player] of a.entries())
      for (const name of ['left_ankle_roll_link', 'right_ankle_roll_link'])
        peak = Math.max(peak, world(player, name).distanceTo(world(b[i], name)))
  }
  assert.ok(peak < 1e-9, 'peak ankle drift in metres ' + peak)
})

test('half-speed replay interpolates solved ticks and leaves live joint history intact', () => {
  const live = new HalfCourt(711)
  const replay = new HalfCourt(711)
  live.next = replay.next = 'Drive & kick'
  const motion = new CourtMotion(live, renderedBodies)
  const review = new CourtPlayback()
  const models = athletes(live)
  const reference = athletes(replay)
  const solve = () => {
    for (const p of replay.players) reference[p.id].pose(p, replay.clock, replay.ball.pos)
  }
  solve()
  let start = 0
  let release = 0
  while (live.clock < 6) {
    if (live.canRelease && live.meter > 0.14 && !release) {
      release = live.clock
      live.releaseShot()
    }
    motion.step()
    if (live.phase === 'swing' && !start) start = live.clock
  }
  assert.ok(start && release)
  motion.discardBefore(start)
  motion.apply(live, models)
  const score = [...live.score]
  const clock = live.clock
  const advance = () => {
    if (replay.clock === release) replay.releaseShot()
    replay.step()
    solve()
  }
  while (replay.clock < start) advance()
  const joint = (rigs: Athlete[]) => rigs[live.shooter.id].links.get('right_wrist_yaw_link')!
  const wrist = joint(reference)
  const shown = joint(models)
  while (replay.clock < release + 0.5) {
    const from = wrist.position.clone()
    const rotation = wrist.quaternion.clone()
    review.remember(replay)
    advance()
    for (const fraction of [0, 0.5]) {
      const pose = review.sample(replay, fraction)
      motion.apply(pose, models)
      assert.ok(shown.position.distanceTo(from.clone().lerp(wrist.position, fraction)) < 1e-6)
      assert.ok(shown.quaternion.angleTo(rotation.clone().slerp(wrist.quaternion, fraction)) < 1e-6)
      assert.deepEqual(models[pose.handler.id].group.position, pose.handler.pos)
    }
  }
  assert.equal(live.clock, clock)
  assert.deepEqual(live.score, score)
  motion.step()
  motion.step()
  while (replay.clock < live.clock) advance()
  motion.apply(live, models)
  assert.equal(live.clock, replay.clock)
  assert.deepEqual(live.ball.pos, replay.ball.pos)
  for (const [i, rig] of reference.entries()) {
    for (const [name, link] of rig.links) {
      const actual = models[i].links.get(name)!
      assert.ok(actual.position.distanceTo(link.position) < 1e-6, name)
      assert.ok(actual.quaternion.angleTo(link.quaternion) < 1e-6, name)
    }
  }
})

test('help defenders run upright and open their hips to clear the ball', () => {
  const game = new HalfCourt(711)
  const motion = new CourtMotion(game, renderedBodies)
  const models = athletes(game)
  const last = new Map<number, number>()
  let samples = 0
  let deep = 0
  let clearing = 0
  let backwards = 0
  while (game.clock < 55) {
    motion.step()
    motion.apply(game, models)
    for (const p of game.players) {
      const speed = p.velocity.length()
      if (game.phase === 'clear' && p !== game.handler && speed > 2.8) {
        const forward = Math.cos(p.yaw) * p.velocity.x + Math.sin(p.yaw) * p.velocity.y
        clearing++
        if (forward / speed < Math.cos(2.2)) backwards++
      }
      const links = models[p.id].links
      const height = links.get('pelvis')!.position.z
      const previous = last.get(p.id)
      last.delete(p.id)
      const distance = Math.hypot(p.pos.x - game.ball.pos.x, p.pos.y - game.ball.pos.y)
      if (
        p.guard < 0.9 ||
        distance < 2.4 ||
        speed < 2.5 ||
        p.jump ||
        p.landing ||
        p.bend ||
        p.contest ||
        p.reach ||
        p.closeout
      )
        continue
      last.set(p.id, height)
      if (previous !== undefined) assert.ok(Math.abs(height - previous) < 0.025, 'hip popped on a step')
      const flexion = (side: string) => {
        const joint = (name: string) => links.get(side + '_' + name + '_link')!.position
        const knee = joint('knee')
        return knee.clone().sub(joint('hip_roll')).angleTo(joint('ankle_roll').clone().sub(knee))
      }
      samples++
      if (Math.min(flexion('left'), flexion('right')) > Math.PI / 3) deep++
    }
  }
  assert.ok(samples > 1000 && deep / samples < 0.05, 'held a deep squat away from the ball')
  assert.ok(clearing > 1000 && backwards / clearing < 0.1, 'sprinted backwards through the clear')
})
