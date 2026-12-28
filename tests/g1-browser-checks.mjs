import assert from 'node:assert/strict'
import { AxeBuilder } from '@axe-core/playwright'

export async function assertAccessible(page) {
  const axe = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    axe.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
}

export async function assertMobile(page, control) {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await control.isVisible())
  }
}

export async function waitForLearnedState(page, expected) {
  await page.waitForFunction(
    (state) => [state, 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
    expected,
  )
  assert.equal(
    await page.locator('#learned-status').getAttribute('data-state'),
    expected,
    await page.locator('#learned-error').textContent(),
  )
}

export async function startAndCheckPause(page) {
  await page.locator('#learned-start').click()
  await waitForLearnedState(page, 'running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#learned-time').textContent) >= 0.4)
  await page.locator('#learned-pause').click()
  await waitForLearnedState(page, 'paused')
  const time = async () => parseFloat(await page.locator('#learned-time').textContent())
  const before = await time()
  await page.waitForTimeout(250)
  assert.equal(await time(), before)
}
