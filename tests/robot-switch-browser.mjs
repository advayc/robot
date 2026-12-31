import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'

await withOfflinePage({ timeout: 60000, reducedMotion: 'reduce' }, async ({ page, url, errors }) => {
  const context = page.context()
  const requests = []
  page.on('request', (r) => {
    if (r.url().includes('/robots/')) requests.push(r.url())
  })
  const select = async (selector, joints, failed = false) => {
    await page.click(selector)
    await page.waitForSelector('#status[data-state="ready"]')
    assert.equal(await page.isVisible('#problem'), failed)
    assert.ok(await page.isHidden('#loading'))
    assert.ok(await page.isEnabled('#run'))
    assert.equal(await page.locator('#joints .joint').count(), joints)
  }
  await page.goto(url)
  await page.waitForSelector('#status[data-state="ready"]')
  await context.setOffline(true)
  await select('[data-robot=quad]', 7, true)
  assert.equal(page.url(), url)
  assert.ok(await page.isVisible('[data-robot=biped][aria-pressed=true]'))

  await context.setOffline(false)
  await page.route('**/robots/quad4.xml', (route) => route.fulfill({ body: '<mujoco' }), { times: 1 })
  await select('[data-robot=quad]', 7, true)
  await select('[data-robot=quad]', 4)
  await page.route('**/robots/quad.json', (route) => route.fulfill({ body: '{}' }), { times: 1 })
  await select('#variant', 4, true)
  assert.match(await page.textContent('#variant'), /4 servos/)
  await select('#variant', 6)
  await page.route('**/robots/spot.glb', (route) => route.abort('connectionreset'), { times: 1 })
  await select('[data-robot=spot]', 6, true)
  assert.ok(await page.isVisible('[data-robot=quad][aria-pressed=true]'))
  // A valid file for the wrong robot must not prevent the next retry.
  await page.route('**/robots/spot.glb', (r) => r.fulfill({ path: 'dist/robots/panda.glb' }), {
    times: 1,
  })
  await select('[data-robot=spot]', 6, true)
  await select('[data-robot=spot]', 12)
  await select('[data-robot=arms]', 18)

  requests.length = 0
  await context.setOffline(true)
  await select('[data-robot=quad]', 6)
  await select('#variant', 4)
  await select('[data-robot=biped]', 7)
  await select('[data-robot=spot]', 12)
  await select('[data-robot=arms]', 18)
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
})
