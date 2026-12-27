# Humanoid basketball: close-range G1 layup

> **Archived scripted lift.** The [3v3 game](arena.md#half-court-game) opens at `/arena`. The [contact lab](arena.md#contact-lab) and [trained set shot](shot-training.md) use later controllers. See [gravity and timing](g1-basketball-timing.md) for measurements of this original lift.

The simulated Unitree G1 stands on a free-floating base with floor contacts,
holds a free basketball in two hands, tosses it toward a scaled basket and
returns to a shallow crouch.

## Physical model and reset

- Official G1 source: [MuJoCo Menagerie, pinned revision](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1),
  BSD-3-Clause license in `public/licenses/unitree-g1.txt`.
- All 29 original force-limited joint position servos, free-floating root,
  collision links and 8 floor pads are retained. A separate 7-position/6-velocity
  free ball body is appended. There are **no equality welds, tethers, hidden
  supports or ball actuators**.
- The original G1 rubber-hand visual STLs supply conservative convex contact
  hulls (506/509 support vertices). They are body-local physical ball contact
  meshes on the original wrist yaw links, massless because the original body
  inertia is retained. Source SHA-256 and dimensions are recorded in
  `public/embodiments/g1-hand-contact-hulls.json`. The hulls are restricted to
  ball contact and do not impersonate a grasp/finger-control model.
- This is an explicitly **robot-height practice hoop**: center 0.82 m in front
  of the starting pelvis, height 1.05 m, physical rim centerline radius 0.225 m
  with 0.012 m tube, separate backboard and post. Ball radius 0.10 m, mass 0.30 kg.
  It is not a regulation 3.05 m hoop.
- Reset preparation physically settles the robot into a standing cradle posture.
  The ball is initialized once at the measured two-hand cradle with zero ball
  velocity. Each trial begins from the exported reset; the ball and robot state
  are never overwritten after stepping starts.

## Scripted control and scoring

The 2 ms MuJoCo loop updates only the original position-servo targets:
0.60 s hold, 0.45 s symmetric shoulder/elbow lift (bounded cubic smoothstep),
then recovery starts at 1.25 s, smoothly returning the robot to its initial
ready stance by 2.25 s. The legs keep the stable shallow-crouch pose; the
free root moves only under actual contact dynamics. No actuator override,
trajectory injection, or training is involved.

A score requires observed collision with both actual rubber-hand hulls after the
hold, then a descending ball-center crossing of the hoop plane with ≥20 ms free
of hand contact and center clearance ≤0.113 m. The separate upright-recovery
gate checks completed trial, root height ≥0.74 m, root tilt ≤0.15 rad, root speed
≤0.1 and ≥6 contacting floor pads. A shot need not score merely because the
player moves or touches the ball.

## Native verified nominal trial

At a cold-reset replay the free ball had both real hand contacts during 95.3% of
the hold. It crossed the ring plane at 1.740 s, radial offset 0.09894 m, 0.388 s
after the last hand contact; peak height 1.231 m. End at 4.6 s: root height
0.78461 m, tilt 0.03657 rad, root speed 0.00292, all 8 foot pads in contact.
The actual upright recovery gate passed and was deterministic on repeat.
The negative no-swing control did not score. With independent seeded millimeter
ball reset and ±15 ms swing timing perturbations, **11/12** scored and recovered;
all 12 trials were valid and all 12 recovered. The one missed shot is retained.
This calibrated scripted layup does not establish arbitrary-distance shot
reliability, locomotion, or hardware transfer.

## Reproduce

Replay the checked-in [scripted controller](../public/arena/g1-basketball.json)
and compare with the [archived evaluation](../reports/humanoid-sports/g1-basketball-evaluation.json).
Run from the repository root with the pinned MuJoCo dependencies and pytest.

```bash
python -m training.humanoid_sports.g1_basketball --seed 2719 --trials 12 \
  --report artifacts/g1-basketball-evaluation.json
python -m pytest tests/test_g1_basketball.py
```

The report covers the nominal and repeated trials, the negative no-swing
control and the independent reset and timing perturbations. For a full
rebuild, use a separate checkout. `python training/humanoid_sports/build_world.py`
rewrites the model, and adding `--regenerate-controller` to the evaluation
command rewrites the controller. Rebuilding the hand hulls also requires
SciPy and the pinned official STLs. Run
`python training/humanoid_sports/build_hand_contact.py /path/to/unitree_g1/assets public/embodiments/g1-hand-contact-hulls.json`
before rebuilding the model.

## Experimental learnable setpoints and NVIDIA CUDA

The separate `training/humanoid_sports/g1_learn.py` trainer learns three
bounded physical trajectory parameters: symmetric shoulder pitch, elbow and
swing duration. It uses cross-entropy sampling, actual simulated palm-contact
score AND upright recovery as the primary reward, with separate random reset
contexts for training, validation and final holdout. A scored shot followed by
balance loss is explicitly penalized. Every candidate/trial is recorded, and the
exact serialized candidate is evaluated against the original script. This is
small-scale trajectory-parameter optimization, **not** PPO, VLA or full-body
learned control. The public scripted controller remains untouched.

The measured CPU experiment ran **136** training/validation rollouts (3 CEM
iterations). On the separate seed-3419 paired holdout, the unchanged script
scored and recovered **9/12**, and the serialized experimental candidate
scored and recovered **11/12**; all 24 trials were valid and recovered. Mean
reward improved from 3.698 to 4.494. The small sample and tightly bounded
reset/timing perturbations do not establish general game performance. The
candidate and all training/validation/holdout successes/failures are recorded
in `reports/humanoid-sports/g1-cem-{candidate,report}.json` and not wired as the
default controller.

```bash
python -m pip install -r requirements-humanoid-sports.txt
python -m training.humanoid_sports.g1_learn --backend cpu \
  --iterations 3 --population 8 --contexts 4 --holdout 12 --out artifacts/g1-cem
```

The opt-in CUDA backend `g1_basketball_warp.py` uses the same articulated
mesh model, free ball and actual packed contact pairs on NVIDIA MuJoCo Warp.
It batches up to 32 independent trials and computes servo targets and scoring
on the same CUDA stream. The original native MuJoCo report is always measured
separately, and copied CUDA scores cannot replace it. The optional CUDA
contact-force magnitude is not reported; actual hand and ground contact pairs
still gate score/recovery. Overflow, unsupported features, invalid state,
missing CUDA, or missing packages are never labeled as successful GPU execution.

Open `notebooks/G1_basketball_learning.ipynb` in Colab, enter the exact public
commit SHA, select GPU runtime and use the small baseline probe first. It
compares paired CPU/CUDA trials and identifies score, contact, recovery and
trajectory differences. Then optionally run the bounded optimization.
Local checks verified native CPU tests, exact CPU/WASM scripted controller,
installation/API compatibility for CPU-side Warp model/data conversion and
explicit no-CUDA rejection. The subsequent bounded real CUDA rollout and
training-path check is documented separately below; it did not improve the
playable scripted controller.

### Larger independent validation: do not promote the CEM candidate

The earlier 11/12 versus 9/12 result is **not** a robust improvement. A new
frozen-policy paired validation used seed 20270107 for **60** independent
calibrated resets (±3 mm ball x, ±2 mm ball z, ±15 ms swing duration). The
scripted controller scored, recovered and satisfied the force gate in **52/60**;
the CEM candidate did so in **53/60** (7 improved pairs, 6 regressed, 47 unchanged).
A separately labeled expanded seed-20270108 stress test of **30** pairs
(±8 mm x, ±6 mm z, ±40 ms duration) scored **27/30** scripted and **26/30**
candidate. Neither new seed was used in training or validation; no retraining
or selection used these results. Across both test sets each controller achieved
79/90.

All 180 actual native trials were valid, made two-hand contact, returned
upright with all eight floor pads, and respected the original force-limited
actuators at every observed physical step (maximum observed force excess
0 Nm). Hand normal forces are observed diagnostics, not real-world safety
certification. In the calibrated set the median peak palm forces were
41.51 N scripted and 41.76 N candidate, with maxima 59.88 N and 60.35 N.

The original lift kept the scripted controller. The CEM candidate
remained experimental.
The complete raw results, including all missed shots, paired disagreement,
recovery and actual force observations, are in
`reports/humanoid-sports/g1-cem-independent-holdout.json`. Reproduce without
training:

```bash
python -m training.humanoid_sports.g1_independent_validation --workers 2 \
  --out artifacts/g1-cem-independent-replay.json
```

This runs 180 total native rollouts. The expanded test is deliberately outside
the original calibrated perturbation envelope; it is not mixed into the
calibrated success estimate.

### Verified NVIDIA T4 physics and bounded CEM integration run

The actual Colab runtime used NVIDIA Tesla T4, MuJoCo 4.2.0, Warp 1.20.1,
PyTorch 2.14.1+cu130 and the pinned public revision
`66177e3bae61c28568d71d8cb448cb2332d81abf` with scaled practice model SHA-256
`789ee818e2c988041139e273c2b1a665510e8e6b583aac518fc5d2cad2cf0a79`.
This evidence applies to that model and scripted layup only, not a later
sport-specific model, walking or multiplayer control.

**Backend probe:** eight separate seed-5969 paired cases scored and recovered
8/8 on CPU and real CUDA. The score/recovery/valid/both-hand decisions all
agreed 8/8. Maximum crossing offset difference was 0.000678467 m and root
height difference 0.0000001533 m. The actual CUDA kernels and packed contact
pairs executed; CUDA does not export palm normal forces here.

**Bounded CEM execution:** one iteration × six candidates × three training
contexts, 30 total training/selection rollouts; elapsed time 168.967 s in this
specific warmed run after kernel compilation. Exported parameters were
`[-1.8, 1.8, 0.45]`, exactly identical to initial/scripted parameters: **no
learned setpoint change**. On its 8-case seed-3419 holdout, native CPU replay
scored/recovered 5/8 for both baseline and candidate; CUDA scored/recovered
5/8 baseline and 6/8 candidate, with all 32 holdout trials valid and recovered.
The candidate CPU/CUDA scores agreed only 7/8 (retain the disagreement at index
0), maximum crossing offset delta 0.248899 m; baseline agreed 8/8. Because the
parameters are unchanged, the observed CUDA difference is not a policy gain.
No speed comparison, learned improvement, whole-body gameplay or hardware
transfer claim is justified. This pilot did not change the scripted lift.

Exact recovered raw research artifacts:

- [T4 backend probe](../reports/humanoid-sports/g1-t4-backend-probe.json) · SHA-256 `c6802661d65969398bc16b4a8a030cd655057414eb576e752a3e8423740c2409`
- [T4 CEM report](../reports/humanoid-sports/g1-t4-cem-report.json) · SHA-256 `c278fa3146a3c05e7163da956b7c117455636195319c3ab4e7c14075ba8aea8f`
- [T4 experimental candidate](../reports/humanoid-sports/g1-t4-cem-candidate.json) · SHA-256 `906d16b74eba538eaae748a7a51c0cc3ee8a096a0659efa6712ad6ae6b9e10a1`

Recovered original three-member ZIP SHA-256:
`c535ae19981204daf942e899b9dc260c69f6b726f14e797ed92c8eb3d2f7bab5`.
The raw evidence is kept separate from the earlier CPU candidate and wider
independent CPU validation. The wider independent result is 79/90 for both
controllers, not a robust improvement. The original scripted model, controller
and full raw misses remain available.

For timing, the 0.388 s nominal shot value is elapsed time **since last palm
contact until descending hoop crossing**, not uninterrupted free flight. The
actual rim was contacted during that interval; see [measured gravity and 1×
playback evidence](g1-basketball-timing.md) for the distinction.
