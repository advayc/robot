// Fail locally instead of discovering a Pages size rejection after upload.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

export const MAX_ASSET_BYTES = 25 * 1024 * 1024
export const MAX_ASSETS = 20_000
const MAX_DASHBOARD_ASSETS = 1_000
const require = createRequire(import.meta.url)

export async function checkCloudflare(directory = 'dist') {
  const files = []
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      assert.ok(!entry.isSymbolicLink(), 'Unexpected symlink: ' + child)
      if (entry.isDirectory()) await walk(child)
      else files.push({ path: child, bytes: (await stat(child)).size })
    }
  }
  await walk(directory)
  for (const path of [
    'index.html',
    '404.html',
    'arena.html',
    'arena/table-tennis.html',
    'arena/badminton.html',
    'arena/badminton-return.html',
    'arena/side-on-badminton/rally.xml',
    'arena/side-on-badminton/g1-side-on-badminton.xml',
    'arena/side-on-badminton/g1-side-on-badminton.json',
    'embodiments/g1.glb',
    'embodiments/g1-hands.glb',
    'policies/unitree-g1/velocity.onnx',
    'arena/volleyball.html',
    'arena/dodgeball.html',
    'arena/penalties.html',
    'arena/baseball.html',
    'runtime/side-on-badminton.js',
    'runtime/side-on-badminton-worker.js',
    'runtime/locomotion-worker.js',
    '_headers',
  ]) {
    assert.ok(
      files.some((file) => file.path === join(directory, path) && file.bytes > 0),
      'Missing export: ' + path,
    )
  }
  assert.ok(files.length <= MAX_ASSETS, 'Exceeded Pages Free file count: ' + files.length)
  const oversized = files.filter((file) => file.bytes > MAX_ASSET_BYTES)
  assert.equal(
    oversized.length,
    0,
    'Pages asset(s) too large:\n' + oversized.map((f) => f.path + ' ' + f.bytes + ' B').join('\n'),
  )
  for (const name of ['mujoco', 'ort-wasm-simd-threaded']) {
    const pattern = new RegExp(`[/\\\\]${name}-[^.]+\\.wasm$`)
    const originals = files.filter((file) => pattern.test(file.path))
    assert.equal(originals.length, 1, 'Missing or ambiguous WASM export for ' + name)
    const { path } = originals[0]
    assert.ok(gunzipSync(await readFile(path + '.gz')).equals(await readFile(path)), path)
  }
  const compressed = files.filter((f) => /[/\\]ort-wasm-simd-threaded\.asyncify.*\.gz$/.test(f.path))
  assert.equal(compressed.length, 1, 'Expected one compressed asyncify WASM asset')
  const original = await readFile(require.resolve('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm'))
  assert.ok(
    gunzipSync(await readFile(compressed[0].path)).equals(original),
    'Compressed WebGPU WASM differs from its original bytes',
  )
  assert.ok(
    (await readFile(join(directory, 'runtime/locomotion-worker.js'), 'utf8')).includes(
      compressed[0].path.split(/[/\\]/).pop(),
    ),
    'Worker must reference the exact compressed asset',
  )
  console.log(
    'Pages-ready:',
    files.length,
    'files,',
    (files.reduce((sum, file) => sum + file.bytes, 0) / 1024 ** 2).toFixed(2),
    'MiB total; largest',
    (Math.max(...files.map((file) => file.bytes)) / 1024 ** 2).toFixed(2),
    'MiB',
  )
  console.log('Lossless asyncify WASM:', original.length, '->', compressed[0].bytes, 'bytes')
  console.log(
    files.length <= MAX_DASHBOARD_ASSETS
      ? 'Dashboard ZIP upload file count fits.'
      : 'Use Wrangler rather than dashboard drag-and-drop (over 1,000 files).',
  )
}

if (process.argv[1] && new URL(process.argv[1], 'file:').href === import.meta.url) await checkCloudflare()
