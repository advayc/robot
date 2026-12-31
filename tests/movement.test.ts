import assert from 'node:assert/strict'
import { test } from 'node:test'
import specs from '../src/model/joints.json'
import { fitMovement } from '../src/model/movement'

test('repeated fits keep the same bounded trajectory across four- and six-servo kits', () => {
  const fit = ({ joints, neutral }: typeof specs.quad4) => {
    const poses = [
      { seconds: 0.35, targets: [-0.85, 0.85, -0.4, 0.24, -0.62, 0.62].slice(0, joints.length) },
      { seconds: 2.5, targets: [0.85, -0.85, -0.4, 0.1, 0, 0].slice(0, joints.length) },
    ]
    const { channels, trajectory, seconds } = fitMovement({ joints, neutral, poses })
    assert.equal(channels, joints.length)
    assert.equal(seconds, 3.7)
    assert.equal(trajectory.length, 129 * channels)
    const frame = (k: number) => trajectory.slice(k * channels, (k + 1) * channels)
    assert.deepEqual(frame(10), new Float32Array(poses[0].targets))
    // Midpoint of the original uncached fit, including the extra neck and tail channels.
    const midpoint = [0.63957453, -0.63957453, -0.3999632, 0.11731352, -0.076714896, 0.076714896]
    assert.deepEqual(frame(64), new Float32Array(midpoint.slice(0, channels)))
    return trajectory
  }
  const four = fit(specs.quad4)
  const six = fit(specs.quad6)
  const legs = six.filter((_, i) => i % 6 < 4)
  assert.deepEqual(four, legs)
  four.fill(NaN)
  assert.deepEqual(fit(specs.quad4), legs)
})
