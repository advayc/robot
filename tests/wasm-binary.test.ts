import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { decodeWasm } from '../src/model/wasm-binary'

test('the exact module is preserved from compressed and uncompressed hosting', () => {
  const wasm = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
  assert.equal(decodeWasm(wasm), wasm)
  assert.deepEqual(decodeWasm(gzipSync(wasm)), wasm)
})

test('the runtime rejects invalid or truncated payloads instead of initializing ORT', () => {
  assert.throws(() => decodeWasm(Uint8Array.from([0, 0x61, 0x73])))
  assert.throws(() => decodeWasm(gzipSync(new Uint8Array([1, 2, 3]))))
  assert.throws(() => decodeWasm(Uint8Array.from([0x1f, 0x8b, 0x00])))
})
