// Direct policy search on complete MuJoCo rallies. No changes to the shuttle,
// actuators or simulation rate. Fixed starting values make refits repeatable.
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { PLAYER_DOF } from '../src/arena/side-on-badminton/footwork.js'

const [output, model, selection = '20'] = process.argv.slice(2)
if (!output || !model || !Number.isInteger(+selection) || +selection < 1 || +selection > 20)
  throw Error('Expected report.json policy.json [checkpoint 1-20]')
const initial = {
  smash: 0.05,
  home: 0.435,
  deep: 3.41,
  pace: 0.028,
  power: 7.86,
  width: 0.665,
  shortChance: 0.25,
}
const bounds = {
  smash: [-0.02, 0.27],
  home: [0.36, 0.51],
  deep: [3.32, 3.52],
  pace: [0.021, 0.036],
  power: [7.6, 8.14],
  width: [0.595, 0.705],
  shortChance: [0.165, 0.35],
}
const policy = { ...initial }
const sim = createRally(
  await load(),
  readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'),
  undefined,
  policy,
)
const { d } = sim
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length
function point(seed, index) {
  const run = sim.run({ seed, server: (index >> 1) % 2, serviceRight: index % 2 === 0 }, 2000)
  const distance = [0, 0],
    retreat = [0, 0],
    depth = [0, 0]
  let peak = 0,
    joint = 0
  for (;;) {
    const { done, value } = run.next()
    for (let p = 0; p < 2; p++) {
      const b = p * PLAYER_DOF
      distance[p] += Math.hypot(d.qvel[b], d.qvel[b + 1]) / 2000
      retreat[p] += Math.max(0, -d.qvel[b + 1]) / 2000
      depth[p] = Math.max(depth[p], 1.96 - d.qpos[b + 1])
      peak = Math.max(peak, d.qfrc_constraint[b + 2])
      for (let j = 3; j < PLAYER_DOF; j++) joint = Math.max(joint, Math.abs(d.qvel[b + j]))
    }
    if (!done) continue
    const { contacts, clearances, winner, reason } = value
    const clean = contacts.filter((c, i) => c.face && c.cork && clearances[i] > 0)
    const speed = clean.length > 1 ? mean(clean.slice(1).map((c) => c.exitSpeed)) : 0
    const travel = mean(distance) / d.time
    const back = mean(retreat)
    const depthM = mean(depth)
    const reward =
      Math.min(11, clean.length) +
      6 * travel +
      back +
      2 * depthM +
      0.7 * speed +
      Number(reason === 'in') -
      7 * Number(winner === null) -
      3 * (contacts.length - clean.length) -
      Math.max(0, peak - 2600) / 450 -
      Math.max(0, joint - 21) / 2
    return { reward, hits: contacts.length, travel, back, depthM, speed, peak, joint }
  }
}
let state = 481206
const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
const rounds = []
let best = initial
try {
  for (let round = 1; round <= 20; round++) {
    const seed = Math.floor(4294967296 * rand())
    const delta = Object.entries(bounds).map(([k, [lo, hi]]) => [
      k,
      (hi - lo) * (rand() - 0.5) * (0.85 - 0.031 * round),
    ])
    function proposal(sign) {
      return Object.fromEntries(
        delta.map(([k, v]) => [
          k,
          +Math.min(bounds[k][1], Math.max(bounds[k][0], best[k] + sign * v)).toFixed(5),
        ]),
      )
    }
    // Play all three proposals against the same serve before updating.
    const trials = [best, proposal(-1), proposal(1)].map((params) => {
      Object.assign(policy, params)
      return { params, ...point(seed, round - 1) }
    })
    const winner = trials.reduce((a, b) => (b.reward > a.reward ? b : a))
    best = winner.params
    console.log(round, JSON.stringify(winner))
    rounds.push({ round, seed, rewards: trials.map((t) => t.reward), winner })
  }
  writeFileSync(
    output,
    JSON.stringify(
      {
        device: 'CPU · MuJoCo WASM',
        pointsPerCandidate: 1,
        selectedRound: +selection,
        initial,
        rounds,
      },
      (_, x) => (typeof x === 'number' ? +x.toFixed(5) : x),
      2,
    ) + '\n',
  )
  writeFileSync(model, JSON.stringify(rounds[+selection - 1].winner.params, null, 2) + '\n')
} finally {
  sim.close()
}
