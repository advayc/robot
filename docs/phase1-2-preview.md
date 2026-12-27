# Phase 1–2 development preview

This preview records the movement and language trials archived at revision `5404954`. For current controls see the [simulator](research.md), [optional locomotion policies](continuous-browser.md) and [language planner](phase2-control.md). Later [G1 experiments](g1.md) and [basketball and badminton games](arena.md) use separate controllers.

## Phase 1: learned movement

- Warm-started Fourier gait fitting plus PPO feedback training, checkpoint/resume, actual CPU parallel MuJoCo worlds, ONNX export and per-skill evidence gates. The included pilot models are not claimed to outperform the learned prior.
- Four separately trained exact ONNX files (biped, four-servo quad, six-servo quad and Spot) each passed 16/16 held-out forward and stand trials. These are 64/64 total across four independent flat-floor evaluations, not a unified generalization benchmark. Biped's earlier failed forward test is preserved in the evaluation history. A separate seven-skill six-servo export passed 56/56 held-out ONNX trials; manually import it from the [extended example](locomotion.md#extended-six-servo-quadruped-research-export).
- Built browser imports model plus manifest, validates exact XML and ONNX checksums, joint order and bounds, uses live proprioceptive feedback, and enables only explicitly qualified skills. Invalid weights stop safely. Original movements remain available. Unqualified experiments are confined to an explicit one-second trial; trials cannot accept queued language redirects.
- Actual six-servo browser (WASM) command `Walk forward 20 cm, then stand`: x=0.196 m, y=0.007 m, 2.64 simulated seconds, completed. Actual extended-model WASM `Turn left 45 degrees, then stand`: heading 44.8°, x=-0.001 m, y=0.008 m, 2.08 simulated seconds, completed. Each was tested separately from reset under the matching exact exported policy.
- WebGPU provider with WASM fallback is implemented. The same two control inferences were compared using a software SwiftShader WebGPU adapter and forced WASM, maximum absolute difference 3.72e-8. This is a provider-route smoke test, **not hardware performance**.
- [Colab training notebook and bundle](locomotion.md#colab-gpu-training) support explicit CUDA optimizer selection and an optional MuJoCo Warp backend. A bounded real NVIDIA Tesla T4 Colab check compiled CUDA kernels, completed one PPO update over 256 transitions in four worlds, and produced an exact ONNX export that passed 16/16 separate native CPU MuJoCo holdouts. See [GPU run evidence and checksums](locomotion.md#verified-colab-t4-integration-run). Neither GPU speed/scaling nor the full training-from-scratch roadmap is established; the earlier bundled policies were trained/evaluated on CPU. Current mjlab compatibility remains a follow-up.

## Phase 2: language interaction

- A running instruction may be replaced at the next safe movement/re-observation boundary without resetting the robot or simulation clock. Actual built browser test: `walk to green then wave` redirected to `walk to blue then wave`, resulting in `[-0.188,-0.089]` m and two actions; no reset.
- A multi-step command may add an explicit painted-marker keep-clear condition. `walk to red avoiding blue then wave` reached red in the actual browser (position `[0.344,-0.007]` m), no page errors. In one controlled native fixture the actual biped's measured minimum center clearance was 0.081 m and final error 0.012 m. Painted markers are not rigid obstacles and this is not general collision avoidance.
- Lost-marker observations retry fresh camera frames, then stop safely instead of using stale motor decisions. Taught routine aliases preserve their checked keep-clear constraints. The existing limited VLA classes remain; no arbitrary language, object recognition, general reasoning or new manipulation policy claim.

## Reproduce

See [training and evidence](locomotion.md), [browser controller usage](continuous-browser.md), [language constraints](phase2-control.md), and [real 60 fps video capture](../film/README.md#phase-12-development-demos). `npm run build` and `node --import tsx --test tests/*.test.ts` passed the combined implementation (36/36 tests, including the separate licensed Go2 lab). Python trainer tests passed 8/8 in the development CPU environment. Separate targeted actual-browser tests covered verified exports, malformed/import gates, provider parity, mid-route redirects and marker-detour behavior. The full existing browser regression suite was not independently completed end-to-end in this software-rendered environment; existing Node simulation regression coverage passed.

## Deferred at the time of the preview

New Unitree G1/H1 assets and compatible controllers, and learned Go2 locomotion (the separate Go2 torque-controlled stand/crouch/return lab is included); running, jumping, dancing, climbing and falls; genuinely learned camera-generalized VLA skills and arbitrary obstacle geometry; broader hardware performance and GPU scaling benchmarks. No real robot deployment. Sports and later roadmap phases are out of this PR.
