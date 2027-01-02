import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview()
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1100, height: 820 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  // Exercise the actual command path without recording a test machine's microphone.
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        window.listening = this
      }
      abort() {
        this.aborted = true
      }
    }
    window.transcript = (transcript, final = true) => {
      const result = [{ transcript }]
      result.isFinal = final
      window.listening.onresult({ results: [result] })
    }
  })
  const ready = () =>
    page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'ready')
  const speak = page.locator('#speak')
  const prompt = page.locator('#prompt')
  await page.goto(url)
  await ready()
  assert.ok(await page.locator('#bar a[href="/arena"]').isVisible())
  assert.equal(await page.locator('#bar a[href="/research"]').count(), 1)
  const draft = await prompt.inputValue()
  await speak.click()
  await page.evaluate(() => window.transcript('Walk forward', false))
  assert.equal(await prompt.inputValue(), draft)
  assert.equal(await speak.getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.transcript('Turn right'))
  assert.equal(await prompt.inputValue(), draft)
  assert.equal(await speak.getAttribute('aria-pressed'), 'false')
  await speak.click()
  await page.evaluate(() => window.listening.onerror({ error: 'not-allowed' }))
  assert.match(await page.locator('#speech-status').innerText(), /microphone access/)
  await speak.click()
  await prompt.fill('Wave')
  assert.ok(await page.evaluate(() => window.listening.aborted))
  await page.evaluate(() => window.transcript('Take a step'))
  assert.equal(await prompt.inputValue(), 'Wave')
  await speak.click()
  await page.locator('[data-robot=spot]').click()
  await ready()
  assert.ok(await page.evaluate(() => window.listening.aborted))
  await page.evaluate(() => window.transcript('Dance'))
  assert.notEqual(await prompt.inputValue(), 'Dance')
  for (const name of ['biped', 'quad', 'spot', 'arms']) {
    await page.goto(url + '?robot=' + name)
    await ready()
    assert.equal(await page.locator(`[data-robot="${name}"]`).getAttribute('aria-pressed'), 'true')
    const command = await page.locator('#suggestions button').first().innerText()
    await page.selectOption('#speed', '4')
    if (name === 'arms') await page.locator('#suggestions button').first().click()
    else {
      await speak.click()
      await page.evaluate((text) => window.transcript(text), command)
    }
    assert.equal(await prompt.inputValue(), command)
    await page.waitForFunction(
      () => ['error', 'done'].includes(document.querySelector('#status')?.dataset.state),
      null,
      { timeout: 120000 },
    )
    assert.equal(
      await page.locator('#status').getAttribute('data-state'),
      'done',
      await page.locator('#problem').textContent(),
    )
    assert.ok(parseFloat(await page.locator('#time').textContent()) > 0)
    console.log(name, command, await page.locator('#time').textContent())
  }
  await page.click('#nav-research')
  await page.waitForURL(url + 'research')
  for (const name of ['simulator', 'basketball', 'badminton', 'matches']) {
    await page.locator('.studies a[href="#' + name + '"]').click()
    const entry = page.locator('#' + name)
    await entry.locator('img').evaluate((img) => img.decode())
    const picker = entry.locator('select')
    const count = await picker.locator('option').count()
    assert.ok(count >= 3)
    for (let i = 0; i < count; i++) {
      await picker.selectOption(String(i))
      const rows = entry.locator('.results li')
      const sport = await picker.locator('option:checked').innerText()
      const rounds = sport.startsWith('Dodgeball') ? 24 : 20
      assert.equal(await rows.count(), name === 'simulator' ? 4 : name === 'matches' ? rounds : 5)
      assert.doesNotMatch(await entry.innerText(), /NaN|undefined/)
      if (name !== 'simulator') assert.equal(await entry.locator('.selected').count(), 1)
    }
  }
  await page.locator('.studies a[href="#badminton"]').click()
  await page.locator('#badminton select').selectOption('1')
  assert.match(await page.locator('#badminton .selected').innerText(), /Round 1/)
  await page.goto(url + 'research#sports')
  await page.waitForFunction(() => document.querySelector('#sports')?.open)
  assert.equal(new URL(page.url()).hash, '#sports')
  await page.locator('#sports a[href*="?drill=forehand"]').click()
  await page.waitForFunction(() => document.querySelector('#bd-mode')?.value === 'active', null, {
    timeout: 90000,
  })
  assert.ok(await page.locator('#bd-feed').isVisible())
  await speak.click()
  await page.evaluate(() => window.transcript('Please hit a jump smash'))
  assert.equal(await page.locator('#bd-mode').inputValue(), 'smash')
  assert.equal(await prompt.inputValue(), 'Please hit a jump smash')
  assert.match(await page.locator('#answer').innerText(), /Jump smash/)
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = undefined
  })
  await page.goto(url)
  await ready()
  assert.ok(await speak.isHidden())
  await prompt.fill('Which marker is closest?')
  await page.click('#run')
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'done')
  assert.match(await page.locator('#answer').innerText(), /red|blue|green|yellow/i)
  assert.deepEqual(errors, [])
  console.log(
    'Spoken commands, cancellation, four physical routines, training history and keyboard fallback passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
