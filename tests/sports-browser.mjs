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
      await page.goto(server.resolvedUrls.local[0].slice(0, -1) + path)
      const badminton = path.endsWith('badminton-return')
      const court = page.locator(badminton ? '#bd-canvas' : '#court')
      await page.waitForSelector((badminton ? '#bd-status' : '#match-state') + '[data-state="ready"]')
      const nav = page.locator('nav[aria-label="Choose sport"]')
      assert.deepEqual(
        await nav.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href'))),
        routes,
      )
      assert.equal(await nav.locator('[aria-current]').getAttribute('href'), path)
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
      await choose('Orbit')
      await choose('Overhead')
      const { x, y, width, height } = await court.boundingBox()
      await page.mouse.move(x + width / 2, y + height / 2)
      await page.mouse.down()
      await page.mouse.move(x + width / 2 + 100, y + height / 2 + 60, { steps: 4 })
      await page.mouse.up()
      assert.equal(await court.getAttribute('data-camera'), 'orbit')
      await choose('Follow')
      await page.locator(badminton ? '#bd-start' : '#play').click()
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
      await choose('Court')
      await capture('action')
      if (await page.locator('#main[data-sport]').count()) {
        const time = await court.getAttribute('data-time')
        await page.locator('#replay').click()
        await page.waitForFunction(() => Number(document.getElementById('court').dataset.replay) > 0.05)
        assert.equal(await court.getAttribute('data-time'), time)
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
        await page.locator('#play').click()
        assert.equal(await court.getAttribute('data-replay'), null)
        await page.locator('#new-game').click()
        assert.equal(Number(await court.getAttribute('data-time')), 0)
      }
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 820 })
        await choose('Overhead')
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
