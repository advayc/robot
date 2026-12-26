# Regulation-ball G1 dribbling: a physical one-cycle skill, not full gameplay

A genuine stationary single-hand dribble practice skill uses the original 29-axis, free-base G1 and its original licensed hand collision hulls, a 0.620 kg, 0.120 m radius thin-shell basketball, real gravity −9.81 m/s², and collidable hardwood floor. This is distinct from the externally pretrained Brunson model (different robot gains and ball/hand collision geometry) and from the earlier scaled layup. No weld, invisible paddle, hidden root constraint, ball trajectory injection or mid-episode respawn. Ball initialization is an explicit controlled incoming upward feed; it is **not** autonomous possession, legal moving dribbling, competition-ready sport or a full ball-handling policy. All episodes eventually lose the ball. The aim is to build from a measurable first contact skill to a whole-body policy.

![Physical control and evaluation stages](diagrams/regulation-dribble-curriculum.svg)

[Editable Excalidraw curriculum diagram](diagrams/regulation-dribble-curriculum.excalidraw) · [Actual ball rebound calibration](evidence/brunson/regulation-ball-calibration.json)

## Controller and score

The G1 settles from its original physical home using its force-limited servos, and arm high/low poses were calibrated with the physical hand mesh. The fixed feed starts once at a calibrated lateral offset from the measured palm, perturbed by independent seed. The servo oscillation phases are synchronized to actual contact events. A regularized 2D palm Jacobian updates bounded shoulder/elbow/wrist targets using measured ball and hand positions at 100 Hz, while 500 Hz MuJoCo advances physical dynamics. CEM learns eight bounded timing, wrist and feedback parameters; it does **not** learn full-body locomotion or VLA, and does not optimize/reset the feed for different candidates. Each episode begins with the same seeded initial condition for all tested policies.

A scored cycle requires a real palm contact, later physical floor collision separated by >20 ms, then a subsequent real palm contact >20 ms later with rebound apex ≥0.30 m. Recontacts and floor chatter do not count. Non-hand/floor ball contacts invalidate a pending chain. Ball lost, falling, two uncontrolled bounces, dead ball or solver invalidity terminate the trial. Peak actual palm/floor normal forces, joint force limiting, upright state and all failures are recorded. Physics continues without state injection after the explicit initial feed. These are simulation diagnostics, not safe hardware actions.

## Native learned controller

Train CEM used 148 physical rollouts (37 candidate evaluations × 4 distinct reset seeds 300–303). Training reward emphasizes complete cycles; contact chatter contributes no reward. The separate fixed 20-case holdout uses seeds 900–919. Timesteps unchanged. Native MuJoCo 4.2.0 CPU.

| Controller | At least one real cycle | At least two | Full-duration | Falls / invalid |
|---|---:|---:|---:|---:|
| Neutral arm | 0/20 | 0/20 | 0/20 | 0/20 |
| Initial calibrated feedback | 10/20 | 0/20 | 0/20 | 0/20 |
| Learned bounded feedback | **17/20** | **0/20** | **0/20** | **0/20** |

This is a real improvement in one specific feed-return primitive, not proof of sustained dribbling. Keep the default simulator unchanged until live browser/CUDA behavior and more advanced repeat skills are validated.

[All training, neutral and holdout results (raw, including every event/failure)](evidence/regulation-dribble/native-cem.json)

The independent adaptive extension adds velocity-led lateral interception and a physical follow-through stage. After another 256 actual native training rollouts (64 candidates × seeds 340–343), the separate held-out bank 950–969 returned **18/20** one-cycle successes vs **20/20** for the prior fixed-feedback controller; no two-cycle chains or full-duration episodes in either. It did not improve the target and is not selected. [Complete adaptive trial bank](evidence/regulation-dribble/adaptive-cem.json).

## NVIDIA CUDA experiment

