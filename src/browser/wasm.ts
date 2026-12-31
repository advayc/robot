// Plain static servers can serve these files without content-encoding rules.
// Use an object URL so the runtime doesn't retain the entire unpacked buffer.
async function unpack(url: string, signal: AbortSignal) {
  if (!import.meta.env.PROD || typeof DecompressionStream === 'undefined') return url
  try {
    const response = await fetch(url + '.gz', { signal })
    if (response.ok && response.body) {
      const bytes = response.body.pipeThrough(new DecompressionStream('gzip'))
      const file = await new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } }).blob()
      return URL.createObjectURL(file)
    }
  } catch {
    // The runtime can still fetch the original file.
  }
  return url
}

export async function withWasm<T>(
  file: string,
  load: (url: Promise<string>, signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController()
  const original = new URL(file, self.location.href).href
  const url = unpack(original, controller.signal)
  try {
    return await load(url, controller.signal)
  } finally {
    controller.abort()
    const blob = await url
    if (blob !== original) URL.revokeObjectURL(blob)
  }
}
