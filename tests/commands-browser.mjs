// Exercise the production workbench, including the model worker, real pixels
// and the same DOM pointer events a user sends while tracking a moving target.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview()
const browser = await chromium.launch({
  channel:
    process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined),
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 780 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const status = async (expected) => {
    await page.waitForFunction(
      (desired) => [desired, 'error'].includes(document.getElementById('status')?.dataset.state),
      expected,
      { timeout: 120000 },
    )
    assert.equal(
      await page.getAttribute('#status', 'data-state'),
      expected,
      await page.textContent('#problem'),
    )
  }
  const run = async (instruction, expected = 'done') => {
    await page.fill('#prompt', instruction)
    await page.press('#prompt', 'Enter')
    await status(expected)
  }
  const clickExample = async (name) => {
    await page.locator('#suggestions').getByRole('button', { name, exact: true }).click()
    await status('done')
  }
  const audit = async (name) => {
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    assert.deepEqual(
      violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      [],
      name,
    )
  }
  await page.goto(server.resolvedUrls.local[0] + '?robot=quad')
  await status('ready')
  await page.click('[data-panel=guide]')
  await page.locator('#quality').uncheck()
  await page.click('#guide .back')
  await page.selectOption('#speed', '4')
  const moves = page.locator('#moves-toggle')
  const move = (key) => page.locator('#moves [aria-keyshortcuts="' + key + '"]')
  await moves.click()
  await page.locator('#prompt').fill('a')
  await page.keyboard.press('w')
  assert.equal(await page.inputValue('#prompt'), 'aw')
  await status('ready')
  await moves.focus()
  await page.keyboard.press('w')
  await status('done')
  assert.equal(await page.inputValue('#prompt'), 'Walk forward 10 cm')
  await move('Q').click()
  await status('done')
  assert.equal(await page.inputValue('#prompt'), 'Turn left 45 degrees')
  await audit('Directional controls')
  await moves.click()
  await page.click('#reset')
  await page.click('#more')
  assert.match(await page.innerText('#library-title'), /Quadruped/)
  assert.ok(await page.locator('#command-search').evaluate((el) => el === document.activeElement))
  await audit('Command library')
  await page.fill('#command-search', 'wag')
  assert.match(await page.innerText('#command-count'), /No matches/)
  await page.click('#variant')
  await status('ready')
  await page.fill('#command-search', 'wag')
  assert.ok((await page.locator('#command-results button').count()) >= 2)
  await page.press('#command-search', 'Enter')
  await page.keyboard.press('Enter')
  await status('done')
  assert.equal(await page.inputValue('#prompt'), 'Wag your tail')
  await page.click('#more')
  await page.fill('#command-search', 'no such action')
  assert.match(await page.innerText('#command-count'), /No matches/)
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('#commands'))
  await page.click('#reset')
  await status('ready')
  await run('Is red in front of you?')
  assert.match(await page.innerText('#answer'), /^Yes.*red/)
  await run('What about blue?')
  assert.match(await page.innerText('#answer'), /^No.*blue.*front/)
  await run('Which is closer, red or blue?')
  assert.match(await page.textContent('#answer'), /red marker is nearer/)
  assert.equal(parseFloat(await page.textContent('#time')), 0)
  await clickExample('Face the other one')
  assert.ok(parseFloat(await page.textContent('#coord-c')) > 145)
  await run('Tap your rear left paw')
  await clickExample('Do that on the other side')
  await run('Can you howl for us?', 'error')
  await page.click('#reset')
  await status('ready')
  await run('Do that again', 'error')
  assert.equal(parseFloat(await page.textContent('#time')), 0)
  await run('Follow red from 15 cm away for 14 seconds', 'running')
  await page.waitForFunction(() => document.querySelector('#answer').textContent.includes('Drag'))
  await page.click('#pause')
  await status('paused')
  assert.ok(await page.isHidden('#examples'))
  const map = await page.locator('#sensor').boundingBox()
  const position = (x, y) => [map.x + ((x + 1) * map.width) / 2, map.y + ((1 - y) * map.height) / 2]
  await page.mouse.move(...position(0.53, 0.2))
  await page.mouse.down()
  await page.mouse.move(...position(0.52, -0.26), { steps: 9 })
  await page.mouse.up()
  assert.equal(await page.getAttribute('[data-view=orbit]', 'aria-pressed'), 'true')
  await page.click('#pause')
  await status('done')
  const x = parseFloat(await page.innerText('#coord-a'))
  const y = parseFloat(await page.innerText('#coord-b'))
  const gap = Math.hypot(x - 0.52 * 0.58, y + 0.26 * 0.58)
  assert.ok(Math.abs(gap - 0.15) < 0.035, 'Measured following distance ' + gap)
  assert.ok(y < -0.04, 'Robot followed the dragged marker across the floor')
  assert.match(await page.innerText('#answer'), /marker is now/)
  await page.click('#map')
  assert.equal(await page.getAttribute('[data-view=top]', 'aria-pressed'), 'true')
  await run('Watch red for 12 seconds', 'running')
  await page.waitForFunction(() => document.querySelector('#answer').textContent.includes('Watching'))
  await page.click('#stop')
  await status('stopped')
  assert.ok(await page.isHidden('#answer'))
  await run('Watch blue for 20 seconds', 'running')
  await page.click('#pause')
  await status('paused')
  await run('Please stop moving now!', 'stopped')
  assert.ok(await page.isVisible('#examples'))
  await page.click('[data-robot=arms]')
  await status('ready')
  assert.equal(new URL(page.url()).searchParams.get('robot'), 'arms')
  await run('Lift the two outer cubes together for two seconds', 'running')
  await page.waitForFunction(
    () =>
      document.querySelector('#activity')?.textContent.includes('Hold both cubes') ||
      document.querySelector('#phase')?.textContent.includes('Hold both cubes'),
  )
  await page.click('#stop')
  await status('stopped')
  assert.match(await page.innerText('#answer'), /blue and red cubes/)
  await page.click('#release-grips')
  await status('done')
  assert.ok(await page.isHidden('#release-grips'))
  await run('Lift the two outer cubes together for two seconds')
  await moves.click()
  assert.ok(await move('A').isDisabled())
  await move('Q').click()
  await status('done')
  assert.ok(await move('Q').isDisabled())
  await move('A').click()
  await status('done')
  assert.ok(await move('A').isDisabled())
  await run('Which cube is on the yellow pad?')
  assert.match(await page.innerText('#answer'), /red cube/)
  await moves.click()
  await page.click('#reset')
  await run('Move green forward 12 cm, then shift it 10 cm to the right')
  await page.click('#reset')
  await run('Make a triangle with the cubes')
  await run('Line up green, blue and red')
  await run('Which cube is on the yellow pad?')
  assert.match(await page.innerText('#answer'), /cube/)
  await run('Pick up blue')
  await clickExample('Place it on an empty pad')
  assert.match(await page.innerText('#answer'), /Placed the blue cube/)
  await page.click('[data-robot=quad]')
  await status('ready')
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [800, 760],
    [801, 640],
    [1024, 686],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Fit at ' + width,
    )
    const run = await page.locator('#run').boundingBox()
    assert.ok(run.y + run.height <= height, 'Run visible at ' + width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.click('#theme')
  await moves.click()
  await run('Balance on three legs with your rear right paw raised')
  await audit('Phone movement keys in dark mode')
  await moves.click()
  await page.click('#more')
  await page.fill('#command-search', 'tap rear')
  await audit('Phone command search in dark mode')
  await page.locator('#command-results button').first().click()
  await status('done')
  assert.ok(await page.isVisible('#commands'))
  await page.setViewportSize({ width: 320, height: 630 })
  await page.goto(server.resolvedUrls.local[0] + 'learn')
  await page.waitForSelector('#tokenizer .tokens')
  assert.match(await page.innerText('#tokenizer .clauses'), /go to blue marker/)
  assert.match(await page.innerText('#tokenizer .clauses'), /Step 2/)
  await page.fill('#instruction', 'If red is behind you, bow, otherwise sit')
  assert.deepEqual(await page.locator('#tokenizer strong').allTextContents(), ['If', 'Then', 'Otherwise'])
  await page.selectOption('#camera-robot', 'arms')
  await page.click('#load')
  await page.waitForFunction(() => document.querySelector('#out-task').textContent === 'stack', null, {
    timeout: 60000,
  })
  assert.match(await page.innerText('#out-target'), /red .* → green /)
  assert.ok(await page.isHidden('#vision .motors'))
  await page.fill('#command', 'stack green on red')
  await page.waitForFunction(() => document.querySelector('#out-target').textContent.startsWith('green '))
  assert.match(await page.innerText('#out-target'), /green .* → red /)
  await audit('Learn page with a live arm prediction')
  await page.getByRole('link', { name: 'Try the quadruped' }).click()
  await status('ready')
  assert.equal(await page.inputValue('#prompt'), 'Follow blue from 15 cm away, then bow')
  assert.equal(parseFloat(await page.innerText('#time')), 0)
  await page.click('[data-robot=biped]')
  await status('ready')
  assert.ok(!new URL(page.url()).searchParams.has('command'))
  await run('Walk diagonally left 15 cm, then shadowbox starting with your left hand')
  await page.click('[data-robot=spot]')
  await status('ready')
  await run('Trot a circle clockwise with a 50 cm radius')
  await page.goto(server.resolvedUrls.local[0] + 'research#simulator')
  const results = page.locator('#simulator .results')
  assert.match(await results.locator('p').innerText(), /112 of 120.+99/)
  assert.match(await results.locator('li').nth(1).innerText(), /28 \/ 30/)
  await results.locator('select').selectOption('1')
  assert.match(await results.locator('li').nth(1).innerText(), /21 \/ 30/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log(
    'Command search, six servos, context, moving target, tabletop, keyboard and responsive checks passed. Final gap',
    gap.toFixed(3),
    'm.',
  )
} finally {
  await browser.close()
  await server.close()
}
