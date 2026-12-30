// Validate the built ONNX worker's provider selection and numerical parity
// on the same qualified quadruped export without starting the Three.js renderer.
// This is an inference-provider check, not a hardware benchmark.
import assert from 'node:assert/strict'
import { access } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const worker = '/runtime/locomotion-worker.js'
await access('dist' + worker)
const server = await preview()
const origin = new URL(server.resolvedUrls.local[0]).origin

async function probe(gpu) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      gpu ? '--enable-unsafe-webgpu' : '--disable-webgpu',
    ],
  })
  try {
    const page = await browser.newPage()
    const traffic = []
    await page.route('**/*', (r) => {
      const url = new URL(r.request().url())
      if (url.href === origin + '/locomotion-probe')
        return r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Local ONNX provider check</title>',
        })
      if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return r.continue()
      traffic.push(url.href)
      return r.abort()
    })
    await page.goto(origin + '/locomotion-probe')
    const result = await page.evaluate(async (worker) => {
      const root = '/policies/locomotion/quad-ppo'
      const [manifest, weights] = await Promise.all([
        fetch(root + '.json').then((r) => r.json()),
        fetch(root + '.onnx')
          .then((r) => r.arrayBuffer())
          .then((b) => new Uint8Array(b)),
      ])
      const engine = new Worker(worker, { type: 'module' })
      let id = 0
      const req = (data) =>
        new Promise((resolve, reject) => {
          const key = ++id
          const timer = setTimeout(() => reject(new Error('Worker timed out')), 60000)
          engine.onmessage = (event) => {
            if (event.data.id !== key) return
            clearTimeout(timer)
            if (event.data.error) reject(new Error(event.data.error))
            else resolve(event.data.result)
          }
          engine.onerror = (error) => {
            clearTimeout(timer)
            reject(new Error(error.message))
          }
          engine.postMessage({ id: key, ...data })
        })
      let adapter = false
      try {
        adapter = !!(await navigator.gpu?.requestAdapter())
      } catch {}
      try {
        const loaded = await req({ manifest, weights })
        const observations = [
          new Float32Array(manifest.observationSize),
          Float32Array.from({ length: manifest.observationSize }, (_, i) => Math.sin(i * 0.23) / 2),
        ]
        const outputs = []
        for (const observation of observations) {
          const result = await req({ observation })
          outputs.push({ backend: result.backend, controls: Array.from(result.controls) })
        }
        return {
          adapter,
          loaded: loaded.backend,
          outputs,
          bounds: [manifest.controlMin, manifest.controlMax],
        }
      } finally {
        engine.terminate()
      }
    }, worker)
    assert.deepEqual(traffic, [])
    assert.equal(result.outputs.length, 2)
    assert.notDeepEqual(result.outputs[0].controls, result.outputs[1].controls)
    for (const { controls } of result.outputs) {
      assert.equal(controls.length, result.bounds[0].length)
      controls.forEach((value, i) =>
        assert.ok(
          Number.isFinite(value) &&
            value >= result.bounds[0][i] - 1e-5 &&
            value <= result.bounds[1][i] + 1e-5,
        ),
      )
    }
    return result
  } finally {
    await browser.close()
  }
}
try {
  const cpu = await probe(false)
  assert.equal(cpu.loaded, 'wasm')
  assert.ok(cpu.outputs.every((o) => o.backend === 'wasm'))
  const automatic = await probe(true)
  const difference = Math.max(
    ...automatic.outputs.flatMap((o, i) =>
      o.controls.map((v, j) => Math.abs(v - cpu.outputs[i].controls[j])),
    ),
  )
  assert.ok(
    Number.isFinite(difference) && difference < 0.0001,
    'Provider outputs must agree to a small numerical tolerance',
  )
  console.log(
    JSON.stringify({
      blockedGpuProvider: cpu.loaded,
      adapterAvailable: automatic.adapter,
      selectedProvider: automatic.loaded,
      inferenceProviders: automatic.outputs.map((r) => r.backend),
      comparedWebGPU: automatic.outputs.some((r) => r.backend === 'webgpu'),
      maximumAbsoluteParityError: difference,
      note: 'An adapter can be software; this test does not establish GPU performance.',
    }),
  )
} finally {
  await server.close()
}
