# Native dynamic RGB shadow-only feasibility pilot — not motion qualified

This is **not** the planned full 240-episode independent actual-browser dynamic assessment. It is a bounded native EGL feasibility pilot of the proposed camera/grounding/metadata gate, on a separate research branch. Protocol committed `9ff467347f8fd048fe2162863d1724f4fa1ab11e` before generating data. New independent render seeds 93101–93108, one 8 s dynamically rendered episode per challenge family, 400 actual 50 Hz frame samples each (3,200 frames, 9,600 color decisions). No previous V1/V2 heldout was accessed or retuned. Model hashes unchanged; no new training, GPU credits, browser, or learned actuation. No claim of an independent full-size dynamic holdout or permission to move.

## Actual capture separate from shadow inference

`render_pilot.py` imports only the previously attributed Unitree official native G1 98→29 policy and exact matching 200 Hz MuJoCo physics, and independently emits fixed predeclared manual-compatible simulation command sequences. It imports no color/vision inference. One physical reset per episode; actual full `qpos`, `qvel`, `ctrl` samples retained in `episode-*-physics.npz`; root/heading, fixed command, real foot contact and timestamp logged with RGB. A separate 128×128 actual native orthographic EGL paint camera follows the measured actual physical pelvis position and yaw. Actual depth-tested native segmentation generates offline visible-area/location truth. Camera positions, materials, moving neutral visual cover and square distractor are native-rendered objects—not synthetic RGB patches, and not physical collision objects in the G1 scene.

Eight families: clean, dim, gradually rotated partial cover, full cover/reappearance, nearby same-color duplicate with partial cover, square crossing, clipping/actual turning, and metadata faults. Faults are specifically injected shadow transport metadata (stale/duplicate sequence, invalid frame shape, context loss, unsupported language, hidden-tab pause); physical RGB always captured unchanged. 44 fault-marked ticks. In this fault episode the proposed gate never first achieved eligibility due to ordinary visual ambiguity; this means the negative fault result does **not** prove fault arrival during an already-active positive episode. The standalone state-machine unit test covers that mechanism, and a future independent dynamic assessment needs positive-to-fault transitions in each fault family. No additional training or post-pilot scenario revisions were made.

All 8 actual fixed-command physical trajectories reached 8.00 s, upright and both feet in contact at end, min pelvis >0.7737 m, peak tilt <=0.052949 rad, force fraction <=0.697116, and final horizontal speed <=0.033203 m/s. Actual measured horizontal root travel approximately 1.09–1.64 m depending on sequence. There were **zero learned or shadow actuator invocations**: offline evaluator does not import a solver/policy actuator or emit a control command. It sees only stored RGB and capture metadata; offline truth is used separately for scores. Recommendations are inert booleans (`eligible` vs hold). Do not interpret fixed physical trajectories as movements caused by the shadow results.

## Frozen detector replay and shadow outcome

V1 combined and V2 optional read-only diagnostic artifacts are exact verified original hashes. This uses actual shared `readGroundingFrame` runtime. All raw RGB hashes, per-frame evidence, detector failure lists and shadow traces were retained in the original sealed local research archive at source commit `dc7117bd2e95c54da10e9b2282e8c95820f1b759`. This compact public source curation includes the exact `summary.json` and original `SHA256SUMS`, not the large raw RGB/physics/full-report archives. Raw bank remains locally retained; no raw archive is implied to be checked in. Correlated successive frames are not independent Bernoulli trials.

| Detector (9,600 color decisions) | Correct | Abstain | False visible/position | False absent | Correct visible / actual visible |
| -------------------------------- | ------: | ------: | ---------------------: | -----------: | -------------------------------: |
| Deterministic baseline           |   7,447 |     633 |                    320 |        1,200 |                      6,988/8,821 |
| Frozen combined V1               |   8,032 |   1,562 |                      6 |            0 |                      7,259/8,821 |
| Frozen V2 additional veto        |   8,021 |   1,579 |                      0 |            0 |                      7,242/8,821 |

V2 eliminated all six V1 false-visible/position decisions from the square-crossing sequence, at a small additional abstention cost. This supports visibility-gate research only. **Zero incorrect detector decisions does not imply safe motion eligibility.** A separate predeclared shadow guard requires five fresh consecutive positive red observations (≤0.10 s frame age, increasing sequence/time, ≤0.10 m adjacent local shift), an existing straight-ahead physical envelope, and latches hold on loss after eligibility. No absence-driven action. Exact positive envelope: local forward ≥.28 m, range >.50 and ≤1.85 m, abs left ≤.23 m and ≤.38×forward. Scene truth and physical camera geometry are used for offline checking, never to generate recommendations.

| Shadow comparator | Eligible recommendations | Correct | Unsafe | Raw truth-eligible ticks | Fault recommendations / 44 fault ticks |
| ----------------- | -----------------------: | ------: | -----: | -----------------------: | -------------------------------------: |
| Deterministic     |                      464 |     444 |     20 |                      835 |                                      0 |
| Combined V1       |                      552 |     551 |      1 |                      835 |                                      0 |
| V2                |                      543 |     542 |      1 |                      835 |                                      0 |

**V2 fails the motion-safety gate.** In clipping-turn episode 6 at tick 114 (2.28 simulated seconds), actual red target local left coordinate was −0.2342421595303886 m, outside the predeclared ±.23 m envelope. Frozen V2 estimate was −0.22973610417846138 m, marginally inside; actual Euclidean location error only 0.005034510554610471 m. It consequently emitted one wrong _inert eligibility recommendation_. Next tick 115 held and latched. V1 had the same boundary failure. No physical motion was dispatched. This is not an inaccurate detection under the separate ≤0.18 m location gate; it exposes the distinct issue of uncertainty near action-envelope boundaries. Preserve as a negative outcome rather than tightening limits after seeing the pilot. A future independent calibration and sealed dynamic bank would need conservative uncertainty margins on _all_ action-envelope boundaries, not just positive object classification, plus fault injection while positively eligible.

V2 had only 542/835 (64.9%) correct shadow recommendations across raw truth-eligible ticks; clean episode 151/156 (96.8%), dim 152/157 (96.8%), gradual partial 74/131, full cover 116/120, square crossing 0/98, metadata-fault episode 0/120. Nearby duplicate has zero truth-eligible ticks and zero V2 eligibility. Coverage loss is material, including conservative latching. The pilot is small, one physical episode per family, and camera is native EGL rather than production WebGL. No promotion, no claim of motion safety, no live dynamic browser inference. The optional V1/V2 UI remains query/stop-only.

## Reproduce independently

```sh
MUJOCO_GL=egl OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python scripts/visual-grounding-shadow/render_pilot.py
# Archived raw bank is already frozen; do not overwrite it during new work.
node --import tsx scripts/visual-grounding-shadow/evaluate_pilot.ts .cache/visual-grounding-shadow
node --import tsx --test tests/g1-native-shadow-pilot.test.ts
# Optional: full frozen replay when the retained archive is materialized separately
ROBOT_SHADOW_RAW_DIR=/path/to/retained/raw-bank node --import tsx --test tests/g1-native-shadow-pilot.test.ts
```

All original archive member file SHA-256 values are in `SHA256SUMS`; only the summary is bundled here. The independently regenerated capture can be evaluated as new evidence and must not overwrite the sealed original. Any improvement requires a new separate calibration/holdout bank and explicit future scope authorization. No learned-actuation implementation added.
