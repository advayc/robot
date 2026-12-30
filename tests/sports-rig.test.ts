import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Euler, Group, Mesh, Quaternion, Vector3 as V } from 'three'
import { Athlete } from '../src/arena/half-court/rig'
import { HalfCourt } from '../src/arena/half-court/game'
import { loadG1Visual } from '../src/arena/humanoid/gym'
import { MatchAthlete } from '../src/arena/match/athlete'
import { poseStriker } from '../src/arena/table-tennis/court'
import { Match } from '../src/arena/table-tennis/match'
import { PointPlayback } from '../src/arena/table-tennis/playback'
import { closeGrip } from '../src/arena/table-tennis/singles'

const { renderedBodies } = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
  renderedBodies: string[]
}
const parts = new Map(renderedBodies.map((name) => [name, new Group().add(new Group())]))
const model = readFileSync('public/embodiments/g1.xml', 'utf8')
const offsets = new Map(
  Array.from(
    model.matchAll(/<body name="([^"]+)" pos="([^"]+)"/g),
    ([, name, xyz]) => [name, new V().fromArray(xyz.split(' ').map(Number))] as const,
  ),
)

function athlete() {
  // Only drawing the uniform requires a canvas.
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const context: object = new Proxy({}, { get: () => () => context })
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { createElement: () => ({ getContext: () => context }) },
    })
    return new MatchAthlete(parts, 0, 1)
  } finally {
    if (before) Object.defineProperty(globalThis, 'document', before)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

const joints = [
  'shoulder_pitch',
  'shoulder_roll',
  'shoulder_yaw',
  'elbow',
  'wrist_roll',
  'wrist_pitch',
  'wrist_yaw',
]
function audit(rig: MatchAthlete | Athlete, previous: Map<Group, Quaternion>, limit: number) {
  for (const side of ['left', 'right']) {
    let parent = rig.links.get('torso_link')!
    for (const joint of joints) {
      const name = side + '_' + joint + '_link'
      const child = rig.links.get(name)!
      const expected = offsets
        .get(name)!
        .clone()
        .multiply(parent.scale)
        .applyQuaternion(parent.quaternion)
        .add(parent.position)
      assert.ok(child.position.distanceTo(expected) < 0.000003, name + ' pivot separated')
      if (joint === 'elbow') {
        const axis = (link: Group) => new V(0, 1, 0).applyQuaternion(link.quaternion)
        assert.ok(axis(child).distanceTo(axis(parent)) < 1e-8, 'elbow bearing tilted')
      }
      const world = rig.group.quaternion.clone().multiply(child.quaternion)
      const last = previous.get(child)
      if (last) assert.ok(last.angleTo(world) < limit, name + ' flipped by ' + last.angleTo(world))
      previous.set(child, world)
      parent = child
    }
  }
}

test('G1 links follow a folded guard, a lateral reach and a vertical reach on a turning torso', () => {
  const rig = athlete()
  const previous = new Map<Group, Quaternion>()
  const p = { team: 0 as const, pos: new V(), crouch: 0.22, yaw: 0, torsoYaw: 0, roll: 0, lean: 0 }
  rig.pose(p, 0)
  const torso = rig.links.get('torso_link')!
  const sockets = ['right', 'left'].map((side) =>
    rig.links
      .get(side + '_shoulder_roll_link')!
      .position.clone()
      .sub(torso.position),
  )
  for (let frame = 0; frame <= 360; frame++) {
    const t = (frame * Math.PI) / 180
    p.torsoYaw = t
    p.roll = 0.7 * Math.sin(t)
    p.lean = 0.35 * Math.sin(2 * t)
    const spine = new Quaternion().setFromEuler(new Euler(p.roll, p.lean, t, 'ZXY'))
    const swing = 0.5 * t + Math.PI / 4
    const hand = (side: number) =>
      new V(Math.cos(t), side * Math.sin(t) * Math.sin(swing), Math.sin(t) * Math.cos(swing))
        .setLength(0.396 - 0.28 * Math.cos(t))
        .add(sockets[side < 0 ? 0 : 1])
        .applyQuaternion(spine)
        .add(torso.position)
    const leftHand = hand(1),
      rightHand = hand(-1)
    rig.pose({ ...p, leftHand, rightHand }, frame / 60)
    audit(rig, previous, 0.36)
    assert.ok(rig.palm('right').distanceTo(rightHand) < 1e-6)
    assert.ok(rig.palm('left').distanceTo(leftHand) < 1e-6)
  }
})

test('a new point takes the new elbow guide on the first frame', () => {
  const rig = athlete()
  const p = { team: 0 as const, pos: new V(), crouch: 0, yaw: 0 }
  rig.pose({ ...p, rightHand: new V(0.45, -0.2, 1.48), rightElbow: new V(0.1, -0.5, 1.48) }, 2)
  rig.pose(
    { ...p, pos: new V(8, 0, 0), rightHand: new V(8.45, -0.2, 1.48), rightElbow: new V(8.1, -0.2, 1.19) },
    2 + 1 / 60,
  )
  const elbow = rig.links.get('right_elbow_link')!.position
  assert.ok(Math.abs(elbow.y + 0.2) < 0.02 && elbow.z < 1.32)
})

test('a table tennis serve and rally keep the interpolated handle inside the closed fingers', () => {
  const match = new Match(1, 5)
  const playback = new PointPlayback()
  const rigs = [athlete(), athlete()]
  const previous = new Map<Group, Quaternion>()
  const first = match.rally
  for (let frame = 0; frame < 420 && !first.ref.result; frame++) {
    for (let tick = 0; tick < 8 && !first.ref.result; tick++) {
      playback.remember(first)
      first.step()
    }
    const pose = playback.sample(first, 0.5)
    for (const [index, p] of pose.players.entries()) {
      const rig = rigs[index]
      poseStriker(rig, p, pose.time)
      audit(rig, previous, 0.72)
      const hand = rig.links.get('right_wrist_yaw_link')!
      const grip = new V(0.099, 0.031, 0)
        .multiply(hand.scale)
        .applyQuaternion(hand.quaternion)
        .add(hand.position)
      assert.ok(grip.distanceTo(p.paddle.clone().addScaledVector(p.axis, -0.15)) < 1e-6)
      assert.ok(hand.quaternion.angleTo(p.wrist) < 1e-6)
    }
  }
  assert.ok(first.ref.hits > 1)
})

test('basketball arm speed limits preserve the common elbow axis on the catch and release', () => {
  const game = new HalfCourt(711)
  const rig = new Athlete(parts)
  const previous = new Map<Group, Quaternion>()
  const shooter = game.shooter
  while (game.clock < 5) {
    game.step()
    game.step()
    rig.pose(shooter, game.clock)
    audit(rig, previous, 0.72)
  }
})

test('the official thumb, index and middle finger meshes wrap the paddle at full scale', async () => {
  const manifest = JSON.parse(readFileSync('public/embodiments/g1-hands.json', 'utf8'))
  const hands = await loadG1Visual(readFileSync('public/embodiments/g1-hands.glb'), manifest, 'g1-hands')
  const links = new Map<string, Group>()
  closeGrip(links, hands)
  const palm = links.get('right_wrist_yaw_link')!
  palm.updateMatrixWorld()
  const point = new V()
  let contacts = 0
  palm.traverse((mesh) => {
    if (!(mesh instanceof Mesh) || !/hand_(thumb_[12]|index_[01]|middle_[01])_link/.test(mesh.name))
      return
    // Nested quantization transforms must not shrink each successive digit.
    assert.ok(mesh.getWorldScale(point).distanceTo(mesh.scale) < 1e-8)
    const vertices = mesh.geometry.attributes.position
    let radius = Infinity
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld)
      radius = Math.min(radius, 1.48 * Math.hypot(point.x - 0.099, point.y - 0.031))
    }
    assert.ok(Math.abs(radius - 0.021) < 0.0001, mesh.name + ' missed or pierced the handle')
    contacts++
  })
  assert.equal(contacts, 6)
})
