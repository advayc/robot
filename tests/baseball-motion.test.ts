import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Group, Quaternion, Vector3 as V } from 'three'
import { batter, pitcher } from '../src/arena/baseball/motion'
import { MatchAthlete } from '../src/arena/match/athlete'

test('the pitch leaves the palm on the flight tangent and the sweet spot crosses the plate on an upswing', () => {
  const release = pitcher(0).ball
  assert.ok(release.distanceTo(new V(-16.95, -0.3, 1.8)) < 0.005)
  for (const dt of [1 / 120, 1e-5]) {
    const velocity = release.clone().sub(pitcher(-dt).ball).divideScalar(dt)
    assert.ok(velocity.distanceTo(new V(31, 0.55, 0.71)) < 0.2)
  }

  function sweetSpot(t: number) {
    const { knob, tip } = batter(t)
    return knob.lerp(tip, 0.705 / 0.86)
  }
  const { knob, tip } = batter(0)
  assert.ok(tip.sub(knob).distanceTo(new V(0, 0.86, 0)) < 1e-9)
  assert.ok(sweetSpot(0).distanceTo(new V(-0.12, 0, 0.92)) < 1e-9)
  const velocity = sweetSpot(1e-5).sub(sweetSpot(-1e-5)).divideScalar(2e-5)
  assert.ok(velocity.x < -23 && velocity.x > -32 && Math.abs(velocity.z - 3) < 0.2)
})

function athlete() {
  const { renderedBodies } = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
    renderedBodies: string[]
  }
  const parts = new Map(renderedBodies.map((name) => [name, new Group().add(new Group())]))
  // Only the uniform texture needs a canvas. Exercise the real G1 limb solver.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const context: object = new Proxy({}, { get: () => () => context })
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { createElement: () => ({ getContext: () => context }) },
    })
    return new MatchAthlete(parts, 0, 1)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

test('both G1 athletes plant, turn hips before shoulders and keep their grips through the follow-through', () => {
  const rig = athlete()
  for (const motion of [pitcher, batter]) {
    const elbows = new Map<string, Quaternion>()
    const plant = motion(-0.15).pose.leftFoot!
    let peakHip = 0,
      hipTime = 0,
      peakChest = 0,
      chestTime = 0
    let previous = motion(-1.6).pose
    for (let i = -384; i <= 240; ++i) {
      const t = i / 240
      const frame = motion(t)
      const p = frame.pose
      rig.pose(p, t + 1.6)
      for (const side of ['left', 'right'] as const) {
        const ankle = rig.links.get(side + '_ankle_roll_link')!
        const sole = new V(0.031, 0, -0.0355)
          .multiply(ankle.scale)
          .applyQuaternion(ankle.quaternion)
          .add(ankle.position)
        assert.ok(sole.distanceTo(p[`${side}Foot`]!) < 1e-6, 'unreachable foot at ' + t)
        const toe = new V(0.164, 0, 0).applyQuaternion(ankle.quaternion).add(sole)
        assert.ok(Math.min(sole.z, toe.z) > -1e-6, 'boot below ground at ' + t)
        if (side === 'left' && t >= -0.15) assert.ok(sole.distanceTo(plant) < 1e-6)
        const elbow = rig.links.get(side + '_elbow_link')!.quaternion
        const last = elbows.get(side)
        if (last) assert.ok(last.angleTo(elbow) < 0.35, 'elbow flipped at ' + t)
        elbows.set(side, elbow.clone())
        assert.ok(rig.palm(side).distanceTo(p[`${side}Hand`]!) < 1e-6, 'unreachable palm at ' + t)
      }
      if ('ball' in frame && t <= 0) {
        const wrist = rig.links.get('right_wrist_yaw_link')!
        const grip = new V(0, 0.046, 0).applyQuaternion(wrist.quaternion).add(rig.palm('right'))
        assert.ok(grip.distanceTo(frame.ball) < 1e-6)
      }
      if ('tip' in frame) {
        const axis = frame.tip.clone().sub(frame.knob)
        assert.ok(Math.abs(axis.length() - 0.86) < 1e-9)
        const grip = (along: number) => frame.knob.clone().addScaledVector(axis, along / 0.86)
        assert.ok(rig.palm('left').distanceTo(grip(0.09)) < 1e-6)
        assert.ok(rig.palm('right').distanceTo(grip(0.2)) < 1e-6)
      }
      if (p.yaw - previous.yaw > peakHip) {
        peakHip = p.yaw - previous.yaw
        hipTime = t
      }
      if (p.torsoYaw! - previous.torsoYaw! > peakChest) {
        peakChest = p.torsoYaw! - previous.torsoYaw!
        chestTime = t
      }
      previous = p
    }
    assert.ok(hipTime > -0.15 && hipTime + 0.025 < chestTime && chestTime < 0)
  }
})
