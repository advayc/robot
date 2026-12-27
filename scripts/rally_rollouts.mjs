// Learn the racket command from *measured* changes in free shuttle velocity.
// Integrate only the contact window here. Qualification runs whole points.
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { PLAYER_DOF, SHUTTLE_OFFSET } from '../src/arena/side-on-badminton/footwork.js'
const [output, count = '26000', s = '671952'] = process.argv.slice(2)
const engine = await load()
const sim = createRally(engine, readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'))
let seed = Number(s)
function range(lo, hi) {
  seed = (1664525 * seed + 1013904223) >>> 0
  return lo + ((hi - lo) * seed) / 4294967296
}
const { m, d } = sim
const face = engine.mj_name2id(m, 5, 'racket_face0')
const cork = engine.mj_name2id(m, 5, 'shuttle_cork')
const rows = []
const T = 0.01,
  dt = 0.0005
function trial() {
  const h = range(0, 1),
    back = h < 0.13,
    high = h > 0.68,
    serve = h > 0.49 && h < 0.59
  const p = [
    -0.135 + (high ? range(0.18, 0.42) : back ? range(-0.35, -0.12) : range(0.506, 0.709)),
    -0.96 + (high ? range(0.12, 0.28) : back ? range(0.34, 0.52) : range(0.235, 0.41)),
    high ? range(1.35, 1.72) : serve ? range(0.83, 1.11) : range(0.73, 1.33),
  ]
  const v = serve ? [0, 0, -range(1.3, 3.3)] : [range(-1, 1), -range(1.5, 4.7), -range(1.8, 5.7)]
  const yaw = range(-0.36, 0.36),
    pitch = high ? range(0.12, 0.91) : range(0.55, 1.11),
    speed = range(2.4, 5.6)
  const action = [yaw, pitch, speed]
  const plan = sim.plan(p, action)
  const x = [...p],
    incoming = [...v]
  for (let i = 0; i < T / dt; i++) {
    for (let j = 0; j < 3; j++) x[j] -= dt * incoming[j]
    incoming[2] += dt * 9.81
    const a = 0.5 * (1 + Math.sqrt(1 - 0.0004 * Math.hypot(...incoming)))
    for (let j = 0; j < 3; j++) incoming[j] /= a
  }
  sim.feed(x, incoming)
  sim.motions[0] = { ...plan, hit: T }
  sim.target(0, 0)
  d.qpos.set(sim.goal.slice(0, PLAYER_DOF))
  d.qvel.set(sim.vel.slice(0, PLAYER_DOF))
  engine.mj_forward(m, d)
  let hit = false
  for (let i = 0; i < (T + 0.009) / dt; i++) {
    sim.step()
    if (!d.ncon || hit) continue
    const contacts = d.contact
    for (let j = 0; j < d.ncon; j++) {
      const c = contacts.get(j)
      hit = (c.geom1 === face && c.geom2 === cork) || (c.geom2 === face && c.geom1 === cork)
      c.delete()
      if (hit) break
    }
    contacts.delete()
  }
  if (!hit || d.qvel[SHUTTLE_OFFSET + 1] < 1) return
  const out = Array.from(d.qvel.slice(SHUTTLE_OFFSET, SHUTTLE_OFFSET + 3))
  rows.push([...p, ...v, ...out, ...action])
}
try {
  for (let i = 0; i < Number(count); i++) {
    trial()
    if ((i + 1) % 2000 === 0) console.log('Trials', i + 1, 'impacts', rows.length)
  }
  writeFileSync(output, JSON.stringify(rows.map((r) => r.map((x) => Number(x.toFixed(7))))))
} finally {
  sim.close()
}