The opt-in `g1_dribble_warp.py` backend batches the exact same fixed-feed physical state and original G1 scene using actual MuJoCo Warp, CUDA Torch tensors, per-world physical contact masks, true contact force extraction, and real per-world hand Jacobians. It keeps the original thresholds and raw event bank. A bounded optional CEM search trains only on the declared seeds; an independent native and CUDA holdout compares all outcomes. Explicit NVIDIA CUDA check, no silent CPU fallback.

The actual Warp CPU API support check on the same native physical state measured Jacobian max absolute error 8.45×10⁻⁷ and physical floor collision normal force 425.32183 N vs 425.32184 N (error 7.94×10⁻⁶). [Raw support proof](evidence/regulation-dribble/warp-support-cpu.json). **This is not a CUDA rollout result.** The CUDA end-to-end backend is prepared but has not been run locally on GPU. Small numerical differences may change long contact sequences, and actual closed-loop GPU parity must be measured independently.

[Colab notebook](../notebooks/G1_dribble_cuda.ipynb) defaults to a finite comparison (zero new generations), explicit GPU selection and durable logs. A real GPU probe is required before opting into bounded GPU optimization. Do not substitute source inspection or CPU support checks for measured CUDA results.

```sh
OPENBLAS_NUM_THREADS=1 python -m training.humanoid_sports.g1_dribble_curriculum \
  --out .cache/dribble.json --generations 3
python -m training.humanoid_sports.g1_dribble_adaptive \
  --reference .cache/dribble.json --out .cache/adaptive.json --generations 4
python -m training.humanoid_sports.validate_dribble_warp_support --out .cache/support.json
# Actual CUDA device only:
python -m training.humanoid_sports.g1_dribble_warp \
  --native-report .cache/dribble.json --out .cache/cuda.json --cases 4 --generations 0
```

## Repeated-cycle follow-on

A one-stage predictive-height controller (uses measured rebound speed and gravity to time the next downward swing) was evaluated separately: 192 actual training rollouts across seeds 440–443, independent seeds 980–999. It **degraded** one-cycle success from 20/20 fixed feedback to 8/20 predictive; neither completed two. [Raw predictive failures](evidence/regulation-dribble/predictive-cem.json). No default or score gate changed.

A distinct two-stage curriculum freezes the already learned first-hit controller and switches control parameters **only after actual first floor contact**, not the robot or ball state. It learns the rebound strike through the full native episode, prioritizing actual additional cycles and physical next-rebound apex. Across 256 actual training rollouts (64 candidates × seeds 540–543), the selected stage produced two cycles in 2/4 training starts. Independent held-out seeds 1080–1099:

| Controller | ≥1 real cycle | ≥2 real cycles | Total cycles | Full duration |
|---|---:|---:|---:|---:|
| Frozen feedback | 18/20 | 0/20 | 18 | 0/20 |
| Separate rebound strike | 18/20 | **2/20** | **20** | 0/20 |

All 40 holdout runs valid and upright without respawn or actuator limit excess. Example held-out seed 1087 completed actual palm events after floor at 0.406→0.662 s and 0.818→1.122 s, rebound apexes 0.527/0.521 m, min root height 0.7741 m, max tilt 0.0401 rad and peak actual palm force 158 N. Seed 1095 independently completed two. Both subsequently lost the ball; this is a real but weak (10%) two-cycle improvement, not a reliable sustained or legal moving dribble. The earlier fixed-feedback CUDA backend is separate. The [subsequent exact two-stage native/WASM and actual bounded T4 research](g1-dribble-chain-cuda.md) validates the controller switch and reports an unchanged candidate; it does not establish sustained dribbling.

[All 256 training + 40 holdout conditions and events](evidence/regulation-dribble/chain-cem.json)

```sh
python -m training.humanoid_sports.g1_dribble_adaptive \
  --reference .cache/dribble.json --out .cache/predictive.json --generations 3 --predictive
python -m training.humanoid_sports.g1_dribble_chain \
  --reference .cache/dribble.json --out .cache/chain.json --generations 4
```
