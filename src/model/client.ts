import type { Decision, Inference, Observation } from './types'

/** Keep text encoding off the physics/rendering thread. Requests never leave this origin. */
export class Client implements Inference {
  private worker = new Worker(new URL('/runtime/policy-worker.js', window.location.origin), {
    type: 'module',
    name: 'robot-policy',
  })
  private next = 0
  private pending = new Map<
    number,
    { resolve: (value: Decision) => void; reject: (reason: Error) => void }
  >()
  ready: Promise<unknown>
  constructor() {
    this.worker.onmessage = ({ data }) => {
      const task = this.pending.get(data.id)
      if (!task) return
      this.pending.delete(data.id)
      if (data.error) task.reject(new Error(data.error))
      else task.resolve(data.result)
    }
    this.worker.onerror = () => {
      for (const task of this.pending.values())
        task.reject(new Error('The inference worker stopped. Reload to try again.'))
      this.pending.clear()
    }
    this.ready = this.request({ base: new URL(import.meta.env.BASE_URL, document.baseURI).href })
  }
  private request(args: Record<string, unknown>): Promise<Decision> {
    return new Promise((resolve, reject) => {
      const id = ++this.next
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ id, ...args })
    })
  }
  async predict(input: Observation) {
    await this.ready
    return this.request({ input })
  }
  async replace(weights: Uint8Array) {
    await this.ready
    await this.request({ weights })
  }
}
