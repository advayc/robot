// Every visible prompt, including both configurations of the same kit.
// Check the entire trajectory for a fall, a rejected step or an empty result.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { policy, makeWorld, roll } from './harness'
import { Director } from '../src/sim/director'
import { commandGroups, startCommands, demos, suggestions } from '../src/catalog'

const m = await policy()
let count = 0
try {
  if (process.argv[2]) await m.replace(await readFile(process.argv[2]))
  for (const kind of ['biped', 'quad', 'spot', 'arms'] as const) {
    for (const v of kind === 'quad' ? ([4, 6] as const) : ([4] as const)) {
      const w = await makeWorld(kind, v)
      const plans = [
        startCommands[kind],
        demos.find((k) => k.robot === kind)!.prompt,
        ...commandGroups(kind, v).flatMap((group) => group.commands),
      ]
      for (const suggestion of suggestions[kind]) assert.ok(plans.includes(suggestion), suggestion)
      try {
        for (const task of plans) {
          w.reset()
          const director = new Director(w, m)
          if (task.endsWith('home')) await roll(w, director, 'walk forward 10 cm')
          const r = await roll(w, director, task).catch((error) => {
            throw Error(kind + ' failed on “' + task + '”', { cause: error })
          })
          assert.ok(r.run > 0, kind + ' stopped on ' + task)
          if (task.endsWith('?')) assert.equal(w.time, 0, task)
          else assert.ok(w.time > 0, task)
          ++count
        }
        console.log(kind, w.m.nu + ' actuators', plans.length + ' prompts ran')
      } finally {
        w.dispose()
      }
    }
  }
} finally {
  await m.dispose()
}
console.log(count + ' examples and live demos completed')
