import { gunzipSync } from 'fflate'

// A legacy dev build or an HTTP server with Content-Encoding may already
// supply decoded bytes. Only accept the original WebAssembly module format.
export function decodeWasm(bytes: Uint8Array) {
  const binary = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes
  if (
    binary.length < 8 ||
    ![0, 0x61, 0x73, 0x6d, 1, 0, 0, 0].every((value, index) => binary[index] === value)
  )
    throw new Error('Invalid locomotion WebAssembly binary.')
  return binary
}
