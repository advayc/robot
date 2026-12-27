// node scripts/validate_footwork.mjs output.json [points] [previous-report.json]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { createRally } from '../src/arena/side-on-badminton/rally.js'

const [output, count = '12', previous] = process.argv.slice(2)
if (!output || !Number.isSafeInteger(+count) || +count < 1)
  throw Error('Expected output.json and positive point count')
const seeds = Array.from({ length: +count }, (_, i) => (7311417 + Math.imul(i, 0x9e3779b9)) >>> 0)
const hz = 120,
  support = 0.003,
  lift = 0.015
const engine = await load()
const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')
const sim = createRally(engine, xml)
const sha = (s) => createHash('sha256').update(s).digest('hex')
const weights = new URL('../src/arena/side-on-badminton/gait.json', import.meta.url)
const controller = new URL('../src/arena/side-on-badminton/footwork.js', import.meta.url)
const { m, d } = sim
const force = new engine.DoubleBuffer(6)
const id = (kind, name) => {
  const result = engine.mj_name2id(m, kind.value, name)
  if (result < 0) throw Error('Missing ' + name)
  return result
}
const floor = id(engine.mjtObj.mjOBJ_GEOM, 'floor')
const feet = new Map()
const court = [0, 1].map((player) => ({
  pelvis: id(engine.mjtObj.mjOBJ_BODY, 'pelvis' + player),
  baseY: player ? 3 : -1,
  shoes: ['left', 'right'].map((side, leg) => {
    const ankle = id(engine.mjtObj.mjOBJ_BODY, side + '_ankle_roll_link' + player)
    const geoms = []
    for (let i = 0; i < m.ngeom; i++) {
      if (m.geom_bodyid[i] === ankle && m.geom_type[i] === engine.mjtGeom.mjGEOM_CAPSULE.value) {
        feet.set(i, 2 * player + leg)
        geoms.push(i)
      }
    }
    if (!geoms.length) throw Error('Missing sole capsules')
    return { ankle, geoms }
  }),
}))

function loads() {
  const result = Array.from({ length: 4 }, () => ({ load: 0, slip: 0 }))
  if (!d.ncon) return result
  const contacts = d.contact
  for (let i = 0; i < d.ncon; i++) {
    const hit = contacts.get(i)
    const geom = hit.geom1 === floor ? hit.geom2 : hit.geom2 === floor ? hit.geom1 : -1
    const shoe = result[feet.get(geom)]
    if (shoe) {
      engine.mj_contactForce(m, d, i, force)
      const load = force.GetView()[0]
      shoe.load += load
      shoe.slip += load * speed(m.geom_bodyid[geom], ...hit.pos)
    }
    hit.delete()
  }
  contacts.delete()
  return result
}

// Evaluate the material velocity at the lowest capsule point, avoiding
// apparent slipping when the support shifts from heel to toe.
function sole({ ankle, geoms }) {
  const p = d.geom_xpos,
    R = d.geom_xmat,
    size = m.geom_size
  let x,
    y,
    z = Infinity
  for (const i of geoms) {
    const h = -Math.sign(R[9 * i + 8]) * size[3 * i + 1]
    const bottom = p[3 * i + 2] + h * R[9 * i + 8] - size[3 * i]
    if (bottom < z) {
      z = bottom
      x = p[3 * i] + h * R[9 * i + 2]
      y = p[3 * i + 1] + h * R[9 * i + 5]
    }
  }
  return { height: z - p[3 * floor + 2], slip: speed(ankle, x, y, z) }
}

function speed(ankle, x, y, z) {
  // MuJoCo cvel is expressed about the root's subtree COM in world axes.
  const v = d.cvel,
    k = 6 * ankle,
    c = d.subtree_com,
    j = 3 * m.body_rootid[ankle]
  const dx = x - c[j],
    dy = y - c[j + 1],
    dz = z - c[j + 2]
  return Math.hypot(v[k + 3] + v[k + 1] * dz - v[k + 2] * dy, v[k + 4] + v[k + 2] * dx - v[k] * dz)
}

