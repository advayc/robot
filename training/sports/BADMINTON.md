# Planar badminton return benchmark

The stationary web page has retired. This drill tests
one stroke from a fixed base. For the two-player MuJoCo court at
`/arena/badminton-return`, see [badminton singles](../../docs/arena.md#badminton).

![Badminton return control and learning](../../public/media/diagrams/badminton-return.svg)

[Edit the Excalidraw diagram](../../public/media/diagrams/badminton-return.excalidraw).
Run `python scripts/learning_diagrams.py badminton-return` to refresh the accessible SVG.

## What is simulated

A stationary racket robot learns how to return an incoming shuttle. This is not
a six-axis arm or a humanoid match. The free shuttle has 5 g mass, a simplified
25 mm sphere for contact and a non-contact skirt visual. MuJoCo simulates
gravity, racket and net contact, and landing on the floor. Each 2 ms step also
applies air drag force **F = −k |v| v**, with k = 0.001 N/(m/s)². This yields an
approximate vertical terminal speed sqrt(mg/k) ≈ 7 m/s. Drag is isotropic:
feather orientation, spin-dependent aerodynamics, racket-string deformation and
full official court geometry are deliberately not modeled.

The incoming serve starts at x = 0.8 m, y = 0, speed 6–9 m/s toward the robot,
height 2.5–2.9 m and initial upward velocity 0.1 m/s. The policy selects
racket height (1.45–2.5 m) and stroke onset delay (0.08–0.42 s). The height
carriage is prepositioned at reset and held by its servo; a powered prismatic
stroke then drives an angled racket face through physics. Neither the shuttle
nor the robot is teleported during play.

A score requires:

1. Actual first racket/shuttle contact while stroke motor is on and slide
   velocity exceeds 0.15 m/s.
2. No contact with the solid net; outbound center crossing has positive
   clearance above net top plus shuttle radius (interpolated at x = 0).
3. First floor landing is on the opponent's simplified court
   (0.05–4.2 m from net, within ±1.475 m laterally).
4. Valid simulation; a 3 s timeout is a failed attempt.

## Learning and reproducibility

The six coefficients map normalized incoming speed and height to two bounded
actions. Optimization starts from a fixed height and delay, samples policy
coefficients, ranks physical rewards and updates the cross-entropy distribution.
Reward grants 3 for completed returns minus a small landing-center error.
Unsuccessful returns receive measured contact/net/landing shaping; misses
receive a negative penalty based on nearest racket gap. Separate interleaved
validation grid points select the exported policy. Final independent
continuously randomized serves are not used for selection.

Run from the repository root. Training writes a new policy and report to
`artifacts/sports/badminton/`. The evaluation command replays
the bundled policy. To evaluate the new fit instead, set
`--evaluate-policy artifacts/sports/badminton/badminton-policy.json`.

```bash
python -m pip install -r requirements-sports.txt
python -m training.sports.badminton_cli --iterations 14 --population 32 --grid 3 \
  --seed 17 --holdout-seed 3271 --holdout 60 --out artifacts/sports/badminton
python -m training.sports.badminton_cli --evaluate-policy public/arena/badminton-policy.json \
  --holdout-seed 3271 --holdout 60 --out artifacts/sports/badminton/replay
```

## Archived CPU and WebAssembly results

The CPU-trained policy scored **51/60 (85%)** independently randomized legal
returns; fixed height 2.05 m and delay 0.27 s scored **40/60 (66.7%)**, and
uniformly sampled valid actions scored **12/60 (20%)**. All 60 learned attempts
made active racket contact, but nine failed the net/landing score gate. The
4,260 training/validation rollouts consumed 14 CEM iterations. All 180 holdout
cases, including misses, are stored in the [CPU report](../../reports/sports/badminton-report.json).
The [exported policy](../../public/arena/badminton-policy.json) includes the
model hash and physics constants. These results are not perfect success or
generalization outside the stated speed/height range.

The [WebAssembly replay](../../reports/sports/badminton-wasm-replay.json)
matched every CPU score decision on all 180 recorded actions. Maximum
landing-x differences were under 3.5 × 10⁻¹⁰ m. With the website dependencies
installed, replay the archived CPU report and run the drill tests.

```bash
mkdir -p artifacts/sports/badminton
node scripts/verify_badminton_wasm.mjs artifacts/sports/badminton/wasm-replay.json
node --import tsx --test tests/badminton-arena.test.ts
```

The replay checks MuJoCo physics. Run the numerical checks with
`node --import tsx --test tests/badminton-arena.test.ts`.

The [planar badminton notebook](../../notebooks/Badminton_learning.ipynb)
uses CPU MuJoCo and the same pinned dependencies. This trainer has no CUDA
backend. The [free-grip forehand](../../docs/forehand-training.md) and
[singles jump smash](../../docs/arena.md#jump-smash-training) have separate
training and evaluation procedures.
