import { loadMujoco } from '../../browser/mujoco'
import { ASSETS, loadExact } from './contract'
import { createRally } from './rally.js'
import { runSession, type Session, type Update } from './training-loop'

const send = (event: Update) => self.postMessage(event)
self.onmessage = async ({ data }: MessageEvent<Session>) => {
  let simulation: ReturnType<typeof createRally> | undefined
  try {
    const [engine, xml] = await Promise.all([
      loadMujoco(),
      loadExact('/arena/side-on-badminton/rally.xml', ASSETS.rally),
    ])
    const court = createRally(engine, new TextDecoder().decode(xml))
    simulation = court
    runSession(
      data,
      (feed) => {
        const run = court.run(feed, 1)
        let result = run.next()
        while (!result.done) result = run.next()
        return result.value
      },
      send,
    )
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  } finally {
    simulation?.close()
  }
}
