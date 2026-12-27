# Continuous locomotion in Robot

In the [simulator](https://robots.advay.ca/), select **Biped**, **Quadruped**
or **Spot**. For Quadruped, match the four- or six-servo layout before loading
a policy. Open **Teach a routine → Continuous locomotion**. Choose **Load
bundled policy** or select your own JSON manifest and ONNX file together
with **Import controller**. The [fine-tuned language model](training.md)
has a separate single-file importer in the same panel.

[Experiments](https://robots.advay.ca/research#physics) links to the
[training lab](training-lab.md), where you can configure a run and inspect
evaluation reports. See [locomotion training](locomotion.md) for the Python
commands and exported file formats.

The model is decoded in a separate, lazily started browser worker. The loader
checks all of these before accepting a model:

- exact SHA-256 digests of the ONNX asset and the active MuJoCo XML;
- floating-base and actuator counts, joint names and addresses, timestep,
  neutral controls and control bounds;
- input tensor name, size and finite values; output tensor name, dimensions,
  float32 type, finite values and absolute bounded joint targets;
- capability flags and evaluation metadata written by the training exporter.

WebGPU is requested if a worker can obtain an adapter. ONNX Runtime can assign
unsupported operators to WASM; if the WebGPU session or execution fails, the
worker recreates the same session using WASM. The status indicates which
execution-provider route was selected; it does not claim that every operation
ran on GPU. The original VLA worker and original scripted movement remain
unchanged by default.

## Use a checkpoint

1. Reset the matching robot. Open **Teach a routine** and load the export. Nothing is enabled
   automatically.
2. **Run 1-second controller trial** evaluates the export's recommended command
   using actual MuJoCo state feedback, even for an unqualified experimental
   checkpoint. Falling or another error stops the trial. A completed trial is
   not an accuracy, speed or stability guarantee. Reset after the trial before
   testing a language command.
3. If the export reports qualification for specific skills, check **Enable
   qualified imported skills**, return to **Instructions** and use a
   qualified command, e.g. `Walk forward 20 cm, then stand`.
4. Other decisions still use the original controllers. A scripted or interrupted
   motion invalidates the controller's starting envelope until you reset. If the
   controller starts but misses the position/heading tolerance, fails inference
   or falls, execution stops with an error rather than pretending success.
5. **Restore original** under **Continuous locomotion** unloads the controller. Imported files are not uploaded
   or persisted by the site.

Continuous inference reads live positions and velocities at every exported
control interval. It transforms them into the same observation ABI as the
Python exporter (gravity direction, local speeds, joint state, commanded
velocity and phase). MuJoCo advances every physics tick with the bounded
targets from the model. No positions are teleported, and no recorded pose
sequence substitutes for the policy. The WebGPU/WASM implementation is browser
simulation only and does not send commands to real devices.

The browser checks manifest consistency and matching physics, not the truth of
the claimed validation report in an arbitrary user-supplied export. Review the
training evaluation report before relying on a policy. Bundled exports have
their own documented held-out CPU physics measurements. The new user-import
path does not mean all movements or unseen objects have been trained.

## Regression tests

- `node --import tsx --test tests/locomotion.test.ts`
- `npm run build`, followed by `tests/locomotion-browser.mjs` with two
  test-only fixture directories. Generate fixtures using
  `python tests/locomotion-fixture.py /tmp/robot-fixture` and
  `python tests/locomotion-fixture.py /tmp/robot-fixture-qualified --qualified-fixture`
  with MuJoCo and ONNX installed. Set
  `ROBOT_LOCOMOTION_FIXTURE=/tmp/robot-fixture`,
  `ROBOT_LOCOMOTION_QUALIFIED_FIXTURE=/tmp/robot-fixture-qualified`, and run
  `node tests/locomotion-browser.mjs`. These are synthetic stand-only neutral
  fixtures to verify gates/worker/session/playback, **not trained policy results**.
- `ROBOT_LOCOMOTION_EXPORT="$PWD/public/policies/locomotion/quad-ppo" node tests/locomotion-export-browser.mjs`
  checks the qualified six-servo export end-to-end
  and logs measured simulator telemetry. Set `CHROMIUM_PATH` if using a local
  Chromium binary. The browser tests deliberately disable WebGPU to exercise
  WASM fallback; hardware WebGPU performance must be measured separately.
- `CHROMIUM_PATH=/path/to/chromium node tests/locomotion-webgpu.mjs` tests the
  built worker without the Three.js renderer, using the bundled quadruped
  ONNX file. One run disables WebGPU; another permits an adapter and checks
  provider output parity. A headless software adapter can qualify this
  numerical check but cannot establish hardware acceleration speed.
