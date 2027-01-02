import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const routes = [
  '/arena',
  '/arena/badminton-return',
  '/arena/table-tennis',
  '/arena/volleyball',
  '/arena/dodgeball',
  '/arena/penalties',
  '/arena/baseball',
]
const server = await preview()
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  for (const path of routes) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 820 },
      reducedMotion: 'reduce',
    })
    page.on('pageerror', (e) => {
      errors.push(String(e))
      console.error(e)
    })
    let meshesLoaded = false
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url())
      if (r.url().endsWith('/runtime/court-meshes.json') && r.ok()) meshesLoaded = true
    })
    page.on('console', (m) => {
      if (m.text().startsWith('Using full-detail G1 meshes')) errors.push(path + ' ' + m.text())
    })
    page.setDefaultTimeout(45000)
    try {
      const badminton = path.endsWith('badminton-return')
      if (path === '/arena') {
        // Interrupt the first read and its single automatic retry.
        await page.route('**/embodiments/g1.glb', (route) => route.abort('connectionreset'), { times: 2 })
      }
      if (badminton) {
        // Select badminton even when basketball's module never arrives.
        await page.route('**/runtime/arena.js', (r) => r.abort(), { times: 1 })
        await page.route('**/runtime/side-on-badminton.js', (r) => r.abort(), { times: 1 })
        await page.route('**/rally.xml', (r) => r.fulfill({ body: '<html>stale copy</html>' }), {
          times: 1,
        })
        await page.route('**/g1-hands.glb', (r) => r.abort('connectionreset'), { times: 1 })
      }
      const origin = new URL(server.resolvedUrls.local[0]).origin
      await page.goto(origin + (badminton ? '/arena' : path))
      if (badminton) {
        await page.selectOption('#sport', path)
        await page.waitForURL(origin + path)
        // The delayed link is in the export and survives a missing JS module.
        const wait = page.locator('.court-wait')
        assert.ok(await wait.isHidden())
        await wait.evaluate((el) => el.getAnimations().forEach((animation) => animation.finish()))
        await page.getByRole('link', { name: 'Reload sport' }).click()
      }
      if (path === '/arena') {
        const retry = page.getByRole('button', { name: 'Reload sport' })
        await retry.waitFor()
        assert.ok(await page.locator('#run').isDisabled())
        assert.ok(await page.locator('#sport').isEnabled())
        await retry.click()
      }
      const baseball = path.endsWith('baseball')
      const court = page.locator(badminton ? '#bd-canvas' : '#court')
      await page.waitForSelector((badminton ? '#bd-status' : '#match-state') + '[data-state="ready"]')
      assert.ok(await page.locator('.court-wait').isHidden())
      const nav = page.getByRole('combobox', { name: 'Choose sport' })
      assert.deepEqual(
        await nav.locator('option').evaluateAll((options) => options.map((o) => o.value)),
        routes,
      )
      assert.equal(await nav.inputValue(), path)
      assert.ok(await page.locator('.body-switcher a[aria-current="location"]').isVisible())
      const prompt = page.locator('#prompt')
      const say = async (instruction) => {
        await prompt.fill(instruction)
        await prompt.press('Enter')
      }
      const example = await prompt.inputValue()
      await say('Do not ' + example)
      assert.ok(await page.locator('#problem').isVisible())
      assert.equal(
        await page.locator(badminton ? '#bd-status' : '#match-state').getAttribute('data-state'),
        'ready',
      )
      await prompt.fill(example)
      assert.ok(await page.locator('#problem').isHidden())
      const checkLayout = async () => {
        assert.ok(
          await page.locator('#sport, .pitch-controls select').evaluateAll((controls) =>
            controls.every((el) => {
              const box = el.getBoundingClientRect()
              const bounds = el.parentElement.getBoundingClientRect()
              return box.width > 0 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1
            }),
          ),
          path + ' clipped sport links or pitch settings at ' + page.viewportSize().width,
        )
      }
      await checkLayout()
      const bar = page.locator('.gym-camera:visible')
      const choose = async (name) => {
        const button = bar.getByRole('button', { name, exact: true })
        await button.click()
        assert.equal(await button.getAttribute('aria-pressed'), 'true')
        assert.equal(await bar.locator('[aria-pressed="true"]').count(), 1)
        assert.equal(await court.getAttribute('data-camera'), name.toLowerCase())
      }
      const capture = async (key) => {
        if (process.env.SPORTS_SHOTS)
          await page.screenshot({
            path: process.env.SPORTS_SHOTS + '/' + path.split('/').pop() + '-' + key + '.png',
          })
      }
      await capture('court')
      const pitch = page.getByRole('combobox', { name: 'Pitch type' })
      const swing = page.getByRole('combobox', { name: 'Swing timing' })
      const scores = page.locator('#blue-score, #coral-score')
      assert.equal(await page.locator('#pitch-type, #swing-timing').count(), baseball ? 2 : 0)
      if (baseball) {
        assert.equal(await court.getAttribute('data-players'), '2')
        assert.deepEqual(await scores.allTextContents(), ['0', '0'])
        assert.match(
          await page.locator('#pitch-help').innerText(),
          /Blue pitches.*Coral bats.*next pitch/,
        )
        assert.equal(await pitch.inputValue(), 'auto')
        assert.equal(await swing.inputValue(), 'auto')
        await pitch.selectOption('changeup')
        await swing.selectOption('on-time')
        await page.getByRole('checkbox', { name: 'Ball trail' }).check()
        assert.match(await page.locator('#play-readout').innerText(), /Pitch 1.*Changeup/)
        await choose('Pitcher')
        await choose('Hitter')
        await choose('Wide')
      } else {
        await choose('Orbit')
        await choose('Overhead')
        const { x, y, width, height } = await court.boundingBox()
        await page.mouse.move(x + width / 2, y + height / 2)
        await page.mouse.down()
        await page.mouse.move(x + width / 2 + 100, y + height / 2 + 60, { steps: 4 })
        await page.mouse.up()
        assert.equal(await court.getAttribute('data-camera'), 'orbit')
      }
      await choose('Follow')
      await page.locator(badminton ? '#bd-start' : '#play').click()
      if (baseball) {
        await page.waitForFunction(() => Number(document.getElementById('court').dataset.time) > 0)
        await pitch.selectOption('fastball')
        await swing.selectOption('late')
        assert.match(await page.locator('#play-readout').innerText(), /Pitch 1.*Changeup/)
        await page
          .locator('#play-readout')
          .filter({ hasText: /Pitch 2.*Fastball/ })
          .waitFor()
        const [blue, coral] = await scores.allTextContents()
        assert.equal(Number(blue) + Number(coral), 1)
        assert.equal(await swing.inputValue(), 'late')
      }
      if (badminton)
        await page.waitForFunction(() => parseFloat(document.getElementById('bd-time').textContent) > 0.3)
      else await page.waitForFunction(() => Number(document.getElementById('court').dataset.time) > 1.45)
      if (path.endsWith('penalties')) {
        await page.locator('#attempts [data-goal]').first().waitFor()
        assert.equal(await page.locator('#attempts span').count(), 10)
      }
      await page.locator(badminton ? '#bd-pause' : '#play').click()
      assert.ok(meshesLoaded, path + ' missed the court mesh index')
      await capture('follow')
      await choose(baseball ? 'Wide' : 'Court')
      await capture('action')
      if (await page.locator('#replay').count()) {
        const time = await court.getAttribute('data-time')
        const liveScores = await scores.allTextContents()
        await say('Replay the last play')
        assert.equal(await page.locator('#answer').innerText(), 'Replaying at half speed.')
        await page.waitForFunction(() => Number(document.getElementById('court').dataset.replay) > 0.05)
        assert.equal(await court.getAttribute('data-time'), time)
        assert.deepEqual(await scores.allTextContents(), liveScores)
        const frames = await court.evaluate(async (canvas) => {
          const times = []
          for (let i = 0; i < 8; i++) {
            await new Promise(requestAnimationFrame)
            times.push(Number(canvas.dataset.displayTime))
          }
          return times
        })
        assert.ok(
          frames.every((v, i) => i === 0 || v > frames[i - 1]),
          path + ' repeated a replay frame ' + frames,
        )
        await say('pause')
        assert.equal(await page.locator('#answer').innerText(), 'Replay ended.')
        assert.equal(await court.getAttribute('data-replay'), null)
        await page.locator('#new-game').click()
        assert.equal(Number(await court.getAttribute('data-time')), 0)
        if (baseball) assert.deepEqual(await scores.allTextContents(), ['0', '0'])
      }
      await say('Reset')
      assert.equal(await page.locator('#answer').innerText(), 'Reset.')
      await say(example)
      assert.ok(await page.locator('#problem').isHidden(), await page.locator('#problem').textContent())
      assert.ok(await page.locator('#answer').isVisible())
      if (path === '/arena') assert.equal(await page.locator('#play-call').inputValue(), 'Drive & kick')
      if (badminton) assert.equal(await page.locator('#bd-mode').inputValue(), 'smash')
      if (baseball) {
        assert.equal(await pitch.inputValue(), 'fastball')
        assert.equal(await swing.inputValue(), 'on-time')
      }
      const status = page.locator(badminton ? '#bd-status' : '#match-state')
      assert.match(await status.getAttribute('data-state'), /^(playing|running|finished)$/)
      if (baseball) {
        await scores.filter({ hasText: /^3$/ }).waitFor()
        await page.locator('#play').click()
        assert.equal(await status.getAttribute('data-state'), 'paused')
        await say('Swing early')
        assert.match(await page.locator('#problem').innerText(), /Start a new game/)
        assert.equal(await swing.inputValue(), 'on-time')
        await say('Resume')
        await page.locator('#match-state[data-state="finished"]').waitFor()
      }
      await say('Reset')
      await say('Slow it down')
      assert.ok(await page.locator(badminton ? '#bd-slow' : '#slow').isChecked())
      await say('Normal speed')
      assert.ok(!(await page.locator(badminton ? '#bd-slow' : '#slow').isChecked()))
      await page.locator('#clear').click()
      assert.ok(await page.locator('#run').isDisabled())
      assert.equal(await prompt.inputValue(), '')
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 820 })
        await choose(baseball ? 'Wide' : 'Overhead')
        await checkLayout()
        await capture('mobile' + width)
        assert.ok(
          await page.locator('.gym-view:visible').evaluate((view) => {
            const stage = view.getBoundingClientRect()
            return [...view.querySelectorAll('.gym-score > div,.teams,canvas,.gym-camera button')].every(
              (item) => {
                const r = item.getBoundingClientRect()
                return !r.width || (r.left >= stage.left - 1 && r.right <= stage.right + 1)
              },
            )
          }),
          path + ' clipped controls or scoreboard at ' + width,
        )
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          path + ' at ' + width,
        )
      }
      console.log('Passed', path)
    } catch (error) {
      errors.push(path + ' ' + error)
      console.error(
        path,
        String(error),
        await page
          .locator('body')
          .innerText()
          .then((t) => t.slice(0, 450)),
      )
    } finally {
      await page.close()
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
