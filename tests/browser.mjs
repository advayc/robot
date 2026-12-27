// Exercise the built app, including its dedicated model worker, with network access restricted to localhost.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
import { AxeBuilder } from '@axe-core/playwright'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const channel =
  process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
const browser = await chromium.launch({
  channel,
  executablePath: process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1240, height: 800 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
    acceptDownloads: true,
  })
  const page = await context.newPage()
  const audit = async (label) => {
    const audit = await new AxeBuilder({ page }).analyze()
    assert.deepEqual(
      audit.violations.map((v) => [
        v.id,
        v.nodes.map((n) => n.target.join(',')),
        v.nodes[0].failureSummary.slice(0, 160),
      ]),
      [],
      label,
    )
  }
  page.setDefaultTimeout(45000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (![new URL(url).origin, 'null'].includes(u.origin) && !['blob:', 'data:'].includes(u.protocol)) {
      errors.push(u.href)
      return r.abort()
    }
    return r.continue()
  })
  const attr = (selector, name) => page.locator(selector).getAttribute(name)
  const state = async (expected) =>
    page.waitForFunction(
      (expected) => document.querySelector('#status').dataset.state === expected,
      expected,
    )
  const click = (selector) => page.locator(selector).click()
  const kind = async (k) => {
    await click('[data-robot="' + k + '"]')
    await state('ready')
    await page.waitForFunction(
      (k) => document.querySelector('[data-robot="' + k + '"]').getAttribute('aria-pressed') === 'true',
      k,
    )
  }
  const run = async (command, expected = 'done') => {
    if (command) await page.fill('#prompt', command)
    await click('#run')
    await page.waitForFunction(
      () => ['done', 'error', 'stopped'].includes(document.querySelector('#status').dataset.state),
      undefined,
      { timeout: 120000 },
    )
    assert.equal(
      await attr('#status', 'data-state'),
      expected,
      command + ' · ' + (await page.textContent('#problem')),
    )
  }
  const clear = async () => {
    await click('#reset')
    await state('ready')
  }
  const number = async (id) => parseFloat(await page.textContent('#' + id))
  const theme = async (name) => {
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, name)
    assert.equal(
      await attr('#theme', 'aria-label'),
      name === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
    )
    assert.equal(await attr('meta[name=theme-color]', 'content'), name === 'dark' ? '#12171d' : '#fdfdfc')
  }
  const auditThemes = async (name) => {
    for (const mode of ['light', 'dark']) {
      if ((await attr('html', 'data-theme')) !== mode) await click('#theme')
      await theme(mode)
      await audit(name + ' ' + mode)
    }
  }
  await page.goto(url)
  await state('ready')
  await theme('light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await theme('dark')
  await click('#theme')
  await theme('light')
  await page.reload()
  await state('ready')
  await theme('light')
  await click('#theme')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  await state('ready')
  await theme('dark')
  await auditThemes('Commands')
  await click('[data-panel=guide]')
  await auditThemes('Guide')
  await click('#guide .back')
  const starter = await page.inputValue('#prompt')
  await run('Which is nearer, red or blue?')
  assert.match(await page.textContent('#answer'), /red marker is nearer/)
  assert.equal(await number('time'), 0)
  await clear()
  await page.fill('#prompt', starter)
  await page.selectOption('#speed', '4')
  await click('#run')
  await state('running')
  await click('#pause')
  await state('paused')
  await page.waitForTimeout(200)
  const frozen = await number('time')
  await click('#theme')
  await theme('light')
  assert.equal(await attr('#status', 'data-state'), 'paused')
  await page.waitForTimeout(240)
  assert.equal(await number('time'), frozen)
  await click('#pause')
  await click('#theme')
  await theme('dark')
  await state('done')
  assert.ok(Math.abs((await number('coord-a')) - 0.278 * 0.46) < 0.032)
  assert.ok(Math.abs((await number('coord-b')) - 0.183 * 0.46) < 0.032)
  console.log('Biped landed, paused and resumed')
  await clear()
  await page.fill('#prompt', 'Turn left then walk forward 20 cm')
  await page.press('#prompt', 'Enter')
  await state('running')
  await click('#stop')
  await state('stopped')
  await clear()
  await run('go to purple', 'error')
  assert.match(await page.textContent('#problem'), /purple/)
  await page.fill('#prompt', 'walk to red')
  await state('ready')
  assert.equal(await page.locator('#problem').isVisible(), false)
  await run('fly to the moon', 'error')
  await click('#clear')
  await state('ready')
  assert.equal(await page.textContent('#problem'), '')
  assert.equal(await page.isDisabled('#run'), true)
  await run('do not go to red', 'error')
  await clear()
  await click('#map')
  assert.equal(await attr('[data-view=top]', 'aria-pressed'), 'true')
  // The overhead perspective spans 2 tan(FOV/2) * altitude metres vertically.
  const box = await page.locator('#scene').boundingBox()
  const scale = box.height / (2 * Math.tan((27 * Math.PI) / 360) * 4.65)
  const point = (x, y) => [box.x + box.width / 2 + x * scale, box.y + box.height / 2 - y * scale]
  await page.fill('#prompt', 'go to the red marker')
  await page.selectOption('#speed', '1')
  await click('#run')
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#time').innerText) > 0.15)
  await page.mouse.move(...point(0.278, 0.183))
  await page.mouse.down()
  await page.mouse.move(...point(0.69, -0.13), { steps: 5 })
  await page.mouse.up()
  await page.selectOption('#speed', '4')
  await state('done')
  const xy = [await number('coord-a'), await number('coord-b')]
  assert.ok(Math.hypot(xy[0] - 0.69 * 0.46, xy[1] + 0.13 * 0.46) < 0.035, 'Dragged goal missed at ' + xy)
  console.log('Replanned after moving the target mid-route', xy)
  await clear()
  await click('#shuffle')
  await run('walk to the nearest marker')
  await click('button[data-panel=inspect]')
  await auditThemes('Inspect')
  const [log] = await Promise.all([page.waitForEvent('download'), click('#save-run')])
  const demo = JSON.parse(await readFile(await log.path(), 'utf8'))
  assert.equal(demo.format, 'robot-demonstration-1')
  assert.ok(demo.samples.length > 5 && demo.decisions.length > 1)
  assert.equal(Buffer.from(demo.images[0], 'base64').length, 96 * 96 * 3)
  assert.equal(await page.locator('.joint').count(), 7)
  await page.locator('.joint').nth(2).click()
  assert.equal(await page.locator('.joint').nth(2).getAttribute('aria-pressed'), 'true')
  await click('#inspect .back')
  await click('#grid')
  await click('#trail')
  assert.equal(await attr('#grid', 'aria-pressed'), 'false')
  await click('#full')
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('#rail').isVisible())
  await click('#train')
  await auditThemes('Teach')
  await page.locator('#file').setInputFiles({
    name: 'wrong.onnx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('invalid'),
  })
  await page.waitForFunction(() =>
    document.querySelector('#file-result').textContent.includes('unchanged'),
  )
  assert.equal(await page.locator('#revert').isVisible(), false)
  await page.fill('#cue', 'start the welcome ceremony')
  await page.fill('#routine', 'face green then wave both hands')
  await click('#learn')
  await page.waitForSelector('.saved-run')
  const [download] = await Promise.all([page.waitForEvent('download'), click('#export')])
  const text = await readFile(await download.path(), 'utf8')
  assert.equal(JSON.parse(text).robot, 'biped')
  await page.reload()
  await state('ready')
  await page.selectOption('#speed', '4')
  await run('start the welcome ceremony')
  assert.match(await page.textContent('#activity'), /2 actions/)
  await click('#train')
  await click('.saved-row .icon')
  await page.waitForSelector('.saved-run', { state: 'detached' })
  await page.fill('#cue', 'welcome to court')
  await page.selectOption('#action', 'motion')
  const before = await number('time')
  await page.fill('#pose-angle', '-107')
  await click('#pose-add')
  await auditThemes('Pose editor')
  await click('#pose-preview')
  await page.waitForFunction(() =>
    document.querySelector('#pose-notice').textContent.includes('complete'),
  )
  assert.equal(await number('time'), before)
  await click('#learn')
  await page.waitForSelector('.saved-run')
  const [motionFile] = await Promise.all([page.waitForEvent('download'), click('#export')])
  const motion = JSON.parse(await readFile(await motionFile.path(), 'utf8'))
  assert.equal(motion.motion.joints.length, 7)
  assert.equal(motion.motion.poses.length, 1)
  await click('.saved-run')
  await state('done')
  assert.ok((await number('time')) > before + 1.6)
  await click('#train')
  await click('.saved-row .icon')
  await page.waitForSelector('.saved-run', { state: 'detached' })
  await page.locator('#file').setInputFiles('examples/teaching.jsonl')
  await page.waitForFunction(() => document.querySelector('#file-result').innerText.includes('imported'))
  assert.equal(await page.locator('.saved-run').count(), 3)
  await page.locator('#file').setInputFiles('public/model/policy.onnx')
  await page.waitForSelector('#revert')
  await click('#revert')
  await page.waitForSelector('#revert', { state: 'hidden' })
  await click('#teach .back')
  console.log('Browser training persisted, JSONL exported and imported, ONNX replaced and restored')
  await kind('quad')
  await run()
  await click('#variant')
  await state('ready')
  assert.match(await page.textContent('#variant'), /6 servos/)
  await click('button[data-panel=inspect]')
  assert.equal(await page.locator('.joint').count(), 6)
  await click('#inspect .back')
  await run('turn right 45 degrees, then walk 15 cm')
  await kind('spot')
  await click('[data-view=follow]')
  await run('trot to green then give me a paw')
  await run('sit then stand')
  console.log('Both kit configurations and Spot completed their commands')
  await kind('arms')
  await click('[data-view=follow]')
  assert.equal(await page.locator('#viewer .caption').evaluate((el) => getComputedStyle(el).opacity), '0')
  await click('[data-view=orbit]')
  assert.equal(await page.locator('#viewer .caption').evaluate((el) => getComputedStyle(el).opacity), '1')
  await run()
  assert.match(await page.textContent('#activity'), /2 actions/)
  await clear()
  await run('sort all three cubes')
  await clear()
  await run('pack my order')
  await clear()
  await run('move red to purple then move green to purple', 'error')
  assert.match(await page.textContent('#problem'), /occupied/)
  console.log('Two-arm sorting, stacking, saved routine and occupied-goal guard passed')
  await page.setViewportSize({ width: 390, height: 844 })
  await kind('biped')
  await auditThemes('Phone')
  for (const width of [320, 801, 920, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.ok(await page.evaluate(() => document.querySelector('#bar').scrollWidth <= innerWidth))
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await click('#more')
  await page.locator('#library .example').nth(1).click()
  await state('done')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.setViewportSize({ width: 1280, height: 720 })
  await clear()
  await click('#tour')
  await page.waitForFunction(
    () =>
      document.querySelector('#status').dataset.state === 'error' ||
      (document.querySelector('#name').textContent === 'Twin arms' &&
        document.querySelector('#status').dataset.state === 'done' &&
        document.querySelector('#film-status').hidden),
    undefined,
    { timeout: 210000 },
  )
  assert.equal(await attr('#status', 'data-state'), 'done', await page.textContent('#problem'))
  assert.deepEqual(errors, [])
  console.log('Mobile example, live four-robot demonstration and local-only requests passed')
} finally {
  await browser.close()
  server.httpServer.closeAllConnections()
  await new Promise((r) => server.httpServer.close(r))
}
