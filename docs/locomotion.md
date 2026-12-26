# Learned locomotion (Phase 1, initial simulation-only implementation)

The optional learned controller is separate from the existing language policy and
fitted-gait engine. It observes the robot's height, projected gravity, yaw-neutral
linear velocity, base angular velocity, actual actuator joint positions and velocities,
a velocity command and a phase. It outputs every motor's bounded **position target
in radians**, in the MJCF's actuator order, every 2–4 physics steps. MuJoCo advances
its own free joint under contacts and gravity; the controller never writes the base
pose or simulates movement by moving the rendering mesh. Training resets are the only
intentional root-state writes.

The implementation deliberately does not replace established movement behavior by default.
This is a small warm-started PPO controller, **not** a general-purpose humanoid policy.
Its periodic prior is a fitted Fourier basis learned by regression from the existing
CMA-ES stride library (or Spot's existing simulation gait). It uses no reference gait
table during playback. A neural residual uses live proprioception and is trained from
reward using clipped PPO; independent critic, generalized advantage estimation,
time-limit bootstrapping, bounded controls, gradient clipping, separate validation
and test seeds. `--scratch` skips the reference fit. No claim that PPO outperforms the
prior, that it learned from scratch in the included runs, or that the controller
generalizes to other robot bodies, floors, or physical hardware.

## Local replay or CPU smoke test

Use Python 3.11–3.12, install a PyTorch build appropriate to the machine (tested
CPU PyTorch 2.6.0), then:

```sh
python -m pip install -r requirements-locomotion.txt
PYTHONPATH=training python -m locomotion.cli train --robot quad --device cpu --backend cpu \
  --out .cache/quad-run --worlds 8 --horizon 128 --updates 3 \
  --workers 2 --eval-episodes 3 --minibatch 128 --epochs 2 --modes forward stand
PYTHONPATH=training python -m locomotion.cli export --robot quad \
  --checkpoint .cache/quad-run/best.pt --out artifacts/quad-policy --eval-episodes 8
```

The `latest.pt` checkpoint stores weights, optimizer, update index and training
history; `best.pt` is chosen only from **post-PPO-update** checkpoints by validation
seed 913. Resume with the same robot/config and `--resume .cache/quad-run/latest.pt`;
environment episodes restart and RNG is reseeded at the boundary. Resume is
continuation of optimization, not bit-for-bit restoration of the previous simulation.
A mismatched model SHA, observation or actuator contract is rejected. Use only a
checkpoint produced by this trainer (weights-only loading). Out directories are
separate from the baseline VLA checkpoints and existing gait assets.

## Colab GPU training

Create the public training bundle (no personal data):

```sh
python scripts/package_locomotion.py
```

Open [Learned_locomotion.ipynb](../notebooks/Learned_locomotion.ipynb) on Colab,
select a GPU runtime, upload `artifacts/Robot-locomotion-training.zip`, and follow
the cells. If uploading a file is unavailable, the first cell can fetch a public
repository checkout pinned to an explicitly supplied 40-character commit SHA.
The setup reuses Colab’s preinstalled CUDA-compatible PyTorch and installs other
requirements into a fresh isolated `pip --target` directory—no global dependency
installation or Python virtual environment creation is required. The notebook
starts with a bounded two-update diagnostic. Increase
the number of parallel worlds and PPO updates gradually only after checking GPU
availability, stability and reward/validation curves. Download trained policy,
report and checkpoints before disconnecting. Use the same bounded workflow
to resume. No credentials or paid compute are acquired automatically.

The `--device cuda:0 --backend cpu` path runs the actor, value network and PPO
optimizer on CUDA but still uses the CPU simulator. It is **not** GPU physics.

The optional `--backend warp --device cuda:0` path uses official MuJoCo Warp
CUDA-batched worlds on a shared model (separate data per world) and PyTorch tensor
interop, with explicit reset masks and stability/capacity checks. Install
`requirements-locomotion-warp.txt`; do not request Warp when no CUDA device is
available. A native CUDA device is required; no silent fallback. The local CPU
development machine has no NVIDIA driver; a separate bounded Colab GPU run verified
this path on an actual NVIDIA Tesla T4 (see below).
The repo's native and browser physics are MuJoCo 4.2.0. Current mjlab 1.6.2 pins
MuJoCo and MuJoCo Warp ~3.11.0 and torch <2.16; direct matching Warp 4.2.0 avoids
an unvalidated physics downgrade. mjlab task-manager integration remains a follow-up
after compatibility and trajectory equivalence are proven, not a claimed feature.

### Verified Colab T4 integration run

A public-source Colab checkout pinned to
`dce95ad0a385d6bf24a805ba085f3a516fa27510` ran on an NVIDIA Tesla T4 with
PyTorch 2.14.1+cu130, MuJoCo 4.2.0 and Warp 1.20.1. CUDA was detected and
Warp compiled actual kernels on `cuda:0`. Four parallel worlds, horizon 64,
and one PPO update produced 256 policy transitions (reported mean step reward
2.417956, validation 8/8). The exact exported ONNX then passed all 16 separate
native CPU MuJoCo held-out forward/stand trials. Its SHA-256 was
`3c94805ad546ba45b4b66c1231a36a8c0e47f71efd85bbf877dac8fca1dc2d1e`;
the recovered seven-member result archive SHA-256 was
`7e50bbb11db03cd532020dfecd56fee85e15f89bb2e92f05c52a86f6b2158ea3`.
The archive includes the exact model, manifest, evaluation, history and
latest/best checkpoints; it is not bundled with the earlier CPU pilot models.

This was an intentionally bounded **real GPU training-path integration check**, not
a training-from-scratch result, a throughput benchmark, or a claim that the
included CPU pilots were trained on CUDA. Broader training budgets, hardware
comparisons, and memory scaling remain future validation.

Reference upstream docs: [MuJoCo Warp API](https://mujoco.readthedocs.io/en/stable/mjwarp/api.html),
[mjlab architecture](https://mujocolab.github.io/mjlab/main/source/architecture_overview.html).

## Qualification, not a generic guarantee

The exported artifact's exact bytes are evaluated through native ONNX Runtime
and actual MuJoCo simulation. Numerical ONNX/PyTorch output parity is checked on
32 varied finite inputs, and actuator bounds are checked. Qualification requires
**all** trials pass in each of the PyTorch and ONNX closed-loop suites for that
skill. Each trial lasts six periods, on the repository's flat world, starts near
its neutral pose with a randomized heading, small joint and translational jitter,
and must stay upright (tilt < 0.65 rad, height > 65% nominal, no simulator warnings).
The command gates additionally require:

* forward/back: 55–145% of requested signed progress, bounded lateral drift
  (max 2.5 cm or 38% of target), yaw drift < 0.50 rad;
* stand: translation <= 18% of nominal base height and yaw drift < 0.25 rad;
* sidestep: equivalent orthogonal progress/drift gate;
* left/right: 55–145% of requested signed yaw progress, bounded displacement
  (80% of nominal base height).

Checkpoint selection uses seed 913. Final holdout default seed 8251 is not used
to select the checkpoint. If a new configuration is developed after evaluating a
holdout, preserve the old result and use a distinct seed for the new test. An
unsupported skill is never represented as qualified simply because a model file
exists. The test is limited to the fixed speed/turn rate and initial-states
distribution described here; no performance claim for arbitrary velocity
combinations, loaded objects, obstacles, uneven ground, running, jumping,
fall recovery or sports. Fixed command primitives and policy routing are not a
generalized VLA.

## Browser artifact contract

Export writes three files: `<robot>-ppo.onnx`, `<robot>-ppo.json` (manifest),
and `<robot>-ppo-evaluation.json` (full proof). The manifest binds the ONNX SHA-256,
the original XML SHA-256, exact actuator names/order, qpos/qvel indices, timing,
scale, dimensions, and capability list. Pair the two controller files. This is
a distinct artifact type from the existing `policy.onnx` shared VLA model.

Observation vector layout, float32 batch [1, 15+2*nu]:

| Fields | Formula |
| --- | --- |
| 1 | (base height - nominal reset height) / nominal reset height |
| 3 | projected gravity [2*(w*y-x*z), -2*(y*z+w*x), -1+2*(x²+y²)] using MuJoCo quaternion w,x,y,z |
| 3 | yaw-neutral world linear qvel divided by speedScale |
| 3 | angular qvel divided by 3 |
| nu | actuator joint qpos minus neutral controls, divided by actuator scale |
| nu | actuator joint qvel divided by 10 |
| 3 | desired forward, lateral, yaw rates divided by [speedScale,speedScale,2] |
| 2 | sin(2*pi*phase), cos(2*pi*phase) where phase = seconds/period |

All input values clip to [-10,10]. The output `controls` has shape [1,nu] in
absolute radians, with neutral-centred tanh scaling and actuator range clamps.
Keep default legacy behavior unless a matching policy is explicitly enabled.
A manifest's `supportedSkills` lists only those qualified for that exact exported
model; passing an isolated skill does not validate chaining from arbitrary initial
postures. Import and browser execution must separately check that manifest/physics
contract and support the selected command.

## Versioned demonstration evidence
The included short local runs use the CPU simulator, 8 parallel worlds, seed 42,
three PPO updates of 128 transitions/world with two optimization epochs
(3,072 simulation transitions per run); the biped retry uses the same seed, 2-step control interval, 256-step horizon,
6 selection episodes per skill (6,144 transitions across three updates), and final
held-out seed 9621. All four public models passed 8/8 forward and 8/8 stand in
their own held-out ONNX simulator trials (64/64 combined across distinct models);
this is not a generalized learned locomotion benchmark. These are **short proof-of-work pilots**,
not mature RL policies.

See [reports/locomotion](../reports/locomotion) for per-trial numbers, first
prior/initial validation, training history, selected checkpoint update, held-out
PyTorch and ONNX results, and artifact SHA-256. The public example policies are
small (<100 KB each), exact outputs of training/validation. The 4-step biped
candidate failed one of eight forward trials due to yaw drift despite its correct
translation and stable stance, so its failure is preserved rather than counted
as passing forward.

## Tests

```sh
PYTHONPATH=training python -m pytest -q tests/test_locomotion.py
```

These cover the actual four XML variants, the observation ABI and actuator ranges,
yaw-frame invariance, terminal vs time-limit GAE, actual CPU MuJoCo feedback
updates, and explicit CUDA refusal on CPU-only machines.

### Extended six-servo quadruped research export

An additional, separately qualified export lives at [quad-multi/quad-ppo.onnx](../public/policies/locomotion/quad-multi/quad-ppo.onnx) with its [matching manifest](../public/policies/locomotion/quad-multi/quad-ppo.json). Manually import these two files together on the six-servo quadruped; the bundled default remains the original forward/stand checkpoint.

This CPU pilot used training seed 67, 12 worlds, horizon 192, the fitted prior, and three PPO updates; the selected validation checkpoint is update 2 (4,608 transitions of its own training history, not the final update). Both PyTorch and the exact ONNX bytes passed 56/56 held-out trials at seed 12851 over seven individually tested skills: forward, stand, back, slide left/right and turn left/right. The maximum observed output parity error was 1.79e-7. [Initial prior evidence](../reports/locomotion/quad-multi-initial.json) and [full selected-checkpoint report](../reports/locomotion/quad-multi-ppo-evaluation.json) preserve the evaluation scope. A real browser WASM `Turn left 45 degrees, then stand` run with this exact model reached heading 44.8 degrees, x=-0.001 m, y=0.008 m in 2.08 simulated seconds without an app error. This does not establish all-skill chaining, PPO superiority, outdoor locomotion, or GPU training.
