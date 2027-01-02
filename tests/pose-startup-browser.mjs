import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'

await withOfflinePage({ timeout: 120000, reducedMotion: 'reduce' }, async ({ page, url, errors }) => {
  const requests = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  const count = (path) => requests.filter((request) => request === path).length
  const ready = (id) => page.waitForSelector('#' + id + '[data-state="ready"]')
  const quad = page.locator('[data-robot=quad]')

  for (const robot of ['g1', 'go2']) {
    requests.length = 0
    await page.goto(url + '?robot=' + robot)
    if (robot === 'g1') {
      await ready('g1-state')
      await page.click('#select-go2')
    }
    await ready('model-state')
    assert.deepEqual(
      requests.filter((path) => /^\/(model|robots)\/|policy-worker\.js|ort-wasm/.test(path)),
      [],
    )

    await page.evaluate(() => {
      const lesson = { robot: 'quad', phrase: 'start the welcome ceremony', skill: 'stand' }
      localStorage.setItem('robot.training.v1', JSON.stringify(lesson))
    })
    if (robot === 'go2') {
      // The scene can render before the model. Only a completed failure allows retry.
      const gate = Promise.withResolvers()
      await page.route('**/model/policy.json', (route) => gate.promise.then(() => route.abort()), {
        times: 1,
      })
      await quad.click()
      await page.waitForSelector('#loading', { state: 'hidden' })
      assert.ok(await page.isDisabled('#run'))
      assert.ok(await quad.isDisabled())
      gate.resolve()
      await page.waitForSelector('#status[data-state="unavailable"]')
      assert.match(await page.textContent('#problem'), /language model/)
      assert.ok(await page.isDisabled('#run'))
      assert.ok(await quad.isEnabled())
    }
    await quad.click()
    await ready('status')
    assert.equal(new URL(page.url()).searchParams.get('robot'), 'quad')
    assert.equal(await quad.getAttribute('aria-pressed'), 'true')
    assert.equal(count('/robots/biped.xml'), 0)
    assert.equal(count('/robots/quad4.xml'), 1)
    await page.click('#train')
    await page.click('.saved-run')
    await page.waitForSelector('#status[data-state="done"]')
    assert.match(await page.textContent('#last-decision'), /Local example/)
    await page.click('[data-robot=biped]')
    await ready('status')
    assert.equal(count('/runtime/policy-worker.js'), robot === 'go2' ? 2 : 1)
    assert.equal(count('/model/policy.json'), robot === 'go2' ? 2 : 1)
  }

  // A missing pose module falls back to a usable simulator with the original retry URL.
  const command = 'Which is closer, red or blue?'
  const link = url + '?' + new URLSearchParams({ robot: 'go2', command })
  await page.route('**/runtime/chunks/workbench-*.js', (route) => route.abort(), { times: 1 })
  await page.goto(link)
  await ready('status')
  assert.equal(await page.getAttribute('#problem a', 'href'), link)
  assert.equal(await page.inputValue('#prompt'), command)
  await page.click('#run')
  await page.waitForSelector('#status[data-state="done"]')
  assert.match(await page.textContent('#answer'), /red marker is nearer/)
  assert.deepEqual(errors, [])
})
