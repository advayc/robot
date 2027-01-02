import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { downloadJson, withOfflinePage } from './offline-page.mjs'
import { assertAccessible } from './g1-browser-checks.mjs'
import { checkDiagram } from './measured-run.mjs'

const options = {
  viewport: { width: 1230, height: 900 },
  acceptDownloads: true,
  chromeExecutable: process.env.CHROME_EXECUTABLE,
}
await withOfflinePage(options, async ({ page, url, errors, browser }) => {
  const computeRequests = []
  await page.addInitScript(() => {
    window.__labGpuProbe = { supported: Boolean(navigator.gpu?.requestAdapter), calls: 0, wrapped: false }
    if (navigator.gpu?.requestAdapter) {
      const gpu = navigator.gpu,
        original = gpu.requestAdapter
      try {
        Object.defineProperty(gpu, 'requestAdapter', {
          value: (...args) => {
            window.__labGpuProbe.calls++
            return Reflect.apply(original, gpu, args)
          },
        })
        window.__labGpuProbe.wrapped = true
      } catch {}
    }
  })
  page.on('request', (r) => {
    if (/\.(onnx|wasm)(?:$|\?)/i.test(r.url()) || /runtime\/.*worker|\/api\/(train|gpu)/i.test(r.url()))
      computeRequests.push(r.url())
  })
  await page.goto(url + 'training')
  await page.getByRole('heading', { name: 'Train. Measure. Repeat.' }).waitFor()
  assert.match(await page.title(), /Training lab/i)
  assert.match(await page.locator('.lab-metrics:not(.recovery-overview)').innerText(), /16\/16/)
  if (process.env.TRAINING_LAB_SCREENSHOT) {
    await page.screenshot({ path: process.env.TRAINING_LAB_SCREENSHOT, fullPage: true })
  }
  await page.getByLabel('Recorded experiment').selectOption('multi')
  assert.match(await page.locator('.lab-metrics:not(.recovery-overview)').innerText(), /56\/56/)
  await page.getByLabel('Recorded experiment').selectOption('biped4')
  assert.match(await page.locator('.lab-metrics:not(.recovery-overview)').innerText(), /15\/16/)
  await page.getByLabel('Physics backend').selectOption('cpu')
  await page.getByLabel('PyTorch device').selectOption('cpu')
  await page.getByLabel('Parallel worlds').fill('65')
  assert.equal(await page.getByRole('button', { name: 'Download Colab notebook' }).isDisabled(), true)
  await page.getByLabel('Parallel worlds').fill('4')
  const nb = await downloadJson(page, page.getByRole('button', { name: 'Download Colab notebook' }))
  assert.ok(nb.cells.some((c) => c.source.join('').includes('"--worlds","4"')))
  await page.getByLabel('Load config').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"kind":"bad"}'),
  })
  await page.getByRole('status').filter({ hasText: 'Import rejected' }).waitFor()
  await page
    .getByLabel('Evaluation report')
    .setInputFiles('reports/locomotion/quad-t4-ppo-evaluation.json')
  await page.getByRole('status').filter({ hasText: 'Report structure and counts checked' }).waitFor()
  assert.match(await page.locator('.lab-provenance').innerText(), /self|structural/)
  await page
    .getByLabel('Manifest and ONNX')
    .setInputFiles([
      'public/policies/locomotion/quad-t4/quad-ppo.json',
      'public/policies/locomotion/quad-t4/quad-ppo.onnx',
    ])
  await page.getByRole('status').filter({ hasText: 'Matching SHA-256' }).waitFor()
  await page.getByLabel('Checkpoint fingerprint', { exact: false }).count()
  await page.getByLabel('Checkpoint', { exact: true }).setInputFiles({
    name: 'local.pt',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('checkpoint bytes'),
  })
  await page.getByRole('status').filter({ hasText: 'Checkpoint fingerprinted only' }).waitFor()
  const diagram = (scope, name, types) =>
    checkDiagram(scope.locator('img[src="/runtime/diagrams/' + name + '.svg"]'), url, name, types)
  await diagram(page, 'training-lab')
  // The evidence ladder is read-only and includes actual failed GPU outcomes.
  const research = page.getByRole('region', { name: 'Evidence before promotion' })
  await research.getByLabel('Filter research by task').selectOption({ label: 'Volleyball' })
  await research.getByLabel('Filter research by runtime').selectOption('cuda')
  assert.match(
    await research.locator('.research-detail').innerText(),
    /Whole-body volleyball synthetic PPO/,
  )
  const values = await research.getByRole('list', { name: 'Measured results' }).innerText()
  assert.match(values, /0\/32/)
  assert.match(values, /32\/32/)
  assert.match(values, /61,440/)
  const evidenceDossier = await downloadJson(
    page,
    research.getByRole('button', { name: 'Export evidence dossier' }),
  )
  assert.equal(evidenceDossier.entry.id, 'volley-ppo')
  assert.equal(evidenceDossier.releaseEligible, false)
  assert.equal(evidenceDossier.sourceCommit, '8943bbeeb29bd18e0be733cba9704318a1c75f54')
  assert.deepEqual(
    evidenceDossier.entry.metrics.map((m) => [m.value, m.total ?? null]),
    [
      [2304, null],
      [0, 32],
      [32, 32],
      [61440, null],
      [0, 32],
      [32, 32],
      [2719, null],
    ],
  )
  assert.equal(evidenceDossier.reportLinks.length, 4)
  await research
    .getByLabel('Verify a local report copy')
    .setInputFiles('docs/evidence/volleyball-reference/initial-eval.json')
  const exactMatchStatus = research.getByRole('status').filter({ hasText: 'Exact byte match' })
  await exactMatchStatus.waitFor()
  const actualMatchMessage = await exactMatchStatus.innerText()
  await research.getByLabel('Verify a local report copy').setInputFiles({
    name: 'counterfeit.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"clean":32}'),
  })
  const mismatchStatus = research.getByRole('status').filter({ hasText: 'No exact file match' })
  await mismatchStatus.waitFor()
  const actualMismatchMessage = await mismatchStatus.innerText()
  await research.getByLabel('Filter research by runtime').selectOption('browser')
  await research.getByText('No recorded entries match these filters.').waitFor()
  await research.getByLabel('Filter research by task').selectOption('all')
  await research.getByLabel('Filter research by runtime').selectOption('all')
  await diagram(research, 'research-ladder', ['arrow'])
  const recovery = page.getByRole('region', { name: 'Same reset task, different bodies' })
  assert.match(await recovery.locator('.recovery-overview').innerText(), /52\/52/)
  assert.match(await recovery.locator('.recovery-table').innerText(), /6\/13/)
  await recovery.getByLabel('Recovery benchmark body').selectOption('spot-ppo')
  await recovery.getByLabel('Recovery benchmark scenario').selectOption('axis-back')
  assert.match(await recovery.locator('.research-meta').innerText(), /Native fails strict gate/)
  assert.match(await recovery.locator('.research-meta').innerText(), /WASM fails strict gate/)
  assert.match(await recovery.locator('.research-meta').innerText(), /Parity passes/)
  assert.match(await recovery.locator('.recovery-case').innerText(), /native ground; WASM ground/)
  const selectedRecovery = await downloadJson(
    page,
    recovery.getByRole('button', { name: 'Export selected recovery evidence' }),
  )
  assert.equal(selectedRecovery.model.id, 'spot-ppo')
  assert.equal(selectedRecovery.selected.id, 'axis-back')
  assert.equal(selectedRecovery.selected.native.qualified, false)
  assert.equal(selectedRecovery.selected.parity, true)
  assert.equal(selectedRecovery.releaseEligible, false)
  assert.equal(selectedRecovery.selected.native.trace.length, 30)
  assert.equal(
    selectedRecovery.configSha256,
    'c256df2d3df1ee70f4e57b95ed68de40b46d02e0d15fbdba533f9552c322a38f',
  )
  assert.deepEqual(selectedRecovery.selected.native.failed, ['ground'])
  assert.deepEqual(selectedRecovery.selected.wasm.failed, ['ground'])
  assert.equal(selectedRecovery.reports.length, 5)
  await recovery.getByLabel('Recovery benchmark body').selectOption('g1-official')
  assert.match(await recovery.locator('.research-meta').innerText(), /Native passes strict gate/)
  await diagram(recovery, 'embodiment-recovery-benchmark', [])
  const desktopAxe = await assertAccessible(page)
  await page.getByRole('button', { name: /Switch to (dark|light) mode/ }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    '390px mobile width',
  )
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile width')
  await page.setViewportSize({ width: 320, height: 780 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Narrow mobile research width',
  )
  const mobileAxe = await assertAccessible(page)
  const gpuProbe = await page.evaluate(() => window.__labGpuProbe)
  assert.equal(gpuProbe.calls, 0)
  assert.deepEqual(computeRequests, [])
  assert.deepEqual(errors, [])
  if (process.env.TRAINING_RESEARCH_PROOF) {
    const proof = {
      schemaVersion: 1,
      kind: 'actual-training-lab-production-browser',
      sourceCommit: process.env.TRAINING_RESEARCH_SOURCE ?? null,
      basePublicPR8: '1324525638ba06b89714809145b643cf68c7f12e',
      route: '/training',
      staticHtmlSha256: createHash('sha256')
        .update(await readFile('dist/training.html'))
        .digest('hex'),
      chromium: browser.version(),
      evidenceDossier: {
        sourceCommit: evidenceDossier.sourceCommit,
        id: evidenceDossier.entry.id,
        releaseEligible: evidenceDossier.releaseEligible,
        observedMetrics: evidenceDossier.entry.metrics.map((m) => ({
          label: m.label,
          value: m.value,
          total: m.total ?? null,
        })),
        reportHashes: evidenceDossier.reportLinks.map((r) => r.sha256),
      },
      actualMatchMessage,
      actualMismatchMessage,
      recoveryDossier: {
        model: selectedRecovery.model.id,
        scenario: selectedRecovery.selected.id,
        configSha256: selectedRecovery.configSha256,
        releaseEligible: selectedRecovery.releaseEligible,
        nativeQualified: selectedRecovery.selected.native.qualified,
        wasmQualified: selectedRecovery.selected.wasm.qualified,
        failed: selectedRecovery.selected.native.failed,
        parity: selectedRecovery.selected.parity,
        sampledRootDifferenceM: selectedRecovery.selected.rootDifferenceM,
        traceSamples: selectedRecovery.selected.native.trace.length,
      },
      desktopAxeViolations: desktopAxe.length,
      mobileAxeViolations: mobileAxe.length,
      mobileWidths: [390, 375, 320],
      pageErrors: errors,
      computeRequests,
      gpuProbe,
      checks: [
        'actual static Next build, previous lab controls and artifact import/export',
        'research task/runtime filters including empty result',
        'actual failed CUDA dossier and byte-match/mismatch',
        'cross-body fixed-source-order rows, failed Spot and passed G1 case',
        'exact recorded case export, editable diagrams, theme and mobile',
        'no off-origin or compute-asset requests',
      ],
    }
    await writeFile(process.env.TRAINING_RESEARCH_PROOF, JSON.stringify(proof, null, 2) + '\n')
  }
  console.log('Training research no compute asset requests, GPU adapter calls:', JSON.stringify(gpuProbe))
  console.log(
    'Training lab static Next route, true evidence, export, invalid import, matching pair, checkpoint hash, diagram, research filters, frozen provenance, dossier and hash, cross-body benchmark, actual failed case, selected-case export, desktop/mobile Axe and width verified.',
  )
})
