// Exercise both WASM consumers in the production export, including the
// dedicated worker. All responses, even the recovery paths, must stay local.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { withOfflinePage } from './offline-page.mjs'

await withOfflinePage({ timeout: 120000, reducedMotion: 'reduce' }, async ({ page, url, errors }) => {
  const binaries = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (/\.(wasm|gz)$/.test(path)) binaries.push(path.split('/').at(-1))
  })
  async function query() {
    await page.waitForFunction(() => {
      const status = document.querySelector('#status')
      return status?.dataset.state === 'ready' || status?.textContent === 'Unavailable'
    })
    assert.equal(
      await page.getAttribute('#status', 'data-state'),
      'ready',
      await page.textContent('#problem'),
    )
    await page.fill('#prompt', 'Which is closer, red or blue?')
    await page.press('#prompt', 'Enter')
    await page.waitForSelector('#status[data-state="done"]')
    assert.match(await page.textContent('#answer'), /red marker is nearer/)
  }

  // A strict host can disallow fetch(blob:...) independently on the page and
  // its dedicated worker. Both must use their local packed files successfully.
  for (const path of [url, url + 'runtime/policy-worker.js']) {
    await page.route(path, async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'Content-Security-Policy': "connect-src 'self'" },
      })
    })
  }

  // Playwright delivers the supplied bytes directly to fetch. Simulate HTTP
  // decoding on one response, leaving the other as a plain compressed file.
  await page.route(
    '**/mujoco*.wasm.gz',
    (route) => {
      const path = 'dist' + new URL(route.request().url()).pathname.slice(0, -3)
      return route.fulfill({ path, headers: { 'Content-Encoding': 'gzip' } })
    },
    { times: 1 },
  )
  await page.goto(url)
  await query()
  const packed = binaries.splice(0).sort()
  assert.equal(packed.length, 2)
  assert.match(packed[0], /^mujoco-.*\.wasm\.gz$/)
  assert.match(packed[1], /^ort-wasm-.*\.wasm\.gz$/)
  for (const name of packed) {
    const path = 'dist/runtime/assets/' + name
    const compressed = await readFile(path)
    const original = await readFile(path.slice(0, -3))
    assert.ok(compressed.length < original.length, name)
    assert.ok(gunzipSync(compressed).equals(original), name)
  }

  // Network failure and gzip containing non-Wasm data must both use the
  // original binaries, without changing the policy's answer.
  await page.route('**/mujoco*.gz', (route) => route.abort())
  const wrong = gzipSync('not a Wasm module')
  await page.route('**/ort-wasm*.gz', (route) => route.fulfill({ body: wrong }), { times: 1 })
  await page.reload()
  await query()
  assert.deepEqual(binaries.sort(), [...packed, ...packed.map((file) => file.slice(0, -3))].sort())

  // When neither copy loads, the Learn page can start a fresh worker.
  await page.goto(url + 'learn')
  await page.waitForSelector('#tokenizer .tokens')
  await page.selectOption('#camera-robot', 'arms')
  await page.route('**/ort-wasm*.gz', (route) => route.fulfill({ body: wrong.subarray(0, -4) }))
  await page.route('**/ort-wasm*.wasm', (route) => route.abort())
  await page.click('#load')
  await page.getByRole('button', { name: 'Try loading again' }).waitFor()
  assert.ok(await page.isVisible('#vision-error'))
  await page.unroute('**/ort-wasm*.wasm')
  await page.unroute('**/ort-wasm*.gz')
  await page.click('#load')
  await page.waitForFunction(() => document.querySelector('#out-task').textContent === 'stack')
  assert.match(await page.textContent('#out-target'), /red .* → green /)
  assert.deepEqual(errors, [])
})
