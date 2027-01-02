# Deformable contact baseline and NeDO research path

Open [Experiments](https://robots.advay.ca/research#physics) and select
[Deformable objects](https://robots.advay.ca/flex) (`/flex`). The scene uses
a 9×9 triangular MuJoCo flex sheet (81 vertices, 128 triangular elements)
with 32 boundary points pinned to the world, plus a freely falling rigid ball.
It is not a neural solver, trained manipulation policy, or calibrated fabric.

![Deformable elastic-net architecture](../public/media/diagrams/flex-baseline.svg)

Edit the [Excalidraw source](../public/media/diagrams/flex-baseline.excalidraw),
then run `python scripts/learning_diagrams.py flex-baseline` to refresh the SVG.

The original [MJCF](../public/flex/net.xml) describes real geometry, gravity,
finite-element elasticity, contacts, and a fixed 0.002 s timestep.
The only post-compilation body state write occurs at explicit trial reset,
setting the initial drop height. Three.js receives the actual flex vertex
positions and triangle indices, rather than animated or fabricated cloth
positions. Ball/flex contact is observed from MuJoCo's contact data.

## Reproduce

Run the static Next site as usual and select Deformables. Compare the same
drop height and different stiffness settings. Start, pause or reset a trial
and download measured JSON. Three seconds of simulated time are independent
of wall-clock performance. The conventional solver runs in WASM on CPU.
The optional native evaluation uses the same source geometry and material
substitutions:

```sh
python -m pip install mujoco==4.2.0 numpy
python training/flex/evaluate.py --out /tmp/flex-reference.json
npm run build
npm run test:flex
node --import tsx --test tests/flex.test.ts
```

The [recorded report](../public/flex/baseline-report.json) links the exact model
SHA-256 and settings to each native run. At 0.37 m initial clearance:

| Modulus | Peak center deflection | Ball/flex contact steps | Anchor drift |
|---|---:|---:|---:|
| 10 kPa | 26.79 cm | 1249 | 0 m |
| 40 kPa | 18.81 cm | 1246 | 0 m |
| 150 kPa | 13.30 cm | 1195 | 0 m |

A contact step means at least one non-positive-distance contact involving
the rigid ball and flex. This is not a count of individual impacts.
Peak deflection is the maximum downward center-vertex movement relative
to the unloaded rest plane. The discrete integrator uses a conventional
finite-element elastic model. These idealized trials disable flex
self-collision; they do not validate folding, cutting, arbitrary fabrics,
penetration-free guarantees, large-scene scaling, trained controls,
sim-to-real transfer or CUDA performance.

## What NeDO actually is, and why this is not it

The official [paper and project page](https://zhoujingyu.com/nedo/) describe
Neural Deformable Optimizer as a graph-network iterative optimizer of the
implicit Euler incremental potential, with physical energies, gradients and
collision handling still present. The [standalone implementation](https://github.com/zhojyu/nedo)
documents a Linux/NVIDIA GPU CUDA 12 environment using PyTorch and Warp. Its
[environment file](https://github.com/zhojyu/nedo/blob/main/environment.yml)
currently specifies Python 3.14.8, PyTorch 2.14.1+cu126 and Warp 1.18.0
CUDA 12; these do not match our tested browser WASM runtime.
The [experimental Newton integration](https://github.com/newton-physics/newton-neural/pull/8)
is a separate runtime, not the browser's current MuJoCo 4.2 WASM solver.
The project lists separate community WebGPU ports; these are not the
standalone upstream solver and were not evaluated here.

The upstream code is listed as Apache-2.0. Its README describes pretrained
weights trained using third-party HOOD, ContourCraft, VTO and SMPL-related
assets. We have not independently cleared redistribution terms for those
weights or assets, nor verified a browser-compatible implementation.
Do not bundle them, claim NeDO support, or silently label a conventional
solver as learned physics.

A useful next comparison would pin an upstream revision, reproduce its
official CUDA environment on an approved GPU, and clear rights for every
used weight and mesh (or use new procedural data and a freshly trained
properly licensed checkpoint). Implement the same procedural sheet and
sphere in the verified solver. Match mass, gravity, boundary pins,
initial displacement, stiffness units and integration time. Record full
vertex trajectories, contact/penetration criteria and residuals before
comparing elapsed time on named hardware. Until a real experiment produces
those measurements, the browser lab remains a transparent MuJoCo baseline.

[Separate pinned NeDO source qualification and portable conventional trace](nedo-qualification-plan.md): the exact upstream source rejects CUDA-unavailable execution; a small asset-free procedural upstream smoke config is prepared but not run. We now also retain actual native and independent WASM full mesh/ball trajectories for the existing canonical 40kPa drop: 61 measured 81-vertex frames and 1,501 per-tick rigid-ball samples match at nine-decimal stored precision, including exact 1,246 contact ticks. No neural solver or unapproved checkpoint is shipped.
