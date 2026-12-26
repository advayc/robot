# Basketball shot learning

A first physical sporting skill for the VLA simulator, using the exact standalone
model `public/arena/basketball.xml`. The mechanism is a simplified stationary
basketball shooting machine, not a humanoid arm, dribbling, or a trained player.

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

## Verified CPU run

```bash
python -m pip install -r requirements-sports.txt
python -m training.sports.cli train --backend cpu --iterations 12 --population 24 \
  --contexts 9 --holdout 60 --seed 7 --holdout-seed 8917 --out artifacts/sports
python -m training.sports.cli evaluate --backend cpu \
  --policy public/arena/basketball-policy.json --out artifacts/sports/replay.json
```

The checked-in CPU-trained policy scored **60/60** held-out attempts, compared
with **48/60** at constant power 0.5 and **8/60** at seeded uniform random power.
All 180 attempts had actual paddle contact and valid simulation. Optimization and
selection consumed 2,984 rollouts (12 iterations, including validation). Mean
crossing error, counting no-crossing as 3 m, was 0.086 m learned, 0.654 m constant,
and 2.433 m random. Raw cases and failed attempts are preserved in
`reports/sports/basketball-report.json`; the exact portable policy with model
SHA-256 is in `public/arena/basketball-policy.json`. No test seed is used for
selection. This is evidence for one distance-varying, planar task only; it does
not establish robustness to different ball physics, arbitrary poses or actual
hardware, and does not guarantee perfect outcomes on all future distances.

## Colab / NVIDIA CUDA

Open `notebooks/Basketball_learning.ipynb` with a GPU runtime and enter the full
public Git commit containing the model and trainer. First run the CUDA evaluation
smoke (12 distances). Then use the bounded CEM smoke profile; the reference
profile increases to the same budget as the CPU experiment. The GPU backend uses
direct MuJoCo Warp with CUDA-compatible PyTorch for batched scoring and model
state, logs the actual device, and fails if CUDA is missing. The shipped sports
policy/report were trained and measured on CPU only. A successful CUDA test
must provide a separate `cudaHoldout`; never label the CPU report as GPU.
