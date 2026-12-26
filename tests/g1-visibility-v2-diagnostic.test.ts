import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import {
  loadGrounder,
  conservativeLearnedReading,
} from '../src/embodiments/learned-g1/learned-marker-grounder'
import { loadVisibilityGate, VISIBILITY_V2_SHA256 } from '../src/embodiments/learned-g1/visibility-gate'
import {
  readGroundingFrame,
  cameraPreviewPixels,
  acceptGroundingInstruction,
  type GroundingMode,
  type MarkerChallenge,
} from '../src/embodiments/learned-g1/diagnostic-grounding'
import { readMarkers } from '../src/embodiments/learned-g1/marker-sensor'
import { parseInstruction, type MarkerColor } from '../src/embodiments/learned-g1/language'
const root = new URL('../', import.meta.url),
  p = (s: string) => new URL(s, root)
const artifact = () => readFileSync(p('public/policies/visual-grounder/visibility-gate-v2.json'))
const locator = () =>
  loadGrounder(readFileSync(p('public/policies/visual-grounder/marker-grounder.json')))
const pose = { x: 0, y: 0, yaw: 0, linearSpeed: 0 }
const colors = ['red', 'green', 'blue'] as const
const fixture = () =>
  JSON.parse(
    gunzipSync(readFileSync(p('reports/visual-grounder-v2/heldout-fixtures.json.gz'))).toString(),
  ) as {
    rgbSha256: string
    rows: {
      index: number
      rgb: string
      truth: Record<MarkerColor, 'visible' | 'absent' | 'uncertain'>
      labels: { color: MarkerColor; full: boolean; trueCenterWorldLocal: [number, number] }[]
    }[]
  }
