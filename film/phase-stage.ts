// Close-up recording of a genuine browser-worker ONNX rollout. Like the existing
// studio film, replay its recorded actuator targets through MuJoCo and verify
// the final qpos; no synthetic pose or animation is generated.
import * as T from 'three'
import { Stage } from '../src/scene/stage'
import { loadWorld } from '../src/sim/load'
import { Director } from '../src/sim/director'
import { Client } from '../src/model/client'
import { LocomotionClient } from '../src/model/locomotion-client'
import { parseLocomotionManifest, sha256, verifyCompatibility } from '../src/model/locomotion-contract'
import { executeLearnedMovement, type ContinuousController } from '../src/sim/continuous'
import { type World } from '../src/sim/physics'

const stage = new Stage(document.querySelector('canvas')!)
stage.setDark(true)
stage.setTrace(false)
stage.detail = false // keep the ordinary direct shadows, without optional ambient pass
const language = new Client()
let world: World
let targets: Float64Array[] = []
let end: Float64Array
let frameCount = 0
let frameRate = 60

async function prepare(fps: number) {
  frameRate = fps
  world?.dispose()
  world = await loadWorld('quad', 6)
  await stage.mount(world)
  stage.includeMarkers([])
  const stem = import.meta.env.BASE_URL + 'policies/locomotion/quad-ppo'
  const [raw, weightsResponse] = await Promise.all([
    fetch(stem + '.json').then((r) => {
      if (!r.ok) throw Error('Missing controller manifest')
      return r.json()
    }),
    fetch(stem + '.onnx'),
  ])
  if (!weightsResponse.ok) throw Error('Missing controller weights')
  const weights = new Uint8Array(await weightsResponse.arrayBuffer())
  const manifest = parseLocomotionManifest(raw)
  await verifyCompatibility(world, manifest)
  if ((await sha256(weights)) !== manifest.onnxSha256 || !manifest.validation.qualified)
    throw Error('Controller qualification/checksum failed')
  const client = new LocomotionClient()
  await client.load(manifest, weights)
  const controller: ContinuousController = {
    manifest,
    predict: (obs) => client.predict(obs),
    label: () => `Imported controller · ${client.backend.toUpperCase()}`,
  }
  const executed: string[] = []
  const events: { time: number; label: string }[] = []
  const samples: { time: number; x: number; y: number; tilt: number }[] = []
  targets = []
  const director = new Director(world, language)
  const prompt = 'Walk forward 20 cm, then stand'
  const actions = await director.run(prompt, {
    camera: () => stage.sense(),
    detail: (crop) => stage.sense(crop),
    learnedMotion: async (decision, clause, io) => {
      const used = await executeLearnedMovement(world, decision, clause, controller, io)
      if (used) executed.push(decision.skill)
      return used
    },
    async play(frames) {
      for (const label of frames) {
        if (events.at(-1)?.label !== label) events.push({ time: world.time, label })
        targets.push(world.ctrl.slice())
        world.step()
        if (world.fallen) throw Error('Lost balance at ' + world.time)
        if (world.steps % 4 === 0)
          samples.push({ time: world.time, x: world.pose.x, y: world.pose.y, tilt: world.pose.tilt })
      }
      stage.sync()
    },
  })
  const finalPose = { ...world.pose }
  if (
    actions !== 2 ||
    executed.join(',') !== 'forward,stand' ||
    events.every((e) => !e.label.includes('Imported controller'))
  )
    throw Error('Expected two learned skills, actual ' + JSON.stringify({ actions, executed, events }))
  if (finalPose.x < 0.14 || finalPose.x > 0.26 || Math.abs(finalPose.y) > 0.07)
    throw Error('Missed requested forward target ' + JSON.stringify(finalPose))
  end = world.d.qpos.slice()
  const duration = world.time
  const backend = client.backend
  client.close()
  frameCount = Math.ceil(duration * fps) + 1
  const proof = {
    prompt,
    actions,
    executed,
    events,
    samples,
    duration,
    frameCount,
    fps,
    backend,
    manifestHash: manifest.onnxSha256,
    modelHash: manifest.modelSha256,
    finalPose,
    dt: world.dt,
    recordedPhysicsSteps: targets.length,
    finalQpos: Array.from(end),
  }
  world.reset()
  stage.reset()
  stage.includeMarkers([])
  return proof
}

function capture(i: number) {
  if (!Number.isInteger(i) || i < 0 || i >= frameCount) throw Error('Invalid frame')
  const n = Math.min(targets.length, Math.round(i / frameRate / world.dt))
  if (n < world.steps) {
    world.reset()
    stage.reset()
    stage.includeMarkers([])
  }
  while (world.steps < n) {
    world.ctrl.set(targets[world.steps])
    world.step()
  }
  if (world.fallen) throw Error('Lost balance during replay')
  stage.sync()
  const s = i / (frameCount - 1),
    e = (1 - Math.cos(s * Math.PI)) / 2
  const pose = world.pose
  const target = new T.Vector3(pose.x, pose.y, 0.063)
  // Slow orbit and optical push-in; only the camera moves, not the robot mesh.
  const az = -1.18 + 0.57 * e,
    pitch = 0.37 + 0.075 * e,
    distance = 0.76 - 0.105 * e
  stage.controls.target.copy(target)
  stage.camera.position
    .set(Math.cos(az) * Math.cos(pitch), Math.sin(az) * Math.cos(pitch), Math.sin(pitch))
    .multiplyScalar(distance)
    .add(target)
  stage.camera.lookAt(target)
  stage.camera.updateMatrixWorld()
  stage.dirty = true
  stage.render((i * 1000) / frameRate)
  if (i === frameCount - 1) {
    const residual = Math.max(...end.map((q, k) => Math.abs(q - world.d.qpos[k])))
    if (residual > 1e-7) throw Error('Non-deterministic final qpos residual ' + residual)
  }
  return {
    jpeg: stage.renderer.domElement.toDataURL('image/jpeg', 0.96).split(',')[1],
    step: world.steps,
    time: world.time,
    x: world.pose.x,
    y: world.pose.y,
  }
}
Object.assign(window, { preparePhaseMotion: prepare, capturePhaseMotion: capture })
