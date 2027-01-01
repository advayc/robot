/**
 * Compile the existing browser-only simulator as independent ES modules.
 * Next owns routing, metadata, HTML, static export and deployment; this small
 * explicit bundling step keeps Emscripten/ONNX Web Workers out of server
 * modules and gives them stable same-origin entry points even in a portable ZIP.
 */
import { buildCourtMeshes } from './court-meshes.mjs'
import { build, context } from 'esbuild'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'

const require = createRequire(import.meta.url)
const outdir = 'public/runtime'

const options = {
  entryPoints: {
    index: 'src/main.ts',
    about: 'src/site/about.ts',
    learn: 'src/site/learn.ts',
    research: 'src/site/research.ts',
    embodiments: 'src/browser/embodiments.ts',
    arena: 'src/arena/humanoid/main.ts',
    match: 'src/arena/match/main.ts',
    carry: 'src/arena/humanoid-carry/main.ts',
    reciprocal: 'src/arena/humanoid-reciprocal/main.ts',
    'humanoid-defense': 'src/humanoid-defense/main.ts',
    'humanoid-pass': 'src/humanoid-pass/main.ts',
    flex: 'src/flex/main.ts',
    'humanoid-badminton': 'src/arena/humanoid-badminton/main.ts',
    'g1-locomotion': 'src/embodiments/learned-g1/main.ts',
    dodgeball: 'src/embodiments/learned-dodgeball/main.ts',
    soccer: 'src/embodiments/learned-soccer/main.ts',
    'table-tennis': 'src/arena/table-tennis/main.ts',
    'table-tennis-worker': 'src/arena/table-tennis/worker.ts',
    'side-on-badminton': 'src/arena/side-on-badminton/main.ts',
    'side-on-badminton-worker': 'src/arena/side-on-badminton/worker.ts',
    'side-on-badminton-training': 'src/arena/side-on-badminton/training.worker.ts',
    'policy-worker': 'src/model/worker.ts',
    'locomotion-worker': 'src/model/locomotion-worker.ts',
  },
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outdir,
  assetNames: 'assets/[name]-[hash]',
  chunkNames: 'chunks/[name]-[hash]',
  publicPath: '/runtime',
  minify: true,
  define: { 'import.meta.env.BASE_URL': '"/"' },
  // Emscripten's conditional Node branch must remain unreachable in browser
  // execution. Do not polyfill or bundle Node APIs into the simulator.
  external: ['node:*', 'module', 'fs', 'path', 'url', 'os', 'worker_threads'],
  loader: { '.wasm': 'file', '.woff2': 'file', '.woff': 'file' },
  plugins: [
    {
      name: 'browser-binary-url',
      setup(builder) {
        builder.onResolve({ filter: /\?url$/ }, ({ path }) => {
          const resolved = require.resolve(path.slice(0, -4))
          // This WebGPU-capable ORT binary exceeds Cloudflare's 25 MiB asset
          // limit. Compress its exact bytes at build time, not its model or
          // controller. The original WASM provider remains available.
          return path.endsWith('ort-wasm-simd-threaded.asyncify.wasm?url')
            ? { path: resolved + '.gz', namespace: 'compressed-wasm' }
            : { path: resolved }
        })
        builder.onLoad({ filter: /.*/, namespace: 'compressed-wasm' }, async ({ path }) => ({
          contents: gzipSync(await readFile(path.slice(0, -3)), { level: 9 }),
          loader: 'file',
          watchFiles: [path.slice(0, -3)],
        }))
      },
    },
  ],
}

// SVGs displayed as images cannot load a page's web fonts. Keep diagrams
// self-contained so the letterforms also survive the offline export.
async function buildDiagrams() {
  const font = await readFile('public/fonts/Excalifont-Regular.woff2', 'base64')
  const css =
    '<style>@font-face{font-family:Excalifont;src:url(data:font/woff2;base64,' +
    font +
    ')}text,tspan{font-family:Excalifont,sans-serif;font-weight:400}</style>'
  const dir = outdir + '/diagrams'
  await mkdir(dir, { recursive: true })
  for (const name of await readdir('public/media/diagrams')) {
    if (!name.endsWith('.svg')) continue
    const svg = await readFile('public/media/diagrams/' + name, 'utf8')
    await writeFile(
      dir + '/' + name,
      svg.includes('data:font/woff2;base64,') ? svg : svg.replace(/<svg[^>]*>/, (tag) => tag + css),
    )
  }
}

export async function buildBrowser({ watch = false } = {}) {
  await rm(outdir, { recursive: true, force: true })
  await mkdir(outdir, { recursive: true })
  await Promise.all([buildDiagrams(), buildCourtMeshes(outdir)])
  if (!watch) return build(options)
  const session = await context(options)
  await session.rebuild()
  await session.watch()
  return session
}

if (process.argv[1] && new URL(process.argv[1], 'file:').href === import.meta.url) await buildBrowser()
