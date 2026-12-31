// Smoke test the shipped ZIP outside the repository. No npm tree, Next server or
// Python ML packages are required in the extracted folder.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'

const segment = process.env.ROBOT_PORTABLE_SEGMENT ?? 'all'
assert.ok(
  [
    'all',
    'workspace',
    'core',
    'motion',
    'team',
    'team-dodgeball',
    'expanded-triple',
    'expanded-soccer',
    'acquired-carry',
    'table-tennis',
    'research-ledger',
    'rgb-diagnostic',
    'side-on-badminton',
    'v2-diagnostic',
    'flex-qualification',
  ].includes(segment),
  'Choose all, workspace, core, motion, team, team-dodgeball, expanded-triple, expanded-soccer, acquired-carry, table-tennis, research-ledger, rgb-diagnostic, side-on-badminton, v2-diagnostic, or flex-qualification',
)
const root = await mkdtemp(join(tmpdir(), 'Robot install '))
const cwd = join(root, 'Robot')
const env = { ...process.env, ROBOT_NO_OPEN: '1' }
let server, browser
try {
  execFileSync('unzip', ['-q', resolve('artifacts/Robot-local.zip'), '-d', root])
  assert.equal(existsSync(join(cwd, 'node_modules')), false)
  const [launch, ...args] =
    process.platform === 'darwin' ? [join(cwd, 'Robot.command')] : ['python3', 'scripts/serve.py']
  server = spawn(launch, [...args, '--port', '0'], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] })
  let url
  for await (const line of createInterface({ input: server.stdout })) {
    url = line.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
    if (url) break
  }
  assert.ok(url, 'The launcher did not print a loopback URL')
  const again = execFileSync(launch, [...args, '--port', new URL(url).port], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ok(again.includes('already running at ' + url))
  const home = await fetch(url)
  await home.arrayBuffer()
  assert.equal(home.status, 200)
  assert.equal(home.headers.get('X-Robot-Lab'), 'local')
  for (const path of ['scripts/serve.py', 'model/', 'checkpoints/policy.safetensors']) {
    const response = await fetch(url + path)
    await response.arrayBuffer()
    assert.equal(response.status, 404, path)
  }
  const errors = []
  const channel =
    process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
  browser = await chromium.launch({
    channel,
    executablePath: process.env.CHROME_EXECUTABLE || undefined,
    args: ['--enable-unsafe-swiftshader'],
  })
  async function offlineContext() {
    const context = await browser.newContext({
      viewport: { width: 1240, height: 800 },
      reducedMotion: 'reduce',
    })
    await context.route('**/*', (r) => {
      const resource = new URL(r.request().url())
      if (!resource.href.startsWith(url) && !['data:', 'blob:'].includes(resource.protocol)) {
        errors.push(resource.href)
        return r.abort()
      }
      return r.continue()
    })
    return context
  }
  let context = await offlineContext()
  async function newPage() {
    const next = await context.newPage()
    next.setDefaultTimeout(180000)
    next.on('pageerror', (error) => errors.push(error.message))
    next.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    return next
  }
  let page = await newPage()
  async function visit(path) {
    await page.close()
    page = await newPage()
    await page.goto(url + path)
    console.log('Opened offline', '/' + path)
  }
  if (segment === 'all' || segment === 'workspace') {
    await page.goto(url)
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready')
    assert.equal(await page.locator('#bar .site-nav a').count(), 3)
    assert.equal(await page.locator('.body-switcher button').count(), 4)
    assert.equal(await page.locator('#research-body-switcher').isVisible(), false)
    await page.fill('#prompt', 'Which marker is closest?')
    await page.click('#run')
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'done')
    assert.equal(await page.locator('#answer').isVisible(), true)
    assert.match(await page.locator('#answer').innerText(), /red|blue|green|yellow/i)
    await page.click('#reset')
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready')
    await page.locator('[data-robot=arms]').click()
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready')
    await page.click('#train')
    assert.equal(await page.locator('#teach').isVisible(), true)
    await page.locator('#file').setInputFiles(join(cwd, 'examples/tuned.onnx'))
    await page.waitForSelector('#revert')
    await page.click('#teach .back')
    await page.fill('#prompt', 'conduct the orchestra')
    await page.selectOption('#speed', '4')
    await page.click('#run')
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'done')
    assert.ok(Math.abs(parseFloat(await page.textContent('#time')) - 2.73) < 0.025)
    assert.equal(await page.textContent('#problem'), '')
    await page.locator('#nav-research').click()
    await page.waitForURL(url + 'research')
    await page.locator('#sports summary').click()
    assert.equal(await page.locator('#showcase a[href="/arena/badminton-return"]').count(), 1)
    await page.locator('#showcase a[href="/arena/baseball"]').click()
    await page.waitForSelector('#match-state[data-state="ready"]')
    assert.equal(await page.locator('#court').getAttribute('data-players'), '2')
    await visit('research#sports')
    await page.waitForFunction(() => document.querySelector('#sports').open)
    await page.locator('main a[href="/?robot=g1"]').click()
    await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
    assert.equal(await page.locator('#g1-canvas').getAttribute('data-mapped-bodies'), '30')
    await page.locator('[data-robot=biped]').click()
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready')
    assert.equal(await page.locator('#research-body-switcher').isVisible(), false)
    await context.close()
    assert.deepEqual(errors, [])
    if (segment === 'all') {
      context = await offlineContext()
      page = await newPage()
    }
    console.log(
      'Unpacked VLA workspace actual camera query, imported taught controller, archive/deep-linked G1 and return; no off-origin/page errors.',
    )
  }
  if (segment === 'all' || segment === 'core') {
    await page.goto(url)
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready')
    await page.selectOption('#speed', '4')
    await page.click('#tour')
    await page.waitForFunction(
      () =>
        document.querySelector('#status').dataset.state === 'error' ||
        (document.querySelector('#name').textContent === 'Twin arms' &&
          document.querySelector('#status').dataset.state === 'done' &&
          document.querySelector('#film-status').hidden),
      null,
      { timeout: 210000 },
    )
    assert.equal(await page.textContent('#problem'), '')
    await page.click('#reset')
    await page.click('#train')
    await page.locator('#file').setInputFiles(join(cwd, 'examples/tuned.onnx'))
    await page.waitForSelector('#revert')
    await page.click('#teach .back')
    await page.fill('#prompt', 'conduct the orchestra')
    await page.click('#run')
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'done')
    assert.ok(Math.abs(parseFloat(await page.textContent('#time')) - 2.73) < 0.025)
    assert.equal(await page.textContent('#problem'), '')
    await visit('arena?mode=shot')
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-controller'), 'trained')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-hoop-height'), '3.05')
    await page.locator('#gym-shoot').click()
    await page.waitForFunction(
      () => document.querySelector('#gym-canvas')?.dataset.finished === 'true',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#gym-makes').textContent(), '1')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-upright'), 'true')
    await visit('arena?mode=game')
    await page.waitForFunction(
      () => document.querySelector('#match-state')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#court').getAttribute('data-players'), '6')
    await page.locator('#play-call').selectOption('Dunk')
    await page.locator('#play').click()
    await page.waitForFunction(() => document.querySelector('#blue-score')?.textContent === '2', null, {
      timeout: 180000,
    })
    await visit('arena?mode=contact')
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-mapped-bodies'), '30')
    await page.locator('#gym-shoot').click()
    await page.waitForFunction(() => document.querySelector('#gym-shots')?.textContent === '1', null, {
      timeout: 180000,
    })
    assert.equal(await page.locator('#gym-makes').textContent(), '1')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-hand-contact'), 'true')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-upright'), 'true')
    await visit('humanoid-defense')
    await page.waitForFunction(
      () => document.querySelector('#humanoid-status')?.dataset.state === 'standing',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-mapped-bodies'), '60')
    await page.getByRole('button', { name: '1 · Ready stance' }).click()
    await page.waitForFunction(
      () => document.querySelector('#humanoid-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    await page.getByRole('button', { name: '2 · Release practice ball' }).click()
    await page.waitForFunction(
      () => document.querySelector('#humanoid-status')?.dataset.state === 'contacted',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#humanoid-contact').innerText(), 'Blue left hand')
    await page.getByRole('button', { name: '3 · Recover upright' }).click()
    await page.waitForFunction(
      () => document.querySelector('#humanoid-status')?.dataset.state === 'done',
      null,
      { timeout: 180000 },
    )
    assert.match(await page.locator('#humanoid-blue').innerText(), /2\/2.*8\/8/)
    assert.match(await page.locator('#humanoid-coral').innerText(), /2\/2.*8\/8/)
    console.log('Legacy tour, learned arms, G1 gym and paired guard passed')
    await visit('humanoid-pass')
    await page.waitForFunction(
      () => document.querySelector('#pass-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#pass-canvas').getAttribute('data-mapped-bodies'), '60')
    await page.getByRole('button', { name: 'Run two-touch exchange' }).click()
    await page.waitForFunction(
      () => document.querySelector('#pass-status')?.dataset.state === 'done',
      null,
      { timeout: 180000 },
    )
    const passDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download measured run' }).click()
    const run = JSON.parse(await readFile(await (await passDownload).path(), 'utf8')).result
    assert.equal(run.success, true)
    assert.ok(run.recovered && run.exchange.success)
    assert.deepEqual(
      run.exchange.crossings.map((x) => x.step),
      [631, 768],
    )
    assert.ok(
      run.exchange.outboundFreeFlight.gravityVerified && run.exchange.returnFreeFlight.gravityVerified,
    )
    assert.deepEqual(run.endPads, [8, 8])
    console.log('Actual standard-ball two-touch exchange and Earth-gravity evidence passed')
    await visit('arena/carry')
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    await page.locator('#carry-start').click()
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'done',
      null,
      { timeout: 240000 },
    )
    assert.equal(await page.locator('#carry-grip').textContent(), 'Dual contact · 100.0%')
    assert.equal(await page.locator('#carry-time').textContent(), '12.60 s')
    assert.equal(await page.locator('#carry-ball').textContent(), '3.7 cm')
    assert.equal(await page.locator('#carry-pads').textContent(), 'Sole pads · 8/8')
    console.log('Physical basketball possession step passed')
    await visit('arena/penalties')
    await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'ready')
    await page.locator('#play').click()
    await page.waitForFunction(() => Number(document.querySelector('#court')?.dataset.time) > 1)
    await page.locator('#play').click()
    assert.equal(await page.locator('#court').getAttribute('data-physics-hz'), '120')
    await visit('training')
    await page.waitForFunction(() =>
      document.querySelector('.lab-metrics:not(.recovery-overview)')?.innerText.includes('16/16'),
    )
    await page.getByLabel('Recorded experiment').selectOption('multi')
    assert.match(await page.locator('.lab-metrics:not(.recovery-overview)').innerText(), /56\/56/)
    await page.locator('img[src="/runtime/diagrams/training-lab.svg"]').evaluate((img) => img.decode())
    await visit('arena/humanoid-badminton')
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    await page.locator('#gym-shoot').click()
    await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '1', null, {
      timeout: 180000,
    })
    assert.equal(await page.locator('#gym-makes').textContent(), '1')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-active-contact'), 'true')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-foot-pads'), '8')
    await page.locator('#gym-serve').selectOption('3')
    await page.locator('#gym-shoot').click()
    await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '2', null, {
      timeout: 180000,
    })
    assert.equal(await page.locator('#gym-makes').textContent(), '1')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-scored'), 'false')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-upright'), 'true')
    console.log('Genuine G1 racket selected return and difficult miss passed')
    await visit('arena/volleyball')
    await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'ready')
    await page.locator('#play').click()
    await page.waitForFunction(() => Number(document.querySelector('#court')?.dataset.time) > 1)
    await page.locator('#play').click()
    assert.equal(await page.locator('#court').getAttribute('data-physics-hz'), '120')
    await visit('flex')
    await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'ready')
    await page.getByLabel('Elastic modulus').selectOption('soft')
    await page.getByRole('button', { name: 'Drop ball' }).click()
    await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
    assert.match(await page.locator('#flex-peak').innerText(), /26.8 cm/)
    assert.equal(await page.locator('#flex-contact').innerText(), 'Observed')
    await visit('?robot=g1')
    await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
    assert.equal(await page.locator('#g1-joints tr').count(), 29)
    await page.locator('#g1-crouch').click()
    await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'done')
    assert.ok(Math.abs(parseFloat(await page.locator('#g1-height').innerText()) - 0.76) < 0.003)
    await page.locator('#g1-stand').click()
    await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'done')
    assert.ok(Math.abs(parseFloat(await page.locator('#g1-height').innerText()) - 0.792) < 0.003)
    console.log('Matches, Training Lab, deformables and G1 poses passed')
    assert.deepEqual(errors, [])
    console.log(
      'Portable core segment passed: actual legacy tour, adapted arms, physical sports, matches, flex and G1 poses; no off-origin/page errors.',
    )
  }
  if (segment === 'all' || segment === 'motion') {
    // A fresh G1 page separates the long independent linked-step test from
    // earlier pose actions and releases the previous high-detail WebGL context.
    await visit('?robot=g1')
    await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
    assert.ok(await page.locator('#g1-step-twice').isEnabled())
    await page.locator('#g1-step-twice').click()
    const g1Snapshot = () =>
      page.evaluate(() => ({
        state: document.querySelector('#g1-state')?.dataset.state,
        time: document.querySelector('#g1-time')?.textContent,
        stage: document.querySelector('#g1-step-info')?.textContent,
        status: document.querySelector('#g1-state')?.textContent,
      }))
    let telemetry = setInterval(async () => {
      try {
        console.log('Linked step', JSON.stringify(await g1Snapshot()))
      } catch {}
    }, 20000)
    try {
      // Browser is software-rendered in CI; allow wall time without altering
      // simulation speed or skipping ticks. Fail promptly on a solver fault.
      await page.waitForFunction(
        () => ['done', 'error'].includes(document.querySelector('#g1-state')?.dataset.state),
        null,
        { timeout: 360000 },
      )
      const final = await g1Snapshot()
      assert.equal(final.state, 'done', JSON.stringify(final))
      assert.equal(final.time, '17.46 s')
    } finally {
      clearInterval(telemetry)
      console.log('Linked step final', JSON.stringify(await g1Snapshot()))
    }
    assert.match(await page.locator('#g1-step-info').textContent(), /Step 2\/2/)
    assert.match(await page.locator('#g1-step-info').textContent(), /total pelvis 8.7 cm/)
    assert.equal(await page.locator('#g1-pads').textContent(), '8 / 8')
    console.log('Continuous scripted two-step G1 passed')
    await visit('g1-locomotion')
    await page.waitForFunction(
      () => document.querySelector('#learned-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#learned-canvas').getAttribute('data-visual-triangles'), '393270')
    await page.locator('[data-velocity=forward]').click()
    await page.locator('#learned-start').click()
    await page.waitForFunction(
      () => parseFloat(document.querySelector('#learned-time').textContent) >= 4,
      null,
      { timeout: 180000 },
    )
    await page.locator('[data-velocity=strafe]').click()
    await page.waitForFunction(
      () => parseFloat(document.querySelector('#learned-time').textContent) >= 8,
      null,
      { timeout: 180000 },
    )
    await page.locator('[data-velocity=turn]').click()
    await page.waitForFunction(
      () =>
        document.querySelector('#learned-status')?.dataset.state === 'error' ||
        (document.querySelector('#learned-status')?.dataset.state === 'done' &&
          parseFloat(document.querySelector('#learned-time').textContent) === 21),
      null,
      { timeout: 360000 },
    )
    assert.equal(
      await page.locator('#learned-status').getAttribute('data-state'),
      'done',
      await page.locator('#learned-error').textContent(),
    )
    assert.equal(await page.locator('#learned-command').textContent(), 'Stand')
    assert.ok(parseFloat(await page.locator('#learned-distance').textContent()) > 1)
    console.log('Offline exact official learned G1 continuously changed commands without resetting')
    assert.deepEqual(errors, [])
    console.log(
      'Portable motion segment passed: both linked steps and attributed live learned velocity commands; no off-origin/page errors.',
    )
  }
  if (segment === 'all' || segment === 'team') {
    // PR7 incremental live feature checks from the exact independent ZIP.
    await visit('g1-locomotion')
    await page.waitForFunction(
      () => ['ready', 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#learned-status').getAttribute('data-state'), 'ready')
    const counts = () =>
      page.locator('#learned-sensor-preview').evaluate((canvas) => {
        const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        const count = { red: 0, green: 0, blue: 0 }
        for (let i = 0; i < rgba.length; i += 4) {
          const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]]
          if (r > 100 && r > g * 1.4 && r > b * 1.4) count.red++
          if (g > 100 && g > r * 1.4 && g > b * 1.4) count.green++
          if (b > 100 && b > r * 1.4 && b > g * 1.4) count.blue++
        }
        return count
      })
    const submit = async (text) => {
      await page.locator('#learned-language-input').fill(text)
      await page.locator('#learned-language-run').click()
    }
    const initial = await counts()
    assert.ok(
      Object.values(initial).every((n) => n > 15),
      JSON.stringify(initial),
    )
    await page.locator('#learned-cover-red').check()
    assert.equal((await counts()).red, 0)
    await submit('walk toward red marker')
    assert.match(await page.locator('#learned-language-feedback').textContent(), /not visible/)
    assert.equal(parseFloat(await page.locator('#learned-time').textContent()), 0)
    await page.locator('#learned-cover-red').uncheck()
    await submit('if red is visible, walk toward red marker, otherwise stand')
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      null,
      { timeout: 240000 },
    )
    assert.equal(
      await page.locator('#learned-status').getAttribute('data-state'),
      'done',
      await page.locator('#learned-error').textContent(),
    )
    assert.match(
      await page.locator('#learned-language-feedback').textContent(),
      /Plan complete.*Stopped near the red marker/,
    )
    const goal = Number.parseFloat(await page.locator('#learned-distance').textContent())
    assert.ok(goal > 0.7 && goal < 1.15)
    console.log(
      'Actual offline rendered RGB, occlusion rejection and learned conditional approach passed',
    )
    await visit('arena/reciprocal')
    await page.waitForFunction(
      () => ['ready', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#arena-status').getAttribute('data-state'), 'ready')
    assert.equal(await page.locator('#gym-canvas').getAttribute('data-mapped-bodies'), '60')
    await page.locator('#exchange-scenario').selectOption('nominal')
    await page.locator('#exchange-start').click()
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
      null,
      { timeout: 300000 },
    )
    assert.equal(await page.locator('#arena-status').getAttribute('data-state'), 'done')
    const reciprocalDownload = page.waitForEvent('download')
    await page.locator('#exchange-export').click()
    const reciprocal = JSON.parse(await readFile(await (await reciprocalDownload).path(), 'utf8'))
    assert.equal(reciprocal.success, true)
    assert.equal(reciprocal.first.success, true)
    assert.equal(reciprocal.second.success, true)
    assert.equal(reciprocal.ballRespawns, 0)
    assert.ok(Math.abs(reciprocal.elapsedSeconds - 10.4) < 1e-6)
    assert.deepEqual(reciprocal.second.finalPads, [8, 8])
    assert.equal(reciprocal.first.floorContactTicks + reciprocal.second.floorContactTicks, 0)
    await page.locator('#exchange-negative').click()
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
      null,
      { timeout: 300000 },
    )
    const negativeDownload = page.waitForEvent('download')
    await page.locator('#exchange-export').click()
    const negative = JSON.parse(await readFile(await (await negativeDownload).path(), 'utf8'))
    assert.equal(negative.success, false)
    assert.equal(negative.first.success, true)
    assert.equal(negative.second.success, false)
    assert.equal(negative.ballRespawns, 0)
    console.log('Actual offline reciprocal transfers and matched no-return negative passed')
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'team' || segment === 'team-dodgeball') {
    await visit('arena/dodgeball/footwork')
    await page.waitForFunction(
      () => document.querySelector('#learned-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    const foamLane = page.locator('#learned-scenario')
    const foamCanvas = page.locator('#learned-canvas')
    const assertFoamLaunch = async (mode) => {
      assert.equal(await foamLane.inputValue(), '3')
      assert.equal(await foamCanvas.getAttribute('data-launch-lane'), '3')
      assert.equal(await foamCanvas.getAttribute('data-launch-mode'), mode)
      assert.deepEqual(
        JSON.parse(await foamCanvas.getAttribute('data-launch-position')),
        [1.45, 0.045, 0.0889],
      )
      assert.deepEqual(JSON.parse(await foamCanvas.getAttribute('data-launch-velocity')), [-0.8, 0, 0])
      assert.equal(await page.locator(`[data-defense="${mode}"]`).getAttribute('aria-pressed'), 'true')
    }
    await foamLane.selectOption({ value: '3' })
    await assertFoamLaunch('sidestep')
    await page.locator('#learned-start').click()
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      null,
      { timeout: 240000 },
    )
    assert.match(await page.locator('#learned-status').textContent(), /Lane clear/)
    await assertFoamLaunch('sidestep')
    assert.equal(await page.locator('#learned-time').textContent(), '5.00 s')
    assert.equal(await page.locator('#learned-ball-contact').textContent(), '0 ticks')
    assert.equal(await page.locator('#learned-ball-floor').textContent(), '1000 ticks')
    assert.match(await page.locator('#learned-contacts').textContent(), /● ● · 6\/5 swings/)
    await page.locator('[data-defense="neutral"]').click()
    await page.waitForFunction(
      () => document.querySelector('#learned-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    await assertFoamLaunch('neutral')
    assert.equal(await page.locator('#learned-time').textContent(), '0.00 s')
    await page.locator('#learned-start').click()
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      null,
      { timeout: 240000 },
    )
    assert.match(await page.locator('#learned-status').textContent(), /physical contact/)
    await assertFoamLaunch('neutral')
    assert.equal(await page.locator('#learned-time').textContent(), '5.00 s')
    assert.equal(await page.locator('#learned-ball-contact').textContent(), '75 ticks')
    console.log(
      'Actual offline matched free-foam lane: voluntary avoidance and neutral physical contact passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'expanded-triple') {
    await visit('arena/reciprocal')
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    const canvas = page.locator('#gym-canvas')
    assert.equal(await canvas.getAttribute('data-mapped-bodies'), '60')
    assert.equal(await canvas.getAttribute('data-players'), '2')
    assert.equal(await page.locator('#exchange-length').inputValue(), 'two')
    assert.equal(await page.locator('#exchange-render-pause').getAttribute('aria-pressed'), 'false')
    assert.equal(await page.locator('#exchange-performance').getAttribute('aria-pressed'), 'false')
    await page.locator('#exchange-length').selectOption('three')
    assert.equal(await page.locator('#exchange-scenario option').count(), 41)
    const play = async (button, expected) => {
      await page.locator('#exchange-scenario').selectOption('nominal')
      await page.locator('#exchange-render-pause').click()
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
      assert.equal(await page.locator('#exchange-view-status').isVisible(), true)
      await page.locator(button).click()
      await page.waitForFunction(
        () => ['done', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
        null,
        { timeout: 300000 },
      )
      assert.equal(await page.locator('#arena-status').getAttribute('data-state'), 'done')
      const downloaded = page.waitForEvent('download')
      await page.locator('#exchange-export').click()
      const result = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'))
      assert.equal(result.valid, true)
      assert.equal(result.success, expected)
      assert.equal(result.first.success, true)
      assert.equal(result.second.success, true)
      assert.equal(result.third.success, expected)
      assert.equal(result.ballRespawns, 0)
      assert.ok(Math.abs(result.elapsedSeconds - 16) < 1e-6)
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
      await page.locator('#exchange-render-pause').click()
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'false')
      await page.waitForFunction(() => {
        const c = document.querySelector('#gym-canvas')
        return c?.getAttribute('data-rendered-physical-time') === c?.getAttribute('data-physical-time')
      })
      if (expected) {
        assert.ok(Math.abs(result.third.freeFlightS - 0.094) < 1e-6)
        assert.ok(Math.abs(result.third.exclusiveReceiverDualHoldS - 2.9) < 1e-6)
        assert.deepEqual(result.third.finalPads, [8, 8])
        assert.equal(result.third.floorContactTicks + result.third.forbiddenContactTicks, 0)
        assert.equal(result.third.maxActuatorExcessNm, 0)
      }
    }
    await play('#exchange-start', true)
    await play('#exchange-negative', false)
    console.log(
      'Actual offline optional triple nominal and no-third-release negative with explicit draw freeze/resume passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'expanded-soccer') {
    await visit('arena/soccer')
    await page.waitForFunction(
      () => document.querySelector('#learned-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    const s = (id) => page.locator('#learned-' + id)
    const num = async (id) => parseFloat(await s(id).textContent())
    assert.equal(await s('canvas').getAttribute('data-visual-triangles'), '393270')
    assert.equal(await s('render-status').textContent(), '3D live')
    assert.equal(await s('scenario').inputValue(), '0')
    const play = async (mode, scenario, freeze) => {
      await page.locator('[data-soccer="' + mode + '"]').click()
      await page.waitForFunction(
        () => document.querySelector('#learned-status')?.dataset.state === 'ready',
        null,
        { timeout: 180000 },
      )
      await s('scenario').selectOption({ value: scenario })
      assert.equal(await s('scenario').inputValue(), scenario)
      if (freeze) {
        await s('render').click()
        assert.equal(await s('render-status').textContent(), '3D frozen · physics continues')
      }
      await s('start').click()
      await page.waitForFunction(
        () => ['done', 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
        null,
        { timeout: 300000 },
      )
      assert.equal(await s('status').getAttribute('data-state'), 'done')
      if (freeze) {
        await s('render').click()
        assert.equal(await s('render-status').textContent(), '3D live')
      }
      assert.equal(await s('other-contact').textContent(), 'none')
      assert.match(await s('contacts').textContent(), /● ●/)
      return {
        status: await s('status').textContent(),
        time: await num('time'),
        forward: await num('distance'),
        episodes: await num('ball-contact'),
      }
    }
    const pass = await play('short-pass', '0', false)
    assert.match(pass.status, /Short pass · physical recovery/)
    assert.equal(pass.time, 5)
    assert.equal(pass.episodes, 1)
    assert.ok(pass.forward > 0.25 && pass.forward < 0.6)
    const neutral = await play('neutral', '0', true)
    assert.match(neutral.status, /Neutral · no foot contact/)
    assert.equal(neutral.time, 5)
    assert.equal(neutral.episodes, 0)
    assert.ok(Math.abs(neutral.forward) < 0.01)
    const dribble = await play('close-dribble', '0', true)
    assert.match(dribble.status, /Close dribble · physical recovery/)
    assert.equal(dribble.time, 7)
    assert.ok(dribble.episodes >= 6 && dribble.forward >= 0.65 && dribble.forward < 0.85)
    const incomplete = await play('close-dribble', '16', true)
    assert.match(incomplete.status, /Incomplete physical skill/)
    assert.equal(incomplete.time, 7)
    assert.ok(incomplete.episodes >= 6 && incomplete.forward < 0.65 && incomplete.forward > 0.6)
    console.log(
      'Actual offline soccer pass, neutral, experimental dribble, and strict incomplete gate passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'acquired-carry') {
    await visit('arena/reciprocal')
    await page.waitForFunction(
      () => document.querySelector('#arena-status')?.dataset.state === 'ready',
      null,
      { timeout: 180000 },
    )
    const canvas = page.locator('#gym-canvas')
    assert.equal(await canvas.getAttribute('data-mapped-bodies'), '60')
    assert.equal(await page.locator('#exchange-length').inputValue(), 'two')
    assert.equal(await page.locator('#exchange-performance').getAttribute('aria-pressed'), 'false')
    assert.equal(await page.locator('#exchange-render-pause').getAttribute('aria-pressed'), 'false')
    await page.locator('#exchange-length').selectOption('carry')
    assert.equal(await page.locator('#exchange-scenario option').count(), 41)
    const play = async (button) => {
      await page.locator('#exchange-scenario').selectOption('nominal')
      await page.locator('#exchange-render-pause').click()
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
      await page.locator(button).click()
      await page.waitForFunction(
        () => ['done', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
        null,
        { timeout: 360000 },
      )
      assert.equal(await page.locator('#arena-status').getAttribute('data-state'), 'done')
      const download = page.waitForEvent('download')
      await page.locator('#exchange-export').click()
      const r = JSON.parse(await readFile(await (await download).path(), 'utf8'))
      assert.equal(r.valid, true)
      assert.equal(r.ballRespawns, 0)
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
      await page.locator('#exchange-render-pause').click()
      await page.waitForFunction(() => {
        const c = document.querySelector('#gym-canvas')
        return c?.getAttribute('data-rendered-physical-time') === c?.getAttribute('data-physical-time')
      })
      return r
    }
    const actual = await play('#exchange-start')
    assert.equal(actual.success, true)
    assert.equal(actual.acquisition.success, true)
    assert.equal(actual.acquisition.bilateralLoadedGroundedFractionLast200ms, 1)
    assert.equal(actual.possession.success, true)
    assert.equal(actual.possession.bothHandsFraction, 1)
    assert.equal(actual.possession.ticks, 6300)
    assert.ok(Math.abs(actual.possession.supportedSwingS - 0.31) < 1e-9)
    assert.ok(Math.abs(actual.possession.swingFootAdvanceM - 0.05251544127662516) < 1e-6)
    assert.ok(Math.abs(actual.possession.ballAdvanceM - 0.03779906755975243) < 1e-6)
    assert.equal(
      actual.possession.floorTicks +
        actual.possession.forbiddenTicks +
        actual.possession.receiverContactTicks,
      0,
    )
    assert.deepEqual(actual.possession.finalPads, [8, 8])
    assert.equal(actual.first.success, true)
    assert.ok(Math.abs(actual.first.freeFlightS - 0.056) < 1e-8)
    assert.ok(Math.abs(actual.first.exclusiveReceiverDualHoldS - 2.834) < 1e-8)
    assert.ok(Math.abs(actual.elapsedSeconds - 18) < 1e-8)
    const noStep = await play('#exchange-negative')
    assert.equal(noStep.acquisition.success, true)
    assert.equal(noStep.possession.success, false)
    assert.equal(noStep.first, undefined)
    assert.equal(noStep.success, false)
    assert.ok(Math.abs(noStep.elapsedSeconds - 13.2) < 1e-8)
    const noRelease = await play('#exchange-carry-no-release')
    assert.equal(noRelease.acquisition.success, true)
    assert.equal(noRelease.possession.success, true)
    assert.equal(noRelease.first.success, false)
    assert.equal(noRelease.success, false)
    assert.ok(Math.abs(noRelease.elapsedSeconds - 18) < 1e-8)
    console.log(
      'Actual offline acquired cradle/step/pass and independent no-step/no-release negative gates passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'table-tennis') {
    await visit('arena/table-tennis?mode=lab')
    await page.waitForFunction(
      () => ['ready', 'error'].includes(document.querySelector('#tt-status')?.dataset.state),
      null,
      { timeout: 180000 },
    )
    assert.equal(await page.locator('#tt-status').getAttribute('data-state'), 'ready')
    const canvas = page.locator('#tt-canvas')
    assert.equal(await canvas.getAttribute('data-actual-finger-bodies'), '14')
    assert.equal(await canvas.getAttribute('data-actual-palms'), '2')
    assert.equal(await canvas.getAttribute('data-physics-hz'), '4000')
    await page.locator('#tt-start').click()
    await page.waitForFunction(
      () => document.querySelector('#tt-status')?.dataset.state === 'finished',
      null,
      { timeout: 240000 },
    )
    assert.equal(await page.locator('#tt-score').textContent(), '1')
    assert.equal(await canvas.getAttribute('data-scored'), 'true')
    assert.equal(await canvas.getAttribute('data-energy-valid'), 'true')
    assert.equal(await canvas.getAttribute('data-grip-retained'), 'true')
    assert.equal(await canvas.getAttribute('data-recovered'), 'true')
    assert.match(await page.locator('#tt-speed').textContent(), /Measured · [0-9.]+×/)
    assert.equal(await page.locator('#tt-time').textContent(), '3.00 s')
    await page.locator('#tt-mode').selectOption('passive')
    await page.locator('#tt-start').click()
    await page.waitForFunction(() => document.querySelector('#tt-attempts')?.textContent === '2', null, {
      timeout: 240000,
    })
    assert.equal(await page.locator('#tt-score').textContent(), '1')
    assert.equal(await canvas.getAttribute('data-scored'), 'false')
    await page.locator('#tt-mode').selectOption('active')
    await page.locator('#tt-feed').selectOption('9')
    await page.locator('#tt-command').fill('return the ball')
    await page.locator('#tt-command-run').click()
    await page.waitForFunction(() => document.querySelector('#tt-attempts')?.textContent === '3', null, {
      timeout: 240000,
    })
    assert.equal(await canvas.getAttribute('data-scored'), 'false')
    assert.equal(await canvas.getAttribute('data-recovered'), 'true')
    assert.equal(await page.locator('#tt-score').textContent(), '1')
    console.log(
      'Actual offline articulated table tennis legal/passive/heldout miss, honest physical timing and recovery passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'research-ledger') {
    await visit('training')
    const research = page.getByRole('region', { name: 'Evidence before promotion' })
    await research.getByLabel('Filter research by task').selectOption({ label: 'Volleyball' })
    await research.getByLabel('Filter research by runtime').selectOption('cuda')
    assert.match(await research.getByRole('list', { name: 'Measured results' }).innerText(), /32\/32/)
    const download = page.waitForEvent('download')
    await research.getByRole('button', { name: 'Export evidence dossier' }).click()
    const dossier = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    assert.equal(dossier.entry.id, 'volley-ppo')
    assert.equal(dossier.releaseEligible, false)
    assert.equal(dossier.sourceCommit, '8943bbeeb29bd18e0be733cba9704318a1c75f54')
    await research
      .getByLabel('Verify a local report copy')
      .setInputFiles('docs/evidence/volleyball-reference/initial-eval.json')
    await research.getByRole('status').filter({ hasText: 'Exact byte match' }).waitFor()
    await research.getByLabel('Verify a local report copy').setInputFiles({
      name: 'counterfeit.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"clean":32}'),
    })
    await research.getByRole('status').filter({ hasText: 'No exact file match' }).waitFor()
    const recovery = page.getByRole('region', { name: 'Same reset task, different bodies' })
    assert.match(await recovery.locator('.recovery-overview').innerText(), /52\/52/)
    assert.match(await recovery.locator('.recovery-table').innerText(), /6\/13/)
    await recovery.getByLabel('Recovery benchmark body').selectOption('spot-ppo')
    await recovery.getByLabel('Recovery benchmark scenario').selectOption('axis-back')
    assert.match(await recovery.locator('.research-meta').innerText(), /Native fails strict gate/)
    assert.match(await recovery.locator('.research-meta').innerText(), /WASM fails strict gate/)
    assert.match(await recovery.locator('.research-meta').innerText(), /Parity passes/)
    const caseDownload = page.waitForEvent('download')
    await recovery.getByRole('button', { name: 'Export selected recovery evidence' }).click()
    const selectedCase = JSON.parse(await readFile(await (await caseDownload).path(), 'utf8'))
    assert.equal(selectedCase.model.id, 'spot-ppo')
    assert.equal(selectedCase.selected.id, 'axis-back')
    assert.equal(selectedCase.selected.native.qualified, false)
    assert.equal(selectedCase.selected.parity, true)
    assert.equal(selectedCase.releaseEligible, false)
    assert.equal(selectedCase.selected.native.trace.length, 30)
    assert.deepEqual(selectedCase.selected.native.failed, ['ground'])
    assert.deepEqual(selectedCase.selected.wasm.failed, ['ground'])
    assert.equal(selectedCase.reports.length, 5)
    await recovery.getByLabel('Recovery benchmark body').selectOption('g1-official')
    assert.match(await recovery.locator('.research-meta').innerText(), /Native passes strict gate/)
    console.log(
      'Actual offline evidence ledger, immutable provenance/hash, cross-body paired gate, real failed/positive case and dossier export passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'rgb-diagnostic') {
    await visit('g1-locomotion')
    const state = async (expected) => {
      await page.waitForFunction(
        (expected) =>
          [expected, 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
        expected,
        { timeout: 180000 },
      )
      assert.equal(
        await page.locator('#learned-status').getAttribute('data-state'),
        expected,
        await page.locator('#learned-error').textContent(),
      )
    }
    const submit = async (text) => {
      await page.locator('#learned-language-input').fill(text)
      await page.locator('#learned-language-run').click()
    }
    const noMotion = async (text) => {
      await submit(text)
      assert.match(await page.locator('#learned-language-feedback').textContent(), /read-only/)
      assert.equal(parseFloat(await page.locator('#learned-time').textContent()), 0)
      assert.equal(parseFloat(await page.locator('#learned-distance').textContent()), 0)
      await state('ready')
    }
    await state('ready')
    assert.equal(await page.locator('#learned-grounder').inputValue(), 'baseline')
    assert.match(
      await page.locator('#learned-model-status').textContent(),
      /ready.*diagnostic queries only/,
    )
    await page.locator('#learned-grounder').selectOption('learned')
    await noMotion('walk toward red')
    await noMotion('if red is visible, walk forward, otherwise stand')
    await page.locator('#learned-marker-challenge').selectOption('dim')
    const before = await page.locator('#learned-sensor-preview').evaluate((c) => c.toDataURL())
    await page.locator('#learned-cover-red').check()
    const covered = await page.locator('#learned-sensor-preview').evaluate((c) => c.toDataURL())
    assert.notEqual(covered, before)
    assert.doesNotMatch(await page.locator('#learned-scene-reading').textContent(), /red [0-9.]+ m/)
    await page.locator('#learned-cover-red').uncheck()
    await page.locator('#learned-marker-challenge').selectOption('clutter')
    await noMotion('walk forward for 1 second')
    await submit('what can you see')
    assert.match(
      await page.locator('#learned-language-feedback').textContent(),
      /^Diagnostic RGB reading only:/,
    )
    assert.match(await page.locator('#learned-scene-reading').textContent(), /uncertain.*red/)
    assert.equal(parseFloat(await page.locator('#learned-time').textContent()), 0)
    await page.locator('#learned-grounder').selectOption('baseline')
    await noMotion('walk forward for 1 second')
    await page.locator('#learned-marker-challenge').selectOption('plain')
    await submit('if red is visible, walk forward for 1 second, otherwise stand')
    await state('done')
    assert.match(await page.locator('#learned-language-feedback').textContent(), /Plan complete/)
    assert.ok(parseFloat(await page.locator('#learned-distance').textContent()) > 0.15)
    console.log(
      'Actual offline learned camera diagnostics, blocked motion/conditional, fresh occlusion, clutter abstention and original physical baseline conditional passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'side-on-badminton') {
    await visit('arena/badminton-return')
    await page.waitForFunction(
      () => ['ready', 'error'].includes(document.querySelector('#bd-status')?.dataset.state),
      null,
      { timeout: 180000 },
    )
    assert.equal(
      await page.locator('#bd-status').getAttribute('data-state'),
      'ready',
      await page.locator('#bd-error').textContent(),
    )
    const canvas = page.locator('#bd-canvas')
    assert.equal(await page.locator('#bd-mode').inputValue(), 'game')
    assert.equal(await canvas.getAttribute('data-players'), '2')
    await page.locator('#bd-mode').selectOption('rally')
    await page.locator('#bd-start').click()
    await page.waitForFunction(
      () => document.querySelector('#bd-status')?.dataset.state === 'finished',
      null,
      { timeout: 240000 },
    )
    assert.ok(Number(await canvas.getAttribute('data-hits')) >= 6)
    await page.locator('#bd-mode').selectOption('active')
    await page.waitForFunction(() => document.querySelector('#bd-canvas')?.dataset.players === '1')
    assert.equal(await canvas.getAttribute('data-actual-finger-bodies'), '14')
    assert.equal(await canvas.getAttribute('data-actual-palms'), '2')
    assert.equal(await canvas.getAttribute('data-physics-hz'), '2000')
    assert.equal(
      await canvas.getAttribute('data-equipment-visual'),
      'open-16-feather-shuttle-woven-racket',
    )
    assert.equal(await page.locator('.research-breadcrumb a').count(), 1)
    assert.equal(
      await page.locator('#bd-start').evaluate((button) => Boolean(button.closest('a'))),
      false,
    )
    await page.locator('#bd-start').click()
    await page.waitForFunction(
      () => document.querySelector('#bd-status')?.dataset.state === 'finished',
      null,
      { timeout: 240000 },
    )
    assert.equal(await page.locator('#bd-score').textContent(), '1')
    assert.equal(await canvas.getAttribute('data-scored'), 'true')
    assert.equal(await canvas.getAttribute('data-energy-valid'), 'true')
    assert.equal(await canvas.getAttribute('data-grip-retained'), 'true')
    assert.equal(await canvas.getAttribute('data-recovered'), 'true')
    assert.match(await page.locator('#bd-speed').textContent(), /Measured · [0-9.]+×/)
    assert.equal(await page.locator('#bd-time').textContent(), '3.00 s')
    await page.locator('#bd-mode').selectOption('passive')
    await page.locator('#bd-start').click()
    await page.waitForFunction(() => document.querySelector('#bd-attempts')?.textContent === '2', null, {
      timeout: 240000,
    })
    assert.equal(await page.locator('#bd-score').textContent(), '1')
    assert.equal(await canvas.getAttribute('data-scored'), 'false')
    await page.locator('#bd-mode').selectOption('active')
    await page.locator('#bd-feed').selectOption('6')
    await page.locator('#prompt').fill('return the shuttle')
    await page.locator('#run').click()
    await page.waitForFunction(() => document.querySelector('#bd-attempts')?.textContent === '3', null, {
      timeout: 240000,
    })
    assert.equal(await canvas.getAttribute('data-scored'), 'true')
    assert.equal(await canvas.getAttribute('data-recovered'), 'true')
    assert.equal(await page.locator('#bd-score').textContent(), '2')
    console.log(
      'Actual offline articulated free-racket badminton legal/passive/adjusted wrist, measured solver speed and recovery passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'v2-diagnostic') {
    await visit('g1-locomotion')
    const state = async (expected) => {
      await page.waitForFunction(
        (expected) =>
          [expected, 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
        expected,
        { timeout: 180000 },
      )
      assert.equal(
        await page.locator('#learned-status').getAttribute('data-state'),
        expected,
        await page.locator('#learned-error').textContent(),
      )
    }
    const submit = async (text) => {
      await page.locator('#learned-language-input').fill(text)
      await page.locator('#learned-language-run').click()
    }
    const noMotion = async (text) => {
      await submit(text)
      assert.match(await page.locator('#learned-language-feedback').textContent(), /read-only/)
      assert.equal(parseFloat(await page.locator('#learned-time').textContent()), 0)
      assert.equal(parseFloat(await page.locator('#learned-distance').textContent()), 0)
      await state('ready')
    }
    await state('ready')
    assert.equal(await page.locator('#learned-grounder').inputValue(), 'baseline')
    assert.match(await page.locator('#learned-model-status').textContent(), /V2 visibility veto ready/)
    await page.locator('#learned-grounder').selectOption('learned')
    await page.locator('#learned-marker-challenge').selectOption('dim')
    const v1dim = await page.locator('#learned-scene-reading').textContent()
    const pixel = await page.locator('#learned-sensor-preview').evaluate((c) => c.toDataURL())
    await page.locator('#learned-grounder').selectOption('visibility-v2')
    assert.equal(await page.locator('#learned-scene-reading').textContent(), v1dim)
    assert.equal(await page.locator('#learned-sensor-preview').evaluate((c) => c.toDataURL()), pixel)
    await noMotion('walk toward red')
    await noMotion('if red is visible, walk forward, otherwise stand')
    await noMotion('walk forward for 1 second')
    await page.locator('#learned-cover-red').check()
    assert.notEqual(await page.locator('#learned-sensor-preview').evaluate((c) => c.toDataURL()), pixel)
    assert.doesNotMatch(await page.locator('#learned-scene-reading').textContent(), /red [0-9.]+ m/)
    await page.locator('#learned-cover-red').uncheck()
    await page.locator('#learned-marker-challenge').selectOption('clutter')
    await submit('what can you see')
    assert.match(
      await page.locator('#learned-language-feedback').textContent(),
      /^Diagnostic RGB reading only:/,
    )
    assert.match(await page.locator('#learned-scene-reading').textContent(), /uncertain.*red/)
    await noMotion('stand')
    await page.locator('#learned-grounder').selectOption('baseline')
    await noMotion('walk forward for 1 second')
    await page.locator('#learned-marker-challenge').selectOption('plain')
    await submit('if red is visible, walk forward for 1 second, otherwise stand')
    await state('done')
    assert.match(await page.locator('#learned-language-feedback').textContent(), /Plan complete/)
    assert.ok(parseFloat(await page.locator('#learned-distance').textContent()) > 0.15)
    console.log(
      'Actual offline V2 optional read-only diagnostic, V1 dim parity, real occlusion/clutter abstention, all language movement blocked and original physical conditional passed',
    )
    assert.deepEqual(errors, [])
  }
  if (segment === 'all' || segment === 'flex-qualification') {
    await visit('flex')
    await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'ready')
    assert.match(await page.locator('#flex-portable-proof').textContent(), /1,246 contact ticks agree/)
    assert.match(
      await page.locator('#flex-nedo-status').textContent(),
      /No NeDO solver has been executed/,
    )
    await page.locator('img[src*="flex-qualification.svg"]').scrollIntoViewIfNeeded()
    await page.locator('img[src*="flex-qualification.svg"]').evaluate((img) => img.decode())
    await page.getByLabel('Elastic modulus').selectOption('medium')
    await page.getByRole('button', { name: 'Drop ball' }).click()
    await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
    assert.match(await page.locator('#flex-peak').innerText(), /18.8 cm/)
    assert.equal(await page.locator('#flex-contact').innerText(), 'Observed')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download measured trial' }).click()
    const actual = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    assert.equal(actual.modelSha256, '579eb25f5a626812900264f6722dc76aa02292bc7664df28d1700a8d83ba2a22')
    assert.equal(actual.trial.contactSteps, 1246)
    assert.equal(actual.trial.anchorDrift, 0)
    assert.equal(actual.trial.simulatedSeconds, 3)
    assert.ok(Math.abs(actual.trial.peakCenterSag - 0.1881478033351648) < 1e-9)
    await page.setViewportSize({ width: 375, height: 850 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    console.log(
      'Actual offline conventional medium flex trial, measured export matches source reference, mobile and explicit unexecuted NeDO research boundary passed',
    )
    assert.deepEqual(errors, [])
  }
  assert.deepEqual(errors, [])
  if (segment === 'all')
    console.log(
      'Standalone launcher, port reuse, offline tour, adapted arms, actual G1 gym shot, paired G1 defensive contact/recovery, standard-ball volleyball exchange, physical basketball possession, G1 badminton research, penalty shootout, volleyball match, deformables, G1 poses, linked two-step movement, official learned G1 live command changes, actual grounded RGB language, reciprocal physical basketball, matched dodgeball footwork, optional triple and acquired basketball, actual soccer and table tennis practice, recorded Training Lab and evidence ledger evidence passed.',
    )
} finally {
  await browser?.close()
  if (server?.exitCode === null) {
    const stopped = once(server, 'exit')
    server.kill()
    await stopped
  }
  await rm(root, { force: true, recursive: true })
}
