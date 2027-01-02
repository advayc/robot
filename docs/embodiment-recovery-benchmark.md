# Cross-embodiment stationary recovery benchmark

![Four source models, one velocity-reset bank, actual native and WASM comparison](../public/media/diagrams/embodiment-recovery-benchmark.svg)

[Editable Excalidraw](../public/media/diagrams/embodiment-recovery-benchmark.excalidraw) · [Frozen input configuration](../reports/embodiment-benchmark/config.json) · [Actual native measurements](../reports/embodiment-benchmark/native.json) · [Actual WASM measurements](../reports/embodiment-benchmark/wasm.json) · [Per-case parity comparison](../reports/embodiment-benchmark/comparison.json)

## What is comparable

This benchmark makes the same narrow, meaningful physical task reproducible across distinct source bodies: recover to an upright stationary posture after a small declared root-velocity reset disturbance. Each body has its own existing exact controller, actuator mode, force/position limits, timestep and actual collision geometry. No new policy is trained. The same input velocity in m/s is **not** the same momentum, force, impulse, relative body-size challenge, hardware capability or skill. There is no cross-body leaderboard. Extended gait, athletic performance, real external-force pushes and hardware are not evaluated.

The source models and checkpoints are pinned to actual published PR7 `8943bbeeb29bd18e0be733cba9704318a1c75f54`, exact tree `c48270c650c996272dd4716b0d15896d7b900959`; each XML/manifest/ONNX file's full SHA-256 is preserved in the config and independently checked in both runtimes. The original licensed Unitree G1 actor is not the separate high-gain scripted pose model. The Go2 uses its original bounded PD stand controller, Spot uses its existing native-trained stand ONNX, and the educational quadruped uses the exact earlier Tesla T4 pilot **exported** stand ONNX evaluated here on CPU. This benchmark is not evidence of new GPU training. The model mass, declared foot support groups and original source limits are retained and reported separately.

## Frozen input and unchanged gate

Seed `20270119`, exact config SHA-256 `c256df2d3df1ee70f4e57b95ed68de40b46d02e0d15fbdba533f9552c322a38f`: nominal zero disturbance, four fixed ±.12m/s horizontal axes, and eight seeded directions/magnitudes within the declared .12/.25m/s bands with bounded yaw perturbation. Same 13 frozen scenarios for each source model in both CPU runtimes. Do not resample or alter inputs to improve a result. The original source model reset/warmup is followed by exactly two seconds active stand preparation. At the explicit trial-reset boundary, add the declared world-frame linear XY and local yaw velocity to the physically settled state; retain all other physical state and source actor history. Apply only the original controller during the subsequent three solver seconds; no state writes, prescribed motion, external-force injection, respawning or hidden constraints within play.

The predeclared gate requires valid settled preparation, uninterrupted actual solver time and finite states, minimum height ≥80% of measured settled height, peak tilt ≤.25rad; final height within 90–110%, root speed ≤.08m/s, yaw rate ≤.15rad/s; final and mean last-.5s support fraction ≥.75 of declared physical foot groups; no actual unlisted body/floor contact or solver warning and bounded original control/force where limits exist. Support is counted by groups, not raw contact count; bodies have different numbers of feet. Go2 has torque control bounds rather than separate actuator-force limits, G1 has original force-limited servos, Spot and educational quad both have physical force and position-control limits. The force/control normalized values are separate diagnostics and not comparable torques.

## Actual independent physical results

MuJoCo native CPU 4.2.0 with ONNX ReferenceEvaluator CPU (Go2 direct PD), and independently executed Node MuJoCo WASM 4.2.0 with actual ONNX Runtime Web WASM CPU 1.31.1 (Go2 direct PD). No renderer/browser or CUDA launched for this benchmark. One actual measured preparation and each full three-second physical trial per model/context/runtime. Native and WASM use the same measured gate, compare every case decision and every .1s sampled actual root trajectory. Parity gate: identical overall qualification decision, max root position difference ≤.03m, peak tilt difference ≤.04rad, final height ratio difference ≤.03 and final root speed difference ≤.04m/s. No gate weakened after measurement.

