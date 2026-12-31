import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rasterizeMarkers, type Marker } from '../src/model/flat-camera'
import { cubeColors, halfSpan, layout, palette, SIZE, type Crop } from '../src/model/types'
import type { Robot } from '../src/sim/physics'
import { image } from './harness'

// Original full-frame sampling, independent of the clipped row and column bounds.
function reference(robot: Robot, markers: Marker[], crop?: Crop) {
  const frame = new Uint8Array(SIZE * SIZE * 4).fill(218)
  const span = halfSpan[robot] * (crop?.scale ?? 1)
  for (const p of markers) {
    const rgb = Buffer.from(palette[p.color].slice(1), 'hex')
    const block = robot === 'arms' && cubeColors.includes(p.color)
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const dx = ((x + 0.5) / 48 - 1) * span + (crop?.x ?? 0) - p.x
        const dy = ((y + 0.5) / 48 - 1) * span + (crop?.y ?? 0) - p.y
        if (
          block
            ? Math.max(Math.abs(dx), Math.abs(dy)) < 0.0225
            : Math.hypot(dx, dy) < (robot === 'arms' ? 0.052 : 0.09 * halfSpan[robot])
        )
          frame.set(rgb, 4 * (y * SIZE + x))
      }
  }
  return frame
}

test('flat camera preserves every byte through clipping, overlap, zoom and frame reuse', () => {
  const frame = new Uint8Array(SIZE * SIZE * 4)
  for (const robot of ['biped', 'quad', 'spot', 'arms'] as const) {
    const s = halfSpan[robot]
    const markers = layout(robot)
    markers.push(
      { color: 'red', x: -s, y: s },
      { color: 'green', x: -0.97 * s, y: 0.98 * s },
      { color: 'blue', x: 1.01 * s, y: -s },
      { color: 'purple', x: 2 * s, y: 0 },
    )
    const zoom = { x: -s, y: s, scale: robot === 'arms' ? 0.23 : 0.14 }
    for (const crop of [undefined, zoom]) {
      rasterizeMarkers(frame, robot, markers, crop)
      assert.deepEqual(frame, reference(robot, markers, crop), robot)
    }
  }
  rasterizeMarkers(frame, 'biped', [])
  assert.deepEqual(frame, reference('biped', []))
})

test('a pixel center exactly on a pad or cube edge stays outside', () => {
  const origin = -((48.5 / 48 - 1) * halfSpan.arms)
  const crop = { x: origin, y: origin, scale: 1 }
  const markers: Marker[] = [
    { color: 'yellow', x: -0.052, y: 0 },
    { color: 'red', x: 0.0225, y: 0 },
  ]
  const frame = rasterizeMarkers(new Uint8Array(SIZE * SIZE * 4), 'arms', markers, crop)
  assert.deepEqual(frame, reference('arms', markers, crop))
})

test('the harness draws cubes over pads by height, preserving color order for ties', () => {
  const world = {
    kind: 'arms' as const,
    body: (name: string) => ({
      x: name === 'red' ? -0.025 : name === 'blue' ? 0.015 : 0,
      y: 0,
      z: name === 'red' ? 2 : 1,
    }),
  }
  const pads: Marker[] = [{ color: 'orange', x: 0, y: 0 }]
  const expected = reference('arms', [
    ...pads,
    { color: 'green', x: 0, y: 0 },
    { color: 'blue', x: 0.015, y: 0 },
    { color: 'red', x: -0.025, y: 0 },
  ])
  assert.deepEqual(image(world, pads), expected)
})
