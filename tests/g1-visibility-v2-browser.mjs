import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'
import {
  loadGrounder,
  conservativeLearnedReading,
} from '../src/embodiments/learned-g1/learned-marker-grounder.ts'
import { loadVisibilityGate } from '../src/embodiments/learned-g1/visibility-gate.ts'
import { readMarkers } from '../src/embodiments/learned-g1/marker-sensor.ts'
const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = [],
  observations = []
try {
  const context = await browser.newContext({
    viewport: { width: 1050, height: 850 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return r.continue()
    errors.push(u.href)
    return r.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(180000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const state = async (s) => {
    await page.waitForFunction(
      (s) => [s, 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      s,
    )
    assert.equal(
      await page.locator('#learned-status').getAttribute('data-state'),
      s,
      await page.locator('#learned-error').textContent(),
    )
  }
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
  const gate = await loadVisibilityGate(
    readFileSync(new URL('../public/policies/visual-grounder/visibility-gate-v2.json', import.meta.url)),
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
      v2 = gate.apply(combined, gate.proposals(rgb, combined)),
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
  await page.locator('#learned-grounder').selectOption('visibility-v2')
  const axe = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    axe.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await page.locator('#learned-grounder').isVisible())
  }
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      {
        observations,
        diagnosticMotionBlocked: true,
        v2AbstentionOnly: true,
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
} finally {
  await browser.close()
  await server.close()
}
