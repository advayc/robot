# Stationary basketball benchmark

Open [Stationary shooter](https://robots.advay.ca/arena/basketball) under
[Experiments](https://robots.advay.ca/research#sports). A motor-driven paddle
shoots a free ball in the [standalone model](../../public/arena/basketball.xml).
The [3v3 game at `/arena`](../../docs/arena.md#half-court-game) uses separate
controllers for shooting, team play and rebounds.

## Contract

- MuJoCo 4.2.0, 2 ms simulation timestep, Z-up; a prismatic paddle motor physically
  accelerates a free 0.62 kg basketball. The ball is never repositioned after
  reset. The hoop consists of 24 collidable capsules plus board and support.
- The observation is hoop distance (2.2–3.0 m); the one-shot action is normalized
  motor power in [0,1]. Cut motor power permanently when slide position reaches
  0.38 m. Each episode terminates at the first descending hoop-plane crossing,
  floor landing, or 1,500 simulation steps.
- A score requires an observed paddle/ball contact, valid simulation and ball
  center crossing the hoop plane within the 0.157 m radial clearance. Linear
  interpolation avoids timestep quantization at the crossing. Rim/backboard
  bounces are allowed.
- Reward: score bonus 2 minus crossing error in meters (capped at 3); if no
  crossing, -1 minus missing peak height; invalid or no paddle contact, -3.
- A three-coefficient polynomial maps normalized hoop distance to bounded motor
  power. The CEM optimizer samples policies, rolls them out in real MuJoCo,
  and updates mean/variance from top-reward candidates. Separate interleaved
  validation contexts select the exported policy; a distinct random holdout seed
  supplies continuous unseen test distances. This is a contextual bandit, not
  PPO or closed-loop gameplay.

## Archived CPU run

Run from the repository root. Training writes a new policy and report to
`artifacts/sports/`. The evaluation below replays the bundled policy. Use
`--policy artifacts/sports/basketball-policy.json` to test the new fit.

```bash
python -m pip install -r requirements-sports.txt
python -m training.sports.cli train --backend cpu --iterations 12 --population 24 \
  --contexts 9 --holdout 60 --seed 7 --holdout-seed 8917 --out artifacts/sports
python -m training.sports.cli evaluate --backend cpu \
  --policy public/arena/basketball-policy.json --holdout-seed 8917 --holdout 60 \
  --out artifacts/sports/replay.json
node --import tsx --test tests/arena.test.ts
```

The checked-in CPU-trained policy scored **60/60** held-out attempts, compared
with **48/60** at constant power 0.5 and **8/60** at seeded uniform random power.
All 180 attempts had actual paddle contact and valid simulation. Optimization and
selection consumed 2,984 rollouts (12 iterations, including validation). Mean
crossing error, counting no-crossing as 3 m, was 0.086 m learned, 0.654 m constant,
and 2.433 m random. Raw cases and failed attempts are preserved in
the [CPU report](../../reports/sports/basketball-report.json). The
[portable policy](../../public/arena/basketball-policy.json) records the model SHA-256. No test seed is used for
selection. This is evidence for one distance-varying, planar task only; it does
not establish robustness to different ball physics, arbitrary poses or actual
hardware, and does not guarantee perfect outcomes on all future distances.

## Colab / NVIDIA CUDA

Open the [basketball notebook](../../notebooks/Basketball_learning.ipynb) with a GPU runtime and enter the full
public Git commit containing the model and trainer. First run the CUDA evaluation
smoke (12 distances). Then use the bounded CEM smoke profile; the reference
profile increases to the same budget as the CPU experiment. The GPU backend uses
direct MuJoCo Warp with CUDA-compatible PyTorch for batched scoring and model
state, logs the actual device, and fails if CUDA is missing. The shipped sports policy and its reference 60-trial report remain CPU-trained.
GPU results are kept separately; a CUDA evaluation does not change training provenance.

### Verified Tesla T4 Colab integration (not a replacement policy)

The archived Colab run used the exact public source revision
`4d51b65a4946af89a557bfa788b424ac766e472a`, NVIDIA Tesla T4, MuJoCo 4.2.0,
Warp 1.20.1 and PyTorch 2.14.1+cu130. Warp compiled and ran real CUDA physics
kernels. First, the existing **CPU-trained** bundled policy was evaluated on a
separate 12-distance CUDA holdout (seed 9317): 12/12 learned, 9/12 constant,
2/12 uniform random. All 36 attempts had valid physics and paddle contact.
This is GPU execution of the same CPU-trained policy, not GPU training of it.

A distinct bounded GPU CEM smoke trained 2 iterations × 8 population × 4
contexts (85 total training and selection rollouts, including the 3 initial
validation rollouts). Recorded mean training reward rose from 0.6873967 to
1.0481226, but the selected new policy scored **9/12** on the independent
holdout (seed 8917) on **both** CUDA and native CPU MuJoCo, versus 10/12
constant and 2/12 random. The short GPU run did not beat even the fixed
baseline on that holdout. This verifies the actual batched CUDA training path,
not policy improvement, training speed or broad robustness. The stronger
60/60 CPU-trained reference remains the browser's bundled policy. The new
GPU coefficients are published as research evidence only, outside `public/`.

- [Exact GPU evaluation of CPU-trained policy](../../reports/sports/basketball-t4-cpu-policy-evaluation.json) — SHA-256 `c26e87d7c04d344a8b6b798e7057657551ce6a60b2eb9001ddef31f829041b5b`
- [Exact bounded GPU training pilot report](../../reports/sports/basketball-t4-training-pilot-report.json) — SHA-256 `944cb903790fc548d55b6c60002760d8adf0a53a021192e388ef602b8ec1581f`
- [Separate GPU pilot policy (not shipped)](../../reports/sports/basketball-t4-training-pilot-policy.json) — SHA-256 `71ce503463bdbd407d7da8a94a227043c9bb7b7ba49516a339373c7f08e9a3ea`

Recovered original three-file evidence ZIP SHA-256:
`fc592436c12fd5a8d74ddc0807c062c63f472fe7918943467dd2b638bb7258ef`.
