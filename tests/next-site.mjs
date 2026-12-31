// Verify the actual static Next.js routes and client boot without external network.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview()
const url = server.resolvedUrls.local[0]
const origin = new URL(url).origin
const sportPaths = [
  '/arena',
  '/arena/badminton-return',
  '/arena/table-tennis',
  '/arena/volleyball',
  '/arena/dodgeball',
  '/arena/penalties',
  '/arena/baseball',
]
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
  async function newPage() {
    const next = await ctx.newPage()
    next.on('pageerror', (e) => errors.push(e.message))
    next.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    next.on('request', (r) => {
      assert.ok(!new URL(r.url()).pathname.endsWith('.ts'), 'No uncompiled runtime source')
    })
    next.setDefaultTimeout(180000)
    return next
  }
  let page = await newPage()
  // Release the previous WebGL context between independent high-detail
  // models. Retain the shared browser storage and all same-origin checks.
  async function visit(path) {
    await page.close()
    page = await newPage()
    await page.goto(origin + '/' + path)
    console.log('Opened', '/' + path)
    // A malformed navigation link must never become an ancestor of a physical
    // canvas or motor control: HTML parsers can repair an unclosed anchor
    // across an entire stage, causing a click to navigate away.
    if (await page.locator('.research-breadcrumb').count()) {
      assert.equal(await page.locator('.research-breadcrumb a').count(), 1, path)
      assert.equal(
        await page.locator('.research-breadcrumb a').getAttribute('href'),
        '/research#sports',
        path,
      )
      assert.equal(
        await page.evaluate(() =>
          Array.from(document.querySelectorAll('main canvas, main button, main select, main input')).some(
            (element) => element.closest('a'),
          ),
        ),
        false,
        path + ' controls must not be inside a link',
      )
    }
  }

  for (const [path, title] of [
    ['', /Robot simulator/],
    ['about', /Robot.*plain-language/],
    ['learn', /How Robot works/],
    ['research', /Experiments and training · Robot/],
    ['embodiments', /Embodiment lab/],
    ['g1-locomotion', /Learned G1 locomotion/],
    ['arena', /Robot · Arena/],
    ['arena/basketball', /Robot · Arena/],
    ['arena/carry', /Robot · Basketball possession/],
    ['arena/humanoid-badminton', /Robot · G1 Badminton Research/],
    ['arena/dodgeball/footwork', /Dodgeball footwork practice/],
    ['arena/dodgeball', /3v3 dodgeball/],
    ['arena/volleyball', /3v3 volleyball/],
    ['arena/penalties', /Penalty shootout/],
    ['arena/baseball', /Baseball practice/],
    ['arena/reciprocal', /Reciprocal basketball/],
    ['arena/soccer', /Soccer ground practice/],
    ['arena/table-tennis', /G1 Table Tennis/],
    ['arena/badminton-return', /G1 Badminton/],
    ['training', /Robot training lab/],
    ['arena/badminton', /G1 Badminton/],
    ['flex', /Deformable physics lab/],
    ['humanoid-defense', /Humanoid volleyball defense/],
    ['humanoid-pass', /Paired humanoid volleyball pass/],
  ]) {
    const reply = await fetch(url + path)
    assert.equal(reply.status, 200, path)
    const html = await reply.text()
    assert.match(html, title)
    assert.match(html, /_next\/static\//, 'Next prerendered page')
    assert.match(html, /\/runtime\/[\w-]+\.css/)
    const navigation = await page.evaluate((markup) => {
      const doc = new DOMParser().parseFromString(markup, 'text/html')
      const breadcrumbs = Array.from(doc.querySelectorAll('.research-breadcrumb'))
      return {
        validArchiveLinks: breadcrumbs.every(
          (nav) =>
            nav.querySelectorAll('a').length === 1 &&
            nav.querySelector('a')?.getAttribute('href') === '/research#sports',
        ),
        wrappedControls: Array.from(
          doc.querySelectorAll('main canvas, main button, main select, main input'),
        )
          .filter((element) => element.closest('a'))
          .map((element) => element.id || element.tagName),
      }
    }, html)
    assert.equal(navigation.validArchiveLinks, true, path)
    assert.doesNotMatch(html, /href="[^"]*\.excalidraw"/i, path)
    assert.deepEqual(
      navigation.wrappedControls,
      [],
      path + ' parsed controls must never navigate through an anchor',
    )
  }
  assert.equal((await fetch(url + 'about/', { redirect: 'manual' })).status, 301)
  assert.equal((await fetch(url + 'scripts/serve.py')).status, 404)
  assert.equal((await fetch(url + 'model/')).status, 404)

  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'ready')
  await page.click('#theme')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.locator('#bar a[href="/research"]').click()
  await page.waitForURL(origin + '/research')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.locator('.theme').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.locator('header a[href="/learn"]').click()
  await page.waitForURL(origin + '/learn')
  await page.locator('.research-note-details summary').click()
  await page.locator('.controller-training summary').click()
  const diagrams = page.locator('img[src*="/diagrams/"]')
  assert.equal(await diagrams.count(), 3)
  // Existing diagrams are lazy-loaded. G1 adds height above them; scroll each
  // into view as a reader would before checking the actual decoded image.
  for (const diagram of await diagrams.all()) {
    await diagram.scrollIntoViewIfNeeded()
    await diagram.evaluate((img) => img.decode())
    assert.ok(await diagram.evaluate((img) => img.naturalWidth > 0))
  }
  await page.locator('#instruction').fill('walk to blue then wave')
  await page.waitForFunction(() =>
    document.querySelector('#tokenizer .clauses').textContent.includes('Step 2'),
  )
  assert.equal(await page.locator('img[src$="/control-loop.svg"]').count(), 1)
  assert.equal(await page.locator('img[src$="/training-pipeline.svg"]').count(), 1)
  assert.equal(await page.locator('img[src$="/g1-pose.svg"]').count(), 1)

  await visit('embodiments')
  await page.waitForFunction(() => document.querySelector('#model-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#go2-canvas').getAttribute('data-mapped-bodies'), '13')
  assert.equal(await page.locator('#go2-joints tr').count(), 12)
  assert.match(await page.locator('.theme').getAttribute('aria-label'), /dark mode/)
  await visit('')
  await page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'ready')
  await page.setViewportSize({ width: 320, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'VLA workspace fit at 320px',
  )
  await page.setViewportSize({ width: 390, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'VLA workspace fit at 390px',
  )
  assert.equal(await page.locator('#bar .site-nav a').count(), 3)
  assert.equal(await page.locator('.body-switcher button').count(), 4)
  assert.equal(await page.locator('#research-body-switcher').isVisible(), false)
  await page.locator('#nav-research').click()
  await page.waitForURL(origin + '/research')
  assert.equal(await page.locator('#sports').getAttribute('open'), null)
  assert.deepEqual(
    await page.locator('#showcase a').evaluateAll((links) => links.map((a) => a.getAttribute('href'))),
    sportPaths,
  )
  const baseball = page.locator('#showcase').getByRole('link', { name: 'Baseball practice' })
  assert.equal(await baseball.getAttribute('href'), '/arena/baseball')
  const photo = baseball.locator('img')
  assert.equal(await photo.getAttribute('src'), '/media/site/arena-baseball.webp')
  await photo.scrollIntoViewIfNeeded()
  await photo.evaluate((img) => img.decode())
  await page.locator('#sports summary').click()
  assert.equal(await page.locator('#sports a[href="/arena/carry"]').count(), 1)
  assert.equal(await page.locator('#sports a[href="/humanoid-defense"]').count(), 1)
  await page.locator('#showcase a[href="/arena"]').click()
  await page.waitForURL(origin + '/arena')
  await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#court').getAttribute('data-controller'), 'trained-3v3')
  assert.ok(await page.locator('#shot-link').isHidden())
  await page.locator('header a[href="/research"]').click()
  await page.locator('#sports summary').click()
  await page.locator('#sports a[href="/arena?mode=shot"]').click()
  await page.waitForURL(origin + '/arena?mode=shot')
  await page.waitForFunction(
    () => document.querySelector('#arena-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-mapped-bodies'), '30')
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-controller'), 'trained')
  assert.ok(await page.locator('#match').isHidden())
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Humanoid Arena/mobile fit',
  )
  assert.equal(await page.locator('.research-breadcrumb a[href="/research#sports"]').count(), 1)
  assert.deepEqual(
    await page.locator('#sport option').evaluateAll((options) => options.map((o) => o.value)),
    sportPaths,
  )
  await visit('arena/carry')
  await page.setViewportSize({ width: 390, height: 850 })
  await page.waitForFunction(
    () => document.querySelector('#arena-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('#carry-hands').textContent(), 'Hands · 2/2')
  await page.locator('#carry-start').click()
  await page.waitForFunction(
    () => parseFloat(document.querySelector('#carry-time')?.textContent ?? '0') > 0,
  )
  assert.equal(page.url(), origin + '/arena/carry')
  await page.locator('#carry-reset').click()
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Possession/mobile fit',
  )
  assert.equal(await page.locator('img[src$="/g1-basketball-possession.svg"]').count(), 1)
  await page.setViewportSize({ width: 1240, height: 850 })
  assert.equal(await page.locator('.research-breadcrumb a[href="/research#sports"]').count(), 1)
  await visit('humanoid-defense')
  await page.waitForFunction(
    () => document.querySelector('#humanoid-status')?.dataset.state === 'standing',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.equal(await page.locator('img[src$="/humanoid-defense.svg"]').count(), 1)
  await visit('humanoid-pass')
  assert.doesNotMatch(await page.locator('body').innerText(), /Robot Arena · Paired humanoid volleyball/i)
  await page.waitForFunction(
    () => document.querySelector('#pass-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#pass-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.match(await page.locator('#pass-stress').innerText(), /8\/12/)
  assert.equal(await page.locator('img[src$="/humanoid-pass.svg"]').count(), 1)
  assert.equal(await page.locator('img[src$="/humanoid-exchange.svg"]').count(), 1)
  assert.match(await page.locator('#pass-exchange-evidence').innerText(), /5\/12/)
  await page.setViewportSize({ width: 375, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Standard-ball paired court/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('arena/humanoid-badminton')
  await page.waitForFunction(
    () => document.querySelector('#arena-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('img[src$="/g1-badminton-return.svg"]').count(), 1)
  await page.setViewportSize({ width: 390, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Experimental G1 badminton/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('arena/reciprocal')
  await page.waitForFunction(
    () => document.querySelector('#arena-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-players'), '2')
  assert.equal(await page.locator('img[src$="/g1-basketball-reciprocal.svg"]').count(), 1)
  assert.equal(await page.locator('img[src$="/g1-basketball-triple.svg"]').count(), 1)
  assert.equal(await page.locator('img[src$="/g1-basketball-carry-pass.svg"]').count(), 1)
  assert.equal(await page.locator('#exchange-length option[value="carry"]').count(), 1)
  assert.equal(await page.locator('#exchange-length').inputValue(), 'two')
  assert.equal(await page.locator('#exchange-render-pause').getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('#exchange-performance').getAttribute('aria-pressed'), 'false')
  await page.setViewportSize({ width: 390, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'Reciprocal basketball/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('arena/dodgeball/footwork')
  await page.waitForFunction(
    () => document.querySelector('#learned-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('img[src$="/g1-foam-dodgeball.svg"]').count(), 1)
  await page.setViewportSize({ width: 320, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Physical dodgeball/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('arena/soccer')
  await page.waitForFunction(
    () => document.querySelector('#learned-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('#learned-render-status').textContent(), '3D live')
  assert.equal(await page.locator('img[src$="/g1-soccer-ground.svg"]').count(), 1)
  await page.setViewportSize({ width: 320, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Soccer/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('arena/table-tennis?mode=lab')
  await page.waitForFunction(
    () => ['ready', 'error'].includes(document.querySelector('#tt-status')?.dataset.state),
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#tt-status').getAttribute('data-state'), 'ready')
  const ttCanvas = page.locator('#tt-canvas')
  assert.equal(await ttCanvas.getAttribute('data-actual-finger-bodies'), '14')
  assert.equal(await ttCanvas.getAttribute('data-actual-palms'), '2')
  assert.equal(await ttCanvas.getAttribute('data-mapped-cad-bodies'), '28')
  assert.equal(await ttCanvas.getAttribute('data-physics-hz'), '4000')
  await page.locator('#tt-start').click()
  await page.waitForFunction(() => parseFloat(document.querySelector('#tt-time')?.textContent ?? '0') > 0)
  assert.equal(page.url(), origin + '/arena/table-tennis?mode=lab')
  await page.locator('#tt-reset').click()
  await page.waitForFunction(() => document.querySelector('#tt-status')?.dataset.state === 'ready')
  await page.setViewportSize({ width: 390, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Table tennis/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('arena/badminton-return')
  await page.waitForFunction(
    () => ['ready', 'error'].includes(document.querySelector('#bd-status')?.dataset.state),
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#bd-status').getAttribute('data-state'), 'ready')
  const bdCanvas = page.locator('#bd-canvas')
  assert.equal(await bdCanvas.getAttribute('data-players'), '2')
  assert.equal(await bdCanvas.getAttribute('data-actual-finger-bodies'), '28')
  assert.equal(await bdCanvas.getAttribute('data-mapped-cad-bodies'), '88')
  await page.locator('#bd-mode').selectOption('active')
  await page.waitForFunction(() => document.querySelector('#bd-canvas')?.dataset.players === '1')
  assert.equal(await bdCanvas.getAttribute('data-actual-finger-bodies'), '14')
  assert.equal(await bdCanvas.getAttribute('data-actual-palms'), '2')
  assert.equal(await bdCanvas.getAttribute('data-mapped-cad-bodies'), '44')
  assert.equal(await bdCanvas.getAttribute('data-physics-hz'), '2000')
  assert.equal(await page.locator('img[src$="/forehand.svg"]').count(), 1)
  await page.setViewportSize({ width: 390, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Side-on badminton/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('training')
  await page.waitForFunction(() =>
    document.querySelector('.lab-metrics:not(.recovery-overview)')?.innerText.includes('16/16'),
  )
  await page.getByLabel('Recorded experiment').selectOption('multi')
  assert.match(await page.locator('.lab-metrics:not(.recovery-overview)').innerText(), /56\/56/)
  assert.equal(await page.locator('header a[href="/research"]').count(), 1)
  assert.ok(await page.getByRole('region', { name: 'Evidence before promotion' }).isVisible())
  const recovery = page.getByRole('region', { name: 'Same reset task, different bodies' })
  assert.match(await recovery.locator('.recovery-overview').innerText(), /52\/52/)
  assert.match(await recovery.locator('.recovery-table').innerText(), /6\/13/)
  await visit('flex')
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'ready')
  assert.match(await page.locator('#flex-baselines').innerText(), /26.79 cm/)
  assert.equal(await page.locator('img[src$="/flex-baseline.svg"]').count(), 1)
  assert.match(await page.locator('#flex-portable-proof').textContent(), /1,246 contact ticks agree/)
  assert.match(await page.locator('#flex-nedo-status').textContent(), /No NeDO solver has been executed/)
  assert.equal(await page.locator('img[src$="/flex-qualification.svg"]').count(), 1)
  await page.locator('img[src*="flex-qualification.svg"]').scrollIntoViewIfNeeded()
  await page.locator('img[src*="flex-qualification.svg"]').evaluate((img) => img.decode())
  await page.setViewportSize({ width: 375, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Flex evidence/mobile fit',
  )
  await page.setViewportSize({ width: 1240, height: 850 })
  await visit('?robot=g1')
  await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#g1-joints tr').count(), 29)
  await page.setViewportSize({ width: 320, height: 850 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'G1 fits combined mobile navigation',
  )
  assert.equal(await page.locator('a[href="/g1-locomotion"]').count(), 1)
  await visit('g1-locomotion')
  await page.setViewportSize({ width: 320, height: 850 })
  await page.waitForFunction(
    () => document.querySelector('#learned-status')?.dataset.state === 'ready',
    null,
    { timeout: 180000 },
  )
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('img[src$="/g1-official-velocity.svg"]').count(), 1)
  assert.equal(await page.locator('img[src$="/g1-grounded-language.svg"]').count(), 1)
  assert.ok(await page.locator('#learned-sensor-preview').count())
  assert.equal(await page.locator('img[src$="/g1-learned-rgb.svg"]').count(), 1)
  assert.equal(await page.locator('#learned-grounder').inputValue(), 'baseline')
  assert.match(
    await page.locator('#learned-model-status').textContent(),
    /ready.*diagnostic queries only/,
  )
  assert.match(await page.locator('#learned-model-status').textContent(), /V2 visibility veto ready/)
  assert.equal(await page.locator('img[src$="/g1-visibility-v2-diagnostic.svg"]').count(), 1)
  assert.equal(await page.locator('#learned-grounder option[value="visibility-v2"]').count(), 1)
  await page.locator('#learned-language-input').fill('where is red target?')
  await page.locator('#learned-language-run').click()
  assert.match(await page.locator('#learned-language-feedback').textContent(), /red marker:/)
  assert.equal(Number.parseFloat(await page.locator('#learned-time').textContent()), 0)
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Learned G1 mobile fit',
  )
  assert.deepEqual(errors, [])
  console.log(
    'Next export routes, theme, clean URLs, diagrams, tokenizer, worker, MuJoCo, Go2, G1, official learned G1, Humanoid Arena, paired contact, standard-ball exchange, possession, G1 badminton research, reciprocal plus optional triple/acquired basketball, Dodgeball footwork, Soccer, Table tennis, Badminton, Training evidence and Deformables: passed',
  )
} finally {
  await browser.close()
  await server.close()
}
