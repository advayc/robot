import { spawn } from 'node:child_process'
import { buildBrowser } from './build-browser.mjs'

const session = await buildBrowser({ watch: true })
const next = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', ...process.argv.slice(2)],
  { stdio: 'inherit' },
)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => next.kill(signal))
next.once('exit', async (code) => {
  await session.dispose()
  process.exitCode = code ?? 0
})
