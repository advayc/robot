import type { LocomotionManifest } from './locomotion-contract'

export type LocomotionBackend = 'webgpu' | 'wasm'
type Response = { backend: LocomotionBackend; controls?: Float32Array }
type Pending = {
  resolve: (value: Response) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** A dedicated, lazily-created worker keeps continuous inference separate from the VLA. */
export class LocomotionClient {
  private worker = new Worker(new URL('/runtime/locomotion-worker.js', window.location.origin), {
    type: 'module',
    name: 'robot-locomotion',
  })
  private pending = new Map<number, Pending>()
  private id = 0
  private closed = false
  backend: LocomotionBackend = 'wasm'
  constructor() {
    this.worker.onmessage = ({ data }) => {
      const request = this.pending.get(data.id)
      if (!request) return
      this.pending.delete(data.id)
      clearTimeout(request.timer)
      if (data.error) request.reject(new Error(data.error))
      else request.resolve(data.result)
    }
    this.worker.onerror = () =>
      this.close('The locomotion inference worker stopped. Reimport the policy.')
    this.worker.onmessageerror = () => this.close('Invalid response from the locomotion worker.')
  }
  private request(data: Record<string, unknown>, timeout: number) {
    if (this.closed)
      return Promise.reject(new Error('Reimport the locomotion policy before trying again.'))
    return new Promise<Response>((resolve, reject) => {
      const id = ++this.id
      const timer = setTimeout(() => {
        this.close('Locomotion inference timed out. Reimport the policy to retry.')
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.worker.postMessage({ id, ...data })
    })
  }
  async load(manifest: LocomotionManifest, weights: Uint8Array) {
    const result = await this.request({ manifest, weights }, 90000)
    this.backend = result.backend
  }
  async predict(observation: Float32Array) {
    const result = await this.request({ observation }, 10000)
    this.backend = result.backend
    if (!result.controls) throw new Error('Locomotion worker returned no controls.')
    return result.controls
  }
  close(reason = 'The locomotion model was replaced.') {
    if (this.closed) return
    this.closed = true
    this.worker.terminate()
    for (const request of this.pending.values()) {
      clearTimeout(request.timer)
      request.reject(new Error(reason))
    }
    this.pending.clear()
  }
}
