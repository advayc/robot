// Verify the actual static Next.js routes and client boot without external network.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview()
const url = server.resolvedUrls.local[0]
const origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const ctx = await browser.newContext({
    viewport: { width: 1240, height: 850 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  await ctx.route('**/*', (route) => {
    const request = new URL(route.request().url())
    if (request.origin === origin || ['blob:', 'data:'].includes(request.protocol))
      return route.continue()
    errors.push('External request: ' + request.href)
    return route.abort()
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  page.on('request', (r) => {
    assert.ok(!new URL(r.url()).pathname.endsWith('.ts'), 'No uncompiled runtime source')
  })
  page.setDefaultTimeout(90000)

  for (const [path, title] of [
    ['', /Robot simulator/],
    ['about', /Robot.*plain-language/],
    ['learn', /How Robot works/],
    ['embodiments', /Embodiment lab/],
    ['arena', /Robot · Arena/],
    ['arena/basketball', /Robot · Arena \/ Shooting benchmark/],
    ['training', /Robot training lab/],
    ['arena/badminton', /Robot · Arena \/ Badminton/],
    ['flex', /Deformable physics lab/],
    ['humanoid-defense', /Humanoid volleyball defense/],
  ]) {
    const reply = await fetch(url + path)
    assert.equal(reply.status, 200, path)
    const html = await reply.text()
    assert.match(html, title)
    assert.match(html, /_next\/static\//, 'Next prerendered page')
    assert.match(html, /\/runtime\/[\w-]+\.css/)
  }
  assert.equal((await fetch(url + 'about/', { redirect: 'manual' })).status, 301)
  assert.equal((await fetch(url + 'scripts/serve.py')).status, 404)
  assert.equal((await fetch(url + 'model/')).status, 404)

  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'ready')
  await page.click('#theme')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.locator('#bar .brand').click()
  await page.waitForURL(origin + '/about')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.locator('.theme').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.locator('header a[href="./learn"]').click()
  await page.waitForURL(origin + '/learn')
  const diagrams = page.locator('img[src*="/diagrams/"]')
  assert.equal(await diagrams.count(), 3)
  // Existing diagrams are lazy-loaded. G1 adds height above them; scroll each
  // into view as a reader would before checking the actual decoded image.
  for (const diagram of await diagrams.all()) {
    await diagram.scrollIntoViewIfNeeded()
    await diagram.evaluate(img => img.decode())
    assert.ok(await diagram.evaluate(img => img.naturalWidth > 0))
  }
  await page.locator('#instruction').fill('walk to blue then wave')
  await page.waitForFunction(() =>
    document.querySelector('#tokenizer .clauses').textContent.includes('Step 2'),
  )
  assert.equal(await page.locator('a[href$="control-loop.excalidraw"]').count(), 1)
  assert.equal(await page.locator('a[href$="training-pipeline.excalidraw"]').count(), 1)
  assert.equal(await page.locator('a[href$="g1-pose.excalidraw"]').count(), 1)

  await page.goto(url + 'embodiments')
  await page.waitForFunction(() => document.querySelector('#model-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#go2-canvas').getAttribute('data-mapped-bodies'), '13')
  assert.equal(await page.locator('#go2-joints tr').count(), 12)
  assert.match(await page.locator('.theme').getAttribute('aria-label'), /dark mode/)
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'ready')
  await page.setViewportSize({ width: 320, height: 850 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Main fit with Go2 + G1 + Arena at 320px')
  await page.setViewportSize({ width: 390, height: 850 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Main fit with Go2 + G1 + Arena at 390px')
  await page.locator('a.arena-link').click()
  await page.waitForURL(origin + '/arena')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-mapped-bodies'), '30')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Humanoid Arena/mobile fit')
  await page.setViewportSize({ width: 1240, height: 850 })
  await page.locator('.arena-sports a[href="/humanoid-defense"]').click()
  await page.waitForURL(origin + '/humanoid-defense')
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'standing', null, {timeout:180000})
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.equal(await page.locator('a[href$="humanoid-defense.excalidraw"]').count(), 1)
  await page.goto(origin + '/arena/badminton')
  await page.waitForURL(origin + '/arena/badminton')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.equal(await page.locator('a[href$="badminton-return.excalidraw"]').count(), 1)
  await page.locator('header a[href="/training"]').click()
  await page.waitForURL(origin + '/training')
  await page.waitForFunction(() => document.querySelector('.lab-metrics')?.innerText.includes('16/16'))
  await page.getByLabel('Recorded experiment').selectOption('multi')
  assert.match(await page.locator('.lab-metrics').innerText(), /56\/56/)
  await page.locator('header a[href="/flex"]').click()
  await page.waitForURL(origin + '/flex')
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'ready')
  assert.match(await page.locator('#flex-baselines').innerText(), /26.79 cm/)
  assert.equal(await page.locator('a[href$="flex-baseline.excalidraw"]').count(), 1)
  await page.goto(url + '?robot=g1')
  await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#g1-joints tr').count(), 29)
  await page.setViewportSize({ width: 320, height: 850 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'G1 fits combined mobile navigation')
  assert.deepEqual(errors, [])
  console.log(
    'Next export routes, theme, clean URLs, diagrams, tokenizer, worker, MuJoCo, Go2, G1, Humanoid Arena, paired contact, Badminton, Training and Deformables: passed',
  )
} finally {
  await browser.close()
  await server.close()
}
