// Smoke test the shipped ZIP outside the repository. No npm tree, Next server or
// Python ML packages are required in the extracted folder.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'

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
  assert.equal(home.status, 200)
  assert.equal(home.headers.get('X-Robot-Lab'), 'local')
  for (const path of ['scripts/serve.py', 'model/', 'checkpoints/policy.safetensors']) {
    assert.equal((await fetch(url + path)).status, 404, path)
  }
  const errors = []
  const channel =
    process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
  browser = await chromium.launch({
    channel,
    executablePath: process.env.CHROME_EXECUTABLE || undefined,
    args: ['--enable-unsafe-swiftshader'],
  })
  const context = await browser.newContext({
    viewport: { width: 1240, height: 800 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  await context.route('**/*', (r) => {
    const resource = new URL(r.request().url())
    if (!resource.href.startsWith(url) && !['data:', 'blob:'].includes(resource.protocol)) {
      errors.push(resource.href)
      return r.abort()
    }
    return r.continue()
  })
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
  await page.goto(url + 'arena')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready', null, {timeout: 180000})
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-mapped-bodies'), '30')
  await page.locator('#gym-shoot').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots')?.textContent === '1', null, {timeout:180000})
  assert.equal(await page.locator('#gym-makes').textContent(), '1')
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-hand-contact'), 'true')
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-upright'), 'true')
  await page.goto(url + 'humanoid-defense')
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'standing', null, {timeout:180000})
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-mapped-bodies'), '60')
  await page.getByRole('button', {name:'1 · Ready stance'}).click()
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'ready', null, {timeout:180000})
  await page.getByRole('button', {name:'2 · Release practice ball'}).click()
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'contacted', null, {timeout:180000})
  assert.equal(await page.locator('#humanoid-contact').innerText(), 'Blue left hand')
  await page.getByRole('button', {name:'3 · Recover upright'}).click()
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'done', null, {timeout:180000})
  assert.match(await page.locator('#humanoid-blue').innerText(), /2\/2.*8\/8/)
  assert.match(await page.locator('#humanoid-coral').innerText(), /2\/2.*8\/8/)
  await page.goto(url + 'arena/basketball')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  await page.waitForFunction(() => !document.querySelector('#arena-learned')?.disabled)
  await page.locator('#arena-learned').click()
  await page.waitForFunction(() => document.querySelector('#arena-shots')?.textContent === '1')
  assert.equal(await page.locator('#arena-makes').textContent(), '1')
  assert.equal(await page.locator('#arena-contact').textContent(), 'Yes')
  await page.goto(url + 'training')
  await page.waitForFunction(() => document.querySelector('.lab-metrics')?.innerText.includes('16/16'))
  await page.getByLabel('Recorded experiment').selectOption('multi')
  assert.match(await page.locator('.lab-metrics').innerText(), /56\/56/)
  await page.locator('img[src="/media/diagrams/training-lab.svg"]').evaluate(img => img.decode())
  await page.goto(url + 'arena/badminton')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  await page.waitForFunction(() => !document.querySelector('#arena-learned')?.disabled)
  await page.locator('#arena-learned').click()
  await page.waitForFunction(() => document.querySelector('#arena-shots')?.textContent === '1')
  assert.equal(await page.locator('#arena-makes').textContent(), '1')
  assert.equal(await page.locator('#arena-contact').textContent(), 'Active')
  await page.goto(url + 'flex')
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'ready')
  await page.getByLabel('Elastic modulus').selectOption('soft')
  await page.getByRole('button', { name: 'Drop ball' }).click()
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
  assert.match(await page.locator('#flex-peak').innerText(), /26.8 cm/)
  assert.equal(await page.locator('#flex-contact').innerText(), 'Observed')
  await page.goto(url + '?robot=g1')
  await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'ready')
  assert.equal(await page.locator('#g1-joints tr').count(), 29)
  await page.locator('#g1-crouch').click()
  await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'done')
  assert.ok(Math.abs(parseFloat(await page.locator('#g1-height').innerText()) - 0.760) < .003)
  await page.locator('#g1-stand').click()
  await page.waitForFunction(() => document.querySelector('#g1-state')?.dataset.state === 'done')
  assert.ok(Math.abs(parseFloat(await page.locator('#g1-height').innerText()) - 0.792) < .003)
  assert.deepEqual(errors, [])
  console.log('Standalone launcher, port reuse, offline tour, adapted arms, actual G1 gym shot, paired G1 defensive contact/recovery, basketball benchmark, badminton return, deformables, G1 poses, and recorded Training Lab evidence passed.')
} finally {
  await browser?.close()
  if (server?.exitCode === null) {
    const stopped = once(server, 'exit')
    server.kill()
    await stopped
  }
  await rm(root, { force: true, recursive: true })
}
