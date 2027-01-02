import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview()
const origin = new URL(server.resolvedUrls.local[0]).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = [],
  foreign = [],
  requests = []
try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  await ctx.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol)) return route.continue()
    foreign.push(target.href)
    return route.abort()
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  page.setDefaultTimeout(45000)
  const ready = () =>
    page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'ready', null, {
      timeout: 180000,
    })
  const run = async (text) => {
    await page.locator('#prompt').fill(text)
    await page.locator('#run').click()
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#status')?.dataset.state),
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#status').getAttribute('data-state'), 'done')
  }
  const fit = async (width) => {
    await page.setViewportSize({ width, height: 850 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'horizontal fit ' + width,
    )
  }
  const axe = async (label) => {
    const violations = (
      await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    ).violations
    assert.deepEqual(
      violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
      [],
      label,
    )
  }
  await page.goto(origin + '/')
  await ready()
  assert.equal(await page.locator('#bar .site-nav a').count(), 3)
  assert.equal(await page.locator('.body-switcher button').count(), 4)
  assert.ok(await page.getByRole('link', { name: 'Unitree G1 sports' }).isVisible())
  assert.equal(await page.locator('#research-body-switcher').isVisible(), false)
  await page.screenshot({ path: '/tmp/vla-workspace-light.png' })
  await page.locator('#theme').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.screenshot({ path: '/tmp/vla-workspace-dark.png' })
  await page.locator('#theme').click()
  await axe('workspace desktop')
  for (const width of [390, 320]) await fit(width)
  await fit(390)
  await page.screenshot({ path: '/tmp/vla-workspace-mobile.png', fullPage: true })
  await fit(1440)
  await run('Which marker is closest?')
  assert.equal(await page.locator('#answer').isVisible(), true)
  assert.match(await page.locator('#answer').innerText(), /red|blue|green|yellow/i)
  console.log('Actual camera query:', await page.locator('#answer').innerText())
  console.log('Resetting after query')
  await page.locator('#reset').click()
  console.log('Reset clicked, status=', await page.locator('#status').getAttribute('data-state'))
  await ready()
  await page.selectOption('#speed', '4')
  await run('Walk to red then wave')
  assert.ok(parseFloat(await page.locator('#time').innerText()) > 0)
  assert.ok(
    Math.hypot(
      parseFloat(await page.locator('#coord-a').innerText()),
      parseFloat(await page.locator('#coord-b').innerText()),
    ) > 0.05,
  )
  console.log(
    'Actual movement:',
    await page.locator('#coord-a').innerText(),
    await page.locator('#coord-b').innerText(),
    await page.locator('#time').innerText(),
  )
  await page.locator('#train').click()
  assert.equal(await page.locator('#teach').isVisible(), true)
  await page.locator('#teach .back').click()
  assert.equal(await page.locator('#commands').isVisible(), true)
  requests.length = 0
  await page.locator('#nav-research').click()
  await page.waitForURL(origin + '/research')
  await page.waitForFunction(() => document.querySelector('.theme')?.innerHTML.includes('svg'))
  assert.equal(await page.locator('#sports').isVisible(), true)
  assert.equal(await page.locator('#sports').getAttribute('open'), null)
  await page.screenshot({ path: '/tmp/vla-research-light.png', fullPage: true })
  await page.locator('#sports summary').focus()
  await page.keyboard.press('Enter')
  assert.notEqual(await page.locator('#sports').getAttribute('open'), null)
  for (const path of [
    '/arena',
    '/arena/carry',
    '/arena/reciprocal',
    '/arena/soccer',
    '/arena/dodgeball',
    '/arena/dodgeball/footwork',
    '/arena/volleyball',
    '/arena/penalties',
    '/arena/baseball',
    '/arena/table-tennis?mode=lab',
    '/arena/table-tennis',
    '/arena/badminton-return',
    '/arena/humanoid-badminton',
    '/humanoid-defense',
    '/humanoid-pass',
    '/training',
    '/flex',
    '/embodiments',
    '/g1-locomotion',
    '/?robot=g1',
    '/?robot=go2',
  ]) {
    assert.equal(await page.locator('main a[href="' + path + '"]').count(), 1, path)
  }
  await axe('research open desktop')
  for (const width of [390, 320]) await fit(width)
  await axe('research open mobile')
  await fit(390)
  await page.screenshot({ path: '/tmp/vla-research-mobile.png', fullPage: true })
  assert.ok(
    !requests.some((r) => /\.onnx$|\.wasm$|\/embodiments\/.*\.xml$/.test(r)),
    'research does not load physical simulation models',
  )
  await page.goto(origin + '/research#sports')
  await page.waitForFunction(() => document.querySelector('#sports')?.open)
  await page.locator('main a[href="/?robot=g1"]').click()
  await page.waitForURL(origin + '/?robot=g1')
  await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#research-body-switcher').isVisible(), true)
  assert.equal(await page.locator('#g1-canvas').getAttribute('data-mapped-bodies'), '30')
  await page.locator('[data-robot=biped]').click()
  await ready()
  assert.equal(await page.locator('#research-body-switcher').isVisible(), false)
  assert.deepEqual(errors, [])
  assert.deepEqual(foreign, [])
  console.log(
    'VLA-first workspace actual prompt/query/motion/teach, research archive and direct G1 return, keyboard and mobile checks passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
