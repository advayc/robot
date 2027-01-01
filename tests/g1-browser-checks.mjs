import assert from 'node:assert/strict'
import { AxeBuilder } from '@axe-core/playwright'
import { withOfflinePage } from './offline-page.mjs'

export async function assertAccessible(page) {
  const axe = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    axe.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target) })),
    [],
  )
  return axe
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
  // Both sports publish the last completed physics ticks on the next render frame.
  const time = async () => {
    await page.waitForFunction(() => new Promise((resolve) => requestAnimationFrame(() => resolve(true))))
    return parseFloat(await page.locator('#learned-time').textContent())
  }
  const before = await time()
  await page.waitForTimeout(250)
  assert.equal(await time(), before)
  assert.equal(await page.locator('#learned-status').getAttribute('data-state'), 'paused')
}

export function withLearnedPage({ path = 'g1-locomotion', ...options }, run) {
  const settings = { reducedMotion: 'reduce', colorScheme: 'light', checkConsole: true, ...options }
  return withOfflinePage(settings, async ({ page, url, errors }) => {
    const control = (id) => page.locator('#learned-' + id)
    const text = (id) => control(id).textContent()
    const number = async (id) => parseFloat(await text(id))
    const state = (expected) => waitForLearnedState(page, expected)
    const snap = async (path, selector = '.learned-stage') => {
      if (path) await page.locator(selector).screenshot({ path })
    }
    await page.goto(url + path)
    await state('ready')
    assert.equal(await control('canvas').getAttribute('data-visual-triangles'), '393270')
    assert.equal(await control('canvas').getAttribute('data-mapped-bodies'), '30')
    await run({ page, errors, control, text, number, state, snap })
  })
}

export function withLanguagePage(run) {
  const options = { viewport: { width: 1050, height: 850 }, timeout: 180000 }
  return withLearnedPage(options, ({ control, text, number, ...session }) =>
    run({
      ...session,
      time: () => number('time'),
      distance: () => number('distance'),
      feedback: () => text('language-feedback'),
      sensor: () => text('scene-reading'),
      async submit(prompt) {
        await control('language-input').fill(prompt)
        await control('language-run').click()
      },
    }),
  )
}

export async function finishLearnedSport(page, errors, results) {
  await page.locator('#learned-reset').click()
  await waitForLearnedState(page, 'ready')
  assert.equal(parseFloat(await page.locator('#learned-time').textContent()), 0)
  await assertAccessible(page)
  await assertMobile(page, page.locator('#learned-start'))
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      { ...results, pausedWithoutAdvancing: true, mobileWidths: [390, 320], axe: 0, errors },
      null,
      2,
    ),
  )
}
