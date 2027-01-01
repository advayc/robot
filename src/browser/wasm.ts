// Keep network requests on the original host. A blob URL would require
// additional connect-src permissions in both the page and the policy worker.
async function unpack(url: string, signal: AbortSignal) {
  if (!import.meta.env.PROD || typeof DecompressionStream === 'undefined') return url
  try {
    const response = await fetch(url + '.gz', { signal })
    if (response.ok && response.body) {
      // Fetch already decodes HTTP content encodings, even for a .gz URL.
      const bytes =
        response.headers.get('Content-Encoding')?.toLowerCase() === 'gzip'
          ? await response.arrayBuffer()
          : await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      if (WebAssembly.validate(bytes)) return bytes
    }
  } catch {
    // The runtime can still fetch the original file.
  }
  return url
}

export async function withWasm<T>(
  file: string,
  load: (source: Promise<string | ArrayBuffer>, signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController()
  const original = new URL(file, self.location.href).href
  const source = unpack(original, controller.signal)
  try {
    return await load(source, controller.signal)
  } finally {
    controller.abort()
    const bytes = await source
    // Emscripten can keep its options for the lifetime of the module. Detach
    // the input after compilation so the compiled runtime owns the only copy.
    if (bytes instanceof ArrayBuffer && bytes.byteLength && typeof structuredClone === 'function')
      structuredClone(null, { transfer: [bytes] })
  }
}
