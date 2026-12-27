// Full browser-engine episodes. Offsets change only the reset pose.
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { makeTrainedWorld } from '../src/arena/humanoid/trained'

const engine = await load()
const xml = readFileSync('public/arena/g1-basketball-dribble.xml')
const grid = [[0, 0, 0]]
for (const r of [0.5, 1, 2]) {
  for (let i = 0; i < 3; i++)
    for (const sign of [-1, 1]) grid.push([0, 1, 2].map((j) => (i === j ? r * sign : 0)))
  for (const a of [-r, r]) for (const b of [-r, r]) for (const c of [-r, r]) grid.push([a, b, c])
}
let seed = 605323
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return (4 * seed) / 2 ** 32 - 2
}
const random = Array.from({ length: 64 }, () => [noise(), noise(), noise()])
for (const range of ['close', 'long'] as const) {
  const world = await makeTrainedWorld(engine, xml, range)
  try {
    for (const [split, offsets] of Object.entries({ random, grid })) {
      const trials = offsets.map((offset) => {
        world.reset()
        for (let i = 0; i < 3; i++) world.d.qpos[36 + i] += offset[i] * 0.001
        engine.mj_forward(world.m, world.d)
        while (!world.finished) world.step()
        const r = world.result
        return {
          offset,
          scored: r.scored,
          upright: r.upright,
          missM: r.crossing,
          grip: r.holdBothFraction,
          releaseM: r.releaseHeight,
        }
      })
      console.log(
        JSON.stringify({
          range,
          split,
          shots: trials.length,
          made: trials.filter((s) => s.scored).length,
          recovered: trials.filter((s) => s.upright).length,
          both: trials.filter((s) => s.scored && s.upright).length,
          failures: trials.filter((s) => !(s.scored && s.upright)),
        }),
      )
    }
  } finally {
    world.dispose()
  }
}
