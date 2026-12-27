// Sample the simulated joints and string bed at the physics rate, before playback interpolation.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import load from '@mujoco/mujoco'
import { createRally } from '../src/arena/side-on-badminton/rally.js'

const seeds = [1, 145, 901, 7311417, 1021215659, 2661747186, 3049024143, 25]
const hz = 2000

export function measureSmash(engine, sim, seed) {
  const { d, m } = sim
  const body = (name) => 3 * engine.mj_name2id(m, engine.mjtObj.mjOBJ_BODY.value, name + '0')
  const pelvis = body('pelvis')
  const guide = body('left_wrist_yaw_link')
  const shoulder = body('left_shoulder_pitch_link')
  const samples = []
  let hit, previous
  let upperBodyPeakRadS = 0
  for (const point of sim.run({ drill: 'smash', seed }, hz)) {
    hit = point.contacts[0]
    const face = sim.center(d)
    const speed = previous ? hz * Math.hypot(...face.map((x, i) => x - previous[i])) : 0
    previous = face
    // Player zero faces +Y. The three waist joints precede both seven-axis arms.
    for (let i = 15; i < 32; ++i) upperBodyPeakRadS = Math.max(upperBodyPeakRadS, Math.abs(d.qvel[i]))
    samples.push({
      time: d.time,
      speed,
      yaw: d.qpos[15],
      roll: d.qpos[29],
      lead: d.xpos[guide + 2] - d.xpos[shoulder + 2],
      across: d.xpos[pelvis] - face[0],
    })
  }
  if (!hit?.airborne || !hit.exitSpeed) throw Error('No jump contact for feed ' + seed)
  const stroke = samples.filter((s) => s.time >= hit.time - 0.28 && s.time <= hit.time + 0.22)
  const follow = stroke.filter((s) => s.time > hit.time + 0.04)
  const peak = stroke.reduce((a, b) => (a.speed > b.speed ? a : b))
  const arc = (angles) => ((Math.max(...angles) - Math.min(...angles)) * 180) / Math.PI
  return {
    waistArcDeg: arc(stroke.map((s) => s.yaw)),
    wristRollArcDeg: arc(stroke.map((s) => s.roll)),
    guideAboveShoulderM: Math.max(...stroke.map((s) => s.lead)),
    peakSpeedOffsetMs: 1000 * (peak.time - hit.time),
    followThroughMinMps: Math.min(...follow.map((s) => s.speed)),
    acrossMidlineM: Math.max(...follow.map((s) => s.across)),
    upperBodyPeakRadS,
    exitSpeedMps: hit.exitSpeed,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const engine = await load()
  const sim = createRally(engine, readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'))
  try {
    const feeds = seeds.map((seed) => measureSmash(engine, sim, seed))
    const mean = Object.fromEntries(
      Object.keys(feeds[0]).map((key) => [key, feeds.reduce((sum, f) => sum + f[key], 0) / feeds.length]),
    )
    const round = (_, x) => (typeof x === 'number' ? +x.toFixed(5) : x)
    writeFileSync(process.argv[2], JSON.stringify({ hz, seeds, mean, feeds }, round, 2) + '\n')
  } finally {
    sim.close()
  }
}
