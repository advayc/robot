# Whole-body humanoid badminton: development research

Open [Wrist-mounted racket](https://robots.advay.ca/arena/humanoid-badminton)
in [Experiments](https://robots.advay.ca/research#sports). These archived
trials measure a standing return. The [free-grip forehand](forehand-training.md)
and [singles game](arena.md#badminton) use separate models.

This is an original simulation-only implementation, not the published
controllers or their weights. The official G1 robot model is licensed in
`public/licenses/unitree-g1.txt`. The sport model and control code here are
newly authored. No assets, recordings, training data or model weights were
copied from these research projects.

Primary references:
- [Humanoid Whole-Body Badminton via an Annealed Reinforcement Learning Curriculum](https://humanoid-badminton.github.io/Humanoid-Whole-Body-Badminton-via-Multi-Stage-Reinforcement-Learning/) ([paper](https://arxiv.org/abs/2511.11218)) motivates learning footwork first, then accurate racket contact, then task-focused refinement. Their project reports coordinated learned whole-body motion and repeated simulation rallies; their code was marked forthcoming when inspected.
- [ATHLETE: Learning Reactive Humanoid Tennis via Trajectory-Guided Motion Matching](https://hazintihoa.github.io/athlete.github.io/) demonstrates deployment of a ball-observation-conditioned reactive controller in browser simulation, and a badminton extension in simulation. Its authors use references and RL refinement; the anonymous materials are not assumed licensed for reuse.
- [BWF badminton shuttle specification](https://system.bwfbadminton.com/documents/folder_1_81/folder_1_140/folder_1_165/1%20Shuttlecocks%20Overview.pdf#page=4) informs nominal 5 g total mass and 62 mm feather-tip diameter. This simplified physical envelope is not equipment certification.

## First original native prototype

The actual 29-servo, free-base Unitree G1 holds a rigidly wrist-mounted racket.
The tool has its own physical mass/inertia, handle, shaft, stringbed collision
shape and oval frame. The racket is fixed to the hand frame because the
official G1 model does not have finger actuators; this is not a learned grasp.
The free shuttle has a physical cork and convex feather envelope. Earth
gravity, quadratic translational drag and approximate feather-center pressure
torque are computed from the measured state each 2 ms step. No shuttle position
or velocity is assigned after reset.

The physical net uses the standard-scale center height. Landing is checked in
the opposite singles area. Legal return is an actual active racket collision,
positive net clearance accounting conservatively for shuttle envelope, no net
collision, and in-bounds physical first landing. Upright stance recovery is
measured independently by root orientation/height/speed and foot pads.

The initial scripted physical controller is intentionally narrow: it
coordinates actual shoulder/elbow/wrist motion and knee/hip extension, but
does not walk to arbitrary serves. Selected native return presets are **not**
held-out success. Their independent stress failures are reported separately.
This is preparation for reactive whole-body training, not proper rally
gameplay and not a pretrained research result.

## Next curriculum

1. Train bounded whole-body footwork under Earth gravity with actual support
   contact, velocity/target displacement and no fall/respawn. Use observation
   history and measured foot support, not a prescribed root trajectory.
2. Use the real incoming shuttle position/velocity history, racket position
   and normal, and a target region on the opponent's court; reward measured
   active strikes and physical net/landing events. Keep stance and force
   constraints, using optional initial reference conditioning only as a
   curriculum.
3. Reduce auxiliary imitation/footwork shaping as active return performance
   improves; randomize incoming shuttle position, velocity, drag and timing,
   and evaluate independent holdout serves and repeated rallies without
   respawn or fake scoring. Compare native and WASM before presenting a live
   browser learned controller.

A 50 Hz whole-body policy with 10 fixed 2 ms native MuJoCo physics steps per
action is planned. Exact policy and physics backend/GPU claims must be
supported by measured training and cross-engine evidence.

## Exact physical replay and limitations

The revised racket uses a thin convex elliptical stringbed (256 × 206 × 6
mm) and 24 physical frame capsules, not an ellipsoid. The court is 13.4 ×
6.1 m, with singles sidelines and standard net center height 1.524 m.
Native MuJoCo simulation produced legal active cork/stringbed contact, net
clearance, opposite-side legal landing and standing recovery on all three
calibrated serve presets. The deliberately difficult serve misses.

Independent native trials, seed 2027: 17/24 active strikes, 24/24 recovered,
**2/24 legal returns** (2/12 narrow and 0/12 broad). The identical WASM model
matched every score, active-hit and recovery decision (28/28 including
calibrated trials), but only 26/28 net-contact decisions; landing positions
differed by up to 0.4363 m. Thus the research controller clearly does not
generalize and cross-engine trajectories are not numerically identical.
The actual free-flight acceleration agreed with gravity plus computed
drag in 20,673 WASM solver ticks to 4.45e−13 m/s² maximum error. A 4.6 s
episode uses exactly 2300 solver steps, 276 samples at 60 Hz, zero slow
motion and maximum sample rounding of 0.667 ms.

The [native report](../reports/sports/g1-badminton-report.json) and
[WebAssembly replay](../reports/sports/g1-badminton-wasm.json) include misses
and measured differences. The generators write to fixed model and report
paths. To repeat the study with MuJoCo, NumPy and the repository's Node
dependencies installed, run from the repository root in an isolated copy
of revision `2160ab8`.

```sh
mkdir -p artifacts
wrist=$(mktemp -d "$PWD/artifacts/wrist.XXXXXX")
git archive 2160ab8 package.json tsconfig.json public/embodiments/g1.xml \
  public/arena/g1-badminton.xml training/humanoid_badminton \
  src/arena/humanoid-badminton src/arena/humanoid/scoring.ts \
  scripts/verify_g1_badminton.ts | tar -x -C "$wrist"
(
  cd "$wrist" || exit 1
  python -m training.humanoid_badminton.build_world
  python -m training.humanoid_badminton.calibrate
  node --import tsx scripts/verify_g1_badminton.ts
)
```

## PPO-ready CPU reference

`training.humanoid_badminton.ppo_env.BadmintonPPO` provides the
Gymnasium-like reset/step API with 144 observations and 29 actions at 50 Hz.
The history includes five 20 ms relative shuttle position and velocity
frames, local gravity, gyro, root velocity, joint state, previous action,
actual racket pose and normal, target, eight foot contacts and elapsed
time. Joint commands are bounded residuals (larger leg and arm ranges than
the scripted demonstration), original force and position limits. Real
active contact, net and landing events plus stance/energy diagnostics and
control penalties form the curriculum signal; no mid-episode respawn.
Native CPU zero-action smoke ended at 4.6 s, recovered on eight foot pads
but failed the return; this is not a trained controller. A CUDA optimizer
can train this environment later; no GPU training or convergence claim.

![Physical G1 return flow](../public/media/diagrams/g1-badminton-return.svg)

[Editable Excalidraw](../public/media/diagrams/g1-badminton-return.excalidraw)

The experimental browser route `/arena/humanoid-badminton` exposes the
three calibrated serves and one deliberately difficult serve, with real
racket and shuttle visualization, actual contact/landing state, 1× default
clock, close and wide court cameras. At the recorded revision, the static Next build passed. Browser
regression checked a legal selected return and standing recovery, a
difficult miss and standing recovery, all 30 official robot CAD link
bindings, the 4.60 s solver clock, mobile layout and same-origin offline
loading. This is a research route, not a promoted multiplayer game;
independent holdout failures remain visible in the explanatory text.

The four PPO curriculum modes (stance, footwork, strike, return) each
completed a native zero-action 4.60 s smoke test with upright recovery,
zero active legal returns and no implicit respawn. Footwork exposes a
random local movement goal, rewards measured distance progress, and
records real foot travel/lift. No learned gait or footwork is claimed.
