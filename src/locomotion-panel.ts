import { LocomotionClient } from './model/locomotion-client'
import {
  parseLocomotionManifest,
  robotVariant,
  sha256,
  verifyCompatibility,
  type LocomotionManifest,
} from './model/locomotion-contract'
import type { Decision } from './model/types'
import type { Clause } from './model/commands'
import type { Output } from './sim/director'
import type { World } from './sim/physics'
import { ContinuousMotion, executeLearnedMovement, type ContinuousController } from './sim/continuous'
import { byId, button, errorText, message } from './ui'

type Loaded = ContinuousController & { client: LocomotionClient; filename: string }
type IO = Pick<Output, 'play' | 'check' | 'answer'>
const maxModelBytes = 32 * 1024 * 1024
const maxManifestBytes = 65536
const bundled = {
  biped: 'biped-ppo',
  quad: 'quad-ppo',
  quad4: 'quad4-ppo',
  spot: 'spot-ppo',
} as Partial<Record<NonNullable<ReturnType<typeof robotVariant>>, string>>

export class ControllerPanel {
  private loaded?: Loaded
  private busy = false
  private lastUse?: { world: World; steps: number }
  private enabled = byId<HTMLInputElement>('locomotion-enable')
  private files = byId<HTMLInputElement>('locomotion-files')
  constructor(
    private readonly currentWorld: () => World | undefined,
    private readonly available: () => boolean,
    private readonly runTrial: (run: (world: World, io: IO) => Promise<void>) => void,
  ) {
    button('locomotion-import').onclick = () => this.files.click()
    button('locomotion-bundled').onclick = () => {
      const world = this.currentWorld()
      const variant = world && robotVariant(world)
      const stem = variant && bundled[variant]
      if (!stem) return
      void this.import(async () => {
        const root = import.meta.env.BASE_URL + 'policies/locomotion/'
        const files = await Promise.all(
          ['.json', '.onnx'].map(async (extension) => {
            const name = stem + extension
            const reply = await fetch(root + name)
            if (!reply.ok) throw new Error('The bundled locomotion export is missing.')
            return new File([await reply.blob()], name)
          }),
        )
        return files
      })
    }
    this.files.onchange = () => {
      const files = Array.from(this.files.files ?? [])
      this.files.value = ''
      if (files.length) void this.import(async () => files)
    }
    this.enabled.onchange = () => this.refresh()
    button('locomotion-clear').onclick = () => {
      this.loaded?.client.close()
      this.loaded = undefined
      this.lastUse = undefined
      this.enabled.checked = false
      message('locomotion-result', 'Original movement controllers restored.')
      this.refresh()
    }
    button('locomotion-trial').onclick = () => {
      const model = this.loaded
      if (!model || this.busy || !this.available()) return
      this.runTrial(async (w, io) => {
        await verifyCompatibility(w, model.manifest)
        io.check?.()
        if (w.steps !== 0) throw new Error('Reset the scene before an isolated controller trial.')
        // Even an unqualified policy can be explicitly explored, but never silently selected.
        const movement = new ContinuousMotion(w, model, io)
        await movement.duration(model.manifest.recommendedCommand, 1)
      })
    }
  }
  refresh() {
    const model = this.loaded,
      world = this.currentWorld()
    const matching = !!(
      world &&
      model &&
      robotVariant(world) === model.manifest.robot &&
      world.m.nu === model.manifest.nu
    )
    const eligible = matching && model!.manifest.validation.qualified
    if (!eligible) this.enabled.checked = false
    const ready = this.available() && !this.busy
    this.enabled.disabled = !ready || !eligible
    button('locomotion-import').disabled = !ready || world?.kind === 'arms'
    const variant = world && robotVariant(world)
    button('locomotion-bundled').hidden = !(variant && bundled[variant])
    button('locomotion-bundled').disabled = !ready
    button('locomotion-clear').disabled = !ready
    button('locomotion-clear').hidden = !model
    button('locomotion-trial').disabled = !ready || !matching
    const status = byId('locomotion-model')
    if (!model) status.textContent = 'Original movement controllers · no RL policy imported'
    else if (!matching)
      status.textContent = model.filename + ' · switch to ' + model.manifest.robot + ' to use it'
    else {
      const m = model.manifest
      const backend = model.client.backend === 'webgpu' ? 'WebGPU + WASM provider fallback' : 'WASM'
      const evidence = m.validation.qualified
        ? 'Export reports qualified: ' +
          m.supportedSkills.join(', ') +
          ' (' +
          m.validation.episodes +
          ' episodes)'
        : 'Experimental checkpoint · trial only'
      status.textContent = m.robot + ' · ' + backend + ' · ' + evidence
    }
    const active = byId('locomotion-active')
    active.hidden = !(matching && this.enabled.checked)
    active.textContent =
      'Imported controller enabled for ' +
      (model?.manifest.supportedSkills.join(', ') ?? '') +
      '. Other skills use original controllers.'
  }
  private async import(acquire: () => Promise<File[]>) {
    const world = this.currentWorld()
    if (!world || this.busy || !this.available()) return
    this.busy = true
    this.refresh()
    message('locomotion-result', 'Verifying model, robot physics and tensors…')
    let client: LocomotionClient | undefined
    try {
      const files = await acquire()
      const json = files.find((f) => /\.json$/i.test(f.name))
      const onnx = files.find((f) => /\.onnx$/i.test(f.name))
      if (
        files.length !== 2 ||
        !json ||
        !onnx ||
        !json.size ||
        !onnx.size ||
        json.size > maxManifestBytes ||
        onnx.size > maxModelBytes
      ) {
        throw new Error('Select a locomotion manifest JSON and its matching ONNX (up to 32 MB) together.')
      }
      const m: LocomotionManifest = parseLocomotionManifest(JSON.parse(await json.text()))
      await verifyCompatibility(world, m)
      const weights = new Uint8Array(await onnx.arrayBuffer())
      if ((await sha256(weights)) !== m.onnxSha256)
        throw new Error('The ONNX checksum does not match this manifest.')
      client = new LocomotionClient()
      await client.load(m, weights)
      if (this.currentWorld() !== world || !this.available())
        throw new Error('The robot changed while importing. Choose the matching model and try again.')
      const activeClient = client
      const model: Loaded = {
        filename: onnx.name,
        client: activeClient,
        manifest: m,
        predict: async (obs) => {
          const before = activeClient.backend
          const controls = await activeClient.predict(obs)
          if (before !== activeClient.backend) this.refresh()
          return controls
        },
        label: () =>
          (m.validation.qualified ? 'Imported controller · ' : 'Experimental trial · ') +
          (activeClient.backend === 'webgpu' ? 'WebGPU' : 'WASM'),
      }
      this.loaded?.client.close()
      this.loaded = model
      this.lastUse = undefined
      this.enabled.checked = false
      client = undefined
      message(
        'locomotion-result',
        m.validation.qualified
          ? 'Compatible export loaded. Enable it explicitly to route the listed skills, or run a one-second trial.'
          : 'Compatible experimental checkpoint loaded. It is not qualified for language-directed movement. Run a bounded trial to inspect its behavior.',
      )
    } catch (error) {
      client?.close()
      message('locomotion-result', errorText(error) + ' Existing controller is unchanged.', true)
    } finally {
      this.busy = false
      this.refresh()
    }
  }
  async execute(w: World, d: Decision, clause: Clause, io: IO) {
    const model = this.loaded
    if (
      !model ||
      !this.enabled.checked ||
      !model.manifest.supportedSkills.some((skill) => skill === d.skill)
    )
      return false
    // Training qualifications start at an upright reset. Do not activate a newly
    // imported controller after a scripted gait or an interrupted policy action.
    if (w.steps !== 0 && !(this.lastUse?.world === w && this.lastUse.steps === w.steps)) {
      io.answer?.(
        'Using original controllers after scripted or interrupted motion. Reset to resume imported skills.',
      )
      return false
    }
    if (w.fallen || w.pose.tilt > 0.35)
      throw new Error('Reset the scene before applying the imported controller.')
    await verifyCompatibility(w, model.manifest)
    io.check?.()
    const executed = await executeLearnedMovement(w, d, clause, model, io)
    if (executed) this.lastUse = { world: w, steps: w.steps }
    return executed
  }
}
