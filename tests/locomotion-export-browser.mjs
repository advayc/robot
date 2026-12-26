// Browser replay of a real exported policy. Run with ROBOT_LOCOMOTION_EXPORT pointing to the two-file pair stem.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const stem = process.env.ROBOT_LOCOMOTION_EXPORT
if (!stem)
  throw new Error('Set ROBOT_LOCOMOTION_EXPORT to the absolute policy/manifest path without extension.')
const manifest = JSON.parse(await readFile(stem + '.json', 'utf8'))
assert.equal(
  manifest.validation.qualified,
  true,
  'this test is for qualified exports, not synthetic trial fixtures',
)
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-webgpu'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 800 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(90000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text())
  })
  const state = (expected) =>
    page.waitForFunction((s) => document.querySelector('#status').dataset.state === s, expected)
  await page.goto(server.resolvedUrls.local[0])
  await state('ready')
  if (manifest.robot !== 'biped') {
    await page
      .locator('[data-robot="' + (manifest.robot.startsWith('quad') ? 'quad' : manifest.robot) + '"]')
      .click()
    await state('ready')
    if (manifest.robot === 'quad') {
      await page.locator('#variant').click()
      await state('ready')
      assert.match(await page.locator('#variant').textContent(), /6 servos/)
    }
  }
  await page.locator('[data-panel=teach]').first().click()
  await page.locator('#locomotion-files').setInputFiles([stem + '.json', stem + '.onnx'])
  await page.waitForFunction(() => !document.querySelector('#locomotion-import').disabled)
  console.log(
    await page.locator('#locomotion-result').textContent(),
    await page.locator('#locomotion-model').textContent(),
  )
  assert.match(await page.locator('#locomotion-model').textContent(), /qualified:/)
  await page.locator('#locomotion-enable').check()
  await page.locator('#teach .back').click()
  const command = process.env.ROBOT_LOCOMOTION_COMMAND || 'Walk forward 20 cm, then stand'
  await page.fill('#prompt', command)
  await page.selectOption('#speed', '4')
  await page.locator('#run').click()
  await page.waitForFunction(() =>
    document.querySelector('#activity').textContent.includes('Imported controller'),
  )
  let complete = false
  for (let i = 0; i < 60; i++) {
    const snapshot = await page.evaluate(() => ({
      state: document.querySelector('#status').dataset.state,
      time: document.querySelector('#time').textContent,
      activity: document.querySelector('#activity').textContent,
    }))
    if (i % 5 === 0) console.log('Progress', JSON.stringify(snapshot))
    if (['done', 'error', 'stopped'].includes(snapshot.state)) {
      complete = true
      break
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  assert.ok(complete, 'controller exceeded the wall-clock replay budget')
  const actual = {
    robot: manifest.robot,
    command,
    state: await page.locator('#status').getAttribute('data-state'),
    x: parseFloat(await page.locator('#coord-a').textContent()),
    y: parseFloat(await page.locator('#coord-b').textContent()),
    heading: parseFloat(await page.locator('#coord-c').textContent()),
    time: parseFloat(await page.locator('#time').textContent()),
    problem: await page.locator('#problem').textContent(),
  }
  console.log('Actual ONNX browser telemetry', JSON.stringify(actual))
  assert.equal(actual.state, 'done', actual.problem)
  if (process.env.ROBOT_LOCOMOTION_CHECK === 'turn') {
    assert.ok(actual.heading > 36 && actual.heading < 54, 'left turn of 45 degrees')
    assert.ok(Math.hypot(actual.x, actual.y) < 0.12, 'turn translation')
  } else {
    assert.ok(actual.x > 0.14 && actual.x < 0.26, 'forward displacement')
    assert.ok(Math.abs(actual.y) < 0.07, 'lateral deviation')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
