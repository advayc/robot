/**
 * Launch the same static Next export and HTTP server that the portable ZIP
 * launches; test and film captures must not depend on a separate dev bundler.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export async function preview() {
  const child = spawn('python3', ['scripts/serve.py', '--port', '0', '--no-open'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const cleanup = () => child.kill()
  process.once('exit', cleanup)
  const exit = once(child, 'exit').finally(() => process.removeListener('exit', cleanup))
  const lines = createInterface({ input: child.stdout })
  let url
  try {
    for await (const line of lines) {
      url = line.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
      if (url) break
    }
    if (!url) throw new Error('Static launcher did not report its loopback HTTP URL')
  } catch (error) {
    cleanup()
    await exit
    throw error
  }
  return {
    resolvedUrls: { local: [url] },
    async close() {
      cleanup()
      await exit
    },
  }
}
