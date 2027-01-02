import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { verifyPolicy, rotation } from '../../src/embodiments/learned-g1/world.ts'

const clip = (x, a, b) => Math.max(a, Math.min(b, x))
const local = (r, v) => [0, 1, 2].map(i => r[i]*v[0] + r[i+3]*v[1] + r[i+6]*v[2])

export async function validateGroundBall({ calibrated }) {
  const dir = calibrated ? '.cache/soccer/calibrated/' : '.cache/soccer/'
  const input = process.argv[2] ?? dir + 'holdout.json'
  const physical = process.argv[3] ?? dir + (calibrated ? 'soccer-calibrated-ground.xml' : 'soccer-ground.xml')
  const out = process.argv[4] ?? dir + 'holdout-wasm.json'
  const passKey = calibrated ? 'passShortGround' : 'passReceivingLane'
  const native = JSON.parse(readFileSync(input, 'utf8')), xml = readFileSync(physical)
  assert.equal(createHash('sha256').update(xml).digest('hex'), native.modelSha256)
  const base = 'public/policies/unitree-g1/', onnx = readFileSync(base + 'velocity.onnx')
  const official = await verifyPolicy(JSON.parse(readFileSync(base + 'manifest.json', 'utf8')),
    readFileSync(base + 'physics.xml'), onnx, readFileSync('public/embodiments/g1.glb'))
  assert.equal(official.onnxSha256, native.actorSha256)
  assert.equal(official.modelSha256, native.sourcePhysicsSha256)

  const engine = await load(), m = engine.MjModel.from_xml_string(xml.toString()), d = new engine.MjData(m)
  const id = (kind, name) => {
    const value = engine.mj_name2id(m, kind, name)
    assert.ok(value >= 0, name)
    return value
  }
  const ball = id(5, 'soccer_ball'), floor = id(5, 'floor'), joint = id(3, 'soccer_ball_free')
  const q = m.jnt_qposadr[joint], v = m.jnt_dofadr[joint], body = m.geom_bodyid[ball]
  assert.deepEqual([m.nq, m.nv, m.nu, m.neq, m.opt.timestep], [43, 41, 29, 0, .005])
  assert.equal(m.geom_size[3*ball], .11)
  assert.equal(m.body_mass[body], .43)
  if (calibrated) {
    const inertia = m.body_inertia.slice(3*body, 3*body+3)
    assert.ok(inertia.every(x => Math.abs(x - (2/3*.43*.11**2)) < 1e-12))
  }
  assert.deepEqual(Array.from(m.opt.gravity), [0, 0, -9.81])
  const feet = ['left','right'].map(s => Array.from({length:7}, (_,i) => id(5, s+'_foot'+(i+1)+'_collision')))
  const jids = official.jointNames.map(n => id(3,n))
  const qadr = jids.map(i => m.jnt_qposadr[i]), vadr = jids.map(i => m.jnt_dofadr[i])
  const trn = Array.from({length:29}, (_,i) => jids.indexOf(m.actuator_trnid[2*i]))
  assert.equal(new Set(trn).size, 29)
  assert.ok(Array.from(m.actuator_forcelimited).every(Boolean))
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(onnx), {executionProviders:['wasm']})

  function contacts() {
    const f = [false,false], touch = new Set(), other = new Set(), list = d.contact
    let ground = false
    try {
      for (let i=0; i<d.ncon; i++) {
        const contact = list.get(i), a = contact.geom1, b = contact.geom2
        contact.delete()
        const g = a===floor ? b : b===floor ? a : -1
        for (let j=0; j<2; j++) if (feet[j].includes(g)) f[j] = true
        if (a!==ball && b!==ball) continue
        const o = a===ball ? b : a
        if (o===floor) ground = true
        else if (feet[0].includes(o)) touch.add('left')
        else if (feet[1].includes(o)) touch.add('right')
        else other.add(engine.mj_id2name(m,5,o) || 'geom'+o)
      }
    } finally { list.delete() }
    return {f, touch, other, ground}
  }

  async function run({case:c, mode, speed, walkEnd}) {
    const localDribble = calibrated && mode==='local-dribble'
    const duration = mode==='dribble' || localDribble ? 7 : 5
    engine.mj_resetDataKeyframe(m,d,0)
    d.qpos.set([c.x,c.y,.11],q)
    d.qvel.fill(0,v,v+6)
    if (c.yaw) d.qpos.set([Math.cos(c.yaw/2),0,0,Math.sin(c.yaw/2)],3)
    if (c.knee) d.qpos[qadr[official.jointNames.indexOf('left_knee_joint')]] += c.knee
    engine.mj_forward(m,d)
    const initial = contacts()
    assert.equal(initial.touch.size,0)
    assert.equal(initial.other.size,0)
    const ballPosition = () => Array.from(d.qpos.slice(q,q+3))
    const start = Array.from(d.qpos.slice(0,3)), bstart = ballPosition()
    const other = new Set(), episodes = [], swings = [0,0]
    let last = new Float32Array(29), phase = 0, force = 0, tilt = 0, minz = 2, peakball = .11, peakv = 0
    let groundticks = 0, nearGroundTicks = 0, bodyticks = 0, lastTouch = -999, postTouchMaxDistance = 0
    let prior = [false,false], f = [false,false], ticks = 0
    for (let k=0; k<Math.round(duration/.02); k++) {
      const sec = k*.02, cmd = new Float32Array(3), R = rotation(Array.from(d.qpos.slice(3,7)))
      const stop = calibrated && mode==='short-pass' && episodes.length && lastTouch<k*4-4
      if (mode!=='neutral' && sec>=.2 && sec<walkEnd && !stop) {
        cmd[0] = speed
        const dx = d.qpos[q]-d.qpos[0], dy = d.qpos[q+1]-d.qpos[1]
        if (localDribble) {
          const ld = local(R,[dx,dy,0]), yaw = Math.atan2(R[3],R[0])
          const lateralTarget = .11-clip(.5*(d.qpos[q+1]-bstart[1]),-.04,.04)
          cmd[0] = ld[0]>.08 ? clip(speed+1.6*(ld[0]-.32),.08,.60) : 0
          cmd[1] = clip(2*(ld[1]-lateralTarget),-.20,.20)
          cmd[2] = clip(-1.2*yaw,-.25,.25)
        } else if (mode==='dribble') {
          cmd[0] = dx>.08 ? clip(speed+1.5*(dx-.32),.15,.70) : 0
          cmd[1] = clip(1.8*(dy-.11),-.22,.22)
        }
      }
      phase = (phase+.02/.6)%1
      const gp = Math.hypot(...cmd)<.1 ? [0,0] : [Math.sin(2*Math.PI*phase),Math.cos(2*Math.PI*phase)]
      const obs = new Float32Array([...d.qvel.slice(3,6), ...local(R,[0,0,-1]), ...cmd, ...gp,
        ...qadr.map((j,i) => d.qpos[j]-Math.fround(official.defaultJointPos[i])), ...vadr.map(j => d.qvel[j]), ...last])
      const { actions } = await session.run({obs:new ort.Tensor('float32',obs,[1,98])})
      assert.deepEqual(actions.dims,[1,29])
      last = Float32Array.from(actions.data)
      for (let i=0; i<29; i++) {
        const j = trn[i]
        d.ctrl[i] = Math.fround(Math.fround(official.defaultJointPos[j])+Math.fround(Math.fround(official.actionScale[j])*last[j]))
      }
      for (let j=0; j<4; j++) {
        engine.mj_step(m,d)
        ticks++
        const ct = contacts()
        f = ct.f
        groundticks += Number(ct.ground)
        nearGroundTicks += Number(d.qpos[q+2]<=.135)
        for (const x of ct.other) other.add(x)
        for (let a=0; a<29; a++) {
          const limit = Math.max(Math.abs(m.actuator_forcerange[2*a]),Math.abs(m.actuator_forcerange[2*a+1]))
          force = Math.max(force,Math.abs(d.actuator_force[a])/limit)
        }
        if (ct.touch.size) {
          bodyticks++
          if (ticks-lastTouch>=16 || !episodes.length) {
            episodes.push({firstTick:ticks,lastTick:ticks,feet:[...ct.touch].sort(),ballStart:ballPosition(),ballEnd:ballPosition()})
          } else {
            const r = episodes.at(-1)
            r.lastTick = ticks
            r.feet = [...new Set([...r.feet,...ct.touch])].sort()
            r.ballEnd = ballPosition()
          }
          lastTouch = ticks
        }
        if (episodes.length) postTouchMaxDistance = Math.max(postTouchMaxDistance,Math.hypot(d.qpos[q]-d.qpos[0],d.qpos[q+1]-d.qpos[1]))
        peakball = Math.max(peakball,d.qpos[q+2])
        peakv = Math.max(peakv,Math.hypot(...d.qvel.slice(v,v+3)))
      }
      for (let i=0; i<2; i++) if (prior[i] && !f[i] && f[1-i]) swings[i]++
      prior = f
      tilt = Math.max(tilt,2*Math.asin(Math.min(1,Math.hypot(d.qpos[4],d.qpos[5]))))
      minz = Math.min(minz,d.qpos[2])
      if (d.qpos[2]<.65 || tilt>.22 || !Array.from(d.qpos).every(Number.isFinite)) break
    }
    const rd = start.map((x,i) => d.qpos[i]-x), bd = bstart.map((x,i) => d.qpos[q+i]-x)
    const rootSpeed = Math.hypot(d.qvel[0],d.qvel[1]), ballSpeed = Math.hypot(...d.qvel.slice(v,v+3))
    const safe = ticks*.005>duration-.001 && minz>.72 && tilt<.18 && force<=1.000001 &&
      f.every(Boolean) && rootSpeed<.05 && other.size===0
    const grounded = groundticks>=duration/.005*(calibrated ? .20 : .5)
    const lane = safe && bodyticks>0 && bd[0]>.5 && bd[0]<3 && Math.abs(bd[1])<.45 &&
      peakball<.145 && nearGroundTicks>=duration/.005*.97 && grounded && ballSpeed<.5
    const pass = calibrated
      ? safe && bodyticks>0 && bd[0]>=.25 && bd[0]<=1.5 && Math.abs(bd[1])<=.35 &&
        peakball<.17 && nearGroundTicks>=duration/.005*.93 && grounded && ballSpeed<.08
      : lane && bd[0]>=1.2 && bd[0]<=2.9 && Math.abs(bd[1])<=.35
    const gap = d.qpos[q]-d.qpos[0]
    const close = lane && episodes.length>=3 && rd[0]>.65 && bd[0]>.65 && postTouchMaxDistance<.95 &&
      gap>.03 && gap<.65 && Math.abs(d.qpos[q+1]-d.qpos[1])<.28
    return {case:c,mode,time:ticks*.005,rootDisplacement:rd,ballDisplacement:bd,ballPeakHeight:peakball,
      ballPeakSpeed:peakv,ballGroundTicks:groundticks,ballNearGroundTicks:nearGroundTicks,ballFootTicks:bodyticks,
      postTouchMaxBallDistance:postTouchMaxDistance,episodes,otherContacts:[...other].sort(),swings,finalFeet:f,
      minHeight:minz,peakTilt:tilt,forceRatio:force,rootSpeed,ballFinalSpeed:ballSpeed,
      passGroundLane:lane,[passKey]:pass,passCloseDribble:close}
  }

  try {
    const rows = []
    for (const c of [native.nominal,...native.heldOut]) {
      const neutral = await run(c.neutral), groundPass = await run(c.groundPass), closeDribble = await run(c.closeDribble)
      rows.push({case:c.case,neutral,groundPass,closeDribble})
      console.log(c.case,'neutral',neutral.ballFootTicks,'ground',groundPass[passKey],'close',closeDribble.passCloseDribble,
        'episodes',closeDribble.episodes.length,'ball',closeDribble.ballDisplacement,'other',closeDribble.otherContacts)
    }
    const heldOut = rows.slice(1)
    const result = {
      source:'actual ONNX Runtime WASM + MuJoCo WASM, no trajectory replay',
      surfaceCalibration: calibrated ? checkSurface(native.calibration,engine,m,d,q,v,contacts) : undefined,
      modelSha256:native.modelSha256, actorSha256:native.actorSha256, nominal:rows[0], heldOut,
      heldoutGroundPassCount:heldOut.filter(r => r.groundPass[passKey]).length,
      heldoutDribbleCount:heldOut.filter(r => r.closeDribble.passCloseDribble).length,
    }
    writeFileSync(out, JSON.stringify(result,null,2)+'\n')
    console.log('WASM RESULTS',result.heldoutGroundPassCount,result.heldoutDribbleCount)
  } finally {
    d.delete()
    m.delete()
    await session.release()
  }
}

