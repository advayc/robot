# G1 side-on badminton: a physical free-racket return

> **Archived return study, revision `91ef6bd`.** The hand-tuned stroke returned 9/12 independent feeds. The later [trained forehand](forehand-training.md) returned 13/13 original feeds and 49/52 new perturbations. Select [Forehand](https://robots.advay.ca/arena/badminton-return?drill=forehand) or **Hold still** for the free-grip drill. The default [Game to 21](arena.md#badminton) uses two supported robots with fixed grips.

In the original single-return drill, the Unitree velocity actor used its unchanged 98-input, 29-output interface for approach and balance. A hand-tuned controller added bounded joint offsets for the stroke. The robot had 14 articulated finger joints and force-limited servos. The racket was a free body without a weld, equality constraint or prescribed trajectory.

![Physical return and verification stages](../public/media/diagrams/g1-badminton-side-on-return.svg)
[Editable Excalidraw](../public/media/diagrams/g1-badminton-side-on-return.excalidraw)

## Stages

1. Start from the declared side-on cold heading; after the actual grip is seated, close the physical source fingers. The source velocity actor walks sideways toward the net over seven seconds. Reject a grip or movement that fails physical support, drift, orientation or displacement gates. No racket pose is written during motion.
2. Measure this moving-grip state. There is an explicit _new cold episode_ from that measured state with an incoming shuttle initialized on the far side in a steep crosscourt lob. This is not an uninterrupted feeder/approach sequence. The inverse flight computation is a **proposal only**, followed by real shuttle/robot MuJoCo integration and independent physical evaluation.
3. Use actual live ONNX Runtime WASM actor inference at 50 Hz and force/position-limited residuals. The court net remains physically collidable with the robot, racket and shuttle. The shuttle is a 5 g mass with gravity, quadratic drag and center-of-pressure torque. The solver integrates at 0.5 ms; neither the racket nor shuttle is prescribed after cold initialization.
4. Require actual first cork/stringbed contact, one impact episode, initial inbound crossing without net/contact contamination, outbound plane clearance of the entire shuttle envelope, legal opponent-court first landing and no prohibited net/body contacts. A separate diagnostic `MjData` snapshot computes relative normal velocities at the actual moving racket/shuttle contact points via point Jacobians. The relative impact must approach and rebound without numerical energy creation (normal COR ∈ [0, 1.000001], incoming shuttle speed ≤11.3 m/s). This tests the collision material; actuator work can still legitimately move the incoming shuttle.
5. Require physically retained multi-region hand grip and actual upright recovery within original force limits. All named negative/failed trials remain in the report.

## Material calibration

The earlier 2 ms time-constant setting failed broader incoming speeds (no measured rebound at 8 and 12 m/s). The first-ranked 0.5 ms direct set 200000/240 failed a new 11 m/s case. The second-ranked direct 350000/320 set was tested on a **fresh independent bank**: 6/6 initial and 8/8 independent fixed-jig drops/launches qualified. Independent normal COR ≈0.437–0.492, including 2.8–11.2 m/s launch speeds and varied offsets. This is a simplified simulated material, not equipment certification. [Reference experimental drop restitution](https://journal.walisongo.ac.id/index.php/JNSMR/article/view/1639). All rejected material data and grid are included.

## Measured independent trials

Frozen seed 245617, 12 new small perturbations to grip position, angle and incoming position/velocity; each uses an actual measured moving grip and the same cold feed for active and no-residual passive controls. These are **narrow** perturbations, not broad game accuracy.

| Gate | Native / actual WASM |
| --- | --- |
| Actual moving grips preceding trial | 12/12 native measurements |
| Active cork→face strikes | 12/12 each |
| Active legal returns | 9/12 each |
| Passive legal returns | 0/12 each |
| Real impact passivity, retained grip, recovery | 24/24 each |
| Legal classification agreement | 24/24 |
| Maximum matching clearance difference | 0.851 mm (<20 mm gate) |
| Maximum normal COR difference | 0.00004365 (<0.02 gate) |
| Maximum successful legal landing difference | 8.043 mm |

Active misses are indices **3, 5, 10** (no qualified outgoing crossing). Later trajectories of missed shots may diverge significantly after other contacts; maximum landing difference across all cases is 0.495 m, which is retained rather than hidden. No browser frame rate, continuous gameplay or learned-return claims are made. See the [raw-data manifest](../reports/sports/badminton-learning/side-on/raw-manifest.json) and [parity summary](../reports/sports/badminton-learning/side-on/parity-summary.json). Model `548b0ba156d122a7874f09e089d95e9e49152a96ad0e5861b13e840a770b66f2`; exact licensed Unitree actor SHA `2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28`.

## Reproduce

From repo root, use native MuJoCo and NumPy plus Node project dependencies, the existing licensed source actor and articulated G1 model. Control output is native physics; the browser-compatible ONNX WASM actor runs the exact pinned network. The checked-in contract contains **only initial measured physical states, feed and controls**, not future output states.

```sh
python -m training.humanoid_badminton.calibrate_side_on_material --output /tmp/badminton-material-replay.json
python -m training.humanoid_badminton.qualify_side_on_return \
  --articulated-model reports/volleyball/receive-set/articulated-court.xml \
  --articulated-report reports/volleyball/receive-set/articulated-compatibility.json \
  --assets public/policies/unitree-g1 \
  --material-report reports/sports/badminton-learning/side-on/material-qualified.json \
  --calibration reports/sports/badminton-learning/side-on/selected-actual-development.json \
  --output /tmp/badminton-side-on-native.json
python -m training.humanoid_badminton.export_side_on_return \
  --articulated-model reports/volleyball/receive-set/articulated-court.xml \
  --articulated-report reports/volleyball/receive-set/articulated-compatibility.json \
  --assets public/policies/unitree-g1 \
  --material-report reports/sports/badminton-learning/side-on/material-qualified.json \
  --native-report /tmp/badminton-side-on-native.json --outdir /tmp/badminton-side-on-replay
node scripts/verify_side_on_badminton_wasm.mjs /tmp/badminton-side-on-replay public/policies/unitree-g1/velocity.onnx all
python -m training.humanoid_badminton.compare_side_on_backends \
  --native /tmp/badminton-side-on-native.json \
  --wasm /tmp/badminton-side-on-replay/independent-wasm.json \
  --output /tmp/badminton-side-on-parity.json
```

Development reference scripts `side_on_motion.py`, `side_on_propose.py`, `side_on_development.py` reconstruct the actual side-on movement, invert approximate drag to propose a feed, then use the exact shuttle solver and the physical strike solver to select a development case. They write intermediates under `/tmp`. The independent seed and heldout bank are not the selection data. The raw bank records all measurements and failures; gzip archives are lossless and identified by uncompressed SHA-256.

### Archived browser measurements

At revision `91ef6bd`, `/arena/badminton-return` opened directly on the single return. It exposed all 13 measured incoming contexts (the calibration and the 12 independent feeds), active and matched passive controls, frozen-time pause/resume, actual contact/COR/net/grip/recovery telemetry, and a measured simulated/wall-time ratio. The 2,000 Hz physical worker never increases the timestep or skips solver ticks. It publishes measured transforms at the nearest 60 Hz solver sample. The sport-specific render uses the original licensed G1 body meshes, actual articulated finger/palm collision geometry, exact XML racket rim/face and shuttle cork/feather-envelope meshes. Court markings, stringbed and net cords are visual only, aligned to actual colliders.

The shared incremental core reran the complete independent bank (24 complete `result` and trace objects identical to the original actual WASM verifier), plus nominal active/passive and held-out miss regression tests. Those sample callbacks are exactly 180 per 3 seconds/6,000 physical ticks. Standalone Node worker-core measured 1.170×, 1.039×, 1.042× simulated/wall ratios without rendering on the shared compute at test time; **not a browser speed claim**. See [worker-core proof](../reports/sports/badminton-learning/side-on/ui-core-summary.json). The exact frozen PR9 base plus this follow-on passed the actual Next production static export (21 pages) and Chromium offline acceptance. Nominal legal, matched passive non-score and independent miss index 3 were observed with actual 14 fingers, 2 palms, physical energy/grip/recovery and 3.00 seconds of solver time; pause/resume froze physical time exactly. 390px mobile no overflow and zero WCAG A/AA Axe violations. The shared headless SwiftShader rendered nominal measurement was **0.31× (slower)**, not live realtime. The actual measured browser screenshot and verification summary are retained in the report. No future episode output, expected score or policy trajectory is an input.

```sh
node --import tsx --test tests/side-on-badminton-core.test.ts
node scripts/verify_side_on_badminton_ui_core.mjs /tmp/badminton-side-on-replay public/policies/unitree-g1/velocity.onnx all
npm run build
CHROMIUM_PATH=/path/to/chromium node tests/side-on-badminton-browser.mjs
```

These commands describe the browser test at `91ef6bd`. Run them at that revision after the native replay above. Set `CHROMIUM_PATH` to the installed Chromium executable.

## Wider goal-conditioned residual pilot (rejected, source unchanged)

A later independent physical design tested two declared near-net landing goals with fresh moderate and wider initial-feed/grip perturbations. The exact source actor and 0.5 ms passive material, strict cork/face, passivity, retained grip, recovery and actual net/landing gates were unchanged. Fixed baseline 2/8 legal development requests with 8/8 actual strict impacts; **ten bounded CEM candidate residuals each scored 0 or 1/8 legal**. All 88 actual training requests passed the strict active impact/grip/recovery validity gates, but no candidate met the predeclared improvement gate. Selection was frozen at zero residual before generating disjoint independent banks.

- Fresh moderate seed 778991: 6/6 actual moving grips, 0/12 legal paired requests for both fixed and selected, 12/12 active physical impact/grip/recovery each.
- Fresh broader seed 779003: 4/4 actual moving grips, 0/8 legal paired requests for both fixed and selected, 8/8 active physical impact/grip/recovery each.
- Full fixed/selected result objects are exact repeats (because the selected residual is the fixed baseline). All ten matched passive controls scored zero; six passed actual normal passivity and four rim impacts were correctly rejected, all ten retained grip/recovered. No learned policy, broad accuracy, GPU success or improvement is claimed.

Raw 139 physical rollouts including nominal/reference, all training candidates, both independent banks and passive negatives are preserved losslessly in the separately retained original local archive at `d686a379fe5a2c0bdb5372b1e0e9271de48bb42d`. The compact public [residual-pilot summary](../reports/sports/badminton-learning/side-on-residual-pilot/evidence-summary.json), exact contexts, protocol and original raw SHA inventory are included; large raw episode archives are not checked in. [Frozen protocol and source](../training/humanoid_badminton/train_side_on_residual.py). The earlier narrow 9/12 native/WASM return proof remains accurate for its narrow scope; these broader failures clarify its limits, not a regression in that same bank. Do not promote the failed residual or widen UI claims.

### Bounded late-contact face/velocity feedback teacher (rejected; direction paused)

The measured wider failures had genuine cork/face impact, but one near-zero outward lateral velocity and other actual net collisions. A single predeclared development pilot tried physically motivated feedback on the **same four development feeds** (not independent selection data): (1) bounded actual wrist angular-Jacobian face correction toward the incoming/desired-outgoing direction, (2) bounded actuator target-phase warp using observed shuttle/racket relative approach and upward racket velocity, and (3) combined. All controls remained limited to the original actual motor commands; actual 0.5 ms simulation time, gravity, drag, exact material, net and legality gates were unchanged.

| Actual development trial | Legal | Strict cork-face/passivity / grip / recovery |
| --- | ---: | ---: |
| Exact fixed source | 1/4 | 4/4 |
| Face residual | 0/4 | 4/4 |
| Phase warp | 0/4 | 4/4 |
| Combined | 0/4 | 4/4 |

Feedback was actually applied in every modified trial (maximum bounded wrist target correction 0.06 rad, target-phase warp ≤22.15 ms); two variants produced real near-net negative-clearance cases. None passed the frozen strict improvement gate. The independent seeds were **never generated or tested** because the predeclared development gate failed. Preserve the qualified narrow fixed baseline, reject every feedback variant, and pause this direction rather than continuing unstructured sweeps or spending CUDA credits. All 16 development trajectories, telemetry and negatives were preserved in the separately retained original local archive at `2dbd2768e2590e519eb65284fe6d038d8288b28a`. The original [raw SHA inventory](../reports/sports/badminton-learning/late-face-feedback/raw-manifest.json), [compact exact summary](../reports/sports/badminton-learning/late-face-feedback/final-summary.json) and [source](../training/humanoid_badminton/late_face_feedback.py). No new gameplay or learned-skill claim.

## Equipment appearance and gravity check

The visible equipment is no longer the bare solid collision envelope. The shuttle has 16 separate feather vanes, quills, binding threads and a cork collar with an open broad end. Its geometry is built from the actual compiled 20-sided contact mesh (two 13/31 mm radius rings 58 mm apart), in that geom's own frame. The racket has a continuous fitted rim and an open 43-string bed (22 mains, 21 crosses), aligned to its existing compiled face and 24 rim capsules. These are **visual-only meshes**. Every vertex is checked against the actual compiled WASM contact hull/capsule sweep; no decorative piece expands the contact geometry or changes solver poses. The more readable front-side player camera and plain green badminton mat are visual only; the wide view remains available for flight inspection.

The exact pinned 2,000 Hz model and physical solver are unchanged. A separately isolated free-drop test on both native MuJoCo and actual WASM measured:

- Free racket mass 88 g, COM +235 mm along the local handle axis, diagonal inertia (0.00034, 0.0026, 0.0027) kg·m²; no weld, gravity compensation or free-joint damping.
- With gravity −9.81 m/s², both horizontal and rotated racket drops from 2.4 m had −4.905 m/s vertical speed after 0.5 s and about 1.2250 m COM displacement at the nearest reported solver frame (analytic 1.22625 m). First physical floor contact occurred at 0.698 s and 0.610 s respectively, as expected from the different actual geometry.
- The 5 g shuttle's cork-down vertical drop under the existing quadratic drag law had −4.23503 m/s vertical speed after 0.5 s and non-positive translational drag power; it is not a falling basketball or an animation.
- The earlier `/arena/humanoid-badminton` rigid wrist-mounted model and planar slide benchmark are different research experiments. They do not demonstrate independently held-racket gravity.
- These checks do **not** establish real equipment fidelity or natural human stroke/rally performance; they verify Earth gravity, shape-dependent floor contact and accurate visual registration of the pinned model.

In the current checkout, the core tests retain the original nominal return, passive control and missed feed alongside the trained stroke. The browser test now opens singles and also exercises the free-grip drill. Run the last command against a built site with Playwright Chromium installed.

```sh
python -m pytest tests/test_badminton_equipment.py
node --import tsx --test tests/badminton-equipment.test.ts tests/side-on-badminton-core.test.ts
node tests/side-on-badminton-browser.mjs
```