| Exact source body/controller | Native strict passes | WASM strict passes | Matched parity cases | Maximum sampled root difference |
|---|---:|---:|---:|---:|
| G1 official 98→29 | 13/13 | 13/13 | 13/13 | 1.20×10⁻⁸m |
| Go2 original 12-actuator PD | 13/13 | 13/13 | 13/13 | 7.59×10⁻¹⁶m |
| Spot exact stand ONNX | 6/13 | 6/13 | 13/13 | 1.56×10⁻⁷m |
| Educational quad exact T4 export | 13/13 | 13/13 | 13/13 | 1.41×10⁻¹¹m |

All **52/52** paired case decisions and numerical parity gates match. Parity does not mean the task passes: seven Spot cases (`axis-back`, `axis-right`, `seeded-3`, `seeded-5`, `seeded-6`, `seeded-7`, `seeded-8`) fail solely the declared unlisted floor-contact gate in both runtimes. They recovered upright; they are not classified as falls, nor discarded. This narrower physical benchmark does not qualify or disqualify earlier, differently scoped locomotion tests. All actual outcomes, criteria and trajectories remain in the raw reports.

A [separate native Spot contact audit](../reports/embodiment-benchmark/spot-floor-audit.json) re-executed all 13 identical source scenarios, reproducing every original decision. The actual rejected contacts are the four **unnamed lower-leg mesh geoms** (IDs 3, 6, 9, 12 on `fl_lleg`, `fr_lleg`, `hl_lleg`, `hr_lleg`), not the named spherical feet and not a torso fall. First contacts are observed 17.5–100ms into the physical trial, with the deepest measured signed contact distance −0.114mm. The declared conservative exclusion is retained: this is a geometry-sensitive strict gate, not evidence of general Spot instability. Do not silently expand foot-contact allowances after seeing these outcomes.

## Timing, separately

Actual elapsed per 13-trial bank (39 solver seconds per body/runtime, excluding active preparation) includes physical stepping, source inference/control and diagnostics on a shared CPU under concurrent work. Native ONNX ReferenceEvaluator and WASM ONNX Runtime have different inference implementations; Go2 uses direct PD. These are **observed timings only**, not reliable throughput or renderer/FPS claims and not a fair hardware/model-speed comparison. Preparation wall timing and counts are in the reports.

| Source | Native trial wall (s) | WASM trial wall (s) |
|---|---:|---:|
| G1 | 7.055 | 3.112 |
| Go2 | 6.987 | 1.225 |
| Spot | 29.623 | 3.254 |
| Educational quad | 29.051 | 2.431 |

## Reproduce without GPU or hardware

Install the repository's native MuJoCo 4.2.0, NumPy and ONNX dependencies; ONNX ReferenceEvaluator is built in. Use the repository's existing Node package lock (MuJoCo WASM and ONNX Runtime Web). The runners read the exact versioned inputs, evaluate physically, and record a separate report; the comparison checks raw report fingerprints, asset/model identity and parity. Keep freshly measured timing separate from checked-in evidence.

```bash
OPENBLAS_NUM_THREADS=1 python scripts/benchmarks/embodiment_recovery.py --out /tmp/embodiment-native.json
node --import tsx scripts/benchmarks/embodiment-recovery-wasm.ts reports/embodiment-benchmark/config.json /tmp/embodiment-wasm.json
python scripts/benchmarks/compare_embodiment_recovery.py --native /tmp/embodiment-native.json --wasm /tmp/embodiment-wasm.json --out /tmp/embodiment-comparison.json
python tests/test_embodiment_benchmark_evidence.py
# Optional exact Spot geometry audit, leaves the frozen original result unchanged.
OPENBLAS_NUM_THREADS=1 python scripts/benchmarks/audit_spot_floor_contact.py --out /tmp/spot-floor-audit.json
python scripts/learning_diagrams.py embodiment-recovery-benchmark
```

This evidence is explicitly `releaseEligible: false` for new promotion. Include in a future version-locked training-lab snapshot only after its exact public revision is published; do not overwrite the existing PR7 catalog's provenance. No physical hardware actuation.