function checkSurface(calibration,engine,m,d,q,v,contacts) {
  function reset(x,y,h) {
    engine.mj_resetDataKeyframe(m,d,0)
    d.qpos.set([x,y,.11+h],q)
    d.qvel.fill(0,v,v+6)
    engine.mj_forward(m,d)
  }
  function step() {
    engine.mj_step(m,d)
    const ct = contacts()
    assert.equal(ct.touch.size,0)
    assert.equal(ct.other.size,0)
    return ct.ground
  }
  function fullDrop(ref) {
    reset(...ref.position,ref.undersideReleaseM)
    let first=null, left=null, second=null, apex=.11, minz=3, was=false
    for (let i=0; i<1200; i++) {
      const c = step()
      if (c && first===null) first=i
      if (first!==null) {
        minz = Math.min(minz,d.qpos[q+2])
        if (!c && was && left===null) left=i
        if (left!==null) {
          apex = Math.max(apex,d.qpos[q+2])
          if (c && !was) { second=i; break }
        }
      }
      was=c
    }
    assert.ok(first!==null && second!==null)
    const actual = {undersideReleaseM:ref.undersideReleaseM,position:ref.position,undersideApexM:apex-.11,
      acousticHeightM:1.23*((second-first)*.005-.025)**2,firstImpactTick:first,secondImpactTick:second,peakCompressionM:Math.max(0,.11-minz)}
    assert.ok(actual.undersideApexM>=.6 && actual.undersideApexM<=.85 && actual.acousticHeightM>=.6 && actual.acousticHeightM<=.85)
    assert.ok(Math.abs(actual.undersideApexM-ref.undersideApexM)<1e-6)
    return actual
  }
  function fullRoll(ref) {
    reset(3,2,0)
    const v0 = ref.rampEquivalentEntrySpeedMps
    d.qvel.set([v0,0,0,0,v0/.11,0],v)
    engine.mj_forward(m,d)
    let stop=null, peak=.11, ground=0
    for (let i=0; i<6000; i++) {
      ground += Number(step())
      peak = Math.max(peak,d.qpos[q+2])
      if (Math.abs(d.qvel[v])<.015) { stop=(i+1)*.005; break }
    }
    const result = {rampEquivalentEntrySpeedMps:v0,stopTimeS:stop,rollDistanceM:d.qpos[q]-3,peakCenterHeightM:peak,actualFloorContactTicks:ground}
    assert.ok(result.rollDistanceM>=4 && result.rollDistanceM<=8)
    assert.ok(Math.abs(result.rollDistanceM-ref.rollDistanceM)<1e-5)
    return result
  }
  return {
    fullModelDrops:calibration.fullModelDrops.map(fullDrop),
    fullModelRampEquivalentRoll:fullRoll(calibration.fullModelRampEquivalentRoll),
  }
}