function tracker({ pelvis, baseY, shoes }, player) {
  const lifted = [false, false],
    frames = []
  let path = 0,
    peak = 0,
    steps = 0,
    height = 0,
    depth = 0,
    slip = 0,
    planted = 0
  let impulse = 0,
    peakLoad = 0,
    airborne = 0,
    longest = 0,
    loadedSlip = 0,
    loaded = 0
  function sample(weights) {
    const x = d.xpos[3 * pelvis],
      y = d.xpos[3 * pelvis + 1],
      time = d.time
    const prev = frames.at(-1)
    const dt = time - (prev?.time ?? 0)
    if (prev) {
      const distance = Math.hypot(prev.x - x, prev.y - y)
      path += distance
      peak = Math.max(peak, distance / dt)
    }
    const pair = shoes.map(sole)
    for (const [i, foot] of pair.entries()) {
      height = Math.max(height, foot.height)
      depth = Math.max(depth, -foot.height)
      if (foot.height > lift) lifted[i] = true
      if (foot.height <= support) {
        if (lifted[i]) steps++
        lifted[i] = false
        planted += dt
        slip += foot.slip * dt
      }
      const contact = weights[2 * player + i]
      if (contact.load > 1) {
        loaded += dt
        loadedSlip += (contact.slip / contact.load) * dt
      }
    }
    const load = weights[2 * player].load + weights[2 * player + 1].load
    peakLoad = Math.max(peakLoad, load)
    impulse += dt * load
    const down = pair.some((f) => f.height <= support)
    airborne = down ? 0 : airborne + dt
    longest = Math.max(airborne, longest)
    frames.push({
      x,
      y,
      time,
      down,
      load: load > 1,
      radius: Math.hypot(x - 0.5, y - baseY),
    })
  }
  function score(contacts) {
    const span = (key) => Math.max(...frames.map((f) => f[key])) - Math.min(...frames.map((f) => f[key]))
    const hits = contacts.map((c) => frames.find((f) => f.time >= c.time))
    const recovery = []
    let supportedHits = 0,
      loadedHits = 0
    for (const [i, c] of contacts.entries()) {
      if (c.player !== player) continue
      if (hits[i].down) supportedHits++
      if (hits[i].load) loadedHits++
      if (hits[i].radius > 0.3 && hits[i + 1] && contacts[i + 1].player !== player)
        recovery.push(hits[i].radius - hits[i + 1].radius)
    }
    return {
      pathM: path,
      meanMps: path / (frames.at(-1).time - frames[0].time),
      lateralSpanM: span('x'),
      depthSpanM: span('y'),
      peakMps: peak,
      steps,
      peakLiftM: height,
      penetrationM: depth,
      soleSlipMps: planted ? slip / planted : null,
      loadedSlipMps: loaded ? loadedSlip / loaded : null,
      airborneFraction: frames.filter((f) => !f.down).length / frames.length,
      longestAirS: longest,
      meanGroundForceN: impulse / frames.at(-1).time,
      peakGroundForceN: peakLoad,
      loadedFraction: frames.filter((f) => f.load).length / frames.length,
      supportedHits,
      loadedHits,
      recovery,
    }
  }
  return { sample, score }
}

function point(seed) {
  const players = court.map(tracker)
  const run = sim.run({ drill: 'rally', seed }, hz)
  for (;;) {
    const { value, done } = run.next()
    const weights = loads()
    players.forEach((p) => p.sample(weights))
    if (done)
      return {
        seed,
        hits: value.contacts.length,
        durationS: d.time,
        result: value.reason,
        corkFaceHits: value.contacts.filter((c) => c.cork && c.face).length,
        players: players.map((p) => p.score(value.contacts)),
      }
  }
}

function summarize(points) {
  const players = points.flatMap((p) => p.players)
  const sum = (a) => a.reduce((s, x) => s + x, 0)
  const mean = (a) => (a.length ? sum(a) / a.length : null)
  const recovery = players.flatMap((p) => p.recovery)
  const worst = (key) => {
    let result = null
    for (const { seed, players } of points) {
      players.forEach((p, player) => {
        if (p[key] !== null && (!result || p[key] > result.value))
          result = { seed, player, value: p[key] }
      })
    }
    return result
  }
  return {
    hits: sum(points.map((p) => p.hits)),
    corkFaceHits: sum(points.map((p) => p.corkFaceHits)),
    hitsPerPoint: points.map((p) => p.hits),
    meanDurationS: mean(points.map((p) => p.durationS)),
    supportedHits: sum(players.map((p) => p.supportedHits)),
    loadedHits: sum(players.map((p) => p.loadedHits)),
    recoveryChances: recovery.length,
    meanRecoveryM: mean(recovery),
    towardBase: recovery.filter((x) => x > 0.01).length,
    maxPerPlayerPoint: Object.fromEntries(
      ['peakMps', 'peakGroundForceN', 'penetrationM', 'longestAirS', 'loadedSlipMps'].map((k) => [
        k,
        worst(k),
      ]),
    ),
    meanPerPlayerPoint: Object.fromEntries(
      Object.keys(players[0])
        .filter((k) => !['recovery', 'supportedHits', 'loadedHits'].includes(k))
        .map((key) => [key, mean(players.map((p) => p[key]).filter((v) => v !== null))]),
    ),
  }
}

try {
  const settings = {
    hz,
    supportM: support,
    liftM: lift,
    loadedAboveN: 1,
    recovery:
      'Distance gained toward (0.5, -1) or (0.5, 3) from racket impact to opponent impact if initially >0.3 m away.',
    seeds,
  }
  const baseline = previous && JSON.parse(readFileSync(previous, 'utf8'))
  if (baseline && JSON.stringify(baseline.settings) !== JSON.stringify(settings))
    throw Error('Incompatible baseline')
  const showcase = point(1)
  const summary = summarize(seeds.map(point))
  const report = {
    measured: {
      modelSHA256: sha(xml),
      rallySHA256: sha(readFileSync(new URL('../src/arena/side-on-badminton/rally.js', import.meta.url))),
      ...(existsSync(weights) && { gaitSHA256: sha(readFileSync(weights)) }),
      ...(existsSync(controller) && { footworkSHA256: sha(readFileSync(controller)) }),
    },
    settings,
    showcase,
    summary,
    ...(baseline && {
      baseline: { measured: baseline.measured, showcase: baseline.showcase, summary: baseline.summary },
    }),
  }
  const serialize = (object) =>
    JSON.stringify(object, (_, v) => (typeof v === 'number' ? +v.toFixed(5) : v), 2)
  console.log(serialize(summary))
  writeFileSync(output, serialize(report) + '\n')
} finally {
  force.delete()
  sim.close()
}
