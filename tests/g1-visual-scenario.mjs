import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { withOfflinePage } from './offline-page.mjs'
import {
  loadGrounder,
  conservativeLearnedReading,
} from '../src/embodiments/learned-g1/learned-marker-grounder.ts'
import { readMarkers } from '../src/embodiments/learned-g1/marker-sensor.ts'
import { assertAccessible, assertMobile, waitForLearnedState } from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 1050, height: 850 },
  reducedMotion: 'reduce',
  colorScheme: 'light',
  checkConsole: true,
  timeout: 180000,
}

export async function runVisualScenario(gate) {
  await withOfflinePage(options, async ({ page, url, errors }) => {
    const observations = []
    const state = (expected) => waitForLearnedState(page, expected)
    const time = async () => parseFloat(await page.locator('#learned-time').textContent())
    const distance = async () => parseFloat(await page.locator('#learned-distance').textContent())
    const feedback = () => page.locator('#learned-language-feedback').textContent()
    const sensor = () => page.locator('#learned-scene-reading').textContent()
    const submit = async (text) => {
      await page.locator('#learned-language-input').fill(text)
      await page.locator('#learned-language-run').click()
    }
    const model = await loadGrounder(
      readFileSync(new URL('../public/policies/visual-grounder/marker-grounder.json', import.meta.url)),
    )
    // Replay inference on the *displayed* fresh real browser sensor image,
    // independently of hidden scene meshes or JS model internals. Flip only
    // camera coordinates back to the native bottom-up sensor buffer.
    const sample = async (label, mode) => {
      const bytes = Uint8Array.from(
        await page
          .locator('#learned-sensor-preview')
          .evaluate((canvas) => Array.from(canvas.getContext('2d').getImageData(0, 0, 128, 128).data)),
      )
      const rgb = new Uint8Array(bytes.length)
      for (let y = 0; y < 128; y++) rgb.set(bytes.subarray(y * 512, (y + 1) * 512), (127 - y) * 512)
      const baseline = readMarkers(rgb),
        learned = model.read(rgb),
        combined = conservativeLearnedReading(learned, baseline),
        v2 = gate?.apply(combined, gate.proposals(rgb, combined)),
        reading = mode === 'visibility-v2' ? v2 : mode === 'learned' ? combined : baseline
      const labels = reading.markers.map((m) => m.color + ' ' + m.range.toFixed(2) + ' m')
      if (reading.uncertain.length) labels.push('uncertain ' + reading.uncertain.join(', '))
      assert.equal(await sensor(), labels.join(' · ') || 'No marker detected')
      const row = {
        label,
        sha256: createHash('sha256').update(rgb).digest('hex'),
        baseline,
        learned,
        combined,
        v2,
        display: await sensor(),
      }
      observations.push(row)
      return row
    }
    const reject = async (text) => {
      await submit(text)
      assert.match(await feedback(), /read-only/)
      assert.equal(await time(), 0)
      assert.equal(await distance(), 0)
      await state('ready')
    }
    await page.goto(url + 'g1-locomotion')
    await state('ready')
    assert.equal(await page.locator('#learned-grounder').inputValue(), 'baseline')
    assert.match(
      await page.locator('#learned-model-status').textContent(),
      /ready.*diagnostic queries only/,
    )
    if (gate)
      assert.match(await page.locator('#learned-model-status').textContent(), /V2 visibility veto ready/)
    const plain = await sample('baseline plain', 'baseline')
    assert.equal(plain.baseline.markers.length, 3)
    await page.locator('#learned-grounder').selectOption('learned')
    const learnedPlain = await sample('learned plain', 'learned')
    assert.equal(learnedPlain.sha256, plain.sha256)
    await reject('walk toward red')
    await reject('if red is visible, walk forward, otherwise stand')
    await reject('walk forward for 1 second')
    await submit('what can you see')
    assert.match(await feedback(), /^Diagnostic RGB reading only:/)
    assert.equal(await time(), 0)
    await page.locator('#learned-marker-challenge').selectOption('dim')
    const dim = await sample('learned dim', 'learned')
    assert.notEqual(dim.sha256, plain.sha256)
    await reject('if red is visible, walk forward, otherwise stand')
    await page.locator('#learned-cover-red').check()
    const covered = await sample('learned dim covered', 'learned')
    assert.notEqual(covered.sha256, dim.sha256)
    assert.ok(
      !covered.combined.markers.some((m) => m.color === 'red'),
      'Fully covered red not confirmed in browser',
    )
    await page.locator('#learned-cover-red').uncheck()
    await page.locator('#learned-marker-challenge').selectOption('clutter')
    const clutter = await sample('learned clutter', 'learned')
    assert.notEqual(clutter.sha256, dim.sha256)
    await reject('walk toward red')
    if (gate) {
      await page.locator('#learned-grounder').selectOption('visibility-v2')
      const v2clutter = await sample('V2 clutter', 'visibility-v2')
      assert.equal(v2clutter.sha256, clutter.sha256)
      assert.ok(v2clutter.v2.uncertain.includes('red'))
      assert.ok(!v2clutter.v2.markers.some((m) => m.color === 'red'))
      await reject('walk toward red')
      await reject('if red is visible, walk forward, otherwise stand')
      await reject('walk forward for 1 second')
      await submit('what can you see')
      assert.match(await feedback(), /^Diagnostic RGB reading only:/)
      assert.equal(await time(), 0)
      await page.locator('#learned-marker-challenge').selectOption('dim')
      const v2dim = await sample('V2 dim', 'visibility-v2')
      assert.equal(v2dim.sha256, dim.sha256)
      await page.locator('#learned-cover-red').check()
      const v2cover = await sample('V2 dim covered', 'visibility-v2')
      assert.equal(v2cover.sha256, covered.sha256)
      assert.ok(!v2cover.v2.markers.some((m) => m.color === 'red'))
      await page.locator('#learned-cover-red').uncheck()
      await page.locator('#learned-marker-challenge').selectOption('plain')
      const v2plain = await sample('V2 plain', 'visibility-v2')
      assert.equal(v2plain.sha256, plain.sha256)
      assert.ok(v2plain.v2.markers.length > 0, 'at least one nominal target confirmed')
      await reject('stand')
      for (const row of [v2clutter, v2dim, v2cover, v2plain])
        for (const m of row.v2.markers)
          assert.deepEqual(
            m,
            row.combined.markers.find((x) => x.color === m.color),
          )
      await page.locator('#learned-marker-challenge').selectOption('clutter')
    }
    if (process.env.G1_RGB_SCREENSHOT)
      await page.locator('.learned-language').screenshot({ path: process.env.G1_RGB_SCREENSHOT })
    await page.locator('#learned-grounder').selectOption('baseline')
    await sample('baseline clutter', 'baseline')
    await reject('walk forward for 1 second')
    await page.locator('#learned-marker-challenge').selectOption('plain')
    await sample('baseline plain restored', 'baseline')
    await submit('if red is visible, walk forward for 1 second, otherwise stand')
    await state('running')
    await state('done')
    assert.match(await feedback(), /Plan complete/)
    assert.ok((await distance()) > 0.15, 'Prior baseline actual conditional locomotion preserved')
    const movement = { time: await time(), distance: await distance(), feedback: await feedback() }
    await page.locator('#learned-reset').click()
    await state('ready')
    await page.locator('#learned-grounder').selectOption(gate ? 'visibility-v2' : 'learned')
    await assertAccessible(page)
    await assertMobile(page, page.locator('#learned-grounder'))
    assert.deepEqual(errors, [])
    console.log(
      JSON.stringify(
        {
          observations,
          diagnosticMotionBlocked: true,
          v2AbstentionOnly: gate ? true : undefined,
          confirmedCoveredRed: false,
          existingPlainBaselinePhysicalConditional: movement,
          mobileWidths: [390, 320],
          axe: 0,
          errors,
        },
        null,
        2,
      ),
    )
  })
}
