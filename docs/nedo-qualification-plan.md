# NeDO qualification path (source audit and conventional portable reference)

**Status: NeDO has not been executed on CPU, CUDA or WebGPU in this project.** Existing `/flex` remains actual conventional MuJoCo finite-element elasticity. This separate research candidate adds an actual native/WASM full-vertex trajectory reference and a bounded, unexecuted upstream smoke configuration, not a neural-solver implementation, checkpoint import or release promotion.

![Conventional reference and separate NeDO qualification gates](../public/media/diagrams/flex-qualification.svg)

[Editable Excalidraw](../public/media/diagrams/flex-qualification.excalidraw).

[Source feasibility manifest](../reports/flex-portable/nedo-source-manifest.json) · [Exact source guard result](../reports/flex-portable/nedo-source-guard.json) · [Actual native trace](../reports/flex-portable/native.json) · [Actual independent WASM trace](../reports/flex-portable/wasm.json) · [Parity comparison](../reports/flex-portable/comparison.json) · [Proposed upstream smoke config](../training/flex/nedo/robot-procedural-smoke.yaml)

## Official source, device and data boundary

The standalone [official NeDO repository](https://github.com/zhojyu/nedo/tree/c9134bfb432291fb196ecbac6e19c8f402718c62) is pinned to commit `c9134bfb432291fb196ecbac6e19c8f402718c62`; the [author project](https://zhoujingyu.com/nedo/) and [paper](https://arxiv.org/abs/2612.31513) describe a learned iterative optimizer of the implicit-Euler incremental potential, not a replacement animation system. Physical energy, collision processing and solver iterations remain part of the method. Do not substitute our conventional MuJoCo model and call it NeDO.

The exact tested upstream [environment](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/environment.yml) specifies Linux/NVIDIA CUDA 12, Python 3.14.8, Torch 2.14.1+cu126 and the Warp 1.18.0 CUDA12 wheel. The package [minimum dependencies](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/pyproject.toml) are not evidence that a CPU-only environment is supported. Its [device selector](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/nedo/config.py#L104-L107) enforces CUDA, and the [rollout recorder](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/infer.py#L135-L168) uses CUDA synchronization. Our actual source test checked the exact official Git blob `af5e0a262ac18d2d14ffdc96deb55c63ba799b11`, extracted only its `resolve_device` function AST and executed it with a deterministic CUDA-unavailable stub. It raises `NeDO requires a CUDA GPU` before any CUDA device path. This is a source-guard test, not CPU solver inference; the current local Python execution lacks Torch and NVIDIA device access. No fallback is implemented or claimed. Prior Colab CUDA 13 setup is not the exact upstream tested environment. The [Newton pull request](https://github.com/newton-physics/newton-neural/pull/8) is a separate proposed integration (observed open); the community WebGPU ports listed on the authors' project page are another runtime. Neither is validated here.

The source [LICENSE](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/LICENSE) is Apache-2.0. The public [checkpoint path](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/checkpoints/2026-12-05.pt) displays 451 KB; no checkpoint bytes were fetched or deserialized, SHA-256 not verified, and no pretrained-weight redistribution/production permission is asserted. The [authors' README](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/README.md#training) identifies training garments from [HOOD](https://github.com/Dolorousrtur/HOOD) and [ContourCraft](https://github.com/Dolorousrtur/ContourCraft), motion from [VTO](https://github.com/isantesteban/vto-dataset), and SMPL body models. The official [SMPL terms](https://smpl.is.tue.mpg.de/modellicense.html) restrict commercial training/use and redistribution; permissive source-code licenses are not blanket permissions for datasets or model assets. The VTO/auxiliary archive and downstream pretrained-weight permissions have not been cleared. Neither external example archives, gated models, training datasets nor credentials were accessed. Require verified weight/data rights before any checkpoint run or distribution; do not infer downstream grant from the code license. A synthetic-only independently trained checkpoint is another possible lawful future route, but none exists here.

## Actual conventional CPU reference (not NeDO)

Using the unchanged [source net XML](../public/flex/net.xml) (SHA-256 `579eb25f5a626812900264f6722dc76aa02292bc7664df28d1700a8d83ba2a22`), one actual medium 40kPa, .37m free drop is run natively and independently using actual MuJoCo WASM CPU. No renderer, GPU, other model or state writes after explicit reset. The portable JSON includes:

- Exact initial mesh (81 vertices, 128 triangles), 32 pinned IDs, actual per-vertex moving mass and rigid-ball radius/mass/inertia; measured z-up geometry, physical units and settings.
- Every one of the 1,501 actual free-ball pose samples at the .002s physical tick, 61 full measured mesh frames every .05s, actual sampled ball velocity, edge-stretch diagnostic and per-tick contact chronology. Coordinates are stored to nine decimals; the raw physical summary and separately measured wall time are retained.
- Independent native/WASM gates: ≤1µm per sampled vertex/ball-position component, ≤1e−6 quaternion component (sign-equivalent), exact contact ticks, positive actual contact and no warning, anchor drift <1e−7m. This is solver parity on the existing physical model, not learned solver accuracy or CPU/GPU speed comparison.

| Measured quantity | Native CPU | Actual WASM CPU |
|---|---:|---:|
| Simulated duration | 3s | 3s |
| Precontact vertical acceleration from actual ball poses | −9.81m/s² | −9.81m/s² |
| Actual ball/flex contact ticks | 1,246 | 1,246 |
| Peak center sag | .188147803m | .188147803m |
| Max anchor drift | 0m | 0m |
| Peak actual edge length/rest length | 1.08141804 | 1.08141804 |

All 61×81×3 stored vertex coordinates and 1,501 ball pose samples match at the declared nine-decimal precision; exact contact chronology and sampled contact flags match. The tiny unrounded peak-sag difference is 1.11e−16m. Actual moving sheet mass is .181481kg despite its declared .3kg flex total: the 32 fixed vertices anchor their mass. Ball radius .10m, actual mass .15kg and isotropic inertia .0006kg·m². These measured values and the frame/ground collision geometry must be matched, not merely the labels `cloth` or `sphere`. Existing flex self-collision is disabled; this evidence does not establish folding, cutting or certified collision-free fabrics. Timings are recorded in raw files separately, include different diagnostics/runtime implementations and concurrent CPU work, and are not rendered FPS.

```bash
# Existing native MuJoCo 4.2.0 and NumPy; existing Node package lock for WASM.
python training/flex/export_portable_trace.py --out /tmp/flex-native.json
node --import tsx training/flex/export-portable-wasm.ts /tmp/flex-wasm.json
python training/flex/compare_portable_trace.py --native /tmp/flex-native.json --wasm /tmp/flex-wasm.json --out /tmp/flex-compare.json
# Optional pinned-source guard audit: obtain source-only config.py from the exact official revision.
python training/flex/nedo/source_guard.py --source /path/to/exact/nedo/config.py --out /tmp/nedo-guard.json
python tests/test_flex_portable_evidence.py
```

## Concrete bounded upstream qualification (not executed)

The official [procedural scene builder](https://github.com/zhojyu/nedo/blob/c9134bfb432291fb196ecbac6e19c8f402718c62/examples/scenes.py#L14-L63) generates `cloth_sphere` geometry internally, and its `layered_beam` generator is likewise procedural. These are a path around unlicensed external geometry/motion assets, **not** around checkpoint rights. The proposed YAML uses one 9×9 layer (81 vertices,128 triangles), a generated sphere/ground and a bounded 300-step/1s case, 15 iterations and saved frames every ten steps; no input sequence archive or body dataset. The YAML parsed successfully as a static configuration; no scene solver was run. It is a different physical experiment: unpinned cloth dropping onto the **prescribed** rotating sphere resting on the generated ground, whereas our net is pinned and receives a freely evolving rigid ball. It must be labeled an upstream procedural smoke, not equal-task solver comparison.

Only after weight rights and CUDA prerequisites are cleared:

1. Use the exact source revision and a matching verified NVIDIA CUDA/PyTorch/Warp runtime. Record actual GPU/driver/toolkit and package versions, `torch.cuda.is_available`, Warp device, approved checkpoint SHA-256 and source/plan hashes. No silent CPU fallback. Do not assume a Colab image with different Python/CUDA matches the tested setup; first verify imports/device and bounded kernels. Do not install or download datasets, use protected models, or run indefinite training.
2. Copy the proposed YAML into the pinned upstream `examples/configs/` directory (its `base_config` is relative). Run one explicit bounded official `infer.py --config examples/configs/robot-procedural-smoke.yaml --weights /path/to/verified-authorized-checkpoint.pt --output /new/unique/output` with a hard wall-time cap and saved logs. Use the official weights-only checkpoint reader; do not deserialize arbitrary checkpoints. No rendering dependency is needed. Record even partial failures; a timeout or successful process exit alone is not qualification.
3. Inspect actual saved result and trajectory: completion 300/300 with no failure, finite positions/energies/metrics, exact 81/128 cloth geometry and 31 saved frames with correct timestamps, no reported collision-candidate drops or bad-edge fraction. Record the upstream `body_max_depth_mm` diagnostic; predeclare a 2mm smoke limit, not a proof of zero mesh intersection. Any failed gate stays unqualified. Real independent geometry/intersection and energy/residual checks are required before physical claims. Compare iterations/accuracy on one named device only after numerical gates; not a speedup demonstration.
4. For an actual equal-physics comparison to our current flex net, implement and independently validate equivalent two-way dynamic ball coupling, frame/ground geometry, pins, mass distribution, gravity/timestep and collision law. Material parameters cannot be equated just by numbers: MuJoCo modulus is Pa with thickness, NeDO triangle coefficients have N/m units and a different energy model; calibrate membrane/bending/contact response and residuals first. Or define a **separate kinematic collider test in both solvers** using the same prescribed motion, with a new conventional reference. Do not feed the dynamic ball trajectory into one solver and describe it as a two-way dynamics comparison. The exported coordinates/pins/topology/masses/ball poses allow a future controlled mapping; z-up to right-handed y-up is the proper rotation `(x,y,z)→(x,z,−y)`, including velocity/gravity and rigid orientation transforms. No coordinate transform or NeDO adapter was run here.

This research proof is explicitly `releaseEligible: false`. No neural solver, external asset package, trained checkpoint, real WebGPU adapter, paid Colab run or hardware actuation is added to the application.