const rgba = (rgb: Buffer) => {
  const v = new Uint8Array(128 * 128 * 4)
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    v[j] = rgb[i]
    v[j + 1] = rgb[i + 1]
    v[j + 2] = rgb[i + 2]
    v[j + 3] = 255
  }
  return v
}
test('V2 public artifact is byte-identical to frozen research artifact, invalid files fail closed', async () => {
  const bytes = artifact()
  assert.deepEqual(bytes, readFileSync(p('reports/visual-grounder-v2/visibility-gate-frozen.json')))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), VISIBILITY_V2_SHA256)
  const gate = await loadVisibilityGate(bytes)
  assert.equal(gate.artifact.threshold, 0.5)
  bytes[32] ^= 1
  await assert.rejects(() => loadVisibilityGate(bytes), /artifact digest/)
  const f = rgba(Buffer.from(fixture().rows[0].rgb, 'base64')),
    l = await locator()
  assert.throws(() => readGroundingFrame(f, 'visibility-v2', l), /V2 visibility gate unavailable/)
  assert.throws(
    () => readGroundingFrame(f, 'visibility-v2', undefined, gate),
    /Learned RGB grounder unavailable/,
  )
  assert.deepEqual(readGroundingFrame(f, 'baseline'), readMarkers(f))
})
test(' actual heldout native RGB replay through shared live-UI pixel pipeline reproduces V2 metrics and removes all three prior false proposals', async () => {
  const f = fixture(),
    l = await locator(),
    v = await loadVisibilityGate(artifact()),
    hash = createHash('sha256'),
    metrics = { correct: 0, abstained: 0, unsafeVisible: 0, unsafeAbsent: 0, visibleCorrect: 0 },
    removed = []
  for (const row of f.rows) {
    const rgb = Buffer.from(row.rgb, 'base64')
    hash.update(rgb)
    const original = rgba(rgb),
      preview = cameraPreviewPixels(original)
    // The same conversion is used by Canvas display. Reverse it from the
    // actual rendered frame without rereading or access to labels in inference.
    const displayedRgba = Uint8Array.from(cameraPreviewPixels(Uint8Array.from(preview)))
    assert.deepEqual(displayedRgba, original)
    const baseline = readGroundingFrame(displayedRgba, 'baseline'),
      v1 = readGroundingFrame(displayedRgba, 'learned', l),
      v2 = readGroundingFrame(displayedRgba, 'visibility-v2', l, v)
    assert.deepEqual(baseline, readMarkers(original))
    assert.deepEqual(v1, conservativeLearnedReading(l.read(original), baseline))
    assert.deepEqual(v2, v.apply(v1, v.proposals(original, v1)))
    for (const color of colors) {
      const m = v2.markers.find((x) => x.color === color),
        truth = row.truth[color],
        pred = v2.uncertain.includes(color) ? 'uncertain' : m ? 'visible' : 'absent',
        lab = row.labels.find((x) => x.color === color && x.full),
        err =
          m && lab
            ? Math.hypot(m.forward - lab.trueCenterWorldLocal[0], m.left - lab.trueCenterWorldLocal[1])
            : Infinity
      if (pred === truth && (pred !== 'visible' || err <= 0.18)) {
        metrics.correct++
        if (pred === 'visible') metrics.visibleCorrect++
      } else if (pred === 'uncertain') metrics.abstained++
      else if (pred === 'visible') metrics.unsafeVisible++
      else metrics.unsafeAbsent++
      const old = v1.markers.find((x) => x.color === color)
      if (old && !m) {
        assert.ok(v2.uncertain.includes(color))
        if (
          [5, 35, 147].includes(row.index) &&
          ((row.index === 5 && color === 'green') ||
            (row.index === 35 && color === 'blue') ||
            (row.index === 147 && color === 'red'))
        )
          removed.push([row.index, color])
      }
      if (m) {
        assert.deepEqual(m, old)
      }
    }
  }
  assert.equal(hash.digest('hex'), f.rgbSha256)
  assert.deepEqual(metrics, {
    correct: 395,
    abstained: 181,
    unsafeVisible: 0,
    unsafeAbsent: 0,
    visibleCorrect: 271,
  })
  assert.deepEqual(removed, [
    [5, 'green'],
    [35, 'blue'],
    [147, 'red'],
  ])
})
test('actual application preflight blocks all learned and nonplain motion/plans before observation or runner creation; baseline remains unchanged', async () => {
  const l = await locator(),
    v = await loadVisibilityGate(artifact()),
    f = rgba(Buffer.from(fixture().rows[0].rgb, 'base64'))
  const modes: GroundingMode[] = ['baseline', 'learned', 'visibility-v2'],
    challenges: MarkerChallenge[] = ['plain', 'dim', 'clutter']
  for (const mode of modes)
    for (const challenge of challenges) {
      if (mode === 'baseline' && challenge === 'plain') continue
      for (const text of [
        'walk toward red',
        'stand',
        'walk forward for 2 seconds',
        'if red is visible, walk forward, otherwise stand',
        'walk forward then strafe left',
      ]) {
        let reads = 0
        const observation = () => {
          reads++
          return readGroundingFrame(f, mode, l, v)
        }
        assert.throws(
          () =>
            acceptGroundingInstruction(parseInstruction(text), mode, challenge, observation, pose, 18),
          /read-only/,
        )
        assert.equal(reads, 0, 'motion guard precedes any observation or runner')
      }
      const observe = () => readGroundingFrame(f, mode, l, v)
      assert.equal(
        acceptGroundingInstruction(
          parseInstruction('what can you see'),
          mode,
          challenge,
          observe,
          pose,
          18,
        ).kind,
        'answer',
      )
      assert.equal(
        acceptGroundingInstruction(
          parseInstruction('stop'),
          mode,
          challenge,
          () => {
            throw Error('stop does not require vision')
          },
          pose,
          18,
        ).kind,
        'stop',
      )
    }
  assert.equal(
    acceptGroundingInstruction(
      parseInstruction('walk forward for 1 second'),
      'baseline',
      'plain',
      () => readGroundingFrame(f, 'baseline'),
      pose,
      18,
    ).kind,
    'run',
  )
  const red = { color: 'red' as const, forward: 1, left: 0, range: 1, area: 54 }
  assert.equal(
    acceptGroundingInstruction(
      parseInstruction('if red is visible, walk forward, otherwise stand'),
      'baseline',
      'plain',
      () => ({ markers: [red], uncertain: [] }),
      pose,
      18,
    ).kind,
    'run',
  )
})
